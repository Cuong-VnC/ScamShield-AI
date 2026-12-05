#!/usr/bin/env python3
"""Q-05: đo /predict với nhiều người dùng đồng thời. Chỉ dùng thư viện chuẩn.

    python tests/load_predict.py --base http://localhost:8000 --users 1 5 10 20

--fake-ips: mỗi người dùng ảo gửi một CF-Connecting-IP riêng. CHỈ dùng với server chạy local
với RENDER=true; Render thật từ chối header này (Cloudflare trả 403).
"""
import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

# Tên miền hợp lệ, phần lớn ngoài whitelist nên đi qua model.
URLS = ["https://www.mozilla.org", "https://www.cloudflare.com", "https://openai.com",
        "https://www.thegioididong.com", "https://example.com"]


def call(base, url, ip, timeout):
    headers = {"Content-Type": "application/json", "User-Agent": "scamshield-load-test"}
    if ip:
        headers["CF-Connecting-IP"] = ip
    request = urllib.request.Request(f"{base}/predict", json.dumps({"url": url}).encode(), headers)
    start = time.monotonic()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            response.read()
            outcome = response.status
    except urllib.error.HTTPError as exc:
        outcome = exc.code
    except OSError as exc:
        outcome = type(exc).__name__
    return outcome, time.monotonic() - start


def percentile(values, q):
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, int(q * len(ordered)))] if ordered else float("nan")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", default="http://localhost:8000")
    parser.add_argument("--users", type=int, nargs="+", default=[1, 5, 10, 20])
    parser.add_argument("--requests", type=int, default=3, help="số lượt mỗi người dùng")
    parser.add_argument("--timeout", type=float, default=120)
    parser.add_argument("--pause", type=float, default=10, help="nghỉ giữa các mức tải (giây)")
    parser.add_argument("--fake-ips", action="store_true")
    args = parser.parse_args()
    sys.stdout.reconfigure(encoding="utf-8")  # console Windows (cp125x) không in được tiếng Việt

    print("| Người dùng | Lượt | 200 | 503 | 429 | Khác | p50 200 (s) | p95 200 (s) | Max 200 (s) |")
    print("|---|---|---|---|---|---|---|---|---|")
    for level, users in enumerate(args.users):
        def user(n):
            ip = f"11.{level}.0.{n + 1}" if args.fake_ips else None
            return [call(args.base, URLS[(n + i) % len(URLS)], ip, args.timeout)
                    for i in range(args.requests)]

        with ThreadPoolExecutor(users) as pool:
            results = [item for batch in pool.map(user, range(users)) for item in batch]
        codes = Counter(code for code, _ in results)
        ok = [secs for code, secs in results if code == 200]
        other = {k: v for k, v in codes.items() if k not in (200, 503, 429)}
        stats = " | ".join(f"{percentile(ok, q):.2f}" for q in (0.5, 0.95, 1.0))
        print(f"| {users} | {len(results)} | {codes[200]} | {codes[503]} | {codes[429]} | "
              f"{other or 0} | {stats} |", flush=True)
        time.sleep(args.pause)


if __name__ == "__main__":
    main()
