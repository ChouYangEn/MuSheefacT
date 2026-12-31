"""MuSheefacT web app entry: ``python app.py [--no-browser] [--port N]`` (Flask; settings from config)."""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from mst import config  # noqa: E402

if config.is_installed():
    # installed version: AI provider packages the user added (outside the program folder, so an upgrade keeps them),
    # then the ClaudeLogin the installer ships (docs/packaging.md「讀圖（AI）」)
    for _ai in config.ai_package_dirs():
        sys.path.append(str(_ai))

from mst.server import create_app, run  # noqa: E402,F401  (create_app re-exported for WSGI / tests)


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(description="MuSheefacT 本機網頁")
    ap.add_argument("--no-browser", action="store_true", help="不要自動開瀏覽器")
    ap.add_argument("--port", type=int, help="連接埠（預設 config server.port）")
    ap.add_argument("--host", help="位址（預設 config server.host）")
    args = ap.parse_args(argv)
    over: dict = {"server": {}}
    if args.port:
        over["server"]["port"] = args.port
    if args.host:
        over["server"]["host"] = args.host
    if args.no_browser:
        over["server"]["open_browser"] = False
    if over["server"]:
        config.reset(over)
    run()


if __name__ == "__main__":
    main()
