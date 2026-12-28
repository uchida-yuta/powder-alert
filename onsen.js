/* POW ALERT — 滑ったあとの温泉 / Onsen after the powder (all 100 resorts: Shinetsu 47 + Hokkaido 18 + Tohoku 15 + Hokuriku & Hida 8 + Kansai 12).
   Each resort page bakes in the Japanese card statically (SEO, and it stays
   up even if the forecast fetch fails) plus a display-only JSON block
   (#onsen-data, internal evidence stripped at build time). This file then
   re-renders that one section with the live JST status pill, the clock,
   and English when PA_LANG is en. No fetch, no density/QA rows.
   QA: ?onsenTime=2026-12-15T17:30 forces the JST clock.

   Status engine fields (top level, or inside each season):
   sessions / sessionsWeekend / sessionsHoliday  [[open, close, lastEntry|null], ...]
     close may pass midnight ("24:00", "25:00", "26:00"); [] = out of season
   weekendIncludesHoliday  土日祝: holidays use weekend sessions
   closedWeekly [0=Sun..6=Sat]
   closedNth {months?, nth, day} or a list of those (months omitted = monthly)
   closedDates ["12-31", ...]
   holidayOpen  a scheduled closing day that is a national holiday opens
   closedAfterHoliday  ...and the closing day moves to the next day
     (only when the scheduled closing day itself was the holiday)
   closedHolidayAmbiguous  official wording is ambiguous / "may open" on a
     holiday closing day: never assert, fall back to the check labels
   seasons [{from:"12-15", to:"03-31", ...fields...}]
   certainty "fixed" | "check" (不定休 / 告知制 / 定休日記載なし etc.:
     the pill avoids asserting "open"; the display text is the truth)

   National holidays: 2026 and 2027 from the Cabinet Office official list
   https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html (checked 2026-12-13).
   2028 is NOT published there yet (due Feb 2027); the Jan–Apr 2028 entries
   below are PROVISIONAL, computed from the Holiday Act for the 2027-28
   season (3/20 spring equinox provisional too). Replace with the official
   list in Feb 2027. */
