#!/usr/bin/env python3
"""AI向けファイル生成: summaries.json と llms.txt (2026-12-22)。

予報データ自動更新ワークフロー (.github/workflows/update.yml) の中で、
予報JSONの再生成後に実行される。入力は版ごとのサイト用予報JSON
(config/<版>.json の output) と /status.json と config (表示名・ロスター)。
出力:
  - summaries.json (ルート): 全100場の要約文 {slug: {ja, en, edition}}。
    詳細ページが /detail-extras.js 経由で読み、ページ上部に1行出す。
    AIクローラ向けにもそのまま読める形で公開する。
  - llms.txt (ルート): AI向けのサイト案内。ロスターとURL一覧は
    config から生成するので、場の増減に自動で追随する。

要約文のルール (サイト表示側の paStatus / paPick と同じ判定):
  - 営業状態で「滑れる日」(eligible) だけを本命/THE DAY の対象にする。
    オープン前・一時休止・シーズン終了の場は、その状態を正直に書く。
  - THE DAY は予報JSONの theday フラグ (既存の定義どおり)。
  - 本命の日は eligible な日の中で確率最大の日 (同率は新雪が多い方)。
    確率30%以上で「本命の日」と言う。30%未満しか無い期間は
    「本命の日はまだ出ていません」と書く (最高確率が10%以上なら添える)。
  - 2番手は、本命と別の日で確率30%以上の日があれば1つだけ添える。
文章はデータの言い換えだけ。根雪・営業状態の既存の一文とは別枠で、
矛盾する内容 (営業していない場を本命扱い等) は出さない。
"""
import argparse
import json
import re
import sys
from datetime import date
from pathlib import Path

EDITIONS = ["shinetsu", "hokkaido", "tohoku", "hokuriku", "kansai"]
EDITION_LABEL_JA = {
    "shinetsu": "群馬・長野・新潟",
    "hokkaido": "北海道",
    "tohoku": "東北",
    "hokuriku": "北陸・飛騨",
    "kansai": "関西",
}
EDITION_LABEL_EN = {
    "shinetsu": "Gunma / Nagano / Niigata",
    "hokkaido": "Hokkaido",
    "tohoku": "Tohoku",
    "hokuriku": "Hokuriku & Hida",
    "kansai": "Kansai",
}
BASE = "https://powpowpow.jp"
WD_JA = ["月", "火", "水", "木", "金", "土", "日"]  # weekday(): Mon=0
MO_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun",
         "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
WD_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]


def edition_url(ed, en=False, slug=None):
    parts = []
    if en:
        parts.append("en")
    if ed != "shinetsu":
        parts.append(ed)
    if slug:
        parts += ["resorts", slug]
    return BASE + ("/" + "/".join(parts) if parts else "") + "/"


def fmt_num(v, digits=1):
    """21.0 -> '21', 2.5 -> '2.5' (サイト表示の『約21cm』表記に合わせる)。"""
    if v is None:
        return "—"
    f = float(v)
    if f == int(f):
        return str(int(f))
    return str(round(f, digits))


def fmt_date_ja(iso):
    d = date.fromisoformat(iso)
    return f"{d.month}月{d.day}日（{WD_JA[d.weekday()]}）"


def fmt_date_en(iso):
    d = date.fromisoformat(iso)
    return f"{WD_EN[d.weekday()]} {MO_EN[d.month - 1]} {d.day}"


def status_eligible(entry, day_iso):
    """詳細ページの paStatus(slug, date).eligible と同じ判定。

    戻り値: (eligible: bool, key: str)。台帳に無い場・未知の値は外さない。
    """
    if not entry or not day_iso:
        return True, "open"
    st = entry.get("status")
    if st == "pre_open":
        po = entry.get("planned_open")
        if not po or day_iso < po:
            return False, "pre"
        return True, "pre-planned"
    if st == "suspended":
        rp = entry.get("reopen_planned")
        if not rp or day_iso < rp:
            return False, "suspended"
        return True, "suspended-planned"
    if st == "partial":
        return True, "partial"
    if st == "season_closed":
        pc = entry.get("planned_close")
        if pc and day_iso <= pc:
            return True, "open"
        return False, "season-closed"
    if st == "closed_season":
        return False, "closed-season"
    return True, "open"


def pick_best(days):
    """paPick と同じ: 確率最大、同率は新雪が多い方。"""
    best = None
    for x in days:
        if best is None or x["pct"] > best["pct"] or (
            x["pct"] == best["pct"] and (x.get("snow") or 0) > (best.get("snow") or 0)
        ):
            best = x
    return best


