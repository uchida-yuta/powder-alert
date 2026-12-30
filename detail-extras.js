/* POW ALERT — detail page, second tier only (2026-12-14).
   The stars stay date / resort / powder odds / THE DAY. This file adds,
   one step quieter: how busy the chosen day tends to be (3 steps, with the
   reason in two or three words) and, only when cold and precipitation
   overlap, one short road line. Reasons and limits sit in fine print.

   Honesty rules (parts/01-photos-crowds.md, 02-road-alerts.md):
   - No measured crowds exist, so no minutes, %, cars or people. Calendar
     and the forecast only, 3 steps, same rule at every resort (no
     resort-character weighting until there is calibration data), no
     ranking between resorts, never called an AI prediction. Hidden on
     strong-wind days, where the lift-hold warning is the story.
   - Roads: never says icy / not icy, no probability, no safety call.
     days[] is one point at the resort's forecast elevation (prev 15:00 to
     08:00 totals), not the route. The official road link is always there,
     so a day with no line never reads as "safe". Not used in push.
   - Photos are never re-hosted. /official-links.json (registered and
     link-condition-checked separately) can add official buttons; with no
     verified entry the section does not exist at all.
   Holidays are reused from onsen.js (window.PAOnsen.HOLIDAYS, Cabinet
   Office list); if that file is absent, holidays are simply unknown and
   only weekday/weekend/New Year apply. */
