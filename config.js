/*
  スマホの画面（㉒・㉓）の設定。読み先などの設定は、このファイルの1か所だけに書きます。
  画面（app.js）と、端末に保存する仕組み（sw.js）の両方が、このファイルを読みます。

  - DATA_SOURCE: 予想の読み先。'local'（PC の中の DATA_BASE）か 'supabase'（Supabase の非公開の置き場。ログインが要る）。
  - DATA_BASE: 'local' のときの、㉑ が書き出した JSON の置き場（この app/ フォルダから見た場所）。
  - SUPABASE_URL・SUPABASE_ANON_KEY・SHARED_EMAIL・VAPID_PUBLIC_KEY は、本人の手順（docs/setup_phone.md）で埋めます。
      SUPABASE_URL      : Supabase の Project URL（<番号>.supabase.co の形。最後の / は付けない）
      SUPABASE_ANON_KEY : 公開キー（anon か publishable）。公開してよい鍵。送信用の鍵（service_role・secret）は、ここに書かない
      SHARED_EMAIL      : 全員で使う1つの共通アカウントの、メールの形の名前（架空のもの）。画面ではパスワードだけを入れる
      VAPID_PUBLIC_KEY  : 通知の公開の鍵（scripts/make_vapid_keys.ps1 が書く）
    ここに書くのは、公開してよいものだけです（このファイルは GitHub Pages で、だれでも見られます）。
  - APP_VERSION: 画面のファイル（html・css・js）を直したら、ここの文字を変えます。
    変えると、スマホに保存してある古い画面が、新しい画面に入れかわります。
  - 数字はすべて仮の値です（本人が使ってみてから調整します）。
*/
self.BR_CONFIG = {
  DATA_SOURCE: 'supabase',
  DATA_BASE: '../serve/out/',
  APP_VERSION: '2026-12-04.1',

  // Supabase（本人の手順で埋める。空欄のあいだは 'supabase' にしても動かない）
  SUPABASE_URL: 'https://ovycudqkfnwmkuvqxjzh.supabase.co',
  SUPABASE_ANON_KEY: 'sb_publishable_Wed4ZtviXCJ1Q-dcLFjcug_Pk4TM2gE',
  SHARED_EMAIL: 'yosou@example.com',
  SUPABASE_BUCKET: 'serve',
  // 通知（Web Push）の公開の鍵（空欄のあいだは、通知の登録はできない）
  VAPID_PUBLIC_KEY: 'BO674gZsGvVa6-A8beijB9tS9BRIq4ID6VmbfR1upryvYmA_mH7zsUPK3EwJ-hI8f0j0zjwVnGDHez_GkvNyD4M',

  // 電波が弱いとき、何ミリ秒待っても届かなければ、端末に保存した予想を出すか（仮）
  NETWORK_TIMEOUT_MS: 4000,
  // 端末に残すレースの JSON の数（古いレースから消す。1日 約150レース × 2日分くらい。仮）
  MAX_RACE_FILES: 300,
  // 端末に残す一覧（index）の日数（古い日から消す。仮）
  MAX_INDEX_FILES: 14,

  // 自信の言葉（これ以上なら「高い」・「ふつう」。仮。「高い」は ㉑ の通知の候補と同じ 70%）
  CONF_HIGH: 0.7,
  CONF_MID: 0.5,
  // 成績の画面: 買った回数がこれより少ない買い方には、「まだ回数が少なく参考値です」の帯を出す（回数。仮）
  MIN_BETS: 1000,
  // 「引っぱって更新」に必要な引っぱりの長さ（画面の点。仮）
  PULL_PX: 70,
  // 画面を開き直したとき、一覧を確かめ直すまでの間隔（秒。仮）
  RECHECK_SEC: 60
};
