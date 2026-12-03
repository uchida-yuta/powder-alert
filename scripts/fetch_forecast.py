#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
パウダーアラート: 予報取得 + パウダー確率計算スクリプト

- 主経路: Open-Meteo forecast API（キー不要、標高指定つき）
- 予備経路: MET Norway Locationforecast 2.0 compact（キー不要）
  Open-Meteo がエラー（レート制限など）のとき自動で切り替える。
- 結果はリポジトリ直下の data.json に書き出す。
- Python 標準ライブラリのみで動作する（追加インストール不要）。

確率の考え方（詳細は README.md と サイト内「確率の出し方」参照）:
  各日について「前日15:00〜当日08:00 (JST)」のウィンドウで集計する。
  1) 新雪量(cm) → ベース点（単調増加のカーブ）
  2) 降雪時間帯の平均気温で加点/減点（寒いほど軽い雪 = パウダー）
  3) ウィンドウ内の最大風速で減点（強風は雪を飛ばし、雪面を固める）
  4) 0〜100 に丸めて確率(%)とする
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
# 対象スキー場 (名前, 緯度, 経度, 代表標高m)
# ---------------------------------------------------------------------------
RESORTS = [
    ("かぐら",         36.855, 138.747, 1500),
    ("苗場",           36.792, 138.806, 1400),
    ("GALA湯沢",       36.948, 138.783, 1000),
    ("岩原",           36.933, 138.828,  900),
    ("石打丸山",       36.987, 138.772,  850),
    ("舞子",           37.013, 138.853, 1000),
    ("神立",           36.942, 138.795,  950),
    ("湯沢高原",       36.924, 138.799, 1000),
    ("丸沼高原",       36.832, 139.337, 1750),
    ("たんばら",       36.807, 139.096, 1400),
    ("宝台樹",         36.848, 139.071, 1250),
    ("野沢温泉",       36.923, 138.452, 1400),
    ("志賀高原",       36.702, 138.505, 1900),
    ("白馬八方尾根",   36.702, 137.837, 1500),
    ("妙高杉ノ原",     36.857, 138.157, 1400),
    ("赤倉観光",       36.887, 138.187, 1200),
    ("赤倉温泉",       36.893, 138.180, 1300),
    ("池の平温泉",     36.872, 138.165, 1300),
    ("アライ",         36.971, 138.182, 1400),
    ("軽井沢プリンス", 36.337, 138.599, 1050),
    ("川場",           36.760, 139.110, 1580),
]

FORECAST_DAYS = 9          # 当日を含めて何日分を出すか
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


def powder_probability(snow_cm, avg_temp, max_wind):
    if snow_cm < 0.5:
        return 0
    score = base_points(snow_cm) + temp_adjustment(avg_temp) + wind_adjustment(max_wind)
    return int(round(max(0.0, min(100.0, score))))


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

    probability = powder_probability(snow_total, avg_temp, max_wind)
    return {
        "date": target_date.isoformat(),
        "weekday": WEEKDAYS_JA[target_date.weekday()],
        "probability": probability,
        "snow_cm": round(snow_total, 1),
        "avg_temp": (round(avg_temp, 1) if avg_temp is not None else None),
        "max_wind": (round(max_wind, 1) if max_wind is not None else None),
        "window": f"{start.strftime('%-m/%-d %H:%M')} → {end.strftime('%-m/%-d %H:%M')}",
    }


# ---------------------------------------------------------------------------
# Open-Meteo（主経路）
# ---------------------------------------------------------------------------
def fetch_open_meteo():
    """全場分を1リクエストで取得し、{場名: hourly} を返す。失敗時は例外。"""
    lats = ",".join(str(r[1]) for r in RESORTS)
    lons = ",".join(str(r[2]) for r in RESORTS)
    eles = ",".join(str(r[3]) for r in RESORTS)
    url = (
        "https://api.open-meteo.com/v1/forecast"
        f"?latitude={lats}&longitude={lons}&elevation={eles}"
        "&hourly=snowfall,temperature_2m,wind_speed_10m"
        "&wind_speed_unit=ms"
        "&timezone=Asia%2FTokyo"
        f"&past_days=1&forecast_days={FORECAST_DAYS}"
    )
    data = http_get_json(url)
    if isinstance(data, dict):  # 1地点だけのときは dict で返る
        data = [data]

    result = {}
    for resort, loc in zip(RESORTS, data):
        hourly = {}
        times = loc["hourly"]["time"]
        snows = loc["hourly"]["snowfall"]
        temps = loc["hourly"]["temperature_2m"]
        winds = loc["hourly"]["wind_speed_10m"]
        for tstr, snow, temp, wind in zip(times, snows, temps, winds):
            t = datetime.fromisoformat(tstr).replace(tzinfo=JST)
            hourly[t] = {
                "snow_cm": snow,
                "temp": temp,
                "wind": wind,  # wind_speed_unit=ms 指定なので m/s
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
            rec = hourly.setdefault(slot, {"snow_cm": 0.0, "temp": None, "wind": None})
            rec["snow_cm"] += snow_cm
            if i == 0:
                rec["temp"] = temp
                rec["wind"] = wind
    return hourly


def fetch_met_norway():
    result = {}
    for name, lat, lon, _ele in RESORTS:
        last_err = None
        for attempt in range(2):
            try:
                result[name] = fetch_met_norway_resort(lat, lon)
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
# メイン
# ---------------------------------------------------------------------------
def main():
    today = datetime.now(JST).date()
    target_dates = [today + timedelta(days=i) for i in range(FORECAST_DAYS)]

    source = None
    hourly_by_resort = None
    try:
        hourly_by_resort, source = fetch_open_meteo()
        print("データ取得: Open-Meteo を使用", file=sys.stderr)
    except Exception as e:  # noqa: BLE001
        print(f"Open-Meteo 失敗 ({e}) → MET Norway に切り替えます", file=sys.stderr)
        hourly_by_resort, source = fetch_met_norway()
        print("データ取得: MET Norway を使用", file=sys.stderr)

    resorts_out = []
    for name, lat, lon, ele in RESORTS:
        hourly = hourly_by_resort.get(name, {})
        days = [aggregate_window(hourly, d) for d in target_dates]
        resorts_out.append({
            "name": name,
            "lat": lat,
            "lon": lon,
            "elevation": ele,
            "days": days,
        })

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
    }

    out_path = Path(__file__).resolve().parent.parent / "data.json"
    out_path.write_text(json.dumps(output, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"data.json を書き出しました: {out_path} (source={source})", file=sys.stderr)


if __name__ == "__main__":
    main()