(typeof window !== 'undefined' ? window : globalThis).PA_EXTRAS = (() => {
  const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
  const pad = n => String(n).padStart(2, '0');
  const parse = s => {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
  };
  const ymd = d => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  const shift = (d, n) => new Date(d.getTime() + n * 864e5);
  const holidays = () => {
    const h = (typeof globalThis !== 'undefined' && globalThis.PAOnsen && globalThis.PAOnsen.HOLIDAYS) || null;
    return h && typeof h.has === 'function' ? h : new Set();
  };
  /* Dec 29 - Jan 3. A plain calendar fact, not a resort claim. */
  const isNewYear = d => (d.getUTCMonth() === 11 && d.getUTCDate() >= 29) ||
    (d.getUTCMonth() === 0 && d.getUTCDate() <= 3);
  const isRest = (d, H) => d.getUTCDay() === 0 || d.getUTCDay() === 6 || H.has(ymd(d));
  /* Part of a run of 3+ rest days (weekend + holiday). */
  function isLongWeekend(d, H) {
    if (!isRest(d, H)) return false;
    let n = 1;
    for (let i = 1; i <= 4 && isRest(shift(d, -i), H); i++) n++;
    for (let i = 1; i <= 4 && isRest(shift(d, i), H); i++) n++;
    return n >= 3;
  }

  /* Internal points are never shown. 0 quiet / 1 normal / 2+ busy.
     Sat 3, Sun 2, Fri 1, holiday +2, long weekend +1, New Year +3,
     powder odds 50-69 +1 / 70+ +2. Uniform at all 59 resorts. */
  function crowd(x, H) {
    if (!x) return null;
    const d = parse(x.d); if (!d) return null;
    if (num(x.wmorn) != null && x.wmorn >= 15) return null; /* wind warning owns the day */
    H = H || holidays();
    const dow = d.getUTCDay(), hol = H.has(ymd(d)), ny = isNewYear(d);
    const lw = !ny && isLongWeekend(d, H), pct = num(x.pct);
    let p = dow === 6 ? 3 : dow === 0 ? 2 : dow === 5 ? 1 : 0;
    if (hol) p += 2;
    if (lw) p += 1;
    if (ny) p += 3;
    if (pct != null) p += pct >= 70 ? 2 : pct >= 50 ? 1 : 0;
    const why = [];
    if (ny) why.push('newyear');
    else {
      if (dow === 6) why.push('sat'); else if (dow === 0) why.push('sun');
      if (hol) why.push('holiday');
      if (lw) why.push('long');
    }
    if (pct != null && pct >= 50) why.push('powder');
    if (!why.length) why.push(dow === 5 ? 'fri' : 'weekday');
    return { level: p >= 2 ? 'busy' : p === 1 ? 'normal' : 'quiet', why: why.slice(0, 3) };
  }

  /* Cold and precipitation overlapping in the overnight window, at the
     resort's forecast elevation. Nothing more is claimed. Missing data
     shows nothing. Threshold checked on the 2026-12-14 05:16 data:
     tmin<=-0.5 and pr>=2mm hits 160/531 resort-days, so it is a
     sometimes line, not wallpaper. */
  function road(x) {
    if (!x || num(x.tmin) == null || num(x.pr) == null) return false;
    return x.tmin <= -0.5 && x.pr >= 2;
  }

  /* Official road entrances, checked 2026-12-14 (parts/02-road-alerts.md).
     Niigata has no single confirmed prefecture page, so MLIT's national
     live-camera entrance is used. Links only; no data is copied in. */
  const ROAD_LINKS = {
    '群馬': 'https://www.pref.gunma.jp/page/169688.html',
    '長野': 'https://www.pref.nagano.lg.jp/michikanri/infra/doro/joho/hiroba/index.html',
    '新潟': 'https://www.mlit.go.jp/road/bosai/LIVEcamera.html',
    '北海道': 'https://www.road-info-prvs.mlit.go.jp/roadinfo/sp/'
  };
  const roadLink = C => ROAD_LINKS[C && C.pref] || 'https://www.mlit.go.jp/road/bosai/LIVEcamera.html';

  const T = {
    ja: {
      crowd: '人の多さ',
      level: { quiet: '静かそう', normal: 'ふつう', busy: '混みそう' },
      why: { sat: '土曜', sun: '日曜', fri: '金曜', weekday: '平日', holiday: '祝日', long: '連休', newyear: '年末年始', powder: 'パウダー期待' },
      join: '・', road: '路面', roadLine: '冷え込みと降水が重なる朝。注意を。',
      fine: (alt, url) => `暦と、標高${alt}mの予報からの目安。道は<a href="${url}" target="_blank" rel="noopener">公式道路情報</a>で確認を。`,
      official: 'いまの山（公式で見る）',
      btn: { live: 'ライブカメラ ↗', snow: '積雪・リフト運行 ↗', sns: 'Instagram ↗', site: '公式サイト ↗' }
    },
    en: {
      crowd: 'Crowds',
      level: { quiet: 'Quiet', normal: 'Normal', busy: 'Busy' },
      why: { sat: 'Sat', sun: 'Sun', fri: 'Fri', weekday: 'Weekday', holiday: 'Holiday', long: 'Long weekend', newyear: 'New Year', powder: 'Powder' },
      join: ' · ', road: 'Roads', roadLine: 'Cold and precipitation overlap. Take care.',
      fine: (alt, url) => `From the calendar and the forecast at ${alt} m. Check <a href="${url}" target="_blank" rel="noopener">official road info</a>.`,
      official: 'The mountain now (official)',
      btn: { live: 'Live cams ↗', snow: 'Snow & lifts ↗', sns: 'Instagram ↗', site: 'Official site ↗' }
    }
  };

  function dayHtml(x, C, EN) {
    const t = EN ? T.en : T.ja, c = crowd(x), r = road(x);
    if (!c && !r) return `<p class="pa-day-fine pa-day-fine-only">${t.fine(Number(C.alt).toLocaleString('en-US'), roadLink(C))}</p>`;
    return `<div class="pa-day-notes">` +
      (c ? `<div class="pa-note"><span>${t.crowd}</span><b>${t.level[c.level]}</b><small>${c.why.map(w => t.why[w]).join(t.join)}</small></div>` : '') +
      (r ? `<div class="pa-note"><span>${t.road}</span><b class="pa-road-b">${t.roadLine}</b></div>` : '') +
      `<p class="pa-day-fine">${t.fine(Number(C.alt).toLocaleString('en-US'), roadLink(C))}</p></div>`;
  }

  /* ---- official links receiver -------------------------------------------
     /official-links.json, maintained by the separate link-registration work
     (conditions checked there; e.g. Kawaba allows the top page in principle
     and asks for contact before deep links, so only what that file carries
     is shown). Accepted shapes, so that file need not bend to this one:
       {"resorts":{"kawaba":{"live":"https://…","snow":"…","sns":"…","site":"…"}}}
       {"kawaba":{...}}   [{"id":"kawaba",...}]   {"resorts":[{...}]}
     Field aliases: live|livecam|camera, snow|conditions|status,
     sns|instagram, site|official|top. A value may be a string or
     {"url":"…","verified":true}; verified:false / status:"unverified"
     entries are skipped. http(s) only. No entry -> no section. */
  const FIELDS = [['live', ['live', 'livecam', 'camera']], ['snow', ['snow', 'conditions', 'status']],
    ['sns', ['sns', 'instagram']], ['site', ['site', 'official', 'top']]];
  function linkEntry(data, id) {
    if (!data) return null;
    let pool = data.resorts != null ? data.resorts : data;
    if (Array.isArray(pool)) return pool.find(e => e && (e.id === id || e.slug === id)) || null;
    return (pool && typeof pool === 'object' && pool[id]) || null;
  }
  function verifiedLinks(entry) {
    if (!entry || entry.verified === false) return [];
    const out = [];
    for (const [kind, names] of FIELDS) {
      let v = null;
      for (const n of names) if (entry[n] != null) { v = entry[n]; break; }
      if (v && typeof v === 'object') {
        if (v.verified === false || v.status === 'unverified') continue;
        v = v.url;
      }
      if (typeof v === 'string' && /^https?:\/\/[^\s"'<>]+$/.test(v)) out.push([kind, v]);
    }
    const seen = new Set();
    for (let i = out.length - 1; i >= 0; i--) { if (seen.has(out[i][1])) out.splice(i, 1); else seen.add(out[i][1]); }
    /* A top-page button next to deep links is noise. */
    return out.some(([k]) => k === 'live' || k === 'snow') ? out.filter(([k]) => k !== 'site') : out;
  }
  const esc = s => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  function linksHtml(entry, EN) {
    /* pa-lift-link-2026-12-17: 今日の運行は結論カードの中の1本だけ。
       同じURLの下部ボタンは出さない。別の積雪ページが残る場は、
       ボタン名からリフトを外して「積雪」だけにする。 */
    const lift = liftLink(entry);
    const links = verifiedLinks(entry).filter(([, u]) => u !== lift);
    if (!links.length) return '';
    const t = EN ? T.en : T.ja;
    const label = k => lift && k === 'snow' ? (EN ? 'Snow \u2197' : '積雪 \u2197') : t.btn[k];
    return `<section class="pa-official"><h3>${t.official}</h3><div class="pa-official-btns">` +
      links.map(([k, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${label(k)}</a>`).join('') +
      `</div></section>`;
  }
  function liftLink(entry) {
    if (!entry || entry.verified === false) return null;
    let v = entry.lift;
    if (v && typeof v === 'object') {
      if (v.verified === false || v.status === 'unverified') return null;
      v = v.url;
    }
    return typeof v === 'string' && /^https?:\/\/[^\s"'<>]+$/.test(v) ? v : null;
  }
  function placeLift(entry, EN) {
    /* 結論カードのいちばん下、明日の行の下。カードの外に置くと、
       現場の声の帯 (conclusion の直後へ非同期に入る) と順序が競合する。 */
    document.querySelectorAll('.pa-lift-line').forEach(e => e.remove());
    const u = liftLink(entry), card = document.querySelector('.white.conclusion');
    if (!u || !card) return;
    const p = document.createElement('p'); p.className = 'pa-lift-line';
    const a = document.createElement('a');
    a.href = u; a.target = '_blank'; a.rel = 'noopener';
    a.textContent = EN ? "Today's lifts (official) \u2197" : '今日のリフト運行（公式） \u2197';
    p.appendChild(a); card.appendChild(p);
  }
  let cache = null;
  function placeLinks(C, EN) {
    if (typeof document === 'undefined' || !C) return;
    const put = data => {
      const entry = linkEntry(data, C.id);
      placeLift(entry, EN);
      const slot = document.getElementById('pa-official-slot');
      if (slot) slot.innerHTML = linksHtml(entry, EN);
    };
    if (cache) { cache.then(put).catch(() => {}); return; }
    cache = fetch('/official-links.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null);
    cache.then(put).catch(() => {});
  }

  function placeDetour(entry, EN) {
    /* pa-detour-2026-12-17: 帰り道の寄り道。グルメ (山ごとに1品) とは別枠で、
       温泉のあとに静かに1つ。データが無い場は今までどおり。 */
    document.querySelectorAll('.pa-detour').forEach(e => e.remove());
    const d = entry && entry.detour, t = d && (EN ? d.en : d.ja);
    const slot = document.getElementById('onsen-slot');
    if (!t || !slot || !Array.isArray(d.links)) return;
    const links = d.links.filter(x => x && typeof x.label === 'string' &&
      typeof x.url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(x.url));
    if (!links.length || ![t.title, t.body, t.note].every(s => typeof s === 'string' && s)) return;
    const sec = document.createElement('section'); sec.className = 'pa-detour';
    const h = document.createElement('h3'); h.textContent = t.title;
    const p = document.createElement('p'); p.textContent = t.body;
    const line = document.createElement('p'); line.className = 'pa-detour-line';
    links.forEach((x, i) => {
      if (i) line.appendChild(document.createTextNode(EN ? ' / ' : '／'));
      const a = document.createElement('a');
      a.href = x.url; a.target = '_blank'; a.rel = 'noopener';
      a.textContent = x.label + ' \u2197'; line.appendChild(a);
    });
    line.appendChild(document.createTextNode((EN ? ' — ' : '　') + t.note));
    sec.append(h, p, line); slot.after(sec);
  }
  /* pa-offpiste-2026-12-17: 雪崩の危険が現実にある山だけ、結論カードの
     いちばん下に一文。カードの中なので現場の声の帯と順序が競合せず、
     リフト運行の1本はこの後ろに付く。危険度や今日の危険は断定しない。
     対象の根拠は offpiste-line-2026-12-17/REPORT.md。 */
  const OFFPISTE = new Set(["cortina", "goryu", "hakuba", "hakuba47", "iwatake", "kashimayari", "norikura", "tsugaike", "akakurakanko", "akakuraonsen", "arai", "myoko", "sekionsen", "kagura", "kawaba", "ogna", "tenjindaira", "asahidake", "furano", "kiroro", "kurodake", "niseko", "nisekomoiwa", "sapporokokusai", "charmant", "nozawa", "marunuma", "manza", "yokoteyama", "tokura", "hakkoda", "geto", "nekoma", "grandeco", "tengendai", "awasuno", "ichirino", "hakusanseymour"]);
  function placeOffpiste(C, EN) {
    document.querySelectorAll('.pa-offpiste-line').forEach(e => e.remove());
    const card = document.querySelector('.white.conclusion');
    if (!C || !OFFPISTE.has(C.id) || !card) return;
    const p = document.createElement('p');
    p.className = 'pa-offpiste-line pa-offpiste-2026-12-17';
    const text = EN
      ? 'We don’t recommend leaving the courses. If you do, the avalanche bulletin and the resort’s rules come first.'
      : 'コースの外は勧めません。入るなら雪崩情報とスキー場のルールが先です。';
    const jan = document.querySelector('.jan a[href^="https://"]');
    const word = EN ? 'avalanche bulletin' : '雪崩情報';
    const i = jan ? text.indexOf(word) : -1;
    if (i < 0) p.textContent = text;
    else {
      p.appendChild(document.createTextNode(text.slice(0, i)));
      const a = document.createElement('a');
      a.href = jan.href; a.target = '_blank'; a.rel = 'noopener'; a.textContent = word;
      p.append(a, document.createTextNode(text.slice(i + word.length)));
    }
    card.appendChild(p);
  }
  /* pa-basenote-2026-12-20: 根雪の一文。当面の措置として、全場の結論
     カードのいちばん下（コース外の一文の後ろ、リフト運行の前）に入れる。
     外すときは、この関数と placeLinksDetour 内の呼び出しと、CSS の
     .pa-basenote-line を消すだけ。 */
  /* pa-basenote-off-2026-12-28: 累計降雪100cm以上（12/1–12/27・各場の
     予報標高で計算）の場は、根雪が付いたとして一文を出さない。対象は
     下の BASENOTE_OFF の24場だけ。それ以外の場は今まで通り出す。 */
  const BASENOTE_OFF = new Set(["cortina", "kandatsu", "kurodake", "madarao", "sekionsen", "yudonosan", "asahidake", "iizuna", "tsugaike", "okutadami", "tengendai", "grandeco", "togakushi", "kashimayari", "iwappara", "maiko", "myoko", "akakuraonsen", "hakuba", "norikura", "kagura", "furano", "tomamu", "tenjindaira"]);
  function placeBaseNote(C, EN) {
    document.querySelectorAll('.pa-basenote-line').forEach(e => e.remove());
    const card = document.querySelector('.white.conclusion');
    if (!C || !card || BASENOTE_OFF.has(C.id)) return;
    const p = document.createElement('p');
    p.className = 'pa-basenote-line pa-basenote-2026-12-20';
    p.textContent = EN
      ? 'The base is still thin, and you may hit the bottom in places.'
      : '根雪はまだ薄めです。底つきもあると思います。';
    card.appendChild(p);
  }
  /* pa-summary-2026-12-22: ページ上部の要約文 (AI検索対策)。
     文そのものは scripts/build_summaries.py が予報データから生成した
     /summaries.json (予報更新ワークフローが4回/日コミット) を読むだけ。
     ここでは表示だけ。ヘッダーの .sub の直後へ小さく1〜2行。 */
  let sumCache = null;
  function placeSummary(C, EN) {
    if (typeof document === 'undefined' || !C) return;
    const put = data => {
      document.querySelectorAll('.pa-summary-line').forEach(e => e.remove());
      const t = data && data.resorts && data.resorts[C.id] &&
        (EN ? data.resorts[C.id].en : data.resorts[C.id].ja);
      if (!t) return;
      const sub = document.getElementById('sub');
      if (!sub || !sub.parentNode) return;
      const p = document.createElement('p');
      p.className = 'pa-summary-line';
      p.textContent = t;
      sub.parentNode.insertBefore(p, sub.nextSibling);
    };
    if (sumCache) { sumCache.then(put).catch(() => {}); return; }
    sumCache = fetch('/summaries.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null);
    sumCache.then(put).catch(() => {});
  }
  function placeLinksDetour(C, EN) {
    placeSummary(C, EN);
    placeOffpiste(C, EN);
    placeBaseNote(C, EN);
    placeLinks(C, EN);
    if (cache) cache.then(d => placeDetour(linkEntry(d, C.id), EN)).catch(() => {});
  }
  return { crowd, road, roadLink, dayHtml, linkEntry, verifiedLinks, linksHtml, placeLinks: placeLinksDetour, isNewYear, isLongWeekend };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.PA_EXTRAS;

/* POW ALERT — browser "riders' calls" (2026-12-16, approved sample as-is).
   The app has today's LIVE voices and voting. The browser only ever gets,
   from the server, today's count (no text, time or id), yesterday's voices
   and the all-resorts vote bar. Nothing of today's is hidden client-side;
   it is never sent here. No voting, no posting in the browser.

   RELEASE GATES — every edition is OFF below, on purpose:
   - Do not switch any edition on before the app build that actually has
     LIVE voices is publicly released (TestFlight is not enough), or the
     site would claim the app can show something it cannot.
   - tohoku / hokuriku / kansai additionally wait until the five-edition
     app AND the five-edition Worker are both public.
   Enabling is one flag per edition in this shared file; detail pages
   (194, ja+en) all load /detail-extras.js, so no page is regenerated. */
(typeof window !== 'undefined' ? window : globalThis).PA_VOICES = (() => {
  const ENABLED = { shinetsu: true, hokkaido: true, tohoku: true, hokuriku: true, kansai: true };
  const API = 'https://pow-alert-push.uchidayuta.workers.dev';
  const STORE = {
    ja: 'https://apps.apple.com/jp/app/pow-alert-the-day/id6846744815?uo=4',
    en: 'https://apps.apple.com/us/app/pow-alert-the-day/id6846744815?uo=4'
  };
  const PAGE = 10; /* up to 10 voices uncut; beyond that, 10 at a time */

  const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const int = (v, lo, hi) => (Number.isInteger(v) && v >= lo && v <= hi ? v : null);

  function editionFromPath(p) {
    const m = /\/(hokkaido|tohoku|hokuriku|kansai)\/resorts\//.exec(p || '');
    if (m) return m[1];
    return /\/resorts\//.test(p || '') ? 'shinetsu' : null;
  }
  function validDate(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s || '');
    if (!m) return null;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 &&
      d.getUTCDate() === +m[3] ? s : null;
  }
  /* Server answer, re-checked here. Anything off-shape means no section,
     never a half-trusted render. Voice text is UGC: escaped at render. */
  function normalizePublic(d, edition, slug, lang) {
    if (!d || d.ok !== true) return null;
    if (d.edition !== edition || d.slug !== slug || d.lang !== lang) return null;
    const yesterday = validDate(d.yesterday);
    const todayCount = int(d.todayCount, 0, 100000);
    if (!yesterday || todayCount == null || !Array.isArray(d.voices)) return null;
    const voices = [];
    for (const v of d.voices.slice(0, 200)) {
      if (!v || typeof v.id !== 'string' || !v.id || v.id.length > 300) continue;
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v.time || '')) continue;
      if (typeof v.text !== 'string' || !v.text.trim() || [...v.text].length > 200) continue;
      voices.push({ id: v.id, time: v.time, text: v.text });
    }
    return { yesterday, todayCount, postingOpen: d.postingOpen === true, voices };
  }
  function normalizeSummary(d) {
    const f = d && d.ok === true ? d.fiftyPlus : null;
    if (!f) return null;
    if (f.collecting === true) return { collecting: true };
    const total = int(f.total, 10, 10000000), hit = int(f.hit, 0, 10000000);
    const hitPct = int(f.hitPct, 0, 100);
    if (total == null || hit == null || hit > total || hitPct == null) return null;
    return { collecting: false, total, hit, hitPct };
  }

  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const dateLabel = (s, en) => en
    ? MONTHS[+s.slice(5, 7) - 1] + ' ' + (+s.slice(8, 10))
    : (+s.slice(5, 7)) + '/' + (+s.slice(8, 10));
  const timeLabel = t => String(+t.slice(0, 2)) + t.slice(2);

  function hookHtml(pub, edition, en) {
    if (!pub || pub.todayCount < 1) return ''; /* 0 voices: no strip at all */
    const pill = pub.postingOpen ? '<span class="pa-live-pill">LIVE</span>' : '';
    const row = en
      ? pill + '<b>From the mountain</b>'
      : pill + '<b>現場の声</b><span>今日・' + pub.todayCount + '件</span>';
    const line = en
      ? pub.todayCount + " today. See today's mountain in the app."
      : 'いまの山は、アプリで。';
    return '<a class="pa-live-hook pa-ed-' + edition + '" href="' + (en ? STORE.en : STORE.ja) + '">' +
      '<div class="tx"><div class="pa-live-row">' + row + '</div><p>' + line + '</p></div>' +
      '<img src="/icon-512.png" alt="" width="48" height="48"><span class="go">→</span></a>';
  }

  function sectionHtml(pub, sum, C, en, shown) {
    const store = en ? STORE.en : STORE.ja;
    const miss = sum.collecting ? 0 : sum.total - sum.hit;
    const result = sum.collecting
      ? '<p class="k">' + (en ? "Everyone's call (all resorts)" : 'みんなの判定（全スキー場）') + '</p>' +
        '<p class="fh">' + (en ? 'Days forecast at 50%+' : '予報50%以上だった日') + '</p>' +
        '<p class="collecting">' + (en ? 'Still collecting.<br>Shown from 10 votes.' : 'まだ集計中。<br>10票たまったら出します。') + '</p>' +
        '<p class="note">' + (en ? 'Voting is in the app.' : '投票はアプリから。') + '</p>'
      : '<p class="k">' + (en ? "Everyone's call (all resorts)" : 'みんなの判定（全スキー場）') + '</p>' +
        '<p class="fh">' + (en ? 'Days forecast at 50%+' : '予報50%以上だった日') + '</p>' +
        '<div class="hit"><span>' + (en ? 'Hit' : '当たった') + '</span><b>' + sum.hitPct + '<em>%</em></b></div>' +
        '<span class="bar"><i style="width:' + sum.hitPct + '%"></i></span>' +
        '<p class="counts">' + (en
          ? sum.hit + ' of ' + sum.total + ' votes · ' + miss + (miss === 1 ? ' miss' : ' misses')
          : sum.total + '票中' + sum.hit + '票　外れた' + miss + '票') + '</p>' +
        '<p class="note">' + (en
          ? "Not a promise of accuracy — riders' calls. Voting is in the app."
          : '精度の約束じゃなく、滑った人の判定です。投票はアプリから。') + '</p>';
    const list = pub.voices.length
      ? pub.voices.slice(0, shown).map((v, i) =>
          '<div class="v"><time>' + esc(timeLabel(v.time)) + '</time><p>' + esc(v.text) + '</p>' +
          '<button type="button" class="rep" data-v="' + i + '">' + (en ? 'Report' : '通報') + '</button></div>').join('')
      : '<p class="none">' + (en ? 'No voices yesterday.' : '昨日は、声がありませんでした。') + '</p>';
    const more = pub.voices.length > shown
      ? '<button type="button" class="pa-voices-more">' + (en ? 'Show more' : 'もっと見る') + '</button>' : '';
    const name = esc(en ? (C.nameEn || C.name || '') : (C.name || ''));
    return '<section id="paVoices"><p class="sec-k">RIDERS\' CALLS</p>' +
      '<h2 class="big">' + (en ? 'How it <b>actually skied</b>' : '滑った人の<b>判定と声</b>') + '</h2>' +
      '<p class="sec-p">' + (en ? 'When the forecast looked good, how was it really?' : '予報が良かった日、実際どうだったか。') + '</p>' +
      '<div class="white pa-voices"><div>' + result + '</div>' +
      '<div class="yday"><div class="yh"><h3>' + (en ? 'Yesterday' : '昨日の現場') + '</h3>' +
      '<span>' + name + (en ? ' · ' : '・') + dateLabel(pub.yesterday, en) + '</span></div>' +
      list + more +
      '<div class="foot"><p>' + (en ? 'No replies. No account, no location.' : '返信はありません。アカウントも、位置情報も使いません。') + '</p>' +
      '<a href="' + store + '"><img src="/icon-512.png" alt="">' + (en ? "Today's mountain →" : '今日の現場 →') + '</a></div>' +
      '</div></div></section>';
  }

  /* --- browser-local bits: only what reporting needs --------------------
     The anonymous id is minted on the first report, never before, and is
     sent in a POST body only. The public GET carries no id, so the
     server-side author block cannot apply to it; the reported voice ids
     are kept here so a reported voice stays hidden for this browser. */
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } }
  };
  let memId = null;
  function anonId() {
    let id = store.get('pa-voices-anon-id-v1') || memId;
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(id || '')) {
      id = (crypto.randomUUID && crypto.randomUUID()) ||
        [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
      store.set('pa-voices-anon-id-v1', id);
    }
    return memId = id;
  }
  function reportedIds() {
    try { const a = JSON.parse(store.get('pa-voices-reported-v1') || '[]');
      return new Set(Array.isArray(a) ? a.filter(x => typeof x === 'string') : []); }
    catch (e) { return new Set(); }
  }
  function rememberReported(id) {
    const s = reportedIds(); s.add(id);
    store.set('pa-voices-reported-v1', JSON.stringify([...s].slice(-500)));
  }

  function getJson(url) {
    const c = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = c ? setTimeout(() => c.abort(), 6000) : null;
    return fetch(url, { cache: 'no-store', signal: c && c.signal })
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
      .finally(() => { if (t) clearTimeout(t); });
  }

  let cache = null; /* one fetch per page, however often the day re-renders */
  let shown = PAGE;
  function place(C, EN) {
    if (typeof document === 'undefined' || !C || !C.id) return;
    const edition = editionFromPath(location.pathname);
    if (!edition || ENABLED[edition] !== true) return; /* gate: see header */
    const lang = EN ? 'en' : 'ja';
    if (!cache) {
      const q = '?edition=' + encodeURIComponent(edition) +
        '&slug=' + encodeURIComponent(C.id) + '&lang=' + lang;
      cache = Promise.all([
        getJson(API + '/v1/voices/public' + q).then(d => normalizePublic(d, edition, C.id, lang)),
        getJson(API + '/v1/votes/summary').then(normalizeSummary)
      ]).then(([pub, sum]) => {
        if (pub) { const r = reportedIds(); pub.voices = pub.voices.filter(v => !r.has(v.id)); }
        return { pub, sum };
      }).catch(() => ({ pub: null, sum: null }));
    }
    cache.then(({ pub, sum }) => {
      /* Failure or offline: the detail page is untouched. The hook needs
         only the voices answer; the lower card needs both, so it never
         shows a made-up empty day or a missing bar as "collecting". */
      if (!pub) return;
      const conclusion = document.querySelector('.conclusion');
      if (conclusion && !document.querySelector('.pa-live-hook')) {
        const h = hookHtml(pub, edition, EN);
        if (h) conclusion.insertAdjacentHTML('afterend', h);
      }
      const slot = document.getElementById('pa-official-slot');
      if (!sum || !slot || document.getElementById('paVoices')) return;
      slot.insertAdjacentHTML('beforebegin', sectionHtml(pub, sum, C, EN, shown));
      bind(pub, sum, C, EN);
    }).catch(() => {});
  }
  function bind(pub, sum, C, EN) {
    const sec = document.getElementById('paVoices');
    if (!sec) return;
    const redraw = () => {
      sec.outerHTML = sectionHtml(pub, sum, C, EN, shown);
      bind(pub, sum, C, EN);
    };
    const more = sec.querySelector('.pa-voices-more');
    if (more) more.onclick = () => { shown += PAGE; redraw(); };
    sec.querySelectorAll('.rep').forEach(b => {
      b.onclick = () => {
        const v = pub.voices[+b.dataset.v];
        if (!v || b.disabled) return;
        const ask = EN ? 'Report this voice?\nIt will no longer be shown to you.'
          : 'この声を通報しますか？\nあなたには表示されなくなります。';
        if (!confirm(ask)) return;
        b.disabled = true;
        fetch(API + '/v1/voices/report', {
          method: 'POST', headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ deviceId: anonId(), id: v.id })
        }).then(r => (r.ok ? r.json() : null)).then(d => {
          if (!d || d.ok !== true) throw new Error('report');
          rememberReported(v.id);
          pub.voices = pub.voices.filter(x => x.id !== v.id);
          redraw();
        }).catch(() => {
          b.disabled = false;
          alert(EN ? 'Could not report it. Please try again in a little while.'
            : '通報できませんでした。少し待ってからもう一度お願いします。');
        });
      };
    });
  }

  /* Every detail page already calls PA_EXTRAS.placeLinks(C, EN) on each
     render; ride that call instead of touching 194 pages. */
  const X = globalThis.PA_EXTRAS;
  if (X && typeof X.placeLinks === 'function' && !X.__paVoices) {
    const orig = X.placeLinks;
    X.placeLinks = (C, EN) => { orig(C, EN); try { place(C, EN); } catch (e) { /* never break the page */ } };
    X.__paVoices = true;
  }
  return { ENABLED, esc, editionFromPath, normalizePublic, normalizeSummary, hookHtml, sectionHtml, place };
})();

/* pa-pct-color-2026-12-29: ヒーロー（この山の本命の日）と「選んだ日」の
   大きなパウダー確率の数字に、アプリと同じ段階色を付ける。サイト詳細
   ページの埋め込み描画は色を持たず黒のままだったため、PA_VOICES と
   同じく PA_EXTRAS.placeLinks（全詳細ページが描画のたびに呼ぶ）に
   相乗りして、描画のたびに付け直す。段階と色はアプリ logic.js の
   lvl / LVINK と同一で、サイト凡例バーの5色・目盛りとも一致する。
   数字の読み取りは表示テキストから。対象は .odds b と .pct のみで、
   「明日」の行など他の数字はアプリでも無色なので触らない。 */
(typeof window !== 'undefined' ? window : globalThis).PA_PCTCOLOR = (() => {
  const LVINK = ['#8A8A8A', '#1E8FD6', '#1E7A46', '#C98A00', '#E5433A'];
  const lvl = p => p >= 70 ? 4 : p >= 50 ? 3 : p >= 30 ? 2 : p >= 10 ? 1 : 0;
  const pctOf = el => {
    if (!el) return null;
    const m = /(\d+)\s*%/.exec(el.textContent || '');
    return m ? +m[1] : null;
  };
  function place() {
    if (typeof document === 'undefined') return;
    const odds = document.querySelector('.odds b');
    const p1 = pctOf(odds);
    if (odds && p1 != null) odds.style.color = LVINK[lvl(p1)];
    const pct = document.querySelector('.pct');
    const p2 = pctOf(pct);
    if (pct && p2 != null) pct.style.color = LVINK[lvl(p2)];
  }
  /* Every detail page already calls PA_EXTRAS.placeLinks(C, EN) on each
     render; ride that call instead of touching every page. */
  const X = globalThis.PA_EXTRAS;
  if (X && typeof X.placeLinks === 'function' && !X.__paPctColor) {
    const orig = X.placeLinks;
    X.placeLinks = (C, EN) => { orig(C, EN); try { place(); } catch (e) { /* never break the page */ } };
    X.__paPctColor = true;
  }
  return { LVINK, lvl, place };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.PA_PCTCOLOR;

/* pa-reset-2026-12-30: リセットパウダー。本命の日に、日中も降り続けて
   午後の斜面が新しい雪でリセットされそうな時だけ、本命カードの
   データ行（新雪・朝の風）の直下へ赤ラベルで「リセットパウダー
   HH:00」を出す。HH は、その日の 9:00 からの時間別降雪の累積が
   10cm に届く時刻。朝のパウダー確率とは別の話なので、確率・THE DAY・
   プレミアムの判定には一切触らない。届かない日、データが取れない
   日は何も出さない（出さないことが通常の姿）。
   風のガード（2026-12-30 追加、本人の指摘「万座は視界が悪くなって
   リフトがよく止まる」から）: 9:00 から到達時刻までの風が全部
   10m/s 未満の時だけ出す。強風でリフトが止まりそうな日に、午後の
   リセットを予告しても意味がないため。風のデータが欠けていても
   出さない。
   時刻は Open-Meteo の時間別降雪（その山の評価標高、Asia/Tokyo）を
   ブラウザから直接読んで計算する。予報データのファイル名は版ごとに
   違う（信越・北海道は data-site.json、他は data.json）ので、版は
   PA_VOICES と同じくパスから判定する。本命の日そのものは推測せず、
   ページが描いた .best の data-jump（予報データの日インデックス）を
   そのまま使う。 */
(typeof window !== 'undefined' ? window : globalThis).PA_RESET = (() => {
  const DATA_URL = {
    shinetsu: '/data-site.json',
    hokkaido: '/hokkaido/data-site.json',
    tohoku: '/tohoku/data.json',
    hokuriku: '/hokuriku/data.json',
    kansai: '/kansai/data.json'
  };
  const pad = n => String(n).padStart(2, '0');
  const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
  function editionFromPath(p) {
    const m = /\/(hokkaido|tohoku|hokuriku|kansai)\/resorts\//.exec(p || '');
    if (m) return m[1];
    return /\/resorts\//.test(p || '') ? 'shinetsu' : null;
  }
  /* 9:00 から 16:00 までの時間別降雪を順に積み、累積 10cm に届いた
     最初の時刻（時）を返す。届かない、または途中の時間が欠けていたら
     null（= ラベルなし）。
     風のガード: 到達が決まったら、9:00 から到達時刻までの風
     （wind_speed_10m、km/h）を全部見る。1つでも 10m/s（= 36km/h）
     以上、または欠けていたら null。到達より後の時間の風は見ない。 */
  function resetHour(times, snows, winds, date) {
    if (!Array.isArray(times) || !Array.isArray(snows)) return null;
    const at = {}, wat = {};
    times.forEach((t, i) => { at[t] = snows[i]; if (Array.isArray(winds)) wat[t] = winds[i]; });
    let cum = 0;
    for (let h = 9; h <= 16; h++) {
      const v = at[date + 'T' + pad(h) + ':00'];
      if (typeof v !== 'number' || !isFinite(v)) return null;
      cum += v;
      if (cum >= 10) {
        for (let w = 9; w <= h; w++) {
          const wv = wat[date + 'T' + pad(w) + ':00'];
          if (typeof wv !== 'number' || !isFinite(wv)) return null;
          if (wv / 3.6 >= 10) return null;
        }
        return h;
      }
    }
    return null;
  }
  function getJson(url) {
    const c = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = c ? setTimeout(() => c.abort(), 8000) : null;
    return fetch(url, { cache: 'no-store', signal: c && c.signal })
      .then(r => (r.ok ? r.json() : null)).catch(() => null)
      .finally(() => { if (t) clearTimeout(t); });
  }
  const dataCache = {};  /* edition -> Promise<data|null> */
  const hourCache = {};  /* slug|date -> Promise<hour|null> */
  function place(C, EN) {
    if (typeof document === 'undefined' || !C || !C.id) return;
    const edition = editionFromPath(location.pathname);
    if (!edition) return;
    const best = document.querySelector('.white.conclusion .best');
    const meta = document.querySelector('.white.conclusion .best .bestcopy p');
    if (!best || !meta) { document.querySelectorAll('.pa-reset-label').forEach(e => e.remove()); return; }
    const bestI = parseInt(best.getAttribute('data-jump'), 10);
    if (!isFinite(bestI) || bestI < 0) return;
    if (!dataCache[edition]) dataCache[edition] = getJson(DATA_URL[edition]);
    dataCache[edition].then(data => {
      const R = data && data.resorts && data.resorts[C.id];
      const day = R && Array.isArray(R.days) ? R.days[bestI] : null;
      if (!day || !day.d || typeof R.lat !== 'number' || typeof R.lon !== 'number') return;
      const key = C.id + '|' + day.d;
      if (!hourCache[key]) {
        const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + R.lat +
          '&longitude=' + R.lon + '&elevation=' + Math.round(num(R.alt) != null ? R.alt : (num(C.alt) || 0)) +
          '&hourly=snowfall,wind_speed_10m&timezone=Asia%2FTokyo&start_date=' + day.d + '&end_date=' + day.d;
        hourCache[key] = getJson(url)
          .then(j => (j && j.hourly ? resetHour(j.hourly.time, j.hourly.snowfall, j.hourly.wind_speed_10m, day.d) : null));
      }
      hourCache[key].then(h => {
        if (h == null) return;
        /* 非同期の間に描画が差し替わっていたら、今の本命にだけ付ける。
           ズレていたら次回の place で付け直す。 */
        const b2 = document.querySelector('.white.conclusion .best');
        const m2 = document.querySelector('.white.conclusion .best .bestcopy p');
        if (!b2 || !m2 || parseInt(b2.getAttribute('data-jump'), 10) !== bestI) return;
        document.querySelectorAll('.pa-reset-label').forEach(e => e.remove());
        const s = document.createElement('span');
        s.className = 'pa-reset-label';
        s.style.cssText = 'display:inline-block;white-space:nowrap;background:#E5433A;color:#fff;' +
          'font-size:11.5px;font-weight:700;letter-spacing:.06em;padding:4px 12px 5px;' +
          'border-radius:999px;vertical-align:middle;margin-top:8px';
        s.textContent = (EN ? 'Reset powder ' : 'リセットパウダー ') + h + ':00';
        m2.after(s);
      }).catch(() => {});
    }).catch(() => {});
  }
  /* Every detail page already calls PA_EXTRAS.placeLinks(C, EN) on each
     render; ride that call instead of touching every page. */
  const X = globalThis.PA_EXTRAS;
  if (X && typeof X.placeLinks === 'function' && !X.__paReset) {
    const orig = X.placeLinks;
    X.placeLinks = (C, EN) => { orig(C, EN); try { place(C, EN); } catch (e) { /* never break the page */ } };
    X.__paReset = true;
  }
  return { DATA_URL, editionFromPath, resetHour, place };
})();
