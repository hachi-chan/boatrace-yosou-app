/*
  Service Worker（スマホの中で、画面の裏で動く小さなプログラム）。
  役目は3つだけです。
    1. 画面のファイル（下の SHELL_FILES）を、最初に1回まとめて端末に保存する
       → 電波が無くても、画面そのものは開ける。
    2. 読んだ予想の JSON（一覧 index_<日付>.json・レース race/<番号>.json・成績 history.json）を、
       読むたびに端末に保存する → 電波が無いときは、最後に読めた予想を出す。
       読み先は config.js の設定（ローカルの DATA_BASE か、Supabase の非公開の置き場）で決まる（supa.js の dataBase）。
    3. PC から届いた知らせ（Web Push）を、通知として出す。通知を押したら、そのレースの画面を開く（㉓）。
  ここに書いたファイル以外は、何も保存しません（ほかのサイトのファイルも、通知の候補の JSON も）。

  予想の JSON は「まずネットから読み、だめなら（または NETWORK_TIMEOUT_MS 待っても届かなければ）保存したものを出す」。
  保存したものを出したときは、応答に x-br-offline: 1 の印を付けます（画面が「保存していた予想」と出すため）。
*/
importScripts('./config.js', './supa.js');

var CFG = self.BR_CONFIG;
var SHELL_CACHE = 'br-shell-' + CFG.APP_VERSION;
var DATA_CACHE = 'br-data-v1';

// 画面のファイル（この一覧と app/ の中のファイルが同じであることを、テストで確かめています）
// app/ そのもの（./）を開いたときは index.html として扱う（同じファイルを2回保存しない）
var SHELL_FILES = [
  './index.html',
  './styles.css',
  './config.js',
  './core.js',
  './supa.js',
  './app.js',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/apple-touch-icon.png'
];

var SCOPE = new URL('./', self.location.href).href;
var DATA_BASE = self.BRSupa.dataBase(CFG, SCOPE);
var SHELL_URLS = SHELL_FILES.map(function (f) { return new URL(f, SCOPE).href; });

// ? や # のあとを除いた場所（同じファイルを、1つの名前で保存するため）
function normalize(url) {
  var u = new URL(url);
  u.search = '';
  u.hash = '';
  return u.href;
}

// 画面のファイルの保存の名前（app/ そのものは index.html）
function shellKey(url) {
  var n = normalize(url);
  return n === SCOPE ? SCOPE + 'index.html' : n;
}

// 予想の JSON の種類（保存してよいものだけ）。それ以外は null
function dataKind(url) {
  var u = normalize(url);
  if (u.indexOf(DATA_BASE) !== 0) return null;
  var rest = u.slice(DATA_BASE.length);
  if (/^index_\d{4}-\d{2}-\d{2}\.json$/.test(rest)) return 'index';
  if (/^race\/\d+\.json$/.test(rest)) return 'race';
  if (rest === 'history.json') return 'history';
  return null;
}

// 'shell'（画面のファイル）／'index'・'race'・'history'（予想の JSON）／null（触らない）
function classify(method, url) {
  if (method !== 'GET') return null;
  if (SHELL_URLS.indexOf(shellKey(url)) >= 0) return 'shell';
  return dataKind(url);
}

// 端末に残す数を超えたら、古いものから消す（一覧は日付の古い順、レースは番号の小さい順）
function trimData(cache, kind) {
  var limit = kind === 'race' ? CFG.MAX_RACE_FILES : kind === 'index' ? CFG.MAX_INDEX_FILES : 1;
  return cache.keys().then(function (reqs) {
    var mine = reqs.map(function (r) { return r.url; }).filter(function (u) { return dataKind(u) === kind; });
    if (mine.length <= limit) return;
    var order = function (u) {
      var m = /(\d{4}-\d{2}-\d{2}|\d+)\.json$/.exec(u);
      return kind === 'race' ? Number(m[1]) : m[1];
    };
    mine.sort(function (a, b) { var x = order(a), y = order(b); return x < y ? -1 : x > y ? 1 : 0; });
    return Promise.all(mine.slice(0, mine.length - limit).map(function (u) { return cache.delete(u); }));
  });
}

// 保存していたものに「保存していた」印を付ける
function markOffline(res) {
  var h = new Headers(res.headers);
  h.set('x-br-offline', '1');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
}

function offlineError() {
  return new Response(JSON.stringify({ error: 'offline' }), {
    status: 503, headers: { 'content-type': 'application/json; charset=utf-8', 'x-br-offline': '1' }
  });
}

