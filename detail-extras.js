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
    const links = verifiedLinks(entry);
    if (!links.length) return '';
    const t = EN ? T.en : T.ja;
    return `<section class="pa-official"><h3>${t.official}</h3><div class="pa-official-btns">` +
      links.map(([k, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener">${t.btn[k]}</a>`).join('') +
      `</div></section>`;
  }
  let cache = null;
  function placeLinks(C, EN) {
    if (typeof document === 'undefined' || !C) return;
    const put = data => {
      const slot = document.getElementById('pa-official-slot');
      if (slot) slot.innerHTML = linksHtml(linkEntry(data, C.id), EN);
    };
    if (cache) { cache.then(put).catch(() => {}); return; }
    cache = fetch('/official-links.json', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : null)).catch(() => null);
    cache.then(put).catch(() => {});
  }

  return { crowd, road, roadLink, dayHtml, linkEntry, verifiedLinks, linksHtml, placeLinks, isNewYear, isLongWeekend };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.PA_EXTRAS;
