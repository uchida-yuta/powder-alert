/* GENERATED copy by scripts/build_edition.py: current radar.js + window.PA_EDITION (backward compatible). */
/* SNOWレーダー
   - 降雪レーダー: 気象庁タイル（降水ナウキャスト hrpns / 解析積雪深 snowd）を
     地図上に重ね、過去＋予報フレームをアニメーションする。
   - ベースマップは見本A「静かな現代地図」（MapLibre GL + OpenFreeMap
     Positron、2026-12-15 本人決定）。読み込めない場合は空白を長く見せず、
     Leaflet + 地理院タイル（radar-fix の正式経路）へ戻す。Google 用コードは
     未使用のまま残置。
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


  /* ---------- 言語（JP/EN） ----------
     index 側の早いインライン script が window.PA_LANG を定義していればそれを使い、
     無ければ同じ判定（?lang=en/ja 優先 → localStorage 'pa-lang' → 'ja'）を自分で行う。
     ブラウザ言語での自動英語化はしない。
     スキー場名・エリア名は内部キー（GROUPS の照合、Open-Meteo の結果キー）としては
     日本語のまま持ち、表示の瞬間だけ変換する。data.json はこのモジュールが自前で
     取得するので index 側の英語化とは干渉せず、万一英語名が来ても辞書に無ければ
     そのまま表示される（二重変換にならない）。 */
  var LANG = (function () {
    if (typeof window === 'undefined') return 'ja';
    if (window.PA_LANG === 'en' || window.PA_LANG === 'ja') return window.PA_LANG;
    var q = null;
    try { q = new URLSearchParams(window.location.search).get('lang'); } catch (e) {}
    if (q === 'en' || q === 'ja') {
      try { window.localStorage.setItem('pa-lang', q); } catch (e) {}
      return q;
    }
    var saved = null;
    try { saved = window.localStorage.getItem('pa-lang'); } catch (e) {}
    return saved === 'en' ? 'en' : 'ja';
  })();

  var ED = (typeof window !== 'undefined' && window.PA_EDITION) || null; /* 版設定。無ければ現行値 */
  var EN_RESORTS = ED ? ED.enResorts : {
    'かぐら': 'Kagura', '苗場': 'Naeba', '丸沼高原': 'Marunuma Kogen',
    '宝台樹': 'Hotaigi', '野沢温泉': 'Nozawa Onsen',
    '白馬八方尾根': 'Happo-One', '妙高杉ノ原': 'Myoko Suginohara',    '川場': 'Kawaba', '岩原': 'Iwappara', '石打丸山': 'Ishiuchi Maruyama',
    '舞子': 'Maiko', '神立': 'Kandatsu', '須原': 'Suhara', '赤倉観光': 'Akakura Kanko',
    '赤倉温泉': 'Akakura Onsen', 'アライ': 'Lotte Arai',
    '谷川岳天神平': 'Tanigawadake Tenjindaira',
    '万座温泉': 'Manza Onsen',
    '白馬五竜': 'Hakuba Goryu', '白馬47': 'Hakuba 47', '白馬岩岳': 'Hakuba Iwatake',
    '白馬コルチナ': 'Hakuba Cortina', '白馬乗鞍': 'Hakuba Norikura', '栂池高原': 'Tsugaike Kogen',
    '斑尾高原': 'Madarao Kogen',
    '戸隠': 'Togakushi', 'いいづなリゾート': 'Iizuna Resort', '横手山・渋峠': 'Yokoteyama-Shibutoge',
    '焼額山': 'Yakebitaiyama', 'ムイカ': 'Muika',
    'オグナほたか': 'Ogna Hotaka', '尾瀬岩鞍': 'Oze Iwakura', '尾瀬戸倉': 'Oze Tokura',
    '関温泉': 'Seki Onsen', '奥只見': 'Okutadami', 'さかえ倶楽部': 'Sakae Club', 'シャルマン火打': 'Charmant Hiuchi', 'ヤマボク': 'Yamaboku', '奥利根': 'Okutone', '八海山': 'Hakkaisan', '鹿島槍': 'Kashimayari', 'パルコール嬬恋': 'Palcall Tsumagoi',
    '奥志賀': 'Okushiga', '竜王': 'Ryuoo', '戸狩温泉': 'Togari', 'キューピットバレイ': 'Cupid Valley', '松之山温泉': 'Matsunoyama'
  };
  var EN_GROUPS = ED ? ED.enGroups : { '群馬エリア': 'Gunma', '湯沢エリア': 'Yuzawa', '白馬エリア': 'Hakuba', '野沢エリア': 'Nozawa', '妙高エリア': 'Myoko' };
  function resortName(name) { return LANG === 'en' ? (EN_RESORTS[name] || name) : name; }
  function groupName(name) { return LANG === 'en' ? (EN_GROUPS[name] || name) : name; }

  var I18N = {
    ja: {
      legendRain: '雨雲（mm/h）', legendSnow: '積雪深（cm）', legendAmount: '降った量（cm）',
      chipSuffix: '〜',
      amountLabel: function (v) { return v; },
      kinds: { '実況': '実況', '予報': '予報', '解析': '解析' },
      period: function (h) { return h === 24 ? '24時間' : h === 72 ? '3日間' : '7日間'; },
      pinSub: function (r) { return '標高 ' + r.elevation + 'm'; },
      badgeTitle: function (g) { return g.name + 'エリア'; },
      badgeSub: function (g, v, h) {
        return '過去' + I18N.ja.period(h) + 'の降雪量 ' + fmtVal(v) + 'cm（' + g.count + '地点の平均）';
      },
      loading: '読み込み中…',
      loadFailed: '読み込めませんでした',
      noteRain: 'レーダー: 気象庁 降水ナウキャスト（過去約1時間半の実況＋1時間先までの予報）',
      noteSnow: 'レーダー: 気象庁 解析積雪深・降雪短時間予報（1時間ごと）',
      errRadar: 'レーダーデータの取得に失敗しました。通信環境を確認してもう一度お試しください。',
      loadingAmount: '降った量データを取得中…（Open-Meteo）',
      errAmount: '降った量データの取得に失敗しました。通信環境を確認してもう一度お試しください。',
      noteAmount: function (h) {
        return '降った量: Open-Meteo（モデル解析値）。過去' + I18N.ja.period(h) +
          'の降雪量を、エリア内のスキー場地点で平均した値です。';
      },
      errResorts: 'スキー場データを読み込めませんでした。',
      gsiTiles: '地理院タイル'
    },
    en: {
      legendRain: 'Clouds (mm/h)', legendSnow: 'Snowpack (cm)', legendAmount: 'Snowfall (cm)',
      chipSuffix: '+',
      amountLabel: function (v) { return v === '〜5' ? '<5' : String(v).replace('〜', '+'); },
      kinds: { '実況': 'Observed', '予報': 'Forecast', '解析': 'Analysis' },
      period: function (h) { return h === 24 ? '24 hours' : h === 72 ? '3 days' : '7 days'; },
      pinSub: function (r) { return 'Elevation ' + r.elevation + ' m'; },
      badgeTitle: function (g) { return groupName(g.name); },
      badgeSub: function (g, v, h) {
        return fmtVal(v) + ' cm in the past ' + I18N.en.period(h) + ' (avg. of ' + g.count + ' resorts)';
      },
      loading: 'Loading…',
      loadFailed: 'Could not load',
      noteRain: 'Radar: JMA precipitation nowcast (last ~90 min observed + 1 h forecast)',
      noteSnow: 'Radar: JMA analyzed snow depth and short-term snowfall forecast (hourly)',
      errRadar: 'Could not load radar data. Check your connection and try again.',
      loadingAmount: 'Loading snowfall data… (Open-Meteo)',
      errAmount: 'Could not load snowfall data. Check your connection and try again.',
      noteAmount: function (h) {
        return 'Snowfall: Open-Meteo (model analysis). Snow over the past ' + I18N.en.period(h) +
          ', averaged across the resorts in each area.';
      },
      errResorts: 'Could not load resort data.',
      gsiTiles: 'GSI tiles'
    }
  };
  var T = I18N[LANG];

  var JMA = 'https://www.jma.go.jp/bosai/jmatile/data';
  var GSI_URL = 'https://cyberjapandata.gsi.go.jp/xyz/std/{z}/{x}/{y}.png';
  var JMA_NATIVE_ZOOM = 10; /* 気象庁タイルの最大ズーム。これより拡大時はタイルを CSS 拡大して代用 */

  var GROUPS = ED ? ED.groups : [
    { name: '群馬エリア', members: ['丸沼高原', '宝台樹', '川場', '谷川岳天神平', '万座温泉', 'オグナほたか', '尾瀬岩鞍', '尾瀬戸倉', '奥利根', 'パルコール嬬恋'] },
    { name: '湯沢エリア', members: ['かぐら', '苗場', '岩原', '石打丸山', '舞子', '神立', '奥只見', '八海山', '松之山温泉', '須原', 'ムイカ'] },
    { name: '白馬エリア', members: ['白馬八方尾根', '白馬五竜', '白馬47', '白馬岩岳', '白馬コルチナ', '白馬乗鞍', '栂池高原', '鹿島槍'] },
    { name: '野沢エリア', members: ['野沢温泉', '奥志賀', '斑尾高原', '戸隠', 'さかえ倶楽部', 'ヤマボク', '竜王', '戸狩温泉', 'いいづなリゾート', '横手山・渋峠', '焼額山'] },
    { name: '妙高エリア', members: ['赤倉観光', '赤倉温泉', 'アライ', '妙高杉ノ原', '関温泉', 'シャルマン火打', 'キューピットバレイ'] }
  ];

  var LEGENDS = {
    rain: { title: T.legendRain, items: [[1, '#B8E2FC'], [5, '#4FA3F7'], [10, '#39B54A'], [20, '#FFD21F'], [30, '#FF8A00'], [50, '#F03A2E'], [80, '#B03AC8']] },
    snow: { title: T.legendSnow, items: [[1, '#D6F0FF'], [5, '#8FD0F5'], [10, '#3FA7F5'], [20, '#2ECC71'], [30, '#F5D90A'], [50, '#FF8A00'], [100, '#F03A2E'], [150, '#B03AC8']] },
    amount: { title: T.legendAmount, items: [['〜5', '#4FC3F7'], ['5〜', '#1E88E5'], ['15〜', '#8E24AA'], ['30〜', '#D81B60'], ['50〜', '#E53935']] }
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
  function fmtTime(vt) { /* 気象庁の時刻は UTC 'YYYYMMDDHHMMSS'。日本時間の 'M/D HH:MM' で出す（アプリ版と同じ） */
    var d = new Date(Date.UTC(+vt.slice(0, 4), +vt.slice(4, 6) - 1, +vt.slice(6, 8),
      +vt.slice(8, 10), +vt.slice(10, 12)) + 9 * 3600 * 1000);
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes());
  }

  var S = {
    backend: null, mapReady: false, pinsFor: null,
    map: null, overlay: null, pins: [], badges: [],
    gmap: null, gType: null, gTypeOn: false, gInfo: null, gPins: [], gBadges: [],
    glmap: null, glPins: [], glBadges: [],
    tileTpl: '',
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
  function pinPopupHtml(r) {
    return '<span class="pr-pin-popup">' + resortName(r.name) + '<small>' + T.pinSub(r) + '</small></span>';
  }
  function badgePopupHtml(g, v) {
    return '<span class="pr-pin-popup">' + T.badgeTitle(g) + '<small>' + T.badgeSub(g, v, S.period) + '</small></span>';
  }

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

  /* ---------- 地図バックエンド共通操作 ---------- */
  function renderPins() {
    if (!S.mapReady || !S.resorts.length || S.pinsFor === S.backend) return;
    S.pinsFor = S.backend;
    if (S.backend === 'leaflet') {
      S.resorts.forEach(function (r) {
        var pin = window.L.circleMarker([r.lat, r.lon], {
          radius: 6, color: '#222', weight: 2, fillColor: '#FFD21F', fillOpacity: 1
        }).addTo(S.map);
        pin.bindPopup(pinPopupHtml(r));
        S.pins.push(pin);
      });
    } else if (S.backend === 'positron') {
      /* 見本Aのピンそのまま（14px・黄・黒2px線。CSS は既存 .pr-gpin と同値） */
      S.resorts.forEach(function (r) {
        var d = document.createElement('div');
        d.className = 'pr-gpin';
        d.title = resortName(r.name);
        var m = new window.maplibregl.Marker({ element: d }).setLngLat([r.lon, r.lat])
          .setPopup(new window.maplibregl.Popup({ offset: 10 }).setHTML(pinPopupHtml(r))).addTo(S.glmap);
        S.glPins.push(m);
      });
    } else if (S.backend === 'google') {
      S.resorts.forEach(function (r) {
        var ov = makeHtmlOverlay(r.lat, r.lon, 'pr-gov', '<div class="pr-gpin"></div>', function () {
          gPopup(r.lat, r.lon, pinPopupHtml(r));
        });
        ov.setMap(S.gmap);
        S.gPins.push(ov);
      });
    }
  }
  function fitAll() {
    if (!S.mapReady || !S.resorts.length) return;
    if (S.backend === 'leaflet' && S.map) {
      var pts = S.resorts.map(function (r) { return [r.lat, r.lon]; });
      S.map.fitBounds(pts, { padding: [18, 18] });
    } else if (S.backend === 'positron' && S.glmap) {
      var glb = new window.maplibregl.LngLatBounds();
      S.resorts.forEach(function (r) { glb.extend([r.lon, r.lat]); });
      S.glmap.fitBounds(glb, { padding: 18, animate: false });
    } else if (S.backend === 'google' && S.gmap) {
      var b = new google.maps.LatLngBounds();
      S.resorts.forEach(function (r) { b.extend({ lat: r.lat, lng: r.lon }); });
      S.gmap.fitBounds(b, 18);
    }
  }
  function overlayShow() {
    if (!S.mapReady) return;
    if (S.backend === 'leaflet') {
      if (!S.overlay) {
        S.overlay = window.L.tileLayer('', { opacity: 0.8, maxNativeZoom: 10, zIndex: 10 });
      }
      if (!S.map.hasLayer(S.overlay)) S.overlay.addTo(S.map);
    } else if (S.backend === 'positron') {
      glRadarVisible(true);
    } else if (S.backend === 'google') {
      if (S.frames.length) gInsertType();
    }
  }
  function overlayHide() {
    if (S.backend === 'leaflet') {
      if (S.overlay && S.map && S.map.hasLayer(S.overlay)) S.map.removeLayer(S.overlay);
    } else if (S.backend === 'positron') {
      glRadarVisible(false);
    } else if (S.backend === 'google') {
      gRemoveType();
    }
  }
  function clearBadges() {
    if (S.backend === 'leaflet' && S.map) {
      S.badges.forEach(function (m) { S.map.removeLayer(m); });
    } else if (S.backend === 'positron') {
      S.glBadges.forEach(function (m) { try { m.remove(); } catch (e) {} });
      S.glBadges = [];
    } else if (S.backend === 'google') {
      S.gBadges.forEach(function (m) { try { m.setMap(null); } catch (e) {} });
      S.gBadges = [];
    }
    S.badges = [];
  }
  /* バックエンドが決まった直後に、現在の状態（ピン・表示範囲・モード）を地図へ反映する */
  function onMapReady() {
    renderPins();
    fitAll();
    if (S.mode === 'radar') {
      overlayShow();
      if (S.frames.length) setFrame(S.idx);
    } else {
      renderBadges();
    }
  }

  /* ---------- Google Maps バックエンド ---------- */
  function makeHtmlOverlay(lat, lon, className, html, onClick) {
    function Ov() { this.lat = lat; this.lon = lon; this.div = null; }
    Ov.prototype = new google.maps.OverlayView();
    Ov.prototype.onAdd = function () {
      var d = document.createElement('div');
      d.className = className;
      d.innerHTML = html;
      if (onClick) d.addEventListener('click', onClick);
      this.div = d;
      this._attach();
      this.draw();
    };
    /* getPanes() は地図の準備が整う前や外された直後には undefined を返すことがある
       （Clarity 2026-12-14: overlaymousetarget エラー）。その場合は付けずに待ち、
       次の draw() で改めて付ける。 */
    Ov.prototype._attach = function () {
      if (!this.div || this.div.parentNode) return true;
      var panes = this.getPanes();
      if (!panes || !panes.overlayMouseTarget) return false;
      panes.overlayMouseTarget.appendChild(this.div);
      return true;
    };
    Ov.prototype.draw = function () {
      if (!this.div || !this._attach()) return;
      var pr = this.getProjection();
      if (!pr) return;
      var p = pr.fromLatLngToDivPixel(new google.maps.LatLng(this.lat, this.lon));
      if (!p) return;
      this.div.style.left = p.x + 'px';
      this.div.style.top = p.y + 'px';
    };
    Ov.prototype.onRemove = function () {
      if (this.div && this.div.parentNode) this.div.parentNode.removeChild(this.div);
      this.div = null;
    };
    return new Ov();
  }
  function gPopup(lat, lon, html) {
    if (!S.gmap) return;
    if (!S.gInfo) S.gInfo = new google.maps.InfoWindow();
    S.gInfo.setContent(html);
    S.gInfo.setPosition({ lat: lat, lng: lon });
    S.gInfo.open(S.gmap);
  }
  /* 気象庁タイル用 MapType。ズームが JMA_NATIVE_ZOOM を超えたら親タイルを CSS 拡大して返す
     （Leaflet の maxNativeZoom と同じ見え方にするため） */
  function makeJmaType() {
    return {
      name: 'JMA',
      tileSize: new google.maps.Size(256, 256),
      minZoom: 0,
      maxZoom: 22,
      getTile: function (coord, zoom, owner) {
        var div = owner.createElement('div');
        div.style.cssText = 'width:256px;height:256px;overflow:hidden;position:relative';
        var tpl = S.tileTpl;
        if (!tpl) return div;
        var z = zoom, x = coord.x, y = coord.y, scale = 1, ox = 0, oy = 0;
        if (zoom > JMA_NATIVE_ZOOM) {
          var f = Math.pow(2, zoom - JMA_NATIVE_ZOOM);
          var nx = Math.floor(x / f), ny = Math.floor(y / f);
          ox = (x - nx * f) * 256;
          oy = (y - ny * f) * 256;
          z = JMA_NATIVE_ZOOM; x = nx; y = ny; scale = f;
        }
        var img = owner.createElement('img');
        img.src = tpl.replace('{z}', z).replace('{x}', x).replace('{y}', y);
        img.alt = '';
        img.style.cssText = 'position:absolute;border:0;max-width:none;opacity:.8;width:' +
          (256 * scale) + 'px;height:' + (256 * scale) + 'px;left:' + (-ox) + 'px;top:' + (-oy) + 'px';
        div.appendChild(img);
        return div;
      },
      releaseTile: function () {}
    };
  }
  function gInsertType() {
    if (!S.gmap || S.gTypeOn) return;
    if (!S.gType) S.gType = makeJmaType();
    S.gmap.overlayMapTypes.insertAt(0, S.gType);
    S.gTypeOn = true;
  }
  function gRemoveType() {
    if (!S.gmap || !S.gTypeOn) return;
    var mt = S.gmap.overlayMapTypes;
    for (var i = mt.getLength() - 1; i >= 0; i--) {
      if (mt.getAt(i) === S.gType) mt.removeAt(i);
    }
    S.gTypeOn = false;
  }
  /* フレーム切替時はオーバーレイを入れ直してタイルを再取得させる */
  function gRefreshTiles() {
    if (!S.gmap || !S.gTypeOn || !S.gType) return;
    var mt = S.gmap.overlayMapTypes;
    for (var i = mt.getLength() - 1; i >= 0; i--) {
      if (mt.getAt(i) === S.gType) mt.removeAt(i);
    }
    mt.insertAt(0, S.gType);
  }
  function initGoogleMap() {
    var el = $('prMap');
    if (!el || !window.google || !google.maps || !google.maps.Map) { initLeafletMap(); return; }
    S.backend = 'google';
    try {
      S.gmap = new google.maps.Map(el, {
        center: ED ? { lat: ED.center.lat, lng: ED.center.lon } : { lat: 36.85, lng: 138.6 },
        zoom: ED ? ED.zoom : 9,
        styles: window.__paGmapStyle || [],
        mapTypeControl: false,
        streetViewControl: false,
        fullscreenControl: true,
        zoomControl: true,
        rotateControl: false,
        scaleControl: true,
        scrollwheel: false,
        gestureHandling: 'greedy'
      });
    } catch (e) {
      S.backend = null;
      initLeafletMap();
      return;
    }
    S.mapReady = true;
    onMapReady();
    /* キー制限・課金エラー時は Google が地図内に .gm-err-container を出すので、その場合は Leaflet へ戻す */
    setTimeout(function () {
      if (S.backend === 'google' && el.querySelector('.gm-err-container')) teardownGoogleMap();
    }, 3000);
  }
  function teardownGoogleMap() {
    if (S.gInfo) { try { S.gInfo.close(); } catch (e) {} S.gInfo = null; }
    S.gPins.forEach(function (m) { try { m.setMap(null); } catch (e) {} });
    S.gPins = [];
    S.gBadges.forEach(function (m) { try { m.setMap(null); } catch (e) {} });
    S.gBadges = [];
    S.gType = null;
    S.gTypeOn = false;
    S.gmap = null;
    S.backend = null;
    S.mapReady = false;
    S.pinsFor = null;
    var el = $('prMap');
    if (el) el.innerHTML = '';
    initLeafletMap();
  }

  /* ---------- Leaflet バックエンド（フォールバック） ---------- */
  function initLeafletMap() {
    if (!$('prMap') || !window.L) { S.backend = null; S.mapReady = false; return; }
    S.backend = 'leaflet';
    S.map = window.L.map('prMap', { scrollWheelZoom: false });
    window.L.tileLayer(GSI_URL, {
      attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener">' + T.gsiTiles + '</a>',
      maxZoom: 18
    }).addTo(S.map);
    S.map.attributionControl.setPrefix('');
    S.map.setView(ED ? [ED.center.lat, ED.center.lon] : [36.85, 138.6], ED ? ED.zoom : 9);
    S.mapReady = true;
    onMapReady();
  }

  /* ---------- Positron バックエンド（見本A、2026-12-15 本人決定） ----------
     radar-sample の A そのまま: MapLibre GL 4.7.1、OpenFreeMap Positron、
     scrollZoom なし、左上ナビ（コンパスなし）、出典は compact にせず常時表示
     （OpenFreeMap / OpenStreetMap の出典はスタイル側が持つ）、気象庁ラスター
     不透明度 .8・tileSize 256・maxzoom 10、ピン14px黄。
     MapLibre は Leaflet より同じ見え方のズームが1小さい（見本も Leaflet 9 /
     GL 8）ので、初期ズームは版設定 -1。全スキー場への fit（padding 18）は
     現行どおりなので、データが来れば各版の画角は従来と揃う。 */
  function glRadarVisible(on) {
    if (!S.glmap || !S.glmap.getLayer('radar')) return;
    S.glmap.setLayoutProperty('radar', 'visibility', on ? 'visible' : 'none');
  }
  function glSetRadarTiles() {
    if (!S.glmap || !S.tileTpl) return;
    var src = S.glmap.getSource('radar');
    if (!src) {
      S.glmap.addSource('radar', { type: 'raster', tiles: [S.tileTpl], tileSize: 256, maxzoom: 10 });
      S.glmap.addLayer({ id: 'radar', type: 'raster', source: 'radar', paint: { 'raster-opacity': 0.8 } });
      if (S.mode !== 'radar') glRadarVisible(false);
    } else if (src.setTiles) {
      src.setTiles([S.tileTpl]);
    }
  }
  function fallbackToLeaflet() {
    if (S.glmap) { try { S.glmap.remove(); } catch (e) {} S.glmap = null; }
    S.glPins = []; S.glBadges = [];
    S.backend = null; S.mapReady = false; S.pinsFor = null;
    var el = $('prMap');
    if (el) { el.innerHTML = ''; el.className = 'pr-map'; }
    var t0 = Date.now();
    (function poll() {
      if (window.L) { initLeafletMap(); return; }
      if (Date.now() - t0 > 10000) return;
      setTimeout(poll, 250);
    })();
  }
  function initPositronMap() {
    var el = $('prMap');
    if (!el || !window.maplibregl) { fallbackToLeaflet(); return; }
    var settled = false;
    try {
      S.glmap = new window.maplibregl.Map({
        container: el,
        style: 'https://tiles.openfreemap.org/styles/positron',
        center: ED ? [ED.center.lon, ED.center.lat] : [138.6, 36.85],
        zoom: (ED ? ED.zoom : 9) - 1,
        scrollZoom: false,
        attributionControl: { compact: false }
      });
    } catch (e) { fallbackToLeaflet(); return; }
    S.glmap.addControl(new window.maplibregl.NavigationControl({ showCompass: false }), 'top-left');
    /* スタイルが読めない・WebGL が使えない時に空白を長く見せない。
       4秒で load しなければ地理院へ戻す（後から load しても無視）。 */
    var guard = setTimeout(function () {
      if (!settled) { settled = true; fallbackToLeaflet(); }
    }, 4000);
    S.glmap.on('load', function () {
      if (settled) return;
      settled = true;
      clearTimeout(guard);
      S.backend = 'positron';
      S.mapReady = true;
      if (S.tileTpl) glSetRadarTiles();
      onMapReady();
    });
  }
  function decideBackend() { initPositronMap(); }

  /* ---------- レーダー制御 ---------- */
  function setFrame(i) {
    if (!S.frames.length) return;
    S.idx = (i + S.frames.length) % S.frames.length;
    var f = S.frames[S.idx];
    S.tileTpl = tileTemplate(f);
    if (S.backend === 'leaflet' && S.overlay) S.overlay.setUrl(S.tileTpl);
    if (S.backend === 'positron') glSetRadarTiles();
    if (S.backend === 'google') gRefreshTiles();
    var slider = $('prSlider');
    if (slider) slider.value = S.idx;
    var t = $('prTime');
    if (t) t.innerHTML = fmtTime(f.vt) + '<span class="pr-kind' + (f.fcst ? ' fcst' : '') + '">' + (T.kinds[f.kind] || f.kind) + '</span>';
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
      return '<span class="pr-chip"><span class="pr-dot" style="background:' + it[1] + '"></span>' + it[0] + T.chipSuffix + '</span>';
    }).join('');
    if (key === 'amount') {
      lg.innerHTML = '<span class="pr-legend-title">' + L.title + '</span>' + L.items.map(function (it) {
        return '<span class="pr-chip"><span class="pr-dot" style="background:' + it[1] + '"></span>' + T.amountLabel(it[0]) + '</span>';
      }).join('');
    }
  }
  function loadLayer(layer) {
    S.layer = layer;
    stopPlay();
    $('prLayerRain').classList.toggle('is-active', layer === 'rain');
    $('prLayerSnow').classList.toggle('is-active', layer === 'snow');
    renderLegend(layer);
    $('prTime').textContent = T.loading;
    var build = layer === 'rain' ? rainFrames : snowFrames;
    build().then(function (res) {
      if (S.mode !== 'radar' || S.layer !== layer) return;
      S.frames = res.frames;
      var slider = $('prSlider');
      slider.max = Math.max(0, S.frames.length - 1);
      overlayShow();
      setFrame(res.nowIdx);
      setNote(layer === 'rain' ? T.noteRain : T.noteSnow);
    }).catch(function () {
      $('prTime').textContent = T.loadFailed;
      setNote(T.errRadar);
    });
  }

  /* ---------- 降った量 ---------- */
  function loadOpenMeteo() {
    if (S.om || S.omLoading) return;
    S.omLoading = true;
    setNote(T.loadingAmount);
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
      setNote(T.errAmount);
    });
  }
  function renderBadges() {
    clearBadges();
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
        '<div class="pr-badge-name">' + groupName(g.name) + '</div></div>';
      if (S.backend === 'positron' && S.glmap) {
        var bd = document.createElement('div');
        bd.className = 'pr-gbadge';
        bd.innerHTML = html;
        var bm = new window.maplibregl.Marker({ element: bd }).setLngLat([g.lon, g.lat])
          .setPopup(new window.maplibregl.Popup({ offset: 10 }).setHTML(badgePopupHtml(g, v))).addTo(S.glmap);
        S.glBadges.push(bm);
      } else if (S.backend === 'google' && S.gmap) {
        var ov = makeHtmlOverlay(g.lat, g.lon, 'pr-gov pr-gbadge', html, function () {
          gPopup(g.lat, g.lon, badgePopupHtml(g, v));
        });
        ov.setMap(S.gmap);
        S.gBadges.push(ov);
      } else if (S.backend === 'leaflet' && S.map) {
        var icon = window.L.divIcon({ className: 'pr-badge-wrap', html: html, iconSize: [96, 56], iconAnchor: [48, 28] });
        var m = window.L.marker([g.lat, g.lon], { icon: icon }).addTo(S.map);
        m.bindPopup(badgePopupHtml(g, v));
        S.badges.push(m);
      }
    });
    renderLegend('amount');
    setNote(T.noteAmount(S.period));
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
      clearBadges();
      overlayShow();
      if (S.frames.length) { setFrame(S.idx); renderLegend(S.layer); }
      else loadLayer(S.layer);
    } else {
      stopPlay();
      overlayHide();
      renderBadges();
      paEvent('view_fallen_snow', { period: periodLabel() });
    }
  }

  /* ---------- 初期化 ---------- */
  function fetchResorts() {
    /* 版指定時はその版のdataだけ。失敗しても他版へ落ちてピンを出さない */
    var dataUrls = ED ? [ED.dataUrl] : (location.pathname.indexOf('/en/') === 0 ? ['../data-site.json'] : ['data-site.json', '../data-site.json']);
    (function tryFetch(i) {
      if (i >= dataUrls.length) { setNote(T.errResorts); return; }
      fetchJson(dataUrls[i]).then(function (d) {
        // data.json の resorts は新形式ではキー付き dict（標高は alt）。
        // 旧形式（配列・elevation）でも動くよう、ここで配列に正規化する。
        if (ED && d.edition && d.edition !== ED.id) throw new Error('wrong edition');
        var raw = d.resorts || [];
        if (ED && ED.slugs && !Array.isArray(raw)) { var keep = {}; ED.slugs.forEach(function (k) { if (raw[k]) keep[k] = raw[k]; }); raw = keep; }
        var list = Array.isArray(raw) ? raw : Object.keys(raw).map(function (k) { return raw[k]; });
        S.resorts = list.map(function (r) {
          return { name: r.name, lat: r.lat, lon: r.lon, elevation: (r.elevation != null ? r.elevation : r.alt) };
        });
        renderPins();
        fitAll();
        loadLayer('rain');
      }).catch(function () { tryFetch(i + 1); });
    })(0);
  }
  function bindControls() {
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
  }
  function init() {
    if (!$('prMap')) return;
    bindControls();
    renderLegend('rain');
    fetchResorts();
    decideBackend();
  }

  if (typeof window !== 'undefined') {
    window.PowderRadar = {
      GROUPS: GROUPS, badgeColor: badgeColor, fmtVal: fmtVal, groupStats: groupStats,
      sumWindow: sumWindow, fmtTime: fmtTime,
      lang: LANG, resortName: resortName, groupName: groupName,
      pinPopupHtml: pinPopupHtml, badgePopupHtml: badgePopupHtml,
      getState: function () {
        return { backend: S.backend, mapReady: S.mapReady, mode: S.mode, layer: S.layer, frames: S.frames.length, idx: S.idx, tileTpl: S.tileTpl };
      }
    };
  }
  if (typeof document !== 'undefined' && document.getElementById && document.getElementById('prMap')) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
  }
})();