// ms ミリ秒たっても届かなければ、失敗にする
function withTimeout(promise, ms) {
  return new Promise(function (resolve, reject) {
    var t = setTimeout(function () { reject(new Error('timeout')); }, ms);
    promise.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
  });
}

// 予想の JSON: まずネット、だめなら保存したもの。返り値 { response: 画面に返すもの, done: 保存が終わるまで }
function networkFirst(request, kind) {
  var key = normalize(request.url);
  var cacheP = caches.open(DATA_CACHE);
  var net = fetch(request, { cache: 'no-cache' }).then(function (res) {
    if (res.status >= 500) throw new Error('server ' + res.status);   // サーバーの不調 → 保存したものを出す
    if (!res.ok) return res;   // 404（その日の一覧がまだ無い）などは保存しない
    var copy = res.clone();
    return cacheP.then(function (c) {
      return c.put(key, copy).then(function () { return trimData(c, kind); });
    }).then(function () { return res; });
  });
  var response = withTimeout(net, CFG.NETWORK_TIMEOUT_MS).catch(function () {
    return cacheP.then(function (c) { return c.match(key); }).then(function (hit) {
      if (hit) return markOffline(hit);
      return net.catch(function () { return offlineError(); });   // 保存が無ければ、ネットを待つ
    });
  });
  return { response: response, done: net.catch(function () {}) };
}

// 画面のファイル: 保存したものを先に（無ければネットから読んで保存）
function shellFirst(request) {
  var key = shellKey(request.url);
  return caches.open(SHELL_CACHE).then(function (c) {
    return c.match(key).then(function (hit) {
      if (hit) return hit;
      return fetch(request).then(function (res) {
        if (!res.ok) return res;
        return c.put(key, res.clone()).then(function () { return res; });
      });
    });
  });
}

self.addEventListener('install', function (event) {
  event.waitUntil(caches.open(SHELL_CACHE).then(function (c) {
    // cache: 'reload' = ブラウザの一時保存ではなく、必ずサーバーから新しく読む
    return c.addAll(SHELL_URLS.map(function (u) { return new Request(u, { cache: 'reload' }); }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (event) {
  // 古い版の画面の保存を消す（この画面の保存 br- で始まるものだけ）
  event.waitUntil(caches.keys().then(function (names) {
    return Promise.all(names.filter(function (n) {
      return n.indexOf('br-') === 0 && n !== SHELL_CACHE && n !== DATA_CACHE;
    }).map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (event) {
  var kind = classify(event.request.method, event.request.url);
  if (!kind) return;                 // 決めたファイル以外は、何もしない（保存しない）
  if (kind === 'shell') {
    event.respondWith(shellFirst(event.request));
    return;
  }
  var r = networkFirst(event.request, kind);
  event.respondWith(r.response);
  event.waitUntil(r.done);
});

// ------------------------------------------------------------ 通知（Web Push。㉓）
// 届いた中身 { title, body, url, tag } を通知として出す（中身が読めなくても、何かは出す。iPhone では出さないと止められるため）
self.addEventListener('push', function (event) {
  var d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) { d = {}; }
  var title = typeof d.title === 'string' && d.title ? d.title : 'ボートレース予想AI';
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof d.body === 'string' ? d.body : '',
    tag: typeof d.tag === 'string' ? d.tag : undefined,
    icon: './icons/icon-192.png',
    data: { url: openUrl(d.url) }
  }));
});

// 通知を押したときに開く場所（この画面の中だけ。ほかのサイトは開かない）
function openUrl(u) {
  try {
    var t = new URL(typeof u === 'string' && u ? u : './', SCOPE).href;
    return t.indexOf(SCOPE) === 0 ? t : SCOPE;
  } catch (e) { return SCOPE; }
}

// 通知を押したら: 画面がもう開いていれば、そこでそのレースを出す。無ければ新しく開く
self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var target = openUrl(event.notification.data && event.notification.data.url);
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    var win = list.filter(function (c) { return c.url.indexOf(SCOPE) === 0; })[0];
    if (win && win.navigate) {
      return win.navigate(target).then(function (c) { return (c || win).focus(); })
        .catch(function () { return self.clients.openWindow(target); });
    }
    return self.clients.openWindow(target);
  }));
});

// テストから中身を確かめるための入り口（画面の動きには使わない）
self.__brsw = { SHELL_FILES: SHELL_FILES, SHELL_CACHE: SHELL_CACHE, DATA_CACHE: DATA_CACHE,
  DATA_BASE: DATA_BASE, dataKind: dataKind, classify: classify, openUrl: openUrl };
