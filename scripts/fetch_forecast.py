#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
パウダーアラート 予報取得 (版共通・隔離版)

  python3 scripts/fetch_forecast.py --edition shinetsu   # 既定。site/data.json
  python3 scripts/fetch_forecast.py --edition hokkaido   # site/hokkaido/data.json
  python3 scripts/fetch_forecast.py --edition tohoku     # site/tohoku/data.json（サイト専用）
  python3 scripts/fetch_forecast.py --edition hokuriku   # site/hokuriku/data.json（サイト専用）
  python3 scripts/fetch_forecast.py --edition kansai     # site/kansai/data.json（サイト専用）

- 確率式・時間窓・朝風・THE DAY は現行45場版 fetch_forecast.py から無変更で1実装。
  版で分けるのは config/<edition>.json の場リスト/JAN/出力先/Open-Meteo models だけ。
  shinetsu は models 未指定(現行互換)、hokkaido は config 指定値(DATA-REPORT参照)。
- 主経路 Open-Meteo(全場1リクエスト)。失敗時、その版の既存JSONが同じ対象日を
  全場カバーしていれば無変更で正常終了。対象日がずれていれば MET Norway へ。
  403/429 はその提供元への追加要求を一切しない(リトライ・別endpoint・残りの場も含む)。
  Open-Meteo が 403/429 のときは別提供元の MET Norway への切替のみ可。
  MET Norway が 403/429 を返したら場ループを即停止して失敗終了する。
- 必要時間帯(前日15時-当日7時 + 朝8-10時)の雪/気温/風/雲に欠けがあれば
  0で埋めずその経路を失敗にする。
- 表示用の days は従来どおり明日先頭9日で不変。朝06:00の訂正通知用に、
  当日分だけを場ごとの別フィールド today (days の1日分と同形) として足す。
  today は必要時間帯が全てそろい、generated_at のJST日付と当日が一致する
  ときだけオブジェクトで出す。欠測・経過分の無い予備経路・日付境界では
  場ごとに null (フィールド自体は常に出す。受け取り側が旧形式と区別できる) とし、
  days の公開は止めない (無い当日分を0や前回値で埋めない)。
- JAN は最新発表日時+リンクのみ。JAN失敗で予報全体を落とさない。
  area_id 未設定の山域は公式一覧の選択肢ラベル完全一致で解決できた場合だけ取得し、
  推測IDは使わない。