def closed_sentence(name_ja, name_en, entry):
    """eligible な日が1日も無い場の文。状態をそのまま書く。"""
    st = (entry or {}).get("status")
    if st == "suspended":
        rp = entry.get("reopen_planned")
        if rp:
            return (
                f"{name_ja}はいま一時休止中です（{fmt_date_ja(rp)}再開予定）。予報だけ先に出しています。",
                f"{name_en} is temporarily closed (planned to reopen {fmt_date_en(rp)}). The forecast is up first.",
            )
        return (
            f"{name_ja}はいま一時休止中です。予報だけ先に出しています。",
            f"{name_en} is temporarily closed. The forecast is up first.",
        )
    if st == "season_closed":
        return (
            f"{name_ja}の今シーズンの営業は終了しました。",
            f"{name_en} has closed for the season.",
        )
    if st == "closed_season":
        return (
            f"{name_ja}は今季休業です。",
            f"{name_en} is closed this season.",
        )
    # pre_open (およびフォールバック)
    po = (entry or {}).get("planned_open")
    if po:
        return (
            f"{name_ja}はまだオープン前です（{fmt_date_ja(po)}オープン予定）。予報だけ先に出しています。",
            f"{name_en} is not open yet (planned opening {fmt_date_en(po)}). The forecast is up first.",
        )
    return (
        f"{name_ja}はまだオープン前です。予報だけ先に出しています。",
        f"{name_en} is not open yet. The forecast is up first.",
    )


def build_sentence(name_ja, name_en, days, entry):
    eligible = [x for x in days if status_eligible(entry, x["d"])[0]]
    if not eligible:
        return closed_sentence(name_ja, name_en, entry)
    best = pick_best(eligible)
    rest = [x for x in eligible if x["d"] != best["d"] and (x.get("pct") or 0) >= 30]
    second = pick_best(rest) if rest else None

    ja_parts = [f"{name_ja}のパウダー予報。"]
    en_parts = [f"Powder forecast for {name_en}."]
    detail_ja = (
        f"（確率{best['pct']}%、新雪約{fmt_num(best.get('snow'))}cm、"
        f"朝の風{fmt_num(best.get('wmorn'))}m/s）"
    )
    detail_en = (
        f"(odds {best['pct']}%, about {fmt_num(best.get('snow'))} cm of new snow, "
        f"morning wind {fmt_num(best.get('wmorn'))} m/s)"
    )
    if best.get("theday"):
        ja_parts.append(f"{fmt_date_ja(best['d'])}がTHE DAY{detail_ja}です。")
        en_parts.append(f"{fmt_date_en(best['d'])} is THE DAY {detail_en}.")
    elif best["pct"] >= 30:
        ja_parts.append(f"{fmt_date_ja(best['d'])}が本命の日{detail_ja}です。")
        en_parts.append(f"{fmt_date_en(best['d'])} is the best bet {detail_en}.")
    else:
        ja = "次の9日間、本命の日はまだ出ていません。"
        en = "No standout day in the next 9 days yet."
        if best["pct"] >= 10:
            ja += f"いちばん高いのは{fmt_date_ja(best['d'])}の{best['pct']}%です。"
            en += f" The highest is {fmt_date_en(best['d'])} at {best['pct']}%."
        ja_parts.append(ja)
        en_parts.append(en)
    if second:
        ja_parts.append(f"他に期待できるのは{fmt_date_ja(second['d'])}（{second['pct']}%）です。")
        en_parts.append(f"{fmt_date_en(second['d'])} ({second['pct']}%) is also promising.")
    return "".join(ja_parts), " ".join(en_parts)


def page_title_name(site_root, ed, slug):
    """詳細ページ (日本語) の <title> から表示名を取る。サイト自身の表記に合わせる。"""
    rel = Path() if ed == "shinetsu" else Path(ed)
    path = site_root / rel / "resorts" / slug / "index.html"
    try:
        head = path.read_text(encoding="utf-8", errors="ignore")[:3000]
    except OSError:
        return None
    m = re.search(r"<title>([^<]+)</title>", head)
    if not m:
        return None
    title = m.group(1)
    name = title.split(" 新雪・パウダー予報")[0].strip()
    return name or None


def load_inputs(site_root):
    """(ロスター, 予報, 営業状態) を読む。ロスターは config のサイト側集合。"""
    roster = {}  # slug -> {edition, name_ja, name_en}
    data = {}    # slug -> resort dict (days を含む)
    generated = []
    for ed in EDITIONS:
        cfg_path = site_root / "config" / f"{ed}.json"
        if not cfg_path.exists():
            continue
        cfg = json.loads(cfg_path.read_text(encoding="utf-8"))
        excl = set(cfg.get("site_exclude_slugs") or [])
        out_path = site_root / cfg["output"]
        out = json.loads(out_path.read_text(encoding="utf-8"))
        if out.get("generated_at"):
            generated.append(out["generated_at"])
        for r in cfg["resorts"]:
            if r["slug"] in excl:
                continue
            roster[r["slug"]] = {
                "edition": ed,
                "name_ja": r["name_ja"],
                "name_en": r["name_en"],
            }
            if r["slug"] in out["resorts"]:
                data[r["slug"]] = out["resorts"][r["slug"]]
    status = {}
    status_path = site_root / "status.json"
    if status_path.exists():
        raw = json.loads(status_path.read_text(encoding="utf-8"))
        for e in raw.get("resorts", []):
            status[e["slug"]] = e
    return roster, data, status, (max(generated) if generated else None)


