#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
パウダーアラート: 予報取得 + パウダー確率計算スクリプト

- 主経路: Open-Meteo forecast API（キー不要、標高指定つき）
- 予備経路: MET Norway Locationforecast 2.0 compact（キー不要）
  Open-Meteo がエラー（レート制限など）のときは、既存 data.json が今回と
  同じ対象日をカバーしていれば前回データを残し（数字の急な跳ねを防ぐ）、
  対象日がずれている場合だけ予備経路に切り替える。
- 結果はリポジトリ直下の data.json に書き出す。
- Python 標準ライブラリのみで動作する（追加インストール不要）。

確率の考え方（詳細は README.md と サイト内「確率の出し方」参照）:
  各日について「前日15:00〜当日08:00 (JST)」のウィンドウで集計する。
  1) 新雪量(cm) → ベース点（単調増加のカーブ）
  2) 降雪時間帯の平均気温で加点/減点（寒いほど軽い雪 = パウダー）
  3) ウィンドウ内の最大風速で減点（強風は雪を飛ばし、雪面を固める）
  4) 当日朝（08:00〜11:00）の最大風速で減点＋頭打ち
     （夜に降っても翌朝が爆風ならリフトが止まり、パウダーを滑れないため。
      ゴンドラは15m/s前後で運休が多いことを目安に、15m/s以上は上限49%、
      18m/s以上は上限29%に抑える）
  5) 0〜100 に丸めて確率(%)とする

THE DAY 判定（ページで金のラベルを付ける最上位の日）:
  新雪15cm以上 ＋ 当日朝の最大風速 8m/s未満 ＋ 当日朝の平均雲量 30%以下
  ＋ 確率50%以上 をすべて満たすとき theday=True。
  （「夜降って、翌朝は風もなく晴れ」が本人の定義）
