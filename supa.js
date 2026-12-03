/*
  Supabase と話す小さな関数たち（㉓）。Supabase の公式の部品は使わず、ログイン（Auth）と置き場（Storage）・
  関数（PostgREST の rpc）の REST を fetch で直接呼びます。
  - ブラウザでは self.BRSupa として使います（画面 app.js と、Service Worker sw.js の両方が読む）。
  - node のテスト（tests/app/supa.test.cjs）では require で読みます。

  ログインのしくみ（全員で1つの共通アカウント）:
    1. 画面でパスワードだけを入れる → メールの形の名前（config.js の SHARED_EMAIL）と合わせて、ログインの REST を呼ぶ
    2. 返ってきた「トークン」（1時間くらいで切れる入場券）と「更新の鍵」を、端末に覚える（パスワードは覚えない）
    3. 予想を読むたびにトークンを付ける。切れる少し前・切れていたら、更新の鍵で新しいトークンにする（トークンの更新）
    4. 更新の鍵が使えなくなったら（パスワードを変えた・ログアウトした）、覚えたものを消して、ログインの画面にもどる
*/
(function (root) {
  'use strict';

  var SESSION_KEY = 'br.session';
  var EARLY_MS = 60 * 1000;   // トークンが切れる、この時間より前に更新する

  function trimSlash(u) { return String(u || '').replace(/\/+$/, ''); }

  function isSupabase(cfg) { return cfg.DATA_SOURCE === 'supabase'; }

  // Supabase の設定が全部そろっているか
  function supabaseReady(cfg) {
    return isSupabase(cfg) && !!(cfg.SUPABASE_URL && cfg.SUPABASE_ANON_KEY && cfg.SHARED_EMAIL);
  }

  // 通知の登録ができる設定か（Supabase ＋ 通知の公開の鍵）
  function pushReady(cfg) { return supabaseReady(cfg) && !!cfg.VAPID_PUBLIC_KEY; }

  // 予想の JSON の置き場（最後は /）。scopeHref: 画面の場所（ローカルの相対の場所を、そこから見た場所にする）
  function dataBase(cfg, scopeHref) {
    if (isSupabase(cfg)) {
      return trimSlash(cfg.SUPABASE_URL) + '/storage/v1/object/authenticated/' + (cfg.SUPABASE_BUCKET || 'serve') + '/';
    }
    return new URL(cfg.DATA_BASE, scopeHref).href;
  }

  // 通知の公開の鍵（base64url の文字）を、ブラウザが受け取る形（バイトの並び）にする
  function b64urlToBytes(s) {
    var b64 = (s + '===='.slice((s.length % 4) || 4)).replace(/-/g, '+').replace(/_/g, '/');
    var raw = atob(b64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  // code: 'login'（ログインし直しが要る）・'password'（パスワードが違う）・'network'（つながらない）・'config'（設定が空）
  function authError(code, message, status) {
    var e = new Error(message);
    e.code = code;
    if (status != null) e.status = status;
    return e;
  }

  // opts: { url, anonKey, email, storage（localStorage と同じ形）, fetch, now（いまのミリ秒を返す関数。テスト用） }
  function createClient(opts) {
    var url = trimSlash(opts.url);
    var storage = opts.storage;
    var doFetch = opts.fetch;
    var now = opts.now || function () { return Date.now(); };
    var refreshing = null;   // 更新の途中なら、その約束（同時に何回頼まれても、更新は1回）

    function load() {
      try {
        var s = JSON.parse(storage.getItem(SESSION_KEY));
        return s && s.access_token && s.refresh_token ? s : null;
      } catch (e) { return null; }
    }
    function save(s) {
      try { if (s) storage.setItem(SESSION_KEY, JSON.stringify(s)); else storage.removeItem(SESSION_KEY); } catch (e) { /* 覚えられない端末でも止めない */ }
    }

    // ログイン・更新の REST（/auth/v1/token）を呼ぶ
    function tokenCall(grant, body) {
      return doFetch(url + '/auth/v1/token?grant_type=' + grant, {
        method: 'POST',
        headers: { apikey: opts.anonKey, 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (r.ok && j.access_token && j.refresh_token) {
            var exp = j.expires_at ? j.expires_at * 1000 : now() + (j.expires_in || 3600) * 1000;
            return { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: exp };
          }
          if (r.status === 429 || r.status >= 500) throw authError('network', 'server ' + r.status, r.status);
          throw authError(grant === 'password' ? 'password' : 'login', 'auth ' + r.status, r.status);
        });
      }, function () { throw authError('network', 'offline'); });
    }

    // パスワードでログインして、トークンを覚える
    function signIn(password) {
      if (!url || !opts.anonKey || !opts.email) return Promise.reject(authError('config', 'not configured'));
      return tokenCall('password', { email: opts.email, password: password }).then(function (s) { save(s); return s; });
    }

    // トークンの更新（更新の鍵が無効なら、覚えたものを消す。つながらないだけなら、消さない）
    function refresh() {
      if (refreshing) return refreshing;
      var s = load();
      if (!s) return Promise.reject(authError('login', 'no session'));
      refreshing = tokenCall('refresh_token', { refresh_token: s.refresh_token }).then(function (n) {
        refreshing = null;
        save(n);
        return n;
      }, function (e) {
        refreshing = null;
        if (e.code === 'login') save(null);
        throw e;
      });
      return refreshing;
    }

    // 使えるトークン。切れる少し前なら先に更新する。
    // 電波が無くて更新できないときは、古いトークンのまま進む（端末に保存した予想を出すため）
    function validSession() {
      var s = load();
      if (!s) return Promise.reject(authError('login', 'no session'));
      if (s.expires_at - EARLY_MS > now()) return Promise.resolve(s);
      return refresh().catch(function (e) {
        if (e.code === 'network') return s;
        throw e;
      });
    }

    function withAuth(init, s) {
      var h = Object.assign({}, (init && init.headers) || {}, { apikey: opts.anonKey, Authorization: 'Bearer ' + s.access_token });
      return Object.assign({}, init || {}, { headers: h });
    }

    // Storage は「ファイルが無い」「トークンが切れた」を 400 で返すことがある → 中身の statusCode で 404・401 に直す
    function normalize(r) {
      if (r.status !== 400) return Promise.resolve(r);
      return r.clone().json().then(function (j) {
        var code = Number(j && (j.statusCode || j.status));
        if (code === 404 || code === 401 || code === 403) {
          return new Response(JSON.stringify(j), { status: code === 404 ? 404 : 401, headers: r.headers });
        }
        return r;
      }, function () { return r; });
    }

    // トークンを付けて読む。401（トークンが切れた）なら、1回だけ更新して読み直す
    function authFetch(u, init) {
      return validSession().then(function (s) {
        return doFetch(u, withAuth(init, s)).then(normalize).then(function (r) {
          if (r.status !== 401) return r;
          return refresh().then(function (n) {
            return doFetch(u, withAuth(init, n)).then(normalize);
          }).then(function (r2) {
            if (r2.status === 401) { save(null); throw authError('login', 'unauthorized', 401); }
            return r2;
          });
        });
      });
    }

    // 関数（register_push など）を呼ぶ
    function rpc(name, args) {
      return authFetch(url + '/rest/v1/rpc/' + name, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(args || {})
      }).then(function (r) {
        if (!r.ok) throw authError('rpc', 'rpc ' + name + ' ' + r.status, r.status);
        return r;
      });
    }

    // ログアウト: 端末に覚えたものを消す（サーバーへの知らせは、届かなくても止めない）
    function signOut() {
      var s = load();
      save(null);
      if (!s) return Promise.resolve();
      return doFetch(url + '/auth/v1/logout', {
        method: 'POST', headers: { apikey: opts.anonKey, Authorization: 'Bearer ' + s.access_token }
      }).then(function () {}, function () {});
    }

    return {
      signIn: signIn, signOut: signOut, refresh: refresh, authFetch: authFetch, rpc: rpc,
      session: load, isLoggedIn: function () { return !!load(); }
    };
  }

  var api = {
    SESSION_KEY: SESSION_KEY, isSupabase: isSupabase, supabaseReady: supabaseReady, pushReady: pushReady,
    dataBase: dataBase, b64urlToBytes: b64urlToBytes, createClient: createClient
  };
  root.BRSupa = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);