def build_summaries(site_root):
    roster, data, status, generated_at = load_inputs(site_root)
    resorts = {}
    for slug, info in roster.items():
        rdata = data.get(slug)
        if not rdata or not rdata.get("days"):
            continue
        name_ja = page_title_name(site_root, info["edition"], slug) or (
            info["name_ja"] + "スキー場"
        )
        ja, en = build_sentence(
            name_ja, info["name_en"], rdata["days"], status.get(slug)
        )
        resorts[slug] = {"ja": ja, "en": en, "edition": info["edition"]}
    return {"generated_at": generated_at, "resorts": resorts}, roster


def build_llms(site_root, roster):
    by_ed = {ed: [] for ed in EDITIONS}
    for slug, info in roster.items():
        by_ed[info["edition"]].append((slug, info))
    lines = []
    lines.append("# POW ALERT THE DAY（パウダーアラート）")
    lines.append("")
    lines.append(
        "> 日本全国100のスキー場について、夜の降雪と翌朝の条件から"
        "「パウダーが滑れそうな日」の確率を出す予報サイト。"
        "対象は次の9日間、予報は1日4回（4時・10時・16時・22時頃）更新します。"
    )
    lines.append("")
    lines.append("## 予報の考え方")
    lines.append("")
    lines.append(
        "- パウダー確率は、前日15時から朝8時までの夜の降雪量・気温・風と、"
        "朝8〜11時の風から見ます。朝の風が強い日は、雪が多くても確率を下げます"
        "（リフトが止まりやすく、雪も飛ばされるため）。"
    )
    lines.append(
        "- 「本命の日」は、その9日間でいちばん期待できる日の目安。"
        "「THE DAY」は、新雪・風・天気の条件がそろった当たりの日です。"
    )
    lines.append(
        "- 営業状態（オープン前・一時休止・一部営業など）は各ページと "
        "/status.json に出しています。滑れる日だけを本命・THE DAY の対象にします。"
    )
    lines.append("- 気象データの出典は Open-Meteo（予備に MET Norway）です。")
    lines.append(
        "- 全スキー場の要約文（本命の日・THE DAY・確率）をJSONでも公開しています: "
        f"{BASE}/summaries.json （予報の更新に合わせて自動で更新されます）"
    )
    lines.append(
        "- iPhoneアプリ「POW ALERT THE DAY パウダー予報」もあります"
        "（本命の日と THE DAY の通知つき）: "
        "https://apps.apple.com/jp/app/pow-alert-the-day/id6846744815"
    )
    lines.append("")
    lines.append("## 地方トップ（日本語）")
    lines.append("")
    for ed in EDITIONS:
        lines.append(
            f"- [{EDITION_LABEL_JA[ed]}]({edition_url(ed)}): {len(by_ed[ed])}スキー場"
        )
    lines.append("")
    lines.append("## スキー場ページ（日本語）")
    for ed in EDITIONS:
        lines.append("")
        lines.append(f"### {EDITION_LABEL_JA[ed]}")
        lines.append("")
        for slug, info in sorted(by_ed[ed], key=lambda t: t[0]):
            name = page_title_name(site_root, ed, slug) or info["name_ja"]
            lines.append(f"- [{name} 新雪・パウダー予報]({edition_url(ed, slug=slug)})")
    lines.append("")
    lines.append("## Region tops (English)")
    lines.append("")
    for ed in EDITIONS:
        lines.append(
            f"- [{EDITION_LABEL_EN[ed]}]({edition_url(ed, en=True)}): "
            f"{len(by_ed[ed])} resorts"
        )
    lines.append("")
    lines.append("## Ski resort pages (English)")
    for ed in EDITIONS:
        lines.append("")
        lines.append(f"### {EDITION_LABEL_EN[ed]}")
        lines.append("")
        for slug, info in sorted(by_ed[ed], key=lambda t: t[0]):
            lines.append(
                f"- [{info['name_en']} snow & powder forecast]"
                f"({edition_url(ed, en=True, slug=slug)})"
            )
    lines.append("")
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site-root", default=".")
    args = ap.parse_args()
    root = Path(args.site_root)
    summaries, roster = build_summaries(root)
    if len(summaries["resorts"]) != len(roster):
        missing = sorted(set(roster) - set(summaries["resorts"]))
        print(f"警告: 予報データが無い場を除外しました: {missing}", file=sys.stderr)
    (root / "summaries.json").write_text(
        json.dumps(summaries, ensure_ascii=False, indent=1) + "\n", encoding="utf-8"
    )
    (root / "llms.txt").write_text(build_llms(root, roster), encoding="utf-8")
    print(f"summaries.json: {len(summaries['resorts'])}場 / llms.txt 生成完了")


if __name__ == "__main__":
    main()
