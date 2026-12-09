"""serve, tools-manifest."""
from __future__ import annotations

import click

from .. import config
from ..ai.design import FORMATS
from . import emit, main


@main.command("serve")
@click.option("--port", type=int, help="連接埠（預設 config server.port）")
@click.option("--host", help="位址（預設 config server.host）")
@click.option("--no-browser", is_flag=True, help="不要自動開瀏覽器")
def serve_cmd(port: int | None, host: str | None, no_browser: bool) -> None:
    """啟動本機網頁（Flask）。"""
    over: dict = {"server": {}}
    if port:
        over["server"]["port"] = port
    if host:
        over["server"]["host"] = host
    if no_browser:
        over["server"]["open_browser"] = False
    if over["server"]:
        config.reset(config.deep_merge(config.current_overrides(), over))
    from ..server import run
    run()


@main.command("tools-manifest")
@click.option("--format", "fmt", type=click.Choice(list(FORMATS)), default=FORMATS[0])
def tools_manifest(fmt: str) -> None:
    """輸出給 AI agent 的工具描述（function calling / MCP）。"""
    from ..ai.design import manifest
    emit(manifest(fmt), True)
