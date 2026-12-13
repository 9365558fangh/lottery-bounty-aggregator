#!/usr/bin/env python3
"""每日同步 make.fun 公开悬赏到 data.json。

只用公开 API，不用任何密钥：
- GET https://make.fun/api/competitions?status=open（分页）
- GET https://make.fun/api/competitions/<slug>/requirements（看 prerequisites）
只保留：报名费为 null 或 0、未截止、无真门槛的场次。
真门槛指：需要第三方账号（如公开 X 账号）、需要 USDC 或付费。
Node.js、浏览器等纯工具要求不算门槛（做代码悬赏的常规环境）。
6 条 B站免费抽奖是人工核对后写死的，从现有 data.json 里原样保留，不动。
用法：python3 scripts/sync.py [--data data.json]
"""
import argparse
import json
import subprocess
import sys
import time
import urllib.parse
from datetime import datetime, timezone, timedelta

API = "https://make.fun/api/competitions"
CST = timezone(timedelta(hours=8))


def get_json(url, timeout=60):
    """用 curl 拉 JSON（urllib 在 chunked 大响应上会 IncompleteRead，curl 稳）。
    GitHub Actions 的 ubuntu-latest 自带 curl。"""
    for attempt in range(3):
        r = subprocess.run(
            ["curl", "-sS", "--max-time", str(timeout), "--retry", "2",
             "-A", "lottery-bounty-aggregator/1.0", url],
            capture_output=True, text=True)
        if r.returncode == 0 and r.stdout.strip():
            try:
                return json.loads(r.stdout)
            except json.JSONDecodeError as e:
                print(f"WARN bad JSON from {url}: {e}", file=sys.stderr)
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"GET failed after retries: {url} :: {r.stderr.strip()[:200]}")


def fetch_open():
    items, cursor = [], None
    while True:
        url = API + "?status=open"
        if cursor:
            url += "&cursor=" + urllib.parse.quote(cursor, safe="")
        page = get_json(url)
        items.extend(page.get("items", []))
        cursor = page.get("next_cursor")
        if not cursor:
            break
        time.sleep(0.5)
    return items


def _has_required(items):
    """某类前置条件里是否有必填项。required 缺失按必填算，只有明确
    required=false 才算可选项。"""
    if isinstance(items, dict):
        return bool(items.get("required", True))
    if isinstance(items, list):
        return any(
            isinstance(it, dict) and bool(it.get("required", True))
            for it in items
        )
    return bool(items)


def has_real_barrier(slug):
    """真门槛才拦：必填的第三方账号（如公开 X 账号）、USDC/付费、或除
    software 之外的其他前置条件段里的必填项。Node.js、浏览器等纯工具
    要求（software）和明确的可选项（required=false）不拦。
    拉取失败时放行并打印警告。"""
    try:
        d = get_json(f"{API}/{slug}/requirements", timeout=30)
    except Exception as e:  # noqa: BLE001 - 网络抖动不阻塞整轮同步
        print(f"WARN requirements failed for {slug}: {e}", file=sys.stderr)
        return False
    p = d.get("prerequisites") or {}
    if _has_required(p.get("accounts")):
        return True
    for k, v in p.items():
        if k in ("as_of", "label", "summary", "software", "accounts", "if_unmet"):
            continue
        if _has_required(v):
            return True
    label = ((p.get("label") or "") + " " + (p.get("summary") or "")).lower()
    if "usdc" in label or "account" in label or "payment" in label:
        return True
    return False


def clean_text(s, limit=120):
    s = " ".join((s or "").split())
    return s[:limit] + ("…" if len(s) > limit else "")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data.json")
    args = ap.parse_args()

    with open(args.data, encoding="utf-8") as f:
        old = json.load(f)
    lotteries = [x for x in old.get("listings", []) if x.get("kind") == "lottery"]

    now_utc = datetime.now(timezone.utc)
    now_cst = datetime.now(CST)

    items = fetch_open()
    free = [
        i for i in items
        if i.get("status") == "open"
        and i.get("entryFeeUsd") in (None, 0)
        and i.get("deadline")
        and datetime.fromisoformat(i["deadline"].replace("Z", "+00:00")) > now_utc
    ]
    bounties, skipped = [], []
    for i in free:
        if has_real_barrier(i["slug"]):
            skipped.append(i["slug"])
            continue
        skills = i.get("skills") or []
        bounties.append({
            "id": "makefun-" + i["slug"],
            "kind": "bounty",
            "source_key": "makefun:" + i["slug"],
            "title": i["title"],
            "host": (i.get("sponsor") or {}).get("name") or "",
            "url": "https://make.fun" + (i.get("url") or ("/bounty/" + i["slug"])),
            "category": i.get("category") or "",
            "conditions": " · ".join(skills) if skills else clean_text(i.get("summary") or ""),
            "note": None,
            "reward_usd": i.get("rewardAmount"),
            "entry_fee_usd": i.get("entryFeeUsd"),
            "submissions": i.get("submissionCount"),
            "paid_places": i.get("paidPlaces"),
            "ends_at": i.get("deadline"),
            "time_label": None,
        })
        time.sleep(0.25)

    data = {
        "generated_at": now_cst.strftime("%Y-%m-%dT%H:%M:%S+08:00"),
        "generated_at_display": now_cst.strftime("%Y年%-m月%-d日 %H:%M"),
        "sources": old.get("sources", {
            "bilibili": "B站免费抽奖逐条核对原动态（2026-12-11 核对）",
            "makefun": "make.fun 公开接口 https://make.fun/api/competitions?status=open",
        }),
        "listings": lotteries + bounties,
    }
    with open(args.data, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    pool = round(sum(b["reward_usd"] or 0 for b in bounties), 2)
    print(f"open={len(items)} free+future={len(free)} kept={len(bounties)} "
          f"skipped_barrier={len(skipped)} lotteries={len(lotteries)} pool=${pool}")
    if skipped:
        print("skipped:", ", ".join(skipped))


if __name__ == "__main__":
    main()