"""

import json
import math
import sys
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from pathlib import Path

JST = timezone(timedelta(hours=9))

# ---------------------------------------------------------------------------
# 対象スキー場 (キー, 名前, 都道府県, 緯度, 経度, 評価標高m, エリア)
# 座標・標高・area は Claude アーティファクト (artifact-v2) の DATA と同一。
# data.json ではこのキーの dict として出力する（ページ側 DATA と同じ形）。
# ---------------------------------------------------------------------------
RESORTS = [
    ("kagura",       "かぐら",         "新潟", 36.845, 138.765, 1500, "yuzawa"),
    ("naeba",        "苗場",           "新潟", 36.790, 138.785, 1400, "yuzawa"),
    ("marunuma",     "丸沼高原",       "群馬", 36.814, 139.330, 1800, "gunma"),
    ("tambara",      "たんばら",       "群馬", 36.790, 139.060, 1350, "gunma"),
    ("hotaigi",      "宝台樹",         "群馬", 36.833, 139.050, 1200, "gunma"),
    ("nozawa",       "野沢温泉",       "長野", 36.920, 138.450, 1200, "nozawa"),
    ("hakuba",       "白馬八方尾根",   "長野", 36.700, 137.830, 1400, "hakuba"),
    ("myoko",        "妙高杉ノ原",     "新潟", 36.855, 138.155, 1300, "myoko"),
    ("kawaba",       "川場",           "群馬", 36.740, 139.120, 1500, "gunma"),
    ("gala",         "GALA湯沢",       "新潟", 36.950, 138.807, 1000, "yuzawa"),
    ("iwappara",     "岩原",           "新潟", 36.918, 138.817,  850, "yuzawa"),
    ("ishiuchi",     "石打丸山",       "新潟", 36.970, 138.790,  750, "yuzawa"),
    ("maiko",        "舞子",           "新潟", 36.985, 138.830,  750, "yuzawa"),
    ("kandatsu",     "神立",           "新潟", 36.955, 138.842,  850, "yuzawa"),
    ("akakurakanko", "赤倉観光",       "新潟", 36.885, 138.178, 1300, "myoko"),
    ("akakuraonsen", "赤倉温泉",       "新潟", 36.902, 138.172, 1000, "myoko"),
    ("arai",         "アライ",         "新潟", 36.990, 138.180, 1000, "myoko"),
    # --- 2026-12-04 追加分（21場 → 37場） ---
    ("tenjindaira",  "谷川岳天神平",   "群馬", 36.812, 138.963, 1400, "gunma"),
    ("manza",        "万座温泉",       "群馬", 36.642, 138.512, 1900, "gunma"),
    ("goryu",        "白馬五竜",       "長野", 36.663, 137.845, 1300, "hakuba"),
    ("hakuba47",     "白馬47",         "長野", 36.670, 137.855, 1200, "hakuba"),
    ("iwatake",      "白馬岩岳",       "長野", 36.711, 137.852, 1100, "hakuba"),
    ("cortina",      "白馬コルチナ",   "長野", 36.767, 137.842, 1200, "hakuba"),
    ("norikura",     "白馬乗鞍",       "長野", 36.754, 137.853, 1100, "hakuba"),
    ("tsugaike",     "栂池高原",       "長野", 36.743, 137.819, 1400, "hakuba"),
    ("madarao",      "斑尾高原",       "長野", 36.855, 138.288, 1100, "nozawa"),
    ("togakushi",    "戸隠",           "長野", 36.754, 138.085, 1400, "nozawa"),
    ("kurohime",     "黒姫高原",       "長野", 36.815, 138.155, 1000, "myoko"),
    # --- 2026-12-13 追加分：片品3場 ---
    # オグナほたかスキー場（片品村花咲字武尊山、1200〜1828m）／
    # 四季の森ホワイトワールド尾瀬岩鞍（1006〜1703m）／スノーパーク尾瀬戸倉（1080〜1420m）。
    # 評価標高は既存の流儀どおり標高範囲の中間を50mで丸めた値。
    ("ogna",         "オグナほたか",   "群馬", 36.782, 139.166, 1500, "gunma"),
    ("iwakura",      "尾瀬岩鞍",       "群馬", 36.822, 139.210, 1350, "gunma"),
    ("tokura",       "尾瀬戸倉",       "群馬", 36.852, 139.245, 1250, "gunma"),
    # --- 2026-12-13 追加分：軽井沢・ノルン水上を外し、非圧雪・豪雪系9場を追加 ---
    # 奥只見は二期営業（厳冬期クローズ）だが、雪の予報自体は通常どおり出す。
    # ホワイトバレーみなかみは営業休止のため入れない。
    ("sekionsen",     "関温泉", "新潟", 36.906, 138.160, 1050, "myoko"),
    ("okutadami",     "奥只見", "新潟", 37.162, 139.247, 1000, "yuzawa"),
    ("sakae",         "さかえ倶楽部", "長野", 36.996, 138.565,  600, "nozawa"),
    ("charmant",      "シャルマン火打", "新潟", 37.004, 138.070,  750, "myoko"),
    ("yamaboku",      "ヤマボク", "長野", 36.668, 138.461, 1650, "nozawa"),
    ("okutone",       "奥利根", "群馬", 36.799, 139.009,  900, "gunma"),
    ("hakkaisan",     "八海山", "新潟", 37.111, 138.978,  750, "yuzawa"),
    ("kashimayari",   "鹿島槍", "長野", 36.599, 137.824, 1100, "hakuba"),
    ("palcall",       "パルコール嬬恋", "群馬", 36.557, 138.448, 1750, "gunma"),
    # --- 2026-12-13 最終形（45場）：志賀高原を奥志賀へ差し替え、竜王・戸狩温泉・
    # キューピットバレイ・松之山温泉を追加（湯沢高原・湯沢中里・上越国際・水上高原・
    # 池の平温泉・タングラムは外した）。戸狩の評価標高は出典で範囲が割れるため地形系の600m。
    ("okushiga",  "奥志賀", "長野", 36.770, 138.523, 1750, "nozawa"),
    ("ryuoo",     "竜王", "長野", 36.785, 138.456, 1400, "nozawa"),
    ("togari",    "戸狩温泉", "長野", 36.932, 138.388,  600, "nozawa"),
    ("cupid",     "キューピットバレイ", "新潟", 37.055, 138.485,  700, "myoko"),
    ("matsunoyama","松之山温泉", "新潟", 37.052, 138.598,  550, "yuzawa"),
]
assert len(RESORTS) == 45, len(RESORTS)

FORECAST_DAYS = 9          # 明日を先頭に何日分を出すか（アーティファクト DATA と同じ並び）
WINDOW_START_HOUR = 15     # 前日15:00 から
WINDOW_END_HOUR = 8        # 当日08:00 まで

USER_AGENT = "PowderAlert/1.0 (powder-alert-site; daily forecast updater)"
HTTP_TIMEOUT = 30

WEEKDAYS_JA = ["月", "火", "水", "木", "金", "土", "日"]


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------
def http_get_json(url, user_agent=None):
    req = urllib.request.Request(url)
    req.add_header("User-Agent", user_agent or "PowderAlert/1.0")
    req.add_header("Accept", "application/json")
    with urllib.request.urlopen(req, timeout=HTTP_TIMEOUT) as resp:
        return json.loads(resp.read().decode("utf-8"))


# ---------------------------------------------------------------------------
# 確率計算
# ---------------------------------------------------------------------------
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


# ---------------------------------------------------------------------------
# Open-Meteo（主経路）
# ---------------------------------------------------------------------------
def fetch_open_meteo():
    """全場分を1リクエストで取得し、{キー: hourly} を返す。失敗時は例外。"""
    lats = ",".join(str(r[3]) for r in RESORTS)
    lons = ",".join(str(r[4]) for r in RESORTS)
    eles = ",".join(str(r[5]) for r in RESORTS)
    url = (
        "https://api.open-meteo.com/v1/forecast"
        f"?latitude={lats}&longitude={lons}&elevation={eles}"
        "&hourly=snowfall,precipitation,temperature_2m,wind_speed_10m,cloud_cover"
        "&wind_speed_unit=ms"
        "&timezone=Asia%2FTokyo"
        # 明日先頭の9日分: 最初のウィンドウ開始は当日15:00、最後は当日+9日 08:00。
        # 時間別データは当日00:00から返るので16時・22時の実行でも経過分は欠けないが、
        # 日付境界のずれにも備えて past_days=1 で前日分も含める
        f"&past_days=1&forecast_days={FORECAST_DAYS + 1}"
    )
    data = http_get_json(url)
    if isinstance(data, dict):  # 1地点だけのときは dict で返る
        data = [data]
    if len(data) != len(RESORTS):
        raise RuntimeError(f"Open-Meteo の地点数が不足: {len(data)}/{len(RESORTS)}")

    result = {}
    for resort, loc in zip(RESORTS, data):
        hourly = {}
        times = loc["hourly"]["time"]
        snows = loc["hourly"]["snowfall"]
        precs = loc["hourly"]["precipitation"]
        temps = loc["hourly"]["temperature_2m"]
        winds = loc["hourly"]["wind_speed_10m"]
        clouds = loc["hourly"].get("cloud_cover") or [None] * len(times)
        for tstr, snow, prec, temp, wind, cloud in zip(times, snows, precs, temps, winds, clouds):
            t = datetime.fromisoformat(tstr).replace(tzinfo=JST)
            hourly[t] = {
                "snow_cm": snow,
                "precip": prec,  # mm
                "temp": temp,
                "wind": wind,  # wind_speed_unit=ms 指定なので m/s
                "cloud": cloud,  # 雲量 %
            }
        result[resort[0]] = hourly
    return result, "Open-Meteo"


# ---------------------------------------------------------------------------
# MET Norway（予備経路）
# ---------------------------------------------------------------------------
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


def fetch_met_norway_resort(lat, lon):
    """1場分の MET Norway compact を取得し、hourly dict を返す。"""
    url = ("https://api.met.no/weatherapi/locationforecast/2.0/compact"
           f"?lat={lat}&lon={lon}")
    data = http_get_json(url, user_agent=USER_AGENT)
    hourly = {}
    for entry in data["properties"]["timeseries"]:
        t_utc = datetime.fromisoformat(entry["time"].replace("Z", "+00:00"))
        t = t_utc.astimezone(JST)
        details = entry["data"].get("instant", {}).get("details", {})
        temp = details.get("air_temperature")
        wind = details.get("wind_speed")  # m/s
        cloud = details.get("cloud_area_fraction")  # 雲量 %

        # 降水量: 1時間予報があればそれ、なければ6時間予報を按分
        precip_mm = 0.0
        hours = 1
        d = entry["data"]
        if "next_1_hours" in d and "precipitation_amount" in d["next_1_hours"].get("details", {}):
            precip_mm = d["next_1_hours"]["details"]["precipitation_amount"]
            hours = 1
        elif "next_6_hours" in d and "precipitation_amount" in d["next_6_hours"].get("details", {}):
            precip_mm = d["next_6_hours"]["details"]["precipitation_amount"]
            hours = 6

        per_hour_mm = precip_mm / hours
        for i in range(hours):
            slot = t + timedelta(hours=i)
            snow_cm = per_hour_mm * snow_ratio(temp) / 10.0
            rec = hourly.setdefault(slot, {"snow_cm": 0.0, "precip": 0.0, "temp": None, "wind": None, "cloud": None})
            rec["snow_cm"] += snow_cm
            rec["precip"] += per_hour_mm
            if i == 0:
                rec["temp"] = temp
                rec["wind"] = wind
                rec["cloud"] = cloud
    return hourly


def fetch_met_norway():
    result = {}
    for key, name, _pref, lat, lon, _ele, _area in RESORTS:
        last_err = None
        for attempt in range(2):
            try:
                result[key] = fetch_met_norway_resort(lat, lon)
                last_err = None
                break
            except Exception as e:  # noqa: BLE001
                last_err = e
                time.sleep(1.0)
        if last_err is not None:
            raise RuntimeError(f"MET Norway 取得失敗 ({name}): {last_err}")
        time.sleep(0.3)  # 礼儀として間隔を空ける
    return result, "MET Norway"


# ---------------------------------------------------------------------------
# 日本雪崩ネットワーク（JAN）雪崩情報の最新発表チェック
# 危険度などの本文は転載せず、「最新発表の日時＋リンク」だけを取得する。
# ---------------------------------------------------------------------------
JAN_AREAS = {
    "hakuba": (2, "白馬"),
    "myoko": (3, "妙高"),
    "kth": (4, "かぐら・谷川・武尊"),
}


def fetch_jan():
    import re
    import urllib.request

    out = {}
    for region, (area_id, label) in JAN_AREAS.items():
        list_url = f"https://data.nadare.jp/avalanche_informations?area_id={area_id}"
        try:
            req = urllib.request.Request(list_url, headers={"User-Agent": "powder-alert/1.0"})
            with urllib.request.urlopen(req, timeout=20) as r:
                html = r.read().decode("utf-8", "replace")
            m_date = re.search(r"(\d{4})/(\d{2})/(\d{2}) (\d{2}):(\d{2})", html)
            m_id = re.search(r"/avalanche_informations/(\d+)", html)
            entry = {"label": label, "list": list_url}
            if m_date and m_id:
                entry["date"] = f"{m_date.group(1)}-{m_date.group(2)}-{m_date.group(3)}"
                entry["time"] = f"{m_date.group(4)}:{m_date.group(5)}"
                entry["url"] = f"https://data.nadare.jp/avalanche_informations/{m_id.group(1)}"
            out[region] = entry
            print(f"JAN {label}: {entry.get('date')} {entry.get('time', '')}", file=sys.stderr)
        except Exception as e:  # noqa: BLE001
            print(f"JAN {label} 取得失敗 ({e})", file=sys.stderr)
        time.sleep(0.3)
    return out


# ---------------------------------------------------------------------------
# メイン
# ---------------------------------------------------------------------------
def existing_covers(path, target_dates):
    """既存 data.json が全場・今回と同じ対象日（明日先頭9日）を持つか。"""
    try:
        old = json.loads(path.read_text(encoding="utf-8"))
        resorts = old["resorts"]
        want = [d.isoformat() for d in target_dates]
        return all(
            [day.get("d") for day in resorts[key]["days"]] == want
            for key, *_ in RESORTS
        )
    except Exception:  # noqa: BLE001  欠落・破損・形違いは「カバーしていない」
        return False


def main():
    today = datetime.now(JST).date()
    # アーティファクト DATA と同じく「明日」を先頭に9日分
    target_dates = [today + timedelta(days=i) for i in range(1, FORECAST_DAYS + 1)]

    out_path = Path(__file__).resolve().parent.parent / "data.json"
    source = None
    hourly_by_resort = None
    try:
        hourly_by_resort, source = fetch_open_meteo()
        print("データ取得: Open-Meteo を使用", file=sys.stderr)
    except Exception as e:  # noqa: BLE001
        if existing_covers(out_path, target_dates):
            # 同じ対象日の前回データがある間は、予備データへ切り替えて
            # 数字を跳ねさせない。無変更のまま正常終了し、コミットもスキップされる
            print(f"Open-Meteo 失敗 ({e}) → 同じ対象日の前回データを残します",
                  file=sys.stderr)
            return
        print(f"Open-Meteo 失敗 ({e}) → 対象日がずれているため MET Norway に切り替えます",
              file=sys.stderr)
        hourly_by_resort, source = fetch_met_norway()
        print("データ取得: MET Norway を使用", file=sys.stderr)

    src = "om" if source == "Open-Meteo" else "met"
    resorts_out = {}
    for key, name, pref, lat, lon, alt, area in RESORTS:
        hourly = hourly_by_resort.get(key, {})
        days = []
        for d in target_dates:
            day = aggregate_window(hourly, d)
            day["src"] = src
            days.append(day)
        resort = {
            "name": name,
            "pref": pref,
            "lat": lat,
            "lon": lon,
            "alt": alt,
        }
        if area:
            resort["area"] = area
        resort["days"] = days
        resorts_out[key] = resort

    now = datetime.now(JST)
    output = {
        "generated_at": now.isoformat(timespec="seconds"),
        "generated_label": now.strftime("%Y年%-m月%-d日 %H:%M JST"),
        "source": source,
        "source_note": (
            "主データ: Open-Meteo / 予備: MET Norway Locationforecast 2.0。"
            "snow-forecast.com は精度チェックの基準として使用（公式APIがないため自動取得はしない）。"
        ),
        "resorts": resorts_out,
        "jan": fetch_jan(),
    }

    out_path.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"data.json を書き出しました: {out_path} (source={source})", file=sys.stderr)


if __name__ == "__main__":
    main()
