/* SNOWレーダー
   - 降雪レーダー: 気象庁タイル（降水ナウキャスト hrpns / 解析積雪深 snowd）を
     Leaflet + 地理院タイル上に重ね、過去＋予報フレームをアニメーションする。
   - 降った量: Open-Meteo の時間別降雪量（モデル解析値）をエリア別に集計し、
     大きなピル型バッジで表示する。気象庁の積雪系タイルは画像のため数値集計には使えない。
   データ取得はすべてブラウザ実行時 fetch。 */
(function () {
  'use strict';

  function paEvent(name, params) {
    try {
      if (typeof window !== 'undefined' && typeof window.paEvent === 'function') { window.paEvent(name, params); return; }
      if (typeof window !== 'undefined') {
        window.dataLayer = window.dataLayer || [];
        var o = { event: name };
        if (params) { for (var k in params) { o[k] = params[k]; } }
        window.dataLayer.push(o);
      }
    } catch (e) {}
  }
  function periodLabel() {
    return S.period === 24 ? '24h' : S.period === 72 ? '3d' : '7d';
  }

  var JMA = 'https://www.jma.go.jp/bosai/jmatile/data';
  var GSI_URL = 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png';

  var GROUPS = [
    { name: '湯沢', members: ['かぐら', '苗場', 'GALA湯沢', '岩原', '石打丸山', '舞子', '神立', '湯沢高原'] },
    { name: '妙高', members: ['赤倉観光', '赤倉温泉', '池の平温泉', 'アライ', '妙高杉ノ原'] },
    { name: '志賀高原', members: ['志賀高原'] },
    { name: '野沢', members: ['野沢温泉'] },
    { name: '白馬', members: ['白馬八方尾根'] },
    { name: '群馬北部', members: ['丸沼高原', 'たんばら', '宝台樹', '川場'] },
    { name: '軽井沢', members: ['軽井沢プリンス'] }
  ];

  var LEGENDS = {
    rain: { title: '雨雲（mm/h）', items: [[1, '#B8E2FC'], [5, '#4FA3F7'], [10, '#39B54A'], [20, '#FFD21F'], [30, '#FF8A00'], [50, '#F03A2E'], [80, '#B03AC8']] },
    snow: { title: '積雪深（cm）', items: [[1, '#D6F0FF'], [5, '#8FD0F5'], [10, '#3FA7F5'], [20, '#2ECC71'], [30, '#F5D90A'], [50, '#FF8A00'], [100, '#F03A2E'], [150, '#B03AC8']] },
    amount: { title: '降った量（cm）', items: [['〜5', '#4FC3F7'], ['5〜', '#1E88E5'], ['15〜', '#8E24AA'], ['30〜', '#D81B60'], ['50〜', '#E53935']] }
  };

  function badgeColor(v) {
    if (v >= 50) return '#E53935';
    if (v >= 30) return '#D81B60';
    if (v >= 15) return '#8E24AA';
    if (v >= 5) return '#1E88E5';
    return '#4FC3F7';
  }
  function fmtVal(v) {
    if (!isFinite(v)) return '–';
    if (v >= 10) return String(Math.round(v));
    return (Math.round(v * 10) / 10).toFixed(1);
  }
  function avg(nums) {
    if (!nums.length) return NaN;
    var s = 0; for (var i = 0; i < nums.length; i++) s += nums[i];
    return s / nums.length;
  }
  /* resorts: [{name,lat,lon}], valuesByName: {name: number}
     → [{name, value(平均), lat, lon(重心), count}] */
  function groupStats(resorts, valuesByName) {
    var byName = {};
    resorts.forEach(function (r) { byName[r.name] = r; });
    return GROUPS.map(function (g) {
      var pts = [], vals = [];
      g.members.forEach(function (m) {
        var r = byName[m];
        if (!r) return;
        pts.push(r);
        if (typeof valuesByName[m] === 'number' && isFinite(valuesByName[m])) vals.push(valuesByName[m]);
      });
      if (!pts.length) return null;
      return {
        name: g.name,
        value: avg(vals),
        lat: avg(pts.map(function (p) { return p.lat; })),
        lon: avg(pts.map(function (p) { return p.lon; })),
        count: pts.length
      };
    }).filter(Boolean);
  }
  /* Open-Meteo hourly（unixtime 秒）から直近 hours 時間の降雪合計 */
  function sumWindow(times, values, nowSec, hours) {
    var from = nowSec - hours * 3600, s = 0;
    for (var i = 0; i < times.length; i++) {
      if (times[i] > from && times[i] <= nowSec && typeof values[i] === 'number') s += values[i];
    }
    return s;
  }
  function fmtTime(vt) { /* 'YYYYMMDDHHMMSS' → 'M/D HH:MM' */
    return (+vt.slice(4, 6)) + '/' + (+vt.slice(6, 8)) + ' ' + vt.slice(8, 10) + ':' + vt.slice(10, 12);
  }

  var S = {
    map: null, overlay: null, pins: [], badges: [],
    resorts: [], mode: 'radar', layer: 'rain',
    frames: [], idx: 0, playing: false, timer: null, speed: 1,
    om: null, omLoading: false, period: 24
  };

  function $(id) { return document.getElementById(id); }
  function fetchJson(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    });
  }
  function setNote(t) { var n = $('prNote'); if (n) n.textContent = t; }

  /* ---------- フレーム構築 ---------- */
  function rainFrames() {
    return Promise.all([
      fetchJson(JMA + '/nowc/targetTimes_N1.json'),
      fetchJson(JMA + '/nowc/targetTimes_N2.json').catch(function () { return []; })
    ]).then(function (res) {
      var past = res[0].slice(0, 19).reverse().map(function (e) {
        return { bt: e.basetime, vt: e.validtime, kind: '実況', fcst: false };
      });
      var lastPastVt = past.length ? past[past.length - 1].vt : null;
      var fcst = res[1].slice().reverse()
        .filter(function (e) { return e.validtime !== lastPastVt; })
        .map(function (e) { return { bt: e.basetime, vt: e.validtime, kind: '予報', fcst: true }; });
      return { frames: past.concat(fcst), nowIdx: Math.max(0, past.length - 1) };
    });
  }
  function snowFrames() {
    return fetchJson(JMA + '/snow/targetTimes.json').then(function (list) {
      var basetimes = [];
      list.forEach(function (e) { if (basetimes.indexOf(e.basetime) < 0) basetimes.push(e.basetime); });
      basetimes.sort();
      var latestBt = basetimes[basetimes.length - 1];
      var past = list
        .filter(function (e) { return e.basetime === e.validtime && e.basetime < latestBt; })
        .sort(function (a, b) { return a.basetime < b.basetime ? -1 : 1; })
        .slice(-11)
        .map(function (e) { return { bt: e.basetime, vt: e.validtime, kind: '解析', fcst: false }; });
      var cur = list
        .filter(function (e) { return e.basetime === latestBt; })
        .sort(function (a, b) { return a.validtime < b.validtime ? -1 : 1; })
        .map(function (e) {
          return { bt: e.basetime, vt: e.validtime, kind: e.validtime > latestBt ? '予報' : '解析', fcst: e.validtime > latestBt };
        });
      return { frames: past.concat(cur), nowIdx: past.length };
    });
  }
  function tileTemplate(f) {
    if (S.layer === 'rain') return JMA + '/nowc/' + f.bt + '/none/' + f.vt + '/surf/hrpns/{z}/{x}/{y}.png';
    return JMA + '/snow/' + f.bt + '/none/' + f.vt + '/surf/snowd/{z}/{x}/{y}.png';
  }

  /* ---------- レーダー制御 ---------- */
  function setFrame(i) {
    if (!S.frames.length) return;
    S.idx = (i + S.frames.length) % S.frames.length;
    var f = S.frames[S.idx];
    if (S.overlay) S.overlay.setUrl(tileTemplate(f));
    var slider = $('prSlider');
    if (slider) slider.value = S.idx;
    var t = $('prTime');
    if (t) t.innerHTML = fmtTime(f.vt) + '<span class="pr-kind' + (f.fcst ? ' fcst' : '') + '">' + f.kind + '</span>';
  }
  function stopPlay() {
    S.playing = false;
    if (S.timer) { clearInterval(S.timer); S.timer = null; }
    var b = $('prPlay'); if (b) b.textContent = '▶';
  }
  function startPlay() {
    if (!S.frames.length) return;
    S.playing = true;
    paEvent('radar_play', { layer: S.layer });
    var b = $('prPlay'); if (b) b.textContent = '❚❚';
    if (S.timer) clearInterval(S.timer);
    S.timer = setInterval(function () { setFrame(S.idx + 1); }, Math.round(700 / S.speed));
  }
  function renderLegend(key) {
    var lg = $('prLegend'); if (!lg) return;
    var L = LEGENDS[key];
    lg.innerHTML = '<span class="pr-legend-title">' + L.title + '</span>' + L.items.map(function (it) {
      return '<span class="pr-chip"><span class="pr-dot" style="background:' + it[1] + '"></span>' + it[0] + '〜</span>';
    }).join('');
    if (key === 'amount') {
      lg.innerHTML = '<span class="pr-legend-title">' + L.title + '</span>' + L.items.map(function (it) {
        return '<span class="pr-chip"><span class="pr-dot" style="background:' + it[1] + '"></span>' + it[0] + '</span>';
      }).join('');
    }
  }
  function loadLayer(layer) {
    S.layer = layer;
    stopPlay();
    $('prLayerRain').classList.toggle('is-active', layer === 'rain');
    $('prLayerSnow').classList.toggle('is-active', layer === 'snow');
    renderLegend(layer);
    $('prTime').textContent = '読み込み中…';
    var build = layer === 'rain' ? rainFrames : snowFrames;
    build().then(function (res) {
      if (S.mode !== 'radar' || S.layer !== layer) return;
      S.frames = res.frames;
      var slider = $('prSlider');
      slider.max = Math.max(0, S.frames.length - 1);
      if (!S.overlay) {
        S.overlay = window.L.tileLayer('', { opacity: 0.8, maxNativeZoom: 10, zIndex: 10 }).addTo(S.map);
      }
      setFrame(res.nowIdx);
      setNote(layer === 'rain'
        ? 'レーダー: 気象庁 降水ナウキャスト（過去約1時間半の実況＋1時間先までの予報）'
        : 'レーダー: 気象庁 解析積雪深・降雪短時間予報（1時間ごと）');
    }).catch(function () {
      $('prTime').textContent = '読み込めませんでした';
      setNote('レーダーデータの取得に失敗しました。通信環境を確認してもう一度お試しください。');
    });
  }

  /* ---------- 降った量 ---------- */
  function loadOpenMeteo() {
    if (S.om || S.omLoading) return;
    S.omLoading = true;
    setNote('降った量データを取得中…（Open-Meteo）');
    var lats = S.resorts.map(function (r) { return r.lat; }).join(',');
    var lons = S.resorts.map(function (r) { return r.lon; }).join(',');
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lats + '&longitude=' + lons +
      '&hourly=snowfall&past_days=7&forecast_days=1&timezone=Asia%2FTokyo&timeformat=unixtime';
    fetchJson(url).then(function (resp) {
      var arr = Array.isArray(resp) ? resp : [resp];
      S.om = {};
      arr.forEach(function (loc, i) {
        var r = S.resorts[i];
        if (r && loc.hourly) S.om[r.name] = { times: loc.hourly.time, values: loc.hourly.snowfall };
      });
      S.omLoading = false;
      if (S.mode === 'amount') renderBadges();
    }).catch(function () {
      S.omLoading = false;
      setNote('降った量データの取得に失敗しました。通信環境を確認してもう一度お試しください。');
    });
  }
  function renderBadges() {
    S.badges.forEach(function (m) { S.map.removeLayer(m); });
    S.badges = [];
    if (!S.om) { loadOpenMeteo(); return; }
    var nowSec = Math.floor(Date.now() / 1000);
    var sums = {};
    S.resorts.forEach(function (r) {
      var d = S.om[r.name];
      if (d) sums[r.name] = sumWindow(d.times, d.values, nowSec, S.period);
    });
    groupStats(S.resorts, sums).forEach(function (g) {
      var v = g.value, c = badgeColor(v);
      var html = '<div class="pr-badge" style="background:' + c + '">' +
        '<div class="pr-badge-num">' + fmtVal(v) + '<span>cm</span></div>' +
        '<div class="pr-badge-name">' + g.name + '</div></div>';
      var icon = window.L.divIcon({ className: 'pr-badge-wrap', html: html, iconSize: [96, 56], iconAnchor: [48, 28] });
      var m = window.L.marker([g.lat, g.lon], { icon: icon }).addTo(S.map);
      m.bindPopup('<span class="pr-pin-popup">' + g.name + 'エリア<small>過去' +
        (S.period === 24 ? '24時間' : S.period === 72 ? '3日間' : '7日間') +
        'の降雪量 ' + fmtVal(v) + 'cm（' + g.count + '地点の平均）</small></span>');
      S.badges.push(m);
    });
    renderLegend('amount');
    setNote('降った量: Open-Meteo（モデル解析値）。過去' +
      (S.period === 24 ? '24時間' : S.period === 72 ? '3日間' : '7日間') +
      'の降雪量を、エリア内のスキー場地点で平均した値です。');
  }

  /* ---------- モード切替 ---------- */
  function setMode(mode) {
    S.mode = mode;
    $('prModeRadar').classList.toggle('is-active', mode === 'radar');
    $('prModeAmount').classList.toggle('is-active', mode === 'amount');
    $('prLayers').hidden = mode !== 'radar';
    $('prControls').hidden = mode !== 'radar';
    $('prPeriods').hidden = mode !== 'amount';
    if (mode === 'radar') {
      S.badges.forEach(function (m) { S.map.removeLayer(m); });
      S.badges = [];
      if (S.overlay && !S.map.hasLayer(S.overlay)) S.overlay.addTo(S.map);
      if (S.frames.length) { setFrame(S.idx); renderLegend(S.layer); }
      else loadLayer(S.layer);
    } else {
      stopPlay();
      if (S.overlay && S.map.hasLayer(S.overlay)) S.map.removeLayer(S.overlay);
      renderBadges();
      paEvent('view_fallen_snow', { period: periodLabel() });
    }
  }

  /* ---------- 初期化 ---------- */
  function init() {
    if (!$('prMap') || !window.L) return;
    S.map = window.L.map('prMap', { scrollWheelZoom: false });
    window.L.tileLayer(GSI_URL, {
      attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">地理院タイル</a>',
      maxZoom: 18
    }).addTo(S.map);
    S.map.attributionControl.setPrefix('');
    S.map.setView([36.85, 138.6], 9);

    var dataUrls = ['data.json', '../data.json'];
    (function tryFetch(i) {
      if (i >= dataUrls.length) { setNote('スキー場データを読み込めませんでした。'); return; }
      fetchJson(dataUrls[i]).then(function (d) {
        // data.json の resorts は新形式ではキー付き dict（標高は alt）。
        // 旧形式（配列・elevation）でも動くよう、ここで配列に正規化する。
        var raw = d.resorts || [];
        var list = Array.isArray(raw) ? raw : Object.keys(raw).map(function (k) { return raw[k]; });
        S.resorts = list.map(function (r) {
          return { name: r.name, lat: r.lat, lon: r.lon, elevation: (r.elevation != null ? r.elevation : r.alt) };
        });
        var pts = [];
        S.resorts.forEach(function (r) {
          pts.push([r.lat, r.lon]);
          var pin = window.L.circleMarker([r.lat, r.lon], {
            radius: 6, color: '#222', weight: 2, fillColor: '#FFD21F', fillOpacity: 1
          }).addTo(S.map);
          pin.bindPopup('<span class="pr-pin-popup">' + r.name + '<small>標高 ' + r.elevation + 'm</small></span>');
          S.pins.push(pin);
        });
        if (pts.length) S.map.fitBounds(pts, { padding: [18, 18] });
        loadLayer('rain');
      }).catch(function () { tryFetch(i + 1); });
    })(0);

    $('prPlay').addEventListener('click', function () { S.playing ? stopPlay() : startPlay(); });
    $('prPrev').addEventListener('click', function () { stopPlay(); setFrame(S.idx - 1); });
    $('prNext').addEventListener('click', function () { stopPlay(); setFrame(S.idx + 1); });
    $('prSlider').addEventListener('input', function (e) { stopPlay(); setFrame(+e.target.value); });
    document.querySelectorAll('.pr-speed-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        S.speed = +b.dataset.speed;
        document.querySelectorAll('.pr-speed-btn').forEach(function (x) { x.classList.toggle('is-active', x === b); });
        if (S.playing) startPlay();
      });
    });
    $('prLayerRain').addEventListener('click', function () { if (S.layer !== 'rain') loadLayer('rain'); });
    $('prLayerSnow').addEventListener('click', function () { if (S.layer !== 'snow') loadLayer('snow'); });
    $('prModeRadar').addEventListener('click', function () { if (S.mode !== 'radar') setMode('radar'); });
    $('prModeAmount').addEventListener('click', function () { if (S.mode !== 'amount') setMode('amount'); });
    document.querySelectorAll('.pr-period-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        S.period = +b.dataset.hours;
        document.querySelectorAll('.pr-period-btn').forEach(function (x) { x.classList.toggle('is-active', x === b); });
        if (S.mode === 'amount') { renderBadges(); paEvent('view_fallen_snow', { period: periodLabel() }); }
      });
    });
    renderLegend('rain');
  }

  if (typeof window !== 'undefined') {
    window.PowderRadar = { GROUPS: GROUPS, badgeColor: badgeColor, fmtVal: fmtVal, groupStats: groupStats, sumWindow: sumWindow, fmtTime: fmtTime };
  }
  if (typeof document !== 'undefined' && document.getElementById && document.getElementById('prMap')) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})();