- 標準ライブラリのみ。
"""
import argparse, copy, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

JST = timezone(timedelta(hours=9))
FORECAST_DAYS = 9
WINDOW_START_HOUR = 15
WINDOW_END_HOUR = 8
USER_AGENT = "PowderAlert/1.0 (powder-alert-site; daily forecast updater)"
HTTP_TIMEOUT = 30
ROOT = Path(__file__).resolve().parent.parent

class ProviderStop(Exception):
    """403/429: その提供元へはこの実行で二度と要求しない。"""

def _stopped(provider):
    f=os.environ.get("PA_PROVIDER_STOP_FILE")
    return bool(f and Path(f).exists() and provider in Path(f).read_text().splitlines())

def http_get(url, provider, user_agent=None):
    if _stopped(provider):  # 同じjobの別版でも、403/429後の提供元へは要求しない
        raise ProviderStop(f"{provider} はこの実行で既に403/429のため要求しない")
    req = urllib.request.Request(url)
    req.add_header("User-Agent", user_agent or "PowderAlert/1.0")
    req.add_header("Accept", "application/json, text/html")
    try:
        with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
            return resp.read()
    except urllib.error.HTTPError as e:
        if e.code in (403, 429):
            f=os.environ.get("PA_PROVIDER_STOP_FILE")
            if f:
                with open(f,"a",encoding="utf-8") as fh: fh.write(provider+"\n")
            raise ProviderStop(f"{provider} HTTP {e.code} (rate limit/block). この提供元への追加要求は停止") from e
        raise

def http_get_json(url, provider, user_agent=None):
    return json.loads(http_get(url, provider, user_agent).decode("utf-8"))

# 新雪量(cm) -> ベース点 の折れ線カーブ
SNOW_CURVE = [
    (0.0, 0), (3.0, 15), (5.0, 30), (10.0, 50), (15.0, 65),
    (20.0, 78), (25.0, 88), (30.0, 95), (40.0, 100),
]


def base_points(snow_cm):
    if snow_cm <= 0:
        return 0.0
    pts = SNOW_CURVE
    if snow_cm >= pts[-1][0]:
        return float(pts[-1][1])
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x0 <= snow_cm <= x1:
            return y0 + (y1 - y0) * (snow_cm - x0) / (x1 - x0)
    return float(pts[-1][1])


def temp_adjustment(avg_temp):
    """降雪時間帯の平均気温(℃)による加点/減点。"""
    if avg_temp is None:
        return 0
    if avg_temp <= -8:
        return 10
    if avg_temp <= -5:
        return 7
    if avg_temp <= -3:
        return 4
    if avg_temp <= -1:
        return 1
    if avg_temp <= 0:
        return -3
    if avg_temp <= 1.5:
        return -10
    return -20


def wind_adjustment(max_wind):
    """ウィンドウ内の最大風速(m/s)による減点。"""
    if max_wind is None:
        return 0
    if max_wind <= 5:
        return 0
    if max_wind <= 8:
        return -3
    if max_wind <= 11:
        return -8
    if max_wind <= 14:
        return -15
    if max_wind <= 18:
        return -22
    return -30


def morning_wind_adjustment(morning_wind):
    """当日朝（08:00〜11:00）の最大風速(m/s)による (減点, 確率の上限)。

    夜の降雪ではなく「滑る時間帯」の風を見る。リフト・ゴンドラが
    止まる級の風では、雪が多くても高確率にしない。
    """
    if morning_wind is None:
        return 0, 100
    if morning_wind < 10:
        return 0, 100
    if morning_wind < 12:
        return -5, 100
    if morning_wind < 15:
        return -12, 100
    if morning_wind < 18:
        return -25, 49
    return -30, 29


def powder_probability(snow_cm, avg_temp, max_wind, morning_wind=None):
    if snow_cm < 0.5:
        return 0
    adj, cap = morning_wind_adjustment(morning_wind)
    score = base_points(snow_cm) + temp_adjustment(avg_temp) \
        + wind_adjustment(max_wind) + adj
    return int(round(max(0.0, min(float(cap), min(100.0, score)))))


# ---------------------------------------------------------------------------
# ウィンドウ集計
# ---------------------------------------------------------------------------
def aggregate_window(hourly, target_date):
    """
    hourly: {datetime(JST, 時ちょうど): {"snow_cm": float|None,
                                        "temp": float|None,
                                        "wind": float|None (m/s)}}
    target_date の「前日15:00〜当日08:00」を集計して dict を返す。
    """
    # 前日15:00 (JST) = 当日0時の17時間前
    start = datetime(target_date.year, target_date.month, target_date.day, tzinfo=JST) \
        - timedelta(days=1) + timedelta(hours=WINDOW_START_HOUR)
    end = datetime(target_date.year, target_date.month, target_date.day,
                   WINDOW_END_HOUR, tzinfo=JST)

    snow_total = 0.0
    precip_total = 0.0
    temp_weighted_sum = 0.0
    temp_weight = 0.0
    temps_all = []
    max_wind = None

    t = start
    while t < end:
        rec = hourly.get(t)
        if rec is not None:
            snow = rec.get("snow_cm") or 0.0
            snow_total += snow
            precip = rec.get("precip")
            if precip is not None:
                precip_total += precip
            temp = rec.get("temp")
            if temp is not None:
                temps_all.append(temp)
                if snow > 0:
                    temp_weighted_sum += temp * snow
                    temp_weight += snow
            wind = rec.get("wind")
            if wind is not None:
                max_wind = wind if max_wind is None else max(max_wind, wind)
        t += timedelta(hours=1)

    if temp_weight > 0:
        avg_temp = temp_weighted_sum / temp_weight
    elif temps_all:
        avg_temp = sum(temps_all) / len(temps_all)
    else:
        avg_temp = None
    min_temp = min(temps_all) if temps_all else None

    # 当日朝 08:00〜11:00（リフト運行帯）の最大風速と平均雲量
    morning_wind = None
    cloud_vals = []
    for h in range(8, 11):
        rec = hourly.get(datetime(target_date.year, target_date.month,
                                   target_date.day, h, tzinfo=JST))
        if rec is not None:
            if rec.get("wind") is not None:
                w = rec["wind"]
                morning_wind = w if morning_wind is None else max(morning_wind, w)
            if rec.get("cloud") is not None:
                cloud_vals.append(rec["cloud"])
    morning_cloud = sum(cloud_vals) / len(cloud_vals) if cloud_vals else None

    probability = powder_probability(snow_total, avg_temp, max_wind, morning_wind)

    # THE DAY: 夜にまとまって降り、翌朝は弱風で晴れる日
    theday = (
        snow_total >= 15
        and morning_wind is not None and morning_wind < 8
        and morning_cloud is not None and morning_cloud <= 30
        and probability >= 50
    )
    # ページ側 DATA の day 形に合わせる: {d, pct, snow, pr, ts, tmin, wmax}
    ts = avg_temp if avg_temp is not None else (min_temp if min_temp is not None else 0.0)
    tmin = min_temp if min_temp is not None else ts
    return {
        "d": target_date.isoformat(),
        "pct": probability,
        "snow": round(snow_total, 1),
        "pr": round(precip_total, 1),
        "ts": round(ts, 1),
        "tmin": round(tmin, 1),
        "wmax": round(max_wind, 1) if max_wind is not None else 0.0,
        "wmorn": round(morning_wind, 1) if morning_wind is not None else None,
        "cmorn": int(round(morning_cloud)) if morning_cloud is not None else None,
        "theday": theday,
    }



def snow_ratio(temp):
    """気温(℃)から雪比（雪の深さ/水量換算）を返す簡易テーブル。"""
    if temp is None:
        return 0.0
    if temp <= -5:
        return 15.0
    if temp <= -3:
        return 13.0
    if temp <= -1:
        return 11.0
    if temp <= 0:
        return 9.0
    if temp <= 0.5:
        return 7.0
    if temp <= 1.0:
        return 4.0
    if temp <= 2.0:
        return 1.5
    return 0.0  # 2℃超は雨とみなす



# ---------------------------------------------------------------------------
# 欠測チェック / Open-Meteo / MET Norway
# ---------------------------------------------------------------------------
def required_hours(target_dates):
    hours=[]
    for d in target_dates:
        base=datetime(d.year,d.month,d.day,tzinfo=JST)
        hours += [base-timedelta(days=1)+timedelta(hours=15+i) for i in range(17)]
        hours += [base+timedelta(hours=h) for h in range(8,11)]
    return sorted(set(hours))

def check_coverage(cfg, hourly_by, target_dates, provider):
    missing=[]
    for r in cfg["resorts"]:
        h=hourly_by.get(r["slug"],{})
        for t in required_hours(target_dates):
            rec=h.get(t)
            if not rec or any(rec.get(k) is None for k in ("snow_cm","temp","wind","cloud")):
                missing.append(f"{r['slug']} {t.isoformat()}")
    if missing:
        raise RuntimeError(f"{provider} 必要変数の欠け {len(missing)}件 (例 {missing[:3]})。0で埋めない")

def fetch_open_meteo(cfg, target_dates):
    rs=cfg["resorts"]
    params={"latitude":",".join(str(r["lat"]) for r in rs),
      "longitude":",".join(str(r["lon"]) for r in rs),
      "elevation":",".join(str(r["elev_m"]) for r in rs),
      "hourly":"snowfall,precipitation,temperature_2m,wind_speed_10m,cloud_cover",
      "wind_speed_unit":"ms","timezone":"Asia/Tokyo","past_days":1,
      "forecast_days":FORECAST_DAYS+1}
    if cfg.get("open_meteo_models"): params["models"]=cfg["open_meteo_models"]
    url="https://api.open-meteo.com/v1/forecast?"+urllib.parse.urlencode(params)
    data=http_get_json(url,"Open-Meteo")  # 1回だけ。403/429はProviderStopで追加要求なし
    if isinstance(data,dict): data=[data]
    if len(data)!=len(rs): raise RuntimeError(f"Open-Meteo 地点数不足 {len(data)}/{len(rs)}")
    out={}
    for r,loc in zip(rs,data):
        hh=loc["hourly"]; hourly={}
        for i,tstr in enumerate(hh["time"]):
            hourly[datetime.fromisoformat(tstr).replace(tzinfo=JST)]={
              "snow_cm":(max(0.0,hh["snowfall"][i]) if hh["snowfall"][i] is not None else None),"precip":(max(0.0,hh["precipitation"][i]) if hh["precipitation"][i] is not None else None),
              "temp":hh["temperature_2m"][i],"wind":hh["wind_speed_10m"][i],
              "cloud":(hh.get("cloud_cover") or [None]*len(hh["time"]))[i]}
        out[r["slug"]]=hourly
    # snow負値はGSM6時間補間対策で0に丸めた(確率式は無変更)
    check_coverage(cfg,out,target_dates,"Open-Meteo")
    return out,"Open-Meteo"

def fetch_met_norway_resort(lat,lon):
    url=("https://api.met.no/weatherapi/locationforecast/2.0/compact"
         f"?lat={lat}&lon={lon}")
    data=http_get_json(url,"MET Norway",user_agent=USER_AGENT)
    hourly={}
    for entry in data["properties"]["timeseries"]:
        t=datetime.fromisoformat(entry["time"].replace("Z","+00:00")).astimezone(JST)
        det=entry["data"].get("instant",{}).get("details",{})
        temp,wind,cloud=det.get("air_temperature"),det.get("wind_speed"),det.get("cloud_area_fraction")
        precip_mm,hours,d=0.0,1,entry["data"]
        if "precipitation_amount" in d.get("next_1_hours",{}).get("details",{}):
            precip_mm=d["next_1_hours"]["details"]["precipitation_amount"]; hours=1
        elif "precipitation_amount" in d.get("next_6_hours",{}).get("details",{}):
            precip_mm=d["next_6_hours"]["details"]["precipitation_amount"]; hours=6
        per=precip_mm/hours
        for i in range(hours):
            rec=hourly.setdefault(t+timedelta(hours=i),
                {"snow_cm":0.0,"precip":0.0,"temp":None,"wind":None,"cloud":None})
            rec["snow_cm"]+=per*snow_ratio(temp)/10.0; rec["precip"]+=per
            if i==0: rec["temp"],rec["wind"],rec["cloud"]=temp,wind,cloud
    # 6時間按分帯は気温/風/雲が開始時刻のみ(現行版と同じ)。直前値で埋めない。
    return hourly

def fetch_met_norway(cfg,target_dates):
    out={}
    for r in cfg["resorts"]:
        # ProviderStop(403/429)はここで捕まえず即伝播 = 残りの場へ要求しない。リトライもしない。
        out[r["slug"]]=fetch_met_norway_resort(r["lat"],r["lon"])
        time.sleep(0.3)
    # METは後半6時間刻みのため毎時必須にしない。雪の全時間被覆と、
    # 各日の窓/朝に気温・風・雲の実値が最低1つあることだけを必須にする。
    for r in cfg["resorts"]:
        h=out[r["slug"]]
        if any(t not in h or h[t].get("snow_cm") is None for t in required_hours(target_dates)):
            raise RuntimeError(f"MET Norway {r['slug']} 降雪の被覆不足")
        for d in target_dates:
            day=aggregate_window(h,d)
            if day["wmorn"] is None or day["cmorn"] is None:
                raise RuntimeError(f"MET Norway {r['slug']} {d} 朝の風/雲なし")
    return out,"MET Norway"

# ---------------------------------------------------------------------------
# JAN: 最新発表日時+リンクのみ。失敗で予報を落とさない
# ---------------------------------------------------------------------------
def _jan_discover_area_id(label):
    """公式一覧の選択肢/リンクからラベル完全一致の area_id だけを返す。推測しない。"""
    html=http_get("https://data.nadare.jp/avalanche_informations","JAN",
                  user_agent="powder-alert/1.0").decode("utf-8","replace")
    cands=[]
    for m in re.finditer(r'<option[^>]*value=["\'](\d+)["\'][^>]*>(.*?)</option>',html,re.S):
        cands.append((int(m.group(1)),re.sub(r"<[^>]+>","",m.group(2)).strip()))
    for m in re.finditer(r'href=["\'][^"\']*area_id=(\d+)[^"\']*["\'][^>]*>(.*?)</a>',html,re.S):
        cands.append((int(m.group(1)),re.sub(r"<[^>]+>","",m.group(2)).strip()))
    hits=[i for i,t in cands if t==label]
    return hits[0] if len(set(hits))==1 else None

def fetch_jan(cfg):
    out={}
    for region,info in (cfg.get("jan_regions") or {}).items():
        label=info["label_ja"]
        try:
            area_id=info.get("area_id") or _jan_discover_area_id(label)
            if not area_id:
                print(f"JAN {label}: 公式一覧でarea_idを確認できず未実装",file=sys.stderr); continue
            list_url=f"https://data.nadare.jp/avalanche_informations?area_id={area_id}"
            html=http_get(list_url,"JAN",user_agent="powder-alert/1.0").decode("utf-8","replace")
            entry={"label":label,"area_id":area_id,"list":list_url}
            md=re.search(r"(\d{4})/(\d{2})/(\d{2}) (\d{2}):(\d{2})",html)
            mi=re.search(r"/avalanche_informations/(\d+)",html)
            if md and mi:
                entry["date"]=f"{md.group(1)}-{md.group(2)}-{md.group(3)}"
                entry["time"]=f"{md.group(4)}:{md.group(5)}"
                entry["url"]=f"https://data.nadare.jp/avalanche_informations/{mi.group(1)}"
            out[region]=entry
            print(f"JAN {label}: area_id={area_id} {entry.get('date')} {entry.get('time','')}",file=sys.stderr)
        except ProviderStop as e:
            print(f"JAN 停止 ({e})。JANへの追加要求なし、予報は続行",file=sys.stderr); break
        except Exception as e:  # noqa: BLE001
            print(f"JAN {label} 取得失敗 ({e})。予報は続行",file=sys.stderr)
        time.sleep(0.3)
    return out

def today_entry(hourly,today,src):
    """当日分 (days の1日分と同形)。必要時間帯に1つでも欠けがあれば None。

    days 側の欠測は経路全体の失敗にするが、当日分は通知用の追加材料なので、
    欠けた場だけ null にして表示用9日間はそのまま出す。予備経路 MET Norway は
    経過した時間帯 (前日15時から実行時刻まで) を通常持たないため、ここで
    自然に null になる。0・前回値・部分集計で埋めることはしない。
    """
    for t in required_hours([today]):
        rec=hourly.get(t)
        if not rec or any(rec.get(k) is None for k in ("snow_cm","temp","wind","cloud")):
            return None
    day=aggregate_window(hourly,today); day["src"]=src
    return day

def build_resorts(cfg,hourly_by,today,target_dates,src,generated_date):
    """days (明日先頭9日、不変) と today (そろえばオブジェクト、無ければ null) を付ける。

    実行が日付境界をまたいで generated_at の日付と today がずれた場合は、
    today を全場 null にする (受け取り側が generated_at のJST日付と today.d の
    一致を前提にできるようにする)。
    """
    resorts_out={}
    for r in cfg["resorts"]:
        days=[]
        for d in target_dates:
            day=aggregate_window(hourly_by[r["slug"]],d); day["src"]=src; days.append(day)
        resort={"name":r["name_ja"],"pref":r["prefecture_ja"],
          "lat":r["lat"],"lon":r["lon"],"alt":r["elev_m"],"area":r["area"],"days":days}
        entry=today_entry(hourly_by[r["slug"]],today,src) if generated_date==today else None
        resort["today"]=entry  # 常に出す (null=当日分なし。旧形式の「フィールド無し」と区別する)
        resorts_out[r["slug"]]=resort
    return resorts_out

def existing_covers(path,cfg,target_dates):
    # today の有無は条件にしない。当日分の無い前回ファイル (旧形式・欠測時) を
    # 「カバーしていない」扱いにすると、Open-Meteo失敗時に予備経路へ切り替わって
    # 表示数字が跳ねる。前回を残す場合はファイル全体が無変更なので、today が
    # あればその生成時刻のもの、無ければ通知側は沈黙するだけ。
    try:
        old=json.loads(path.read_text(encoding="utf-8")); want=[d.isoformat() for d in target_dates]
        return old.get("edition",cfg["edition"])==cfg["edition"] and all(
            [x.get("d") for x in old["resorts"][r["slug"]]["days"]]==want for r in cfg["resorts"])
    except Exception:  # noqa: BLE001
        return False

def _excluded(cfg,key,slugs):
    excl=cfg.get(key) or []
    if len(set(excl))!=len(excl) or not set(excl)<=set(slugs): raise RuntimeError(f"split: bad {key}")
    return set(excl)

def split_outputs(cfg, output):
    """(site, app|None) from the SAME union generation.

    config resorts is the union fetch roster. site_exclude_slugs /
    app_exclude_slugs may differ (e.g. site drops gala/tambara while the
    live app still needs them, and the app drops suhara/iizuna).
    """
    slugs=[r["slug"] for r in cfg["resorts"]]
    if len(set(slugs))!=len(slugs) or set(output["resorts"])!=set(slugs): raise RuntimeError("split: resort set mismatch")
    site_excl=_excluded(cfg,"site_exclude_slugs",slugs)
    site=copy.deepcopy(output); site["resorts"]={k:v for k,v in output["resorts"].items() if k not in site_excl}
    if not cfg.get("app_output"): return site,None
    app_excl=_excluded(cfg,"app_exclude_slugs",slugs)
    if cfg["app_output"]==cfg["output"]: raise RuntimeError("split: outputs must differ")
    app=copy.deepcopy(output); app["resorts"]={k:v for k,v in output["resorts"].items() if k not in app_excl}
    return site,app

def kept_union(cfg,site_root,target_dates):
    """Rebuild the union from existing site/app files, or None.

    Only resorts covering exactly the target dates are used. A single file
    holding the whole union wins on its own (site first): the transition
    old-site superset, and a superset edition such as Hokkaido 18/14 where
    the app file is absent, corrupt or from another generation (e.g. an
    interrupted write) -- the app file is then re-derived from that one
    generation. Otherwise the files must be one generation (same
    generated_at, agreeing on shared resorts), as in the Shinetsu 45/45
    steady state where the union exists only together. A missing side that
    held unique resorts cannot be invented: return None so the caller falls
    back to the other provider.
    """
    want=[d.isoformat() for d in target_dates]; slugs={r["slug"] for r in cfg["resorts"]}
    def covers(v):
        return isinstance(v,dict) and isinstance(v.get("days"),list) and all(isinstance(x,dict) for x in v["days"]) \
            and [x.get("d") for x in v["days"]]==want
    paths=[Path(site_root)/cfg["output"]]
    if cfg.get("app_output"): paths.append(Path(site_root)/cfg["app_output"])
    files=[]
    for path in paths:
        try: old=json.loads(path.read_text(encoding="utf-8"))
        except Exception:  # noqa: BLE001
            continue
        if not isinstance(old,dict) or old.get("edition",cfg["edition"])!=cfg["edition"] \
                or not isinstance(old.get("resorts"),dict): continue
        ok={k:v for k,v in old["resorts"].items() if k in slugs and covers(v)}
        if ok: files.append((old,ok))
    for old,ok in files:
        if set(ok)==slugs:
            base=copy.deepcopy(old); base["resorts"]=ok; return base
    if not files or len({old.get("generated_at") for old,_ in files})!=1: return None
    resorts={}
    for _,ok in files:
        for k,v in ok.items():
            if k in resorts and resorts[k]!=v: return None
            resorts[k]=v
    if set(resorts)!=slugs: return None
    base=copy.deepcopy(files[0][0]); base["resorts"]=resorts; return base

def write_json_atomic(path,obj):
    path.parent.mkdir(parents=True,exist_ok=True); tmp=path.with_name(path.name+".tmp")
    tmp.write_text(json.dumps(obj,ensure_ascii=False,indent=2),encoding="utf-8"); tmp.replace(path)

def write_outputs(cfg,site_root,output):
    site,app=split_outputs(cfg,output)
    # App first: an interruption can leave site old/absent, never app with excluded slugs.
    if app is not None: write_json_atomic(Path(site_root)/cfg["app_output"],app)
    write_json_atomic(Path(site_root)/cfg["output"],site)
    return site,app

def main():
    ap=argparse.ArgumentParser()
    ap.add_argument("--edition",choices=["shinetsu","hokkaido","tohoku","hokuriku","kansai"],default="shinetsu")
    ap.add_argument("--config-dir",default=str(ROOT/"config"))
    ap.add_argument("--site-root",default=str(ROOT/"site"))
    ap.add_argument("--skip-jan",action="store_true")
    a=ap.parse_args()
    cfg=json.loads((Path(a.config_dir)/f"{a.edition}.json").read_text(encoding="utf-8"))
    today=datetime.now(JST).date()
    target_dates=[today+timedelta(days=i) for i in range(1,FORECAST_DAYS+1)]
    out_path=Path(a.site_root)/cfg["output"]
    try:
        hourly_by,source=fetch_open_meteo(cfg,target_dates)
    except Exception as e:  # noqa: BLE001  ProviderStop含む。Open-Meteoへは二度と行かない
        print(f"Open-Meteo 失敗 ({e})",file=sys.stderr)
        kept=kept_union(cfg,a.site_root,target_dates)
        if kept is not None:
            # Re-split the kept generation: applies current site/app rosters,
            # never invents a resort neither file held.
            write_outputs(cfg,a.site_root,kept)
            print("同じ対象日の前回データを残します",file=sys.stderr); return 0
        print("対象日がずれているため別提供元 MET Norway に切り替えます",file=sys.stderr)
        hourly_by,source=fetch_met_norway(cfg,target_dates)  # 403/429なら即失敗終了
    src="om" if source=="Open-Meteo" else "met"
    now=datetime.now(JST)
    resorts_out=build_resorts(cfg,hourly_by,today,target_dates,src,now.date())
    output={"edition":cfg["edition"],"generated_at":now.isoformat(timespec="seconds"),
      "generated_label":now.strftime("%Y年%-m月%-d日 %H:%M JST"),"source":source,
      "open_meteo_models":cfg.get("open_meteo_models") if source=="Open-Meteo" else None,
      "resorts":resorts_out,"jan":{} if a.skip_jan else fetch_jan(cfg)}
    site_out,app_out=write_outputs(cfg,a.site_root,output)
    print(f"{out_path} を書き出しました (edition={cfg['edition']} source={source} "
          f"resorts={len(resorts_out)} site_resorts={len(site_out['resorts'])} days={len(target_dates)} "
          f"today={sum(r['today'] is not None for r in resorts_out.values())} "
          f"app_resorts={len(app_out['resorts']) if app_out else '-'})",file=sys.stderr)
    return 0

if __name__=="__main__":
    sys.exit(main())