(typeof window !== 'undefined' ? window : globalThis).PAOnsen = (() => {
  const HOLIDAYS = new Set((
    '2026-01-01 2026-01-12 2026-02-11 2026-02-23 2026-03-20 2026-04-29 ' +
    '2026-05-03 2026-05-04 2026-05-05 2026-05-06 2026-07-20 2026-08-11 ' +
    '2026-09-21 2026-09-22 2026-09-23 2026-10-12 2026-11-03 2026-11-23 ' +
    '2027-01-01 2027-01-11 2027-02-11 2027-02-23 2027-03-21 2027-03-22 ' +
    '2027-04-29 2027-05-03 2027-05-04 2027-05-05 2027-07-19 2027-08-11 ' +
    '2027-09-20 2027-09-23 2027-10-11 2027-11-03 2027-11-23 ' +
    /* 2028 provisional — see header comment */
    '2028-01-01 2028-01-10 2028-02-11 2028-02-23 2028-03-20 2028-04-29 ' +
    '2028-05-03 2028-05-04 2028-05-05').split(' '));
  const pad = n => String(n).padStart(2, '0');
  const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const isHoliday = d => HOLIDAYS.has(ymd(d));
  const mins = s => { const [h, m] = s.split(':').map(Number); return h * 60 + m; };
  function nowJST() {
    const q = typeof location !== 'undefined'
      ? new URLSearchParams(location.search).get('onsenTime') : null;
    if (q) { const d = new Date(q); if (!isNaN(d)) return d; }
    return new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Tokyo' }));
  }
  function seasonOf(sch, d) {
    if (!sch.seasons) return sch;
    const md = (d.getMonth() + 1) * 100 + d.getDate();
    const n = s => { const [m, x] = s.split('-').map(Number); return m * 100 + x; };
    return sch.seasons.find(s => n(s.from) <= n(s.to)
      ? md >= n(s.from) && md <= n(s.to)
      : md >= n(s.from) || md <= n(s.to)) || sch.seasons[0];
  }
  const field = (b, sch, k) => b[k] !== undefined ? b[k] : sch[k];
  /* A weekly / nth-weekday closing rule lands on d (before holiday rules). */
  function scheduledClosed(sch, d) {
    const b = seasonOf(sch, d), day = d.getDay();
    if ((field(b, sch, 'closedWeekly') || []).includes(day)) return true;
    const nth = field(b, sch, 'closedNth');
    return (Array.isArray(nth) ? nth : nth ? [nth] : []).some(x =>
      (!x.months || x.months.includes(d.getMonth() + 1)) &&
      day === x.day && Math.ceil(d.getDate() / 7) === x.nth);
  }
  /* -> 'closed' | 'ambiguous' | null for calendar date d */
  function closedState(sch, d) {
    const b = seasonOf(sch, d);
    if ((field(b, sch, 'closedDates') || []).includes(ymd(d).slice(5))) return 'closed';
    if (scheduledClosed(sch, d)) {
      if (!isHoliday(d)) return 'closed';
      if (field(b, sch, 'holidayOpen')) return null;
      if (field(b, sch, 'closedHolidayAmbiguous')) return 'ambiguous';
      return 'closed';
    }
    if (field(b, sch, 'closedAfterHoliday')) {
      const y = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
      if (isHoliday(y) && scheduledClosed(sch, y) &&
          field(seasonOf(sch, y), sch, 'holidayOpen')) return 'closed';
    }
    return null;
  }
  function sessionsOf(sch, d) {
    const b = seasonOf(sch, d), day = d.getDay(), hol = isHoliday(d);
    if (hol && field(b, sch, 'sessionsHoliday')) return field(b, sch, 'sessionsHoliday');
    if ((day === 0 || day === 6 || (hol && field(b, sch, 'weekendIncludesHoliday'))) &&
        field(b, sch, 'sessionsWeekend')) return field(b, sch, 'sessionsWeekend');
    return b.sessions || sch.sessions || [];
  }
  function inSessions(sessions, t, check) {
    let upcoming = false;
    for (const [o, c, last] of sessions) {
      const open = mins(o), close = mins(c), limit = last ? mins(last) : close;
      if (t < open) upcoming = true;
      if (t >= open && t < limit) return { kind: limit - t <= 60 ? 'soon' : 'open', check, noLast: !last };
      if (last && t >= limit && t < close) return { kind: 'ended', check };
    }
    return { kind: upcoming ? 'before' : 'ended', check };
  }
  /* Returns {kind: open|soon|before|ended|closed|season, check:boolean} */
  function status(sch, d) {
    let check = sch.certainty === 'check';
    const t = d.getHours() * 60 + d.getMinutes();
    /* After midnight: yesterday's 25:00 / 26:00 session may still be running. */
    const y = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1);
    if (closedState(sch, y) !== 'closed') {
      const late = sessionsOf(sch, y).filter(s => mins(s[1]) > 1440);
      if (late.length && t + 1440 < Math.max(...late.map(s => mins(s[1]))))
        return inSessions(late, t + 1440, check || closedState(sch, y) === 'ambiguous');
    }
    const cs = closedState(sch, d);
    if (cs === 'closed') return { kind: 'closed', check };
    if (cs === 'ambiguous') check = true;
    const sessions = sessionsOf(sch, d);
    if (!sessions.length) return { kind: 'season', check };
    return inSessions(sessions, t, check);
  }
  const LABEL = {
    ja: { fixed: { open: '営業中', soon: 'まもなく受付終了', before: '受付前', ended: '本日の受付終了', closed: '本日定休', season: '営業期間外' },
          check: { open: '時間内・休みは公式で確認', soon: 'まもなく終了・要確認', before: '受付前・要確認', ended: '本日の受付終了', closed: '本日定休', season: '営業期間外・公式で確認' } },
    en: { fixed: { open: 'Open now', soon: 'Last entry soon', before: 'Not yet open', ended: 'Done for today', closed: 'Closed today', season: 'Out of season' },
          check: { open: 'Within hours — check official', soon: 'Closing soon — check', before: 'Not yet open — check', ended: 'Done for today', closed: 'Closed today', season: 'Out of season — check official' } }
  };
  const esc = s => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function sectionHtml(data, EN) {
    if (!data || !data.items || !data.items.length) return '';
    const L = EN ? 'en' : 'ja', d = nowJST();
    const clock = pad(d.getHours()) + ':' + pad(d.getMinutes());
    const rows = data.items.slice(0, 4).map(o => {
      const st = status(o.schedule, d);
      let label = LABEL[L][st.check ? 'check' : 'fixed'][st.kind];
      if (st.kind === 'soon' && st.noLast && !st.check) label = EN ? 'Closing soon' : 'まもなく終了';
      /* Minutes digit only in the odds font (Geologica 900), larger. */
      /* driveMin null = route minutes not confirmed yet: show no
         minutes at all rather than an invented figure. */
      const drive = o.driveText ? esc(o.driveText[L])
        : o.driveMin == null ? ''
        : EN ? (o.returnRoute ? 'On the way home · ' : '') + `~<b class="on-min">${o.driveMin}</b> min by car`
             : (o.returnRoute ? '帰り道・' : '') + `車で約<b class="on-min">${o.driveMin}</b>分`;
      const meta = [o.closed[L], o.outdoor && o.outdoor[L], ...((o.conditions && o.conditions[L]) || [])]
        .filter(Boolean).map(esc).join(EN ? ' · ' : '・<wbr>');
      const map = 'https://www.google.com/maps/search/?api=1&query=' +
        encodeURIComponent(o.mapQuery) + '&hl=' + (EN ? 'en' : 'ja');
      return `<article class="on-row">
        <div class="on-main">
          <div class="on-top"><span class="on-drive">${drive}</span><span class="on-status on-${st.kind}${st.check ? ' on-check' : ''}">${label}</span></div>
          <h3>${esc(o.name[L])}${o.powAlertPick ? ` <span class="on-pick">${EN ? 'POW ALERT pick' : 'パウアラおすすめ'}</span>` : ''}</h3>
          <p class="on-blurb">${esc(o.blurb[L])}</p>
        </div>
        <div class="on-detail">
          <div class="on-hours"><span>${EN ? 'Day' : '日帰り'}</span><div>${o.hours[L].map(h => `<b>${esc(h).replace(/（/g, '<wbr>（').replace(/／/g, '／<wbr>')}</b>`).join('')}</div></div>
          <p class="on-meta">${meta}</p>
        </div>
        <div class="on-links">${o.official ? `<a href="${esc(o.official)}" target="_blank" rel="noopener">${EN ? 'Official' : '公式'} →</a>` : ''}<a href="${map}" target="_blank" rel="noopener">${EN ? 'Google Maps' : 'Googleマップ'} →</a></div>
      </article>`;
    }).join('');
    return `<p class="sec-k">AFTER THE POWDER</p>
      <h2 class="big">${EN ? 'Onsen <b>after the powder</b>' : '滑ったあとの<b>温泉</b>'}</h2>
      <p class="sec-p">${data.lead && data.lead[L]
        ? esc(data.lead[L]).replace('{clock}', clock)
        : EN ? `After-ski day bathing, as of ${clock} JST. Checked Dec 2026 — confirm officially.`
        : `夕方から入れる日帰り温泉だけ。今日 ${clock} 時点、<span style="white-space:nowrap">2026年12月確認</span>。出発前に公式で確認を。`}</p>
      <div class="on-list">${rows}</div>${data.note && data.note[L]
        ? `\n      <p class="on-note">${esc(data.note[L])}</p>` : ''}`;
  }
  function init() {
    const sec = document.getElementById('onsen'), tag = document.getElementById('onsen-data');
    if (!sec || !tag) return;
    try {
      const html = sectionHtml(JSON.parse(tag.textContent),
        typeof PA_LANG !== 'undefined' && PA_LANG === 'en');
      if (html) sec.innerHTML = html;
    } catch (e) { /* static Japanese card stays as baked */ }
  }
  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
  return { status, sectionHtml, isHoliday, HOLIDAYS };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.PAOnsen;
