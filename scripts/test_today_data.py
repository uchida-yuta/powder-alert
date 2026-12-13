#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""当日分 (resorts[].today) の生成テスト。ネットワークなし・合成データのみ。

  python3 scripts/test_today_data.py

固定する契約:
- days は明日先頭9日のまま (当日は入らない、並びも数字も従来の集計そのまま)
- today は days の1日分と同形で、同じ集計・同じ確率式
- 必要時間帯の欠測 / 経過分の無い経路 / 日付境界のずれでは today を null にし (フィールドは常に出す)、
  days は止めない。0や部分集計で埋めない
- 既存フォールバック (同じ対象日の前回ファイルを残す) は today の有無で変わらない
"""
import importlib.util
import json
import tempfile
import unittest
from datetime import date, datetime, timedelta
from pathlib import Path

spec = importlib.util.spec_from_file_location(
    "fetch_forecast", Path(__file__).resolve().parent / "fetch_forecast.py")
ff = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ff)

TODAY = date(2027, 1, 11)
TARGETS = [TODAY + timedelta(days=i) for i in range(1, ff.FORECAST_DAYS + 1)]
CFG = {"edition": "shinetsu", "resorts": [
    {"slug": "a", "name_ja": "A", "prefecture_ja": "新潟", "lat": 1, "lon": 2,
     "elev_m": 1000, "area": "yuzawa"},
    {"slug": "b", "name_ja": "B", "prefecture_ja": "北海道", "lat": 3, "lon": 4,
     "elev_m": 900, "area": "niseko-rusutsu"},
]}
DAY_KEYS = ["d", "pct", "snow", "pr", "ts", "tmin", "wmax", "wmorn", "cmorn", "theday", "src"]


def hourly(snow=1.0, wind=3.0, cloud=10.0, start=None):
    """当日+9日分の必要時間帯を全て持つ合成 hourly。start 以前は落とす。"""
    out = {}
    for t in ff.required_hours([TODAY] + TARGETS):
        if start is not None and t < start:
            continue
        out[t] = {"snow_cm": snow, "precip": 1.0, "temp": -6.0, "wind": wind, "cloud": cloud}
    return out


def build(hourly_by, generated=TODAY, src="om"):
    return ff.build_resorts(CFG, hourly_by, TODAY, TARGETS, src, generated)


class TodayData(unittest.TestCase):
    def test_days_unchanged_and_today_added(self):
        h = {"a": hourly(), "b": hourly(snow=0.2)}
        out = build(h)
        for slug in ("a", "b"):
            self.assertEqual([d["d"] for d in out[slug]["days"]],
                             [d.isoformat() for d in TARGETS])
            self.assertNotIn(TODAY.isoformat(), [d["d"] for d in out[slug]["days"]])
            # days の数字は従来の集計そのまま
            for d, target in zip(out[slug]["days"], TARGETS):
                self.assertEqual(d, {**ff.aggregate_window(h[slug], target), "src": "om"})
            # today は同形・同式で当日
            self.assertEqual(list(out[slug]["today"]), DAY_KEYS)
            self.assertEqual(out[slug]["today"],
                             {**ff.aggregate_window(h[slug], TODAY), "src": "om"})
            self.assertEqual(out[slug]["today"]["d"], TODAY.isoformat())
            self.assertIsInstance(out[slug]["today"]["theday"], bool)
            self.assertIsNotNone(out[slug]["today"]["wmorn"])
            self.assertIsNotNone(out[slug]["today"]["cmorn"])

    def test_missing_hour_nulls_today_for_that_resort_only(self):
        a = hourly()
        del a[datetime(2027, 1, 10, 20, tzinfo=ff.JST)]  # 前日夜の1時間欠け
        out = build({"a": a, "b": hourly()})
        self.assertIsNone(out["a"]["today"])
        self.assertEqual(len(out["a"]["days"]), 9)  # 表示用9日間は止めない
        self.assertIsNotNone(out["b"]["today"])

    def test_null_value_nulls_today_not_zero_filled(self):
        for key in ("snow_cm", "temp", "wind", "cloud"):
            a = hourly()
            a[datetime(2027, 1, 11, 9, tzinfo=ff.JST)][key] = None  # 朝の欠測
            self.assertIsNone(ff.today_entry(a, TODAY, "om"), key)

    def test_future_only_route_nulls_today(self):
        # MET Norway 型: 実行時刻 (04:00) 以降しか無い。経過分が無い当日は作らない
        a = hourly(start=datetime(2027, 1, 11, 4, tzinfo=ff.JST))
        self.assertIsNone(ff.today_entry(a, TODAY, "met"))

    def test_date_boundary_mismatch_nulls_today(self):
        out = build({"a": hourly(), "b": hourly()}, generated=TODAY + timedelta(days=1))
        self.assertTrue(all(r["today"] is None for r in out.values()))
        self.assertTrue(all(len(r["days"]) == 9 for r in out.values()))

    def test_existing_covers_ignores_today_presence(self):
        resorts = build({"a": hourly(), "b": hourly()})
        with tempfile.TemporaryDirectory() as td:
            p = Path(td) / "data.json"
            for label, mutate in [
                ("today入り", lambda r: r),
                ("today=null", lambda r: {k: {**v, "today": None} for k, v in r.items()}),
                ("旧形式 today無し", lambda r: {k: {x: y for x, y in v.items() if x != "today"}
                                              for k, v in r.items()}),
            ]:
                p.write_text(json.dumps({"edition": "shinetsu", "resorts": mutate(resorts)}),
                             encoding="utf-8")
                self.assertTrue(ff.existing_covers(p, CFG, TARGETS), label)
            # 対象日が1日ずれた前回ファイル (04:00 の朝に残る前夜分) はカバーしない
            p.write_text(json.dumps({"edition": "shinetsu", "resorts": resorts}), encoding="utf-8")
            shifted = [d + timedelta(days=1) for d in TARGETS]
            self.assertFalse(ff.existing_covers(p, CFG, shifted))


if __name__ == "__main__":
    unittest.main(verbosity=2)
