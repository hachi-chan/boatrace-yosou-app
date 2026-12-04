/*
  スマホの画面（㉒）の、小さな計算の関数たち（画面の部品を作らない、計算だけ）。
  - ブラウザでは self.BRCore として使います。
  - node のテスト（tests/app/core.test.cjs）では require で読みます。
  時刻はすべて日本時間（JST = 世界標準時 + 9時間。夏時間は無い）で考えます。
*/
(function (root) {
  'use strict';

  var JST_MS = 9 * 3600 * 1000;
  var WEEK = ['日', '月', '火', '水', '木', '金', '土'];

  // ------------------------------------------------------------ 日付と時刻
  // いまの日本の日付（例 "2026-09-10"）
  function todayJST(now) {
    return new Date(now.getTime() + JST_MS).toISOString().slice(0, 10);
  }

  // "YYYY-MM-DD" の形で、実在する日付か
  function isDateStr(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }

  // 日付を n 日ずらす（n は負でもよい）
  function addDays(dateStr, n) {
    var d = new Date(dateStr + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }

  // 画面に出す日付（例 "9月10日(木)"）
  function dateLabel(dateStr) {
    var d = new Date(dateStr + 'T00:00:00Z');
    return (d.getUTCMonth() + 1) + '月' + d.getUTCDate() + '日(' + WEEK[d.getUTCDay()] + ')';
  }

  // ISO の時刻（例 "2026-09-10T15:08:00+09:00"）を、日本時間の部品にする
  function jstParts(iso) {
    var t = Date.parse(iso);
    if (isNaN(t)) return null;
    var s = new Date(t + JST_MS).toISOString();   // 例 "2026-09-10T06:08:00.000Z" の日本時間版
    return { date: s.slice(0, 10), mm: s.slice(5, 7), dd: s.slice(8, 10), hhmm: s.slice(11, 16) };
  }

  // "15:08"
  function hhmm(iso) {
    var p = jstParts(iso);
    return p ? p.hhmm : '';
  }

  // "09-10 15:08"（㉑ の一覧の updated と同じ形）
  function mmddhhmm(iso) {
    var p = jstParts(iso);
    return p ? p.mm + '-' + p.dd + ' ' + p.hhmm : '';
  }

  // "9/10 15:08"（画面に出す形）
  function shortDateTime(iso) {
    var p = jstParts(iso);
    return p ? Number(p.mm) + '/' + Number(p.dd) + ' ' + p.hhmm : '';
  }

  // 締切まであと何分か（締切を過ぎたら 0 以下）。締切が分からなければ null
  function minutesToClose(closed, raceDate, now) {
    if (!closed || !/^\d{2}:\d{2}$/.test(closed) || !isDateStr(raceDate)) return null;
    var t = Date.parse(raceDate + 'T' + closed + ':00+09:00');
    return Math.ceil((t - now.getTime()) / 60000);
  }

  // 「あと12分」「締切済み」など（1日より先は出さない）
  function untilLabel(mins) {
    if (mins == null) return '';
    if (mins <= 0) return '締切済み';
    if (mins > 24 * 60) return '';
    if (mins < 60) return 'あと' + mins + '分';
    return 'あと' + Math.floor(mins / 60) + '時間' + (mins % 60) + '分';
  }

  // ------------------------------------------------------------ 数字の見せ方
  // 確率を ％ にする（0.7766 → "78%"、桁数 1 なら "77.7%"）。無いときは "−"
  function formatPct(p, digits) {
    if (p == null || typeof p !== 'number' || !isFinite(p)) return '−';
    var d = digits == null ? 0 : digits;
    var v = (p * 100).toFixed(d);
    if (Number(v) === 0) v = (0).toFixed(d);   // "-0" を出さない
    return v + '%';
  }

  // 円（3けたごとにカンマ）
  function formatYen(n) {
    if (n == null || !isFinite(n)) return '−';
    return Math.round(n).toLocaleString('ja-JP') + '円';
  }

  // 「確率 × オッズ」（参考）。オッズが無い・おかしいときは null（画面では「オッズ待ち」）
  function pTimesOdds(p, odds) {
    if (p == null || odds == null || !isFinite(p) || !isFinite(odds) || p < 0 || odds <= 0) return null;
    return Math.round(p * odds * 1000) / 1000;
  }

  // 「確率 × オッズ」の見せ方（小数2けた）
  function evLabel(x) {
    return x == null ? 'オッズ待ち' : x.toFixed(2);
  }

  // 自信の言葉（色だけに頼らず、言葉でも分かるように）
  function confWord(c, high, mid) {
    if (c == null || !isFinite(c)) return '−';
    if (c >= (high == null ? 0.7 : high)) return '高い';
    if (c >= (mid == null ? 0.5 : mid)) return 'ふつう';
    return '低い';
  }

  // 段階の名前
  function stageLabel(stage) {
    return stage === 'exh' ? '展示のあと' : stage === 'eve' ? '前日の時点' : '−';
  }

  function stageShort(stage) {
    return stage === 'exh' ? '展示後' : stage === 'eve' ? '前日' : '−';
  }

  // 「この自信の帯では、実際に何％当たったか」の文
  // band.period は数えた期間の名前（㉙ から「val2・テスト」。無ければ、前と同じ「val2」）
  function bandText(band) {
    if (!band || band.val2_hit_rate == null) return 'この自信の帯の実績は、まだありません。';
    var lo = Math.round(band.lo * 100), hi = Math.round(band.hi * 100);
    return '自信 ' + lo + '〜' + hi + '% のレースは、確かめの期間（' + (band.period || 'val2') + '・' + band.val2_races +
      'レース）で実際に ' + formatPct(band.val2_hit_rate, 1) + ' 当たりました';
  }

  // ------------------------------------------------------------ 成績の「回数」と「ふれ幅」
  // 買った回数が少ないうちの数字は、たまたまの当たり外れで大きくぶれる。そこで、数字の横に
  // 「回数」と「95%区間（ふれ幅）」をいつも並べ、回数が少ないときは「参考値」と知らせる。

  // 回数（3けたごとにカンマ）: 65 → "65"、12345 → "12,345"
  function formatCount(n) {
    if (n == null || typeof n !== 'number' || !isFinite(n)) return '−';
    return Math.round(n).toLocaleString('ja-JP');
  }

  // ふれ幅の文字（整数％）: (0.9077, 1.3338) → "91〜133%"。どちらかが無ければ null
  function rangeText(lo, hi) {
    if (typeof lo !== 'number' || typeof hi !== 'number' || !isFinite(lo) || !isFinite(hi)) return null;
    return Math.round(lo * 100) + '〜' + Math.round(hi * 100) + '%';
  }

  // 回収率を、数字と「（回数・ふれ幅）」の2つに分ける（画面で、数字を大きく・回数とふれ幅を太く出すため）
  // s = history.json の S2・S70 の1つ
  function roiParts(s) {
    if (!s || s.roi == null) return { value: '−', detail: '' };
    var r = rangeText(s.roi_lo95, s.roi_hi95);
    return { value: formatPct(s.roi, 1), detail: '（' + formatCount(s.bets) + '回・ふれ幅 ' + (r || '出せません') + '）' };
  }

  // 回収率の文: "110.9%（65回・ふれ幅 91〜133%）"
  function roiLabel(s) {
    var p = roiParts(s);
    return p.value + p.detail;
  }

  // 当たった割合の95%区間（ウィルソン法。回数が少なくても 0〜100% からはみ出さない）。回数が 0 なら null
  function hitRange(hits, n) {
    if (typeof hits !== 'number' || typeof n !== 'number' || !(n > 0) || hits < 0 || hits > n) return null;
    var z = 1.96, p = hits / n, z2 = z * z;
    var denom = 1 + z2 / n;
    var center = (p + z2 / (2 * n)) / denom;
    var half = z * Math.sqrt(p * (1 - p) / n + z2 / (4 * n * n)) / denom;
    return { p: p, lo: Math.max(0, center - half), hi: Math.min(1, center + half) };
  }

  // 的中率を、数字と「（回数・ふれ幅）」の2つに分ける
  function hitParts(hits, n) {
    var h = hitRange(hits, n);
    if (!h) return { value: '−', detail: '' };
    return { value: formatPct(h.p, 1), detail: '（' + formatCount(n) + '回・ふれ幅 ' + rangeText(h.lo, h.hi) + '）' };
  }

  // 的中率の文: "58.7%（276回・ふれ幅 53〜64%）"
  function hitLabel(hits, n) {
    var p = hitParts(hits, n);
    return p.value + p.detail;
  }

  // 注意の出し分け。few = 回数が minBets より少ない（参考値）／ crosses = 95%区間が 100% をまたぐ
  // （または区間が出せない）→「100%を超えているとは、まだ言えません」
  function cautions(s, minBets) {
    var min = typeof minBets === 'number' ? minBets : 1000;
    if (!s || !s.bets) return { few: false, crosses: false };
    var lo = s.roi_lo95, hi = s.roi_hi95;
    var known = typeof lo === 'number' && typeof hi === 'number' && isFinite(lo) && isFinite(hi);
    return { few: s.bets < min, crosses: !known || (lo <= 1 && hi >= 1) };
  }

  // 見本のデータか（history.json に "sample": true の印がある）。本番の serve は、この印を付けない
  function isSample(h) {
    return !!h && h.sample === true;
  }

  // 「最終テスト」の固定の参考の文（ref = history.json の final_test。無ければ null）
  // 値はコードに書かず、serve/final_test_reference.json の1か所から来る
  function finalTestLines(ref) {
    if (!ref || ref.favorite_hit_rate == null) return null;
    var s2 = ref.S2, s70 = ref.S70;
    if (!s2 || !s70) return null;
    return {
      title: ref.label || '最終テストの成績',
      period: ref.from + ' 〜 ' + ref.to + '・' + formatCount(ref.races) + 'レース',
      hit: '1着の的中率 ' + formatPct(ref.favorite_hit_rate, 1),
      s2: '単勝の回収率 ' + (s2.label || '本命') + ' ' + roiLabel(s2),
      s70: (s70.label || '自信が高いとき') + ' ' + roiLabel(s70),
      note: ref.note || ''
    };
  }

  // 組番 "1-4-2" → [1, 4, 2]
  function comboParts(k) {
    return String(k).split('-').map(function (x) { return Number(x); });
  }

  // HTML に入れる文字を安全にする
  function escapeHTML(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // ------------------------------------------------------------ 一覧の並べ替え
  // mode: 'close'（締切が近い順。締切済みは後ろに、新しい順）／'conf'（自信が高い順）／'venue'（会場・R の順）
  function sortRaces(races, mode, raceDate, now) {
    var arr = races.slice();
    var ck = function (r) { return r.closed || '99:99'; };
    var tie = function (a, b) { return a.race_id - b.race_id; };
    var conf = function (r) { return r.confidence == null ? -1 : r.confidence; };
    if (mode === 'conf') {
      arr.sort(function (a, b) {
        return (conf(b) - conf(a)) || ck(a).localeCompare(ck(b)) || tie(a, b);
      });
    } else if (mode === 'venue') {
      arr.sort(function (a, b) {
        return String(a.venue).localeCompare(String(b.venue)) || (a.race_no - b.race_no) || tie(a, b);
      });
    } else {
      // 0 = これから、1 = 締切済み、2 = 締切が分からない
      var group = function (r) {
        var m = minutesToClose(r.closed, raceDate, now);
        return m == null ? 2 : m > 0 ? 0 : 1;
      };
      arr.sort(function (a, b) {
        var ga = group(a), gb = group(b);
        if (ga !== gb) return ga - gb;
        if (ga === 0) return ck(a).localeCompare(ck(b)) || tie(a, b);
        if (ga === 1) return ck(b).localeCompare(ck(a)) || tie(a, b);
        return tie(a, b);
      });
    }
    return arr;
  }

  // ------------------------------------------------------------ 1レースの表
  // 艇番の順に、確率・前日の確率・オッズ・「確率×オッズ」をまとめる
  function boatRows(race) {
    var odds = {};
    if (race.odds && race.odds.boats) {
      race.odds.boats.forEach(function (b) { odds[b.boat] = b.odds; });
    }
    var eve = race.eve && race.eve.p ? race.eve.p : null;
    // 展示タイムの順位（速い = 小さいほど上）
    var times = race.boats.filter(function (b) { return b.exh_time != null; })
      .map(function (b) { return b.exh_time; }).sort(function (a, b) { return a - b; });
    return race.boats.slice().sort(function (a, b) { return a.boat - b.boat; }).map(function (b) {
      var o = odds[b.boat] == null ? null : odds[b.boat];
      return {
        boat: b.boat, cls: b['class'], p: b.p, rank: b.rank, exhTime: b.exh_time,
        exhRank: b.exh_time == null ? null : times.indexOf(b.exh_time) + 1,
        eveP: eve ? eve[b.boat - 1] : null,
        odds: o, ev: pTimesOdds(b.p, o), reasons: b.reasons || []
      };
    });
  }

  // 一覧の行と、開いているレースの予想が違うか（新しい予想があるか）
  function isRaceStale(indexRow, race) {
    if (!indexRow || !race) return false;
    return indexRow.stage !== race.stage || indexRow.updated !== mmddhhmm(race.updated_at);
  }

  // 一覧の中で、いちばん新しい更新時刻（"MM-DD HH:MM" の形の比較）
  function latestUpdated(races) {
    var best = '';
    races.forEach(function (r) { if (r.updated && r.updated > best) best = r.updated; });
    return best;
  }

  // ------------------------------------------------------------ 画面の行き先（# のあと）
  // "#/" → 一覧、"#/race/65191/exacta" → レース（タブつき）、"#/stats" → 成績、"#/settings" → 設定
  var TABS = ['win', 'exacta', 'trifecta', 'reasons'];

  function routeFromHash(hash) {
    var h = String(hash || '').replace(/^#/, '');
    var m = /^\/race\/(\d+)(?:\/([a-z]+))?\/?$/.exec(h);
    if (m) return { name: 'race', id: Number(m[1]), tab: TABS.indexOf(m[2]) >= 0 ? m[2] : 'win' };
    if (/^\/stats\/?$/.test(h)) return { name: 'stats' };
    if (/^\/settings\/?$/.test(h)) return { name: 'settings' };
    return { name: 'list' };
  }

  // その画面を出すのに読む JSON（起動時の一覧は index だけ、レースはそのレースだけ）
  function routeNeeds(route) {
    if (route.name === 'race') return ['race'];
    if (route.name === 'stats') return ['history'];
    if (route.name === 'settings') return [];
    return ['index'];
  }

  // JSON の場所
  function dataUrl(base, kind, arg) {
    if (kind === 'index') return base + 'index_' + arg + '.json';
    if (kind === 'race') return base + 'race/' + arg + '.json';
    if (kind === 'history') return base + 'history.json';
    throw new Error('知らない種類: ' + kind);
  }

  // 読んだ JSON を、画面を開いているあいだ覚えておく入れ物。
  // 同じものは2回読まない（refresh のときだけ読み直す）。同時に2回頼まれても、読むのは1回。
  function createStore(base, fetchJSON) {
    var mem = new Map(), inflight = new Map();
    var key = function (kind, arg) { return kind + ':' + (arg == null ? '' : arg); };
    return {
      peek: function (kind, arg) { return mem.has(key(kind, arg)) ? mem.get(key(kind, arg)) : null; },
      get: function (kind, arg, opts) {
        var k = key(kind, arg);
        var refresh = !!(opts && opts.refresh);
        if (!refresh && mem.has(k)) return Promise.resolve(mem.get(k));
        if (inflight.has(k)) return inflight.get(k);
        var p = Promise.resolve().then(function () { return fetchJSON(dataUrl(base, kind, arg)); })
          .then(function (res) { mem.set(k, res); inflight.delete(k); return res; },
                function (err) { inflight.delete(k); throw err; });
        inflight.set(k, p);
        return p;
      }
    };
  }

  // ------------------------------------------------------------ 白・黒と通知
  // 画面の色: 手で選んだもの（stored = 'light' か 'dark'）があればそれ、無ければスマホの設定
  function themeChoice(stored, systemDark) {
    if (stored === 'light' || stored === 'dark') return stored;
    return systemDark ? 'dark' : 'light';
  }

  // 通知の状態と、画面に出す説明
  // env: { supported, permission, isIOS, standalone }
  function notificationState(env) {
    if (env.isIOS && !env.standalone) {
      return { code: 'ios-home', canAsk: false,
        text: 'iPhone では、先に「ホーム画面に追加」をして、ホーム画面のアイコンから開くと、通知を受け取れるようになります。' };
    }
    if (!env.supported) {
      return { code: 'unsupported', canAsk: false, text: 'この端末・ブラウザは、通知に対応していません。' };
    }
    if (env.permission === 'granted') {
      return { code: 'granted', canAsk: false, text: '通知は「許可」になっています。' };
    }
    if (env.permission === 'denied') {
      return { code: 'denied', canAsk: false,
        text: '通知は「許可しない」になっています。変えるときは、端末の設定（ブラウザのサイトの設定）から変えてください。' };
    }
    return { code: 'default', canAsk: true, text: 'まだ通知を許可していません。' };
  }

  var api = {
    todayJST: todayJST, isDateStr: isDateStr, addDays: addDays, dateLabel: dateLabel,
    hhmm: hhmm, mmddhhmm: mmddhhmm, shortDateTime: shortDateTime,
    minutesToClose: minutesToClose, untilLabel: untilLabel,
    formatPct: formatPct, formatYen: formatYen, pTimesOdds: pTimesOdds, evLabel: evLabel,
    confWord: confWord, stageLabel: stageLabel, stageShort: stageShort, bandText: bandText,
    formatCount: formatCount, rangeText: rangeText, roiParts: roiParts, roiLabel: roiLabel,
    hitRange: hitRange, hitParts: hitParts, hitLabel: hitLabel,
    cautions: cautions, isSample: isSample, finalTestLines: finalTestLines,
    comboParts: comboParts, escapeHTML: escapeHTML, sortRaces: sortRaces, boatRows: boatRows,
    isRaceStale: isRaceStale, latestUpdated: latestUpdated, TABS: TABS,
    routeFromHash: routeFromHash, routeNeeds: routeNeeds, dataUrl: dataUrl, createStore: createStore,
    themeChoice: themeChoice, notificationState: notificationState
  };
  root.BRCore = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof self !== 'undefined' ? self : this);
