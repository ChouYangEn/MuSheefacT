#!/usr/bin/env python3
"""Download third-party browser libraries into static/vendor/ for offline use.

URLs and target paths come from config (config.default.json <- config.local.json):
    vendor.vexflow.cdn  -> vendor.vexflow.local   (required by the staff / piano / bass views)
    vendor.jspdf.cdn    -> vendor.jspdf.local     (optional; PDF export falls back to the browser's print dialog)

After downloading, set "vendor": {"vexflow": {"mode": "local"}} in config.local.json to load the local copy first
(the front end also falls back to the local file automatically when the CDN is unreachable).

Usage:
    python scripts/fetch_vendor.py            # everything configured
    python scripts/fetch_vendor.py vexflow    # one library
    python scripts/fetch_vendor.py --force    # re-download even if the file exists
static/vendor/*.js is git-ignored.
"""
from __future__ import annotations

import json
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def _merge(a: dict, b: dict) -> dict:
    out = dict(a)
    for k, v in (b or {}).items():
        out[k] = _merge(out[k], v) if isinstance(out.get(k), dict) and isinstance(v, dict) else v
    return out


def load_config() -> dict:
    cfg: dict = {}
    for name in ("config.default.json", "config.local.json"):
        p = ROOT / name
        if p.exists():
            cfg = _merge(cfg, json.loads(p.read_text(encoding="utf-8")))
    return cfg


def fetch(name: str, spec: dict, force: bool) -> bool:
    url, local = spec.get("cdn") or spec.get("url"), spec.get("local")
    if not url or not local:
        print(f"[skip] {name}: config.vendor.{name} needs both 'cdn' and 'local'")
        return False
    dest = (ROOT / local).resolve()
    if ROOT not in dest.parents:
        print(f"[skip] {name}: local path {local!r} is outside the project")
        return False
    if dest.exists() and not force:
        print(f"[ok]   {name}: {dest.relative_to(ROOT)} already exists (use --force to re-download)")
        return True
    dest.parent.mkdir(parents=True, exist_ok=True)
    print(f"[get]  {name}: {url}")
    req = urllib.request.Request(url, headers={"User-Agent": "MuSheetfacT-fetch-vendor"})
    with urllib.request.urlopen(req, timeout=60) as r:
        data = r.read()
    if not data or data.lstrip()[:1] == b"<":
        print(f"[fail] {name}: the download does not look like JavaScript")
        return False
    dest.write_bytes(data)
    print(f"[ok]   {name}: wrote {dest.relative_to(ROOT)} ({len(data):,} bytes)")
    return True


def main(argv: list[str]) -> int:
    force = "--force" in argv
    wanted = [a for a in argv if not a.startswith("-")]
    vendor = load_config().get("vendor", {})
    names = wanted or list(vendor.keys())
    if not names:
        print("config has no 'vendor' section")
        return 1
    ok = True
    for n in names:
        if n not in vendor:
            print(f"[skip] {n}: not in config.vendor")
            ok = False
            continue
        try:
            ok = fetch(n, vendor[n], force) and ok
        except Exception as e:  # network errors etc.
            print(f"[fail] {n}: {e}")
            ok = False
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
