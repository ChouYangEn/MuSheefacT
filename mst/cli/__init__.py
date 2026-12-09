"""``mst`` command line (click). Every sub-command supports ``--json`` for AI agents / scripts."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, Callable

import click

from .. import __version__, config


def _utf8_stdio() -> None:
    for s in (sys.stdin, sys.stdout, sys.stderr):
        if hasattr(s, "reconfigure"):
            try:
                s.reconfigure(encoding="utf-8")
            except (ValueError, OSError):
                pass


# click prints --help / --version before the group callback runs, so switch the console to UTF-8 at import time
# (Windows cp950 consoles cannot encode ✓ ♯ ♭ in the zh-Hant help text).
_utf8_stdio()


def _ctx_json() -> bool:
    """Whether the running sub-command got ``--json`` (so helpers can report errors in the right shape)."""
    ctx = click.get_current_context(silent=True)
    return bool(ctx and ctx.params.get("as_json"))


def read_text(path: str) -> str:
    """Read a UTF-8 input file (``-`` = stdin); unreadable -> exit 1 with an error (JSON under ``--json``)."""
    try:
        if path == "-":
            return sys.stdin.buffer.read().decode("utf-8-sig") if hasattr(sys.stdin, "buffer") else sys.stdin.read()
        return Path(path).read_text(encoding="utf-8")
    except OSError as exc:
        fail(f"讀不到檔案 {path}：{exc.strerror or exc}", _ctx_json(), 1, file=path)
    except UnicodeDecodeError as exc:
        fail(f"{path} 不是 UTF-8 文字檔：{exc}", _ctx_json(), 1, file=path)
    raise AssertionError("unreachable")  # fail() exits


def read_bytes(path: str) -> bytes:
    """Read a binary input file; unreadable -> exit 1 with an error (JSON under ``--json``)."""
    try:
        return Path(path).read_bytes()
    except OSError as exc:
        fail(f"讀不到檔案 {path}：{exc.strerror or exc}", _ctx_json(), 1, file=path)
    raise AssertionError("unreachable")


def write_text(path: str | None, text: str) -> None:
    if not path or path == "-":
        click.echo(text, nl=False)
    else:
        Path(path).write_text(text, encoding="utf-8", newline="")


def output(path: str | None, text: str, as_json: bool, obj: Any) -> None:
    """Write ``text`` to ``path`` (``-i``/``-o``) first; then print JSON (``--json``) or the text when no file was given."""
    to_file = bool(path) and path != "-"
    if to_file:
        write_text(path, text)
    if as_json:
        emit(obj, True)
    elif not to_file:
        write_text(None, text)


def emit(obj: Any, as_json: bool, human: Callable[[Any], str] | None = None) -> None:
    """Print ``obj`` as JSON (``--json``) or through the human formatter."""
    if as_json or human is None:
        click.echo(json.dumps(obj, ensure_ascii=False, indent=1))
    else:
        click.echo(human(obj))


def fail(msg: str, as_json: bool, code: int = 2, **extra: Any) -> None:
    if as_json:
        click.echo(json.dumps({"error": msg, **extra}, ensure_ascii=False))
    else:
        click.echo(f"錯誤：{msg}", err=True)
        for k, v in extra.items():
            click.echo(f"  {k}: {v}", err=True)
    sys.exit(code)


json_opt = click.option("--json", "as_json", is_flag=True, help="輸出機器可讀 JSON")


def _parse_set(values: tuple[str, ...]) -> dict[str, Any]:
    over: dict[str, Any] = {}
    for item in values:
        if "=" not in item:
            raise click.BadParameter(f"--set 需要 key=value：{item}")
        k, v = item.split("=", 1)
        try:
            val: Any = json.loads(v)
        except ValueError:
            val = v
        config.set_dotted(over, k.strip(), val)
    return over


@click.group(context_settings={"help_option_names": ["-h", "--help"]})
@click.version_option(__version__, prog_name="mst")
@click.option("--set", "sets", multiple=True, metavar="KEY=VALUE", help="覆蓋設定（可重複），例 --set ai.provider=echo")
def main(sets: tuple[str, ...]) -> None:
    """MuSheefacT — MST（Music Sheet Artifact，.mst）樂譜工具。"""
    _utf8_stdio()
    if sets:
        config.reset(_parse_set(sets))


from . import ai_cmd, chords_cmd, core, lib_cmd, maint_cmd, serve_cmd  # noqa: E402,F401  (registers sub-commands)
