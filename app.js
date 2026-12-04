/*
  スマホの画面（㉒・㉓）の動き: 一覧・レースの詳細・成績・設定・ログイン・通知の登録。
  - 読み先は config.js の設定だけ（DATA_SOURCE が 'local' なら DATA_BASE、'supabase' なら Supabase の非公開の置き場）。
    計算の小さな関数は core.js（BRCore）、Supabase と話す関数は supa.js（BRSupa）。
  - 'supabase' のときは、最初にログイン（共通のパスワードだけ）。一度入れたら、その端末では覚えている（パスワードではなく、
    ログインのトークンを覚える）。「設定」→「ログアウト」で消える。
  - 起動したときは、その日の一覧（index_<日付>.json）だけを読む。
    レースを開いたら、そのレースの JSON（race/<番号>.json）だけ。成績の画面を開いたら history.json だけ。
  - 一度読んだものは、画面を開いているあいだは覚えておき、読み直さない（読み直すのは「引っぱって更新」と「更新」ボタン、
    画面を開き直したときの一覧の確かめだけ）。端末への保存は Service Worker（sw.js）が行う。
  - 購入・支払いの機能は、作らない。
*/
(function () {
  'use strict';

  var C = self.BRCore;
  var S = self.BRSupa;
  var CFG = self.BR_CONFIG;
  var SUPA = S.isSupabase(CFG);                 // Supabase から読むか
  var BASE = S.dataBase(CFG, location.href);
  var KEY = { theme: 'br.theme', sort: 'br.sort', range: 'br.range', push: 'br.push' };
  // ログインの入れ物（Supabase のときだけ）。トークンは localStorage の br.session に覚える
  var client = SUPA ? S.createClient({
    url: CFG.SUPABASE_URL, anonKey: CFG.SUPABASE_ANON_KEY, email: CFG.SHARED_EMAIL,
    storage: { getItem: lsGet, setItem: lsSet, removeItem: function (k) { lsSet(k, null); } },
    fetch: function (u, init) { return fetch(u, init); }
  }) : null;
  var view = document.getElementById('view');
  var ptr = document.getElementById('ptr');
  var toastEl = document.getElementById('toast');
  var esc = C.escapeHTML;

  // ------------------------------------------------------------ 端末に覚える小さな設定
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) {
    try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) { /* 覚えられない端末でも止めない */ }
  }

  // ------------------------------------------------------------ 読み込み
  // 返り値 { data: 中身, offline: 保存していたものか }。見つからないときは status つきのエラー
  // Supabase のときは、ログインのトークンを付けて読む（切れていたら更新してから）
  function fetchJSON(url) {
    var req = client ? client.authFetch(url, { cache: 'no-cache' }) : fetch(url, { cache: 'no-cache' });
    return req.then(function (r) {
      if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
      var offline = r.headers.get('x-br-offline') === '1';
      return r.json().then(function (data) { return { data: data, offline: offline, at: new Date() }; });
    });
  }
  var store = C.createStore(BASE, fetchJSON);

  // ログインが要るか（Supabase のときで、まだログインしていない）
  function needLogin() { return !!client && !client.isLoggedIn(); }

  // 端末に保存してある JSON を、ネットを待たずにすぐ出すため（無ければ null）
  function peekSaved(url) {
    if (!('caches' in self)) return Promise.resolve(null);
    return caches.match(url, { ignoreSearch: true })
      .then(function (r) { return r ? r.json() : null; })
      .catch(function () { return null; });
  }

  // ------------------------------------------------------------ いまの状態
  var state = {
    date: initialDate(),
    sort: lsGet(KEY.sort) || 'close',
    range: lsGet(KEY.range) || 'recent',
    route: C.routeFromHash(location.hash),
    lastCheck: 0
  };
  var token = 0;   // 画面を描くたびに増やす（遅れて届いた古い読み込みで、新しい画面を上書きしないため）

  function initialDate() {
    var q = new URLSearchParams(location.search).get('date');
    return C.isDateStr(q) ? q : C.todayJST(new Date());
  }

  function setDate(d) {
    state.date = d;
    var u = new URL(location.href);
    if (d === C.todayJST(new Date())) u.searchParams.delete('date'); else u.searchParams.set('date', d);
    history.replaceState(null, '', u.pathname + u.search + u.hash);
    showList(false);
  }

  // ------------------------------------------------------------ 共通の部品
  function boatBadge(n) {
    return '<span class="boat b' + Number(n) + '" aria-label="' + Number(n) + '号艇">' + Number(n) + '</span>';
  }
  function comboHTML(k) {
    return '<span class="combo" aria-label="' + esc(k) + '">' + C.comboParts(k).map(boatBadge)
      .join('<span class="dash" aria-hidden="true">-</span>') + '</span>';
  }
  function bar(p) {
    var w = Math.max(0, Math.min(100, (p || 0) * 100));
    return '<div class="bar" aria-hidden="true"><i style="width:' + w.toFixed(1) + '%"></i></div>';
  }
  function banner(text) { return '<p class="banner" role="status">' + esc(text) + '</p>'; }
  function refreshBtn() { return '<button class="btn small-btn" data-act="refresh" aria-label="更新">↻ 更新</button>'; }

  var toastTimer = null;
  function toast(text) {
    toastEl.textContent = text;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.add('hidden'); }, 2200);
  }

  function setNav(route) {
    var cur = route.name === 'race' ? 'list' : route.name;
    document.querySelectorAll('[data-nav]').forEach(function (a) {
      if (a.getAttribute('data-nav') === cur) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
  }

  function draw(html) {
    view.innerHTML = html;
  }

  // ------------------------------------------------------------ 画面の切り替え
  function go() {
    state.route = C.routeFromHash(location.hash);
    setNav(state.route);
    render(false);
  }

  function render(refresh) {
    var r = state.route;
    if (SUPA && !S.supabaseReady(CFG)) return showNotConfigured();
    if (needLogin()) return showLogin('');
    if (r.name === 'race') return showRace(r.id, r.tab, refresh);
    if (r.name === 'stats') return showStats(refresh);
    if (r.name === 'settings') return showSettings();
    return showList(refresh);
  }

  // 読む: 覚えていればそれを出す（読み直さない）。無ければネットの読み込みを始めつつ、
  // 端末に保存したものがあれば先に出す（電波が悪くても、すぐに最後の予想が見える）。
  // drawFn(res) で描き、読めず保存も無いときは failFn(エラー) を呼ぶ。
  function load(kind, arg, refresh, loadingHTML, drawFn, failFn) {
    var t = ++token;
    var mem = store.peek(kind, arg);
    if (mem && !refresh) { drawFn(mem); return Promise.resolve(); }
    if (!mem) draw(loadingHTML);
    var settled = false;
    var net = store.get(kind, arg, { refresh: refresh });
    var savedP = mem ? Promise.resolve(null) : peekSaved(C.dataUrl(BASE, kind, arg)).then(function (s) {
      if (s && t === token && !settled) drawFn({ data: s, offline: true, early: true });
      return s;
    });
    return net.then(function (res) {
      settled = true;
      if (kind === 'index') state.lastCheck = Date.now();
      if (t !== token) return;
      drawFn(res);
      if (refresh) toast('更新しました ' + C.hhmm(new Date().toISOString()));
    }, function (e) {
      settled = true;
      // ログインが切れた（パスワードが変わった・ログアウトした）: ログインの画面へ
      if (e && e.code === 'login') { if (t === token) showLogin('ログインが切れました。もう一度パスワードを入れてください。'); return; }
      return savedP.then(function (s) {
        if (t !== token) return;
        var fallback = mem ? mem.data : s;
        if (fallback && !(e && e.status === 404)) drawFn({ data: fallback, offline: true });
        else failFn(e);
      });
    });
  }

  // ============================================================ ログイン（Supabase のときだけ）
  // 入れるのはパスワードだけ（メールの形の名前は config.js の SHARED_EMAIL に決めてある）
  function showLogin(msg) {
    ++token;
    draw('<div class="topbar"><h1 class="title">ログイン</h1></div>' +
      '<section class="raised card"><form data-form="login">' +
      '<p>みんなで使う共通のパスワードを入れてください。一度入れると、この端末では覚えています。</p>' +
      '<label for="pw"><b>パスワード</b></label>' +
      '<input id="pw" class="field" type="password" name="password" autocomplete="current-password" required>' +
      '<p><button class="btn primary" type="submit">ログイン</button></p>' +
      '<p class="small" role="status">' + esc(msg || '') + '</p>' +
      '</form></section>' +
      '<p class="small">予想を見るためだけのログインです。購入・支払いの機能はありません。</p>');
  }

  function doLogin(pw) {
    if (!pw) return showLogin('パスワードを入れてください。');
    showLogin('確かめています…');
    return client.signIn(pw).then(function () {
      toast('ログインしました');
      render(false);
    }, function (e) {
      showLogin(e.code === 'password' ? 'パスワードが違います。'
        : e.code === 'network' ? 'つながりません。電波の良いところで、もう一度押してください。'
        : 'ログインできませんでした。');
    });
  }

  function showNotConfigured() {
    ++token;
    draw('<div class="topbar"><h1 class="title">準備中</h1></div>' + banner('予想の読み先（Supabase）の設定が、まだ空です。') +
      '<p class="small">config.js の SUPABASE_URL・SUPABASE_ANON_KEY・SHARED_EMAIL を埋めると、ログインの画面が出ます。</p>');
  }

  // ============================================================ 一覧
  function showList(refresh) {
    var date = state.date;
    return load('index', date, refresh, listHead(date) + '<p class="loading">読み込み中…</p>', drawList, function (e) {
      if (e && e.status === 404) return drawNoIndex(date);
      draw(listHead(date) + banner('一覧を読めませんでした。電波の良いところで、もう一度「更新」を押してください。'));
    });
  }

  function listHead(date) {
    var today = C.todayJST(new Date());
    var title = date === today ? '今日のレース' : date === C.addDays(today, 1) ? '明日のレース' : 'レース一覧';
    return '<div class="topbar"><h1 class="title">' + title + '</h1>' + refreshBtn() + '</div>' +
      '<div class="daybar">' +
      '<button class="btn small-btn" data-act="day" data-d="-1" aria-label="前の日">◀ 前の日</button>' +
      '<span class="day">' + esc(C.dateLabel(date)) + '</span>' +
      '<button class="btn small-btn" data-act="day" data-d="1" aria-label="次の日">次の日 ▶</button></div>' +
      (date !== today ? '<p style="text-align:center"><button class="btn small-btn" data-act="today">今日にもどる</button></p>' : '');
  }

  function drawNoIndex(date) {
    draw(listHead(date) + '<div class="raised card"><p><b>この日の予想は、まだありません。</b></p>' +
      '<p class="small">前日の予想は、前の日の夜〜当日の朝に出ます。「前の日」「次の日」で、ほかの日も見られます。</p></div>');
  }

  function drawList(res) {
    var idx = res.data;
    var now = new Date();
    var races = C.sortRaces(idx.races || [], state.sort, idx.date, now);
    var sorts = [['close', '締切が近い順'], ['conf', '自信が高い順'], ['venue', '会場順']];
    var html = listHead(idx.date);
    if (res.offline) html += banner(res.early ? '保存していた一覧を表示しています（確かめ中…）' : '電波が無いため、保存していた一覧を表示しています。');
    html += '<p class="small">' + idx.count.races + 'レース（展示のあと ' + idx.count.exh + '）・いちばん新しい予想 ' +
      esc(C.latestUpdated(idx.races || [])) + '</p>';
    html += '<div class="seg sunken" role="group" aria-label="並べ方">' + sorts.map(function (s) {
      return '<button data-act="sort" data-sort="' + s[0] + '" aria-pressed="' + (state.sort === s[0]) + '">' + s[1] + '</button>';
    }).join('') + '</div>';
    html += '<ul class="races">' + races.map(function (r) {
      var mins = C.minutesToClose(r.closed, idx.date, now);
      var done = mins != null && mins <= 0;
      return '<li><a class="race raised' + (done ? ' done' : '') + '" href="#/race/' + Number(r.race_id) + '">' +
        '<div><span class="where">' + esc(r.venue_name) + ' ' + Number(r.race_no) + 'R</span>' +
        '<span class="chip">' + C.stageShort(r.stage) + '</span>' +
        '<div class="when num">締切 <b>' + esc(r.closed || '−') + '</b> <span class="muted">' + C.untilLabel(mins) + '</span></div>' +
        '<div class="small">本命 ' + boatBadge(r.favorite) + ' ・ 予想 ' + esc(r.updated) + '</div></div>' +
        '<div class="right"><div class="small">自信</div><div class="confval num">' + C.formatPct(r.confidence) + '</div>' +
        '<div class="small">' + C.confWord(r.confidence, CFG.CONF_HIGH, CFG.CONF_MID) + '</div></div>' +
        '</a></li>';
    }).join('') + '</ul>';
    html += '<p class="small">自信 = いちばん勝ちそうな艇の1着の確率。レースを開くと、各艇の確率・2連単・3連単・理由が見られます。</p>';
    draw(html);
  }

  // ============================================================ レースの詳細
  function showRace(id, tab, refresh) {
    return load('race', id, refresh, backBar('') + '<p class="loading">読み込み中…</p>', function (res) {
      drawRace(res, state.route.tab || tab);
    }, function (e) {
      draw(backBar('') + banner(e && e.status === 404
        ? 'このレースの予想は見つかりませんでした（古いレースは消えます）。'
        : 'このレースを読めませんでした。電波の良いところで、もう一度「更新」を押してください。'));
    });
  }

  function backBar(title) {
    return '<div class="topbar"><a class="btn small-btn back" href="#/" aria-label="一覧にもどる">◀ 一覧</a>' +
      '<h1 class="title">' + title + '</h1>' + refreshBtn() + '</div>';
  }

  function drawRace(res, tab) {
    var r = res.data;
    var now = new Date();
    var mins = C.minutesToClose(C.hhmm(r.closed_at), r.date, now);
    var idx = store.peek('index', r.date);
    var row = idx ? (idx.data.races || []).filter(function (x) { return x.race_id === r.race_id; })[0] : null;
    var html = backBar(esc(r.venue_name) + ' ' + Number(r.race_no) + 'R');
    if (res.offline) html += banner(res.early ? '保存していた予想を表示しています（確かめ中…）' : '電波が無いため、保存していた予想を表示しています。');
    if (!res.offline && C.isRaceStale(row, r)) html += banner('新しい予想があります。「更新」を押すか、画面を下に引っぱってください。');

    // 上のまとめ: 締切・段階と更新時刻・自信と「その自信の帯で実際に当たった割合」
    html += '<section class="raised card summary">' +
      '<div class="kv"><span>' + esc(C.dateLabel(r.date)) + ' 締切 <b class="num">' + esc(C.hhmm(r.closed_at)) + '</b></span>' +
      '<span class="muted">' + C.untilLabel(mins) + '</span></div>' +
      '<div class="kv"><span>段階 <b>' + esc(C.stageLabel(r.stage)) + '</b></span>' +
      '<span>予想の更新 <b class="num">' + esc(C.shortDateTime(r.updated_at)) + '</b></span></div>' +
      (r.eve ? '<div class="small">前日の時点の予想（' + esc(C.shortDateTime(r.eve.made_at)) + '）の自信は ' + C.formatPct(r.eve.confidence) + '</div>' : '') +
      '<div style="margin-top:8px">自信 <span class="big num">' + C.formatPct(r.confidence) + '</span> ' +
      '<b>（' + C.confWord(r.confidence, CFG.CONF_HIGH, CFG.CONF_MID) + '）</b> 本命 ' + boatBadge(r.favorite) + '</div>' +
      '<div class="small">' + esc(C.bandText(r.band)) + '</div>' +
      '</section>';

    var tabs = [['win', '1着'], ['exacta', '2連単'], ['trifecta', '3連単'], ['reasons', '理由']];
    html += '<div class="seg sunken" role="tablist" aria-label="表示の切り替え">' + tabs.map(function (x) {
      return '<button role="tab" data-act="tab" data-tab="' + x[0] + '" aria-selected="' + (tab === x[0]) + '">' + x[1] + '</button>';
    }).join('') + '</div>';
    html += '<section class="raised card" role="tabpanel">' + tabBody(r, tab) + '</section>';
    html += '<p class="small">' + esc(r.note || '') + '</p>';
    html += '<p class="small">モデル ' + esc(r.model) + ' ・ 2連単・3連単の作り方 ' + esc(r.order_method) +
      (r.order_note ? '（' + esc(r.order_note) + '）' : '') + '</p>';
    draw(html);
  }

  function tabBody(r, tab) {
    if (tab === 'exacta') return ordersHTML(r.exacta, '2連単（1着-2着）の確率の上位');
    if (tab === 'trifecta') return ordersHTML(r.trifecta, '3連単（1着-2着-3着）の確率の上位');
    if (tab === 'reasons') return reasonsHTML(r);
    return winHTML(r);
  }

  // 1着の確率と、オッズとの比較（参考）
  function winHTML(r) {
    var rows = C.boatRows(r);
    var html = '<h2 style="margin-top:0">各艇の1着の確率</h2>';
    html += rows.map(function (b) {
      var oddsPart = b.odds == null
        ? '<span class="muted">オッズ待ち</span>'
        : 'オッズ <b class="num">' + b.odds.toFixed(1) + '</b><br>確率×オッズ <b class="num">' + C.evLabel(b.ev) + '</b>';
      var sub = [];
      if (b.eveP != null && r.stage === 'exh') sub.push('前日 ' + C.formatPct(b.eveP));
      if (b.exhTime != null) sub.push('展示 ' + b.exhTime.toFixed(2) + '秒（' + b.exhRank + '位）');
      if (b.cls) sub.push(esc(b.cls) + '級');
      return '<div class="boatrow">' + boatBadge(b.boat) +
        '<div><span class="p num">' + C.formatPct(b.p, 1) + '</span>' + (b.rank === 1 ? '<span class="fav-mark">本命</span>' : '') + bar(b.p) + '</div>' +
        '<div class="oddsbox">' + oddsPart + '</div>' +
        '<div class="sub small">' + sub.join(' ・ ') + '</div></div>';
    }).join('');
    if (r.odds) {
      html += '<p class="small">' + esc(r.odds.note) + '</p>' +
        '<p class="small">オッズの時刻: ' + esc(C.shortDateTime(r.odds.at)) + '（締切の ' + r.odds.minutes_before + '分前・' + esc(r.odds.source) + '）</p>';
    } else {
      html += '<p class="small">オッズ待ち: 単勝オッズがまだ届いていません。届くと「確率×オッズ」（参考。1 より大きいほど、確率の割にオッズが高い）を出します。予想には使っていません。</p>';
    }
    return html;
  }

  function ordersHTML(list, title) {
    return '<h2 style="margin-top:0">' + title + '</h2><ol class="orders">' + (list || []).map(function (x, i) {
      return '<li><span class="muted num">' + (i + 1) + '位</span>' + comboHTML(x.k) +
        '<span class="pp num">' + C.formatPct(x.p, 1) + '</span>' + bar(x.p * 2) + '</li>';
    }).join('') + '</ol><p class="small">確率は、並びごとにモデルから計算したもの（作り方は画面の下に小さく出ます。当たりを保証しません）。棒の長さは 50% で端まで。</p>';
  }

  // 予想が効いた理由（各艇の上位3つ）。▲有利・▼不利 を文字でも出す
  function reasonsHTML(r) {
    var rows = C.boatRows(r);
    return '<h2 style="margin-top:0">予想が効いた理由（各艇の上位3つ）</h2>' + rows.map(function (b) {
      return '<h3>' + boatBadge(b.boat) + ' <span class="num">' + C.formatPct(b.p, 1) + '</span></h3><ul class="reasons">' +
        b.reasons.map(function (x) {
          var plus = x.sign === '+';
          return '<li><span class="sign ' + (plus ? 'plus' : 'minus') + '">' + (plus ? '▲ 有利' : '▼ 不利') + '</span> ' +
            esc(x.text) + ' <span class="small">（' + esc(x.detail) + '）</span></li>';
        }).join('') + '</ul>';
    }).join('') + '<p class="small">理由は、モデルの計算で確率をいちばん動かした項目です（上ほど大きい）。</p>';
  }

  // ============================================================ 成績
  function showStats(refresh) {
    var head = '<div class="topbar"><h1 class="title">成績</h1>' + refreshBtn() + '</div>';
    return load('history', null, refresh, head + '<p class="loading">読み込み中…</p>', drawStats, function () {
      draw(head + banner('成績を読めませんでした。電波の良いところで、もう一度「更新」を押してください。'));
    });
  }

  // 回数が少ないときの「参考値」の帯（大きく）と、区間が 100% をまたぐときの注意。条件は core.js の cautions
  function cautionHTML(s) {
    var c = C.cautions(s, CFG.MIN_BETS);
    var html = '';
    if (c.few) {
      html += '<p class="banner big" role="status">まだ回数が少なく参考値です' +
        '<span class="sub">買った回数は ' + C.formatCount(s.bets) + '回。' + C.formatCount(CFG.MIN_BETS) +
        '回に届くまでは、たまたまの当たり外れで数字が大きく動きます。</span></p>';
    }
    if (c.crosses) html += '<p class="banner big" role="status">100%を超えているとは、まだ言えません</p>';
    return html;
  }

  function strategyHTML(name, s, rule) {
    if (!s || !s.bets) return '<h3>' + name + '</h3><p class="small">' + esc(rule) + '</p><p>まだ買ったレースがありません。</p>';
    var roi = C.roiParts(s), hit = C.hitParts(s.hits, s.bets);
    return '<h3>' + name + '</h3><p class="small">' + esc(rule) + '</p>' + cautionHTML(s) +
      '<p class="statline">回収率 <span class="stat num">' + roi.value + '</span> <b class="range num">' + roi.detail + '</b></p>' +
      '<p class="statline">的中率 <span class="stat num">' + hit.value + '</span> <b class="range num">' + hit.detail + '</b></p>' +
      '<p class="small num">的中 ' + s.hits + ' ・ 購入 ' + C.formatYen(s.stake) + ' → 払戻 ' + C.formatYen(s.return) + '（仮想のお金）</p>';
  }

  // 最終テスト（約9,000レース）の成績。固定の参考として小さく出す（値は serve/final_test_reference.json の1か所。
  // history.json の final_test 経由で届く。無ければ何も出さない）
  function finalTestHTML(ref) {
    var t = C.finalTestLines(ref);
    if (!t) return '';
    return '<section class="raised card"><h2 class="refhead">参考（固定）: ' + esc(t.title) + '</h2>' +
      '<p class="small num">' + esc(t.period) + '</p>' +
      '<ul class="small num"><li>' + esc(t.hit) + '</li><li>' + esc(t.s2) + '</li><li>' + esc(t.s70) + '</li></ul>' +
      (t.note ? '<p class="small">' + esc(t.note) + '</p>' : '') + '</section>';
  }

  function drawStats(res) {
    var h = res.data;
    var sum = state.range === 'total' ? h.total : h.recent;
    var sample = C.isSample(h);
    var html = '<div class="topbar"><h1 class="title">成績（仮想のお金）' + (sample ? ' <span class="chip">見本</span>' : '') +
      '</h1>' + refreshBtn() + '</div>';
    if (sample) html += '<p class="banner big" role="status">見本のデータです。本番の成績ではありません。</p>';
    if (res.offline) html += banner('電波が無いため、保存していた成績を表示しています。');
    html += '<div class="seg sunken" role="group" aria-label="期間">' +
      '<button data-act="range" data-range="recent" aria-pressed="' + (state.range !== 'total') + '">直近60日</button>' +
      '<button data-act="range" data-range="total" aria-pressed="' + (state.range === 'total') + '">これまで全部</button></div>';
    if (!sum) {
      html += '<div class="raised card"><p>まだ結果の出たレースがありません。</p></div>';
      html += finalTestHTML(h.final_test);
    } else {
      var fav = C.hitParts(sum.favorite_hits, sum.races);
      html += '<section class="raised card"><p class="small">' + esc(sum.from) + ' 〜 ' + esc(sum.to) + ' ・ 集計 ' + esc(h.date) + '</p>' +
        '<p class="statline">本命の的中率 <span class="stat num">' + C.formatPct(sum.favorite_hit_rate, 1) + '</span> ' +
        '<b class="range num">' + fav.detail + '</b></p>' +
        '<p class="small num">' + sum.races + 'レースのうち ' + sum.favorite_hits + 'レースで、本命（確率がいちばん高い艇）が1着</p></section>';
      html += '<section class="raised card">' +
        strategyHTML('買い方 S2（毎レース）', sum.S2, h.rules && h.rules.S2) +
        strategyHTML('買い方 S70（自信が高いときだけ）', sum.S70, h.rules && h.rules.S70) +
        '<p class="small">回収率 = 払戻 ÷ 購入。100% より上なら、仮想のお金が増えた。ふれ幅 = 95%区間で、たまたまの当たり外れの幅' +
        '（回収率はブートストラップ、的中率はウィルソン法）。回数が少ないほど、幅は広くなります。</p></section>';
      html += finalTestHTML(h.final_test);
      html += '<section class="raised card"><h2 style="margin-top:0">自信の帯ごとの的中率</h2>' +
        '<p class="small">「自信がこのくらいのとき、本命が実際に何％当たったか」。自信と的中率が近いほど、確率が正しい。</p>' +
        '<table><thead><tr><th>自信</th><th>レース</th><th>的中率</th></tr></thead><tbody>' +
        (sum.bands || []).filter(function (b) { return b.races > 0; }).map(function (b) {
          return '<tr><td class="num">' + Math.round(b.lo * 100) + '〜' + Math.round(b.hi * 100) + '%</td><td class="num">' + b.races +
            '</td><td class="num"><b>' + C.formatPct(b.hit_rate, 1) + '</b></td></tr>';
        }).join('') + '</tbody></table></section>';
    }
    if (h.daily && h.daily.length) {
      html += '<section class="raised card"><h2 style="margin-top:0">日ごと（直近）</h2>' +
        '<table><thead><tr><th>日付</th><th>レース</th><th>本命の的中</th><th>S2 収支</th></tr></thead><tbody>' +
        h.daily.slice().reverse().map(function (d) {
          var diff = d.S2.return - d.S2.stake;
          return '<tr><td class="num">' + esc(d.date.slice(5).replace('-', '/')) + '</td><td class="num">' + d.races + '</td><td class="num">' +
            d.favorite_hits + '</td><td class="num ' + (diff >= 0 ? 'plus' : 'minus') + '">' + (diff >= 0 ? '+' : '−') +
            C.formatYen(Math.abs(diff)) + '</td></tr>';
        }).join('') + '</tbody></table></section>';
    }
    if (h.rules) {
      html += '<section class="raised card"><h2 style="margin-top:0">数え方</h2><ul class="small">' +
        ['prediction', 'payout', 'money'].filter(function (k) { return h.rules[k]; }).map(function (k) {
          return '<li>' + esc(h.rules[k]) + '</li>';
        }).join('') + '</ul></section>';
    }
    draw(html);
  }

  // ============================================================ 設定
  function notifEnv() {
    var ua = navigator.userAgent || '';
    var isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
    var supported = 'Notification' in self;
    return { supported: supported, permission: supported ? Notification.permission : 'unsupported', isIOS: isIOS, standalone: standalone };
  }

  // 通知の登録まで出来る状態か（Supabase と通知の鍵の設定があり、ログイン中で、端末が Web Push に対応）
  function pushOn() {
    return S.pushReady(CFG) && !!client && client.isLoggedIn() &&
      'serviceWorker' in navigator && 'PushManager' in self;
  }

  function notifyHTML(ns) {
    var lead = '<p class="small">自信が 70% 以上（仮）のレースを、締切の約10分前に知らせます。通知を押すと、そのレースの画面が開きます。</p>';
    if (pushOn() && (ns.code === 'default' || ns.code === 'granted')) {
      if (lsGet(KEY.push)) {
        return '<p>この端末は、通知を受け取ります。</p>' + lead +
          '<p><button class="btn" data-act="unpush">通知を止める</button></p>';
      }
      return '<p>' + esc(ns.code === 'granted' ? 'この端末は、まだ通知の宛先に登録していません。' : ns.text) + '</p>' + lead +
        '<p><button class="btn primary" data-act="notify">通知を受け取る</button></p>';
    }
    return '<p>' + esc(ns.text) + '</p>' +
      (ns.canAsk ? '<p><button class="btn primary" data-act="notify">通知を受け取る</button></p>' : '') +
      (SUPA ? lead : '<p class="small">いまは「通知を受け取ってよいか」の確認までです（通知の送り先は、Supabase から読む設定のときに使えます）。</p>');
  }

  // 通知を受け取る: 許可をもらい、端末の宛先を作って、Supabase の表に登録する（自分の端末の分だけ）
  function subscribePush() {
    return Notification.requestPermission().then(function (p) {
      if (p !== 'granted') throw new Error('denied');
      return navigator.serviceWorker.ready;
    }).then(function (reg) {
      return reg.pushManager.getSubscription().then(function (sub) {
        return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: S.b64urlToBytes(CFG.VAPID_PUBLIC_KEY) });
      });
    }).then(function (sub) {
      var j = sub.toJSON();
      return client.rpc('register_push', { p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth })
        .then(function () { lsSet(KEY.push, j.endpoint); });
    });
  }

  // 通知を止める: Supabase の表から、この端末の宛先を消し、端末の宛先もやめる
  function unsubscribePush() {
    return navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      var ep = sub ? sub.endpoint : lsGet(KEY.push);
      return (ep ? client.rpc('unregister_push', { p_endpoint: ep }) : Promise.resolve()).then(function () {
        lsSet(KEY.push, null);
        return sub ? sub.unsubscribe() : null;
      });
    });
  }

  // ログアウト: 通知を止め、ログインと保存していた予想を、この端末から消す
  function logout() {
    var stop = lsGet(KEY.push) && pushOn() ? unsubscribePush().catch(function () {}) : Promise.resolve();
    return stop.then(function () { return client.signOut(); }).then(function () {
      lsSet(KEY.push, null);
      store = C.createStore(BASE, fetchJSON);
      if (!('caches' in self)) return;
      return caches.keys().then(function (names) {
        return Promise.all(names.filter(function (n) { return n.indexOf('br-data') === 0; }).map(function (n) { return caches.delete(n); }));
      });
    }).catch(function () {}).then(function () { showLogin('ログアウトしました。'); });
  }

  function showSettings() {
    ++token;
    var stored = lsGet(KEY.theme);
    var mode = stored === 'light' || stored === 'dark' ? stored : 'auto';
    var ns = C.notificationState(notifEnv());
    var idx = store.peek('index', state.date);
    var html = '<div class="topbar"><h1 class="title">設定</h1></div>';

    html += '<section class="raised card"><h2 style="margin-top:0">画面の色</h2>' +
      '<div class="seg sunken" role="group" aria-label="画面の色">' +
      [['auto', 'スマホに合わせる'], ['light', '白（明るい）'], ['dark', '黒（暗い）']].map(function (x) {
        return '<button data-act="theme" data-theme="' + x[0] + '" aria-pressed="' + (mode === x[0]) + '">' + x[1] + '</button>';
      }).join('') + '</div>' +
      '<p class="small">最初はスマホの設定（ダークモード）に合わせます。手で選ぶと、この端末に覚えます。</p></section>';

    html += '<section class="raised card"><h2 style="margin-top:0">通知</h2>' + notifyHTML(ns) +
      '<h3>iPhone の場合</h3><ol class="small">' +
      '<li>Safari でこの画面を開き、下の共有ボタン（□に↑）を押す</li>' +
      '<li>「ホーム画面に追加」を選び、「追加」を押す</li>' +
      '<li>ホーム画面にできたアイコンから開き、この設定の画面で「通知を受け取る」を押す（iOS 16.4 以降）</li></ol>' +
      '<h3>Android の場合</h3><p class="small">Chrome のままで「通知を受け取る」を押し、「許可」を選びます。</p></section>';

    html += '<section class="raised card"><h2 style="margin-top:0">ホーム画面に追加（アプリのように使う）</h2>' +
      '<ul class="small"><li>iPhone: Safari の共有ボタン → 「ホーム画面に追加」</li>' +
      '<li>Android: Chrome の右上の「︙」→ 「ホーム画面に追加」または「アプリをインストール」</li></ul>' +
      '<p class="small">一度開いた予想は端末に保存されるので、電波が悪いところでも、最後に読めた予想が見られます。</p></section>';

    if (client && client.isLoggedIn()) {
      html += '<section class="raised card"><h2 style="margin-top:0">ログイン</h2>' +
        '<p>この端末は、共通のアカウントでログインしています。</p>' +
        '<p><button class="btn" data-act="logout">ログアウト（この端末の記憶を消す）</button></p>' +
        '<p class="small">ログアウトすると、この端末に覚えたログインと保存していた予想を消し、通知も止めます。</p></section>';
    }

    html += '<section class="raised card"><h2 style="margin-top:0">この画面について</h2><ul class="small">' +
      '<li>予想を見るためだけの画面です。購入・支払いの機能はありません。</li>' +
      '<li>予想の読み先: ' + (SUPA ? 'Supabase（非公開。ログインした人だけ）' : esc(CFG.DATA_BASE)) + '</li>' +
      (idx ? '<li>モデル: ' + esc(idx.data.model) + '</li>' : '') +
      '<li>画面の版: ' + esc(CFG.APP_VERSION) + '</li></ul></section>';
    draw(html);
  }

  function applyTheme() {
    var dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    var t = C.themeChoice(lsGet(KEY.theme), dark);
    document.documentElement.setAttribute('data-theme', t);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', getComputedStyle(document.documentElement).getPropertyValue('--bg').trim());
  }

  // ------------------------------------------------------------ ボタンの動き（まとめて受ける）
  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-act]');
    if (!el) return;
    var act = el.getAttribute('data-act');
    if (act === 'refresh') refreshNow();
    else if (act === 'sort') {
      state.sort = el.getAttribute('data-sort');
      lsSet(KEY.sort, state.sort);
      var mem = store.peek('index', state.date);
      if (mem) drawList(mem);
    } else if (act === 'day') setDate(C.addDays(state.date, Number(el.getAttribute('data-d'))));
    else if (act === 'today') setDate(C.todayJST(new Date()));
    else if (act === 'tab') {
      // タブは # に残す（もどるボタンで一覧へ。タブの切り替えは履歴に積まない）
      var r = state.route;
      history.replaceState(null, '', '#/race/' + r.id + '/' + el.getAttribute('data-tab'));
      state.route = C.routeFromHash(location.hash);
      var m = store.peek('race', r.id);
      if (m) drawRace(m, state.route.tab);
    } else if (act === 'range') {
      state.range = el.getAttribute('data-range');
      lsSet(KEY.range, state.range);
      var h = store.peek('history');
      if (h) drawStats(h);
    } else if (act === 'theme') {
      var v = el.getAttribute('data-theme');
      lsSet(KEY.theme, v === 'auto' ? null : v);
      applyTheme();
      showSettings();
    } else if (act === 'notify') {
      if (!('Notification' in self)) return showSettings();
      if (pushOn()) {
        subscribePush().then(function () { toast('この端末で通知を受け取ります'); showSettings(); }, function (e) {
          toast(e && e.message === 'denied' ? '通知が許可されませんでした' : '通知の登録ができませんでした。電波の良いところで、もう一度押してください。');
          showSettings();
        });
        return;
      }
      Notification.requestPermission().then(function () { showSettings(); }, function () { showSettings(); });
    } else if (act === 'unpush') {
      unsubscribePush().then(function () { toast('通知を止めました'); showSettings(); }, function () {
        toast('止められませんでした。電波の良いところで、もう一度押してください。');
        showSettings();
      });
    } else if (act === 'logout') {
      logout();
    }
  });

  // ログインの欄（パスワードを入れて「ログイン」・Enter）
  document.addEventListener('submit', function (ev) {
    var f = ev.target;
    if (!f || !f.getAttribute || f.getAttribute('data-form') !== 'login') return;
    ev.preventDefault();
    var el = document.getElementById('pw');
    doLogin(el ? el.value : '');
  });

  function refreshNow() {
    return render(true);
  }

  // ------------------------------------------------------------ 引っぱって更新
  var startY = null, pullDy = 0;
  window.addEventListener('touchstart', function (e) {
    startY = (window.scrollY <= 0 && e.touches.length === 1 && state.route.name !== 'settings' && !needLogin()) ? e.touches[0].clientY : null;
    pullDy = 0;
  }, { passive: true });
  window.addEventListener('touchmove', function (e) {
    if (startY == null) return;
    pullDy = e.touches[0].clientY - startY;
    if (pullDy > 10) {
      ptr.textContent = pullDy > CFG.PULL_PX ? '↑ はなすと更新' : '↓ 引っぱって更新';
      ptr.style.transform = 'translate(-50%, ' + Math.min(pullDy / 2, 60) + 'px)';
    }
  }, { passive: true });
  window.addEventListener('touchend', function () {
    if (startY != null && pullDy > CFG.PULL_PX) {
      ptr.textContent = '更新中…';
      refreshNow().then(hidePtr, hidePtr);
    } else hidePtr();
    startY = null;
    pullDy = 0;
  });
  function hidePtr() { ptr.style.transform = ''; }

  // ------------------------------------------------------------ 画面を開き直したとき: 一覧だけ確かめる
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible' || needLogin()) return;
    if (Date.now() - state.lastCheck < CFG.RECHECK_SEC * 1000) return;
    var t0 = token;
    store.get('index', state.date, { refresh: true }).then(function (res) {
      state.lastCheck = Date.now();
      if (token !== t0) return;
      if (state.route.name === 'list') drawList(res);
      else if (state.route.name === 'race') {
        var m = store.peek('race', state.route.id);
        if (m) drawRace(m, state.route.tab);   // 「新しい予想があります」の知らせだけ出す（レースは読み直さない）
      }
    }).catch(function () { /* 電波が無いときは、そのまま */ });
  });

  // 一覧の「あと何分」を1分ごとに直す（読み直しはしない）
  setInterval(function () {
    if (document.visibilityState !== 'visible' || state.route.name !== 'list') return;
    var mem = store.peek('index', state.date);
    if (mem) drawList(mem);
  }, 60000);

  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var onChange = function () { if (!lsGet(KEY.theme)) applyTheme(); };
    if (mq.addEventListener) mq.addEventListener('change', onChange); else if (mq.addListener) mq.addListener(onChange);
  }

  // ------------------------------------------------------------ 起動
  window.addEventListener('hashchange', go);
  applyTheme();
  go();
  if ('serviceWorker' in navigator) {
    // 最初の表示が終わってから登録する（最初の表示を遅くしないため）
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () { /* 保存できない環境でも、画面は動く */ });
    });
  }
})();
