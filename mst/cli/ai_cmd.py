"""ocr / ai compose / ai fix / ai providers."""
from __future__ import annotations

from pathlib import Path
from typing import Any

import click

from . import emit, fail, json_opt, main, output, read_bytes, read_text, write_text


def _provider_error(exc: Exception, as_json: bool) -> None:
    fail(str(exc), as_json, 4, hint=getattr(exc, "hint", ""), kind=getattr(exc, "kind", "error"))


@main.command("ocr")
@click.argument("images", nargs=-1, required=True)
@click.option("--mode", type=click.Choice(["whole", "strips"]), help="整張或逐行切條（預設 config ai.ocr.mode）")
@click.option("--hint", default="", help="補充說明（例：簡譜、1=E）")
@click.option("--model", help="模型（預設 config ai.model.ocr）")
@click.option("--provider", help="provider（預設 config ai.provider）")
@click.option("-o", "out", help="輸出 .mst（預設 stdout）")
@json_opt
def ocr_cmd(images: tuple[str, ...], mode: str | None, hint: str, model: str | None, provider: str | None, out: str | None,
            as_json: bool) -> None:
    """讀圖 → .mst（多張圖視為同一首歌的連續頁）。"""
    from ..ai.ocr import ocr_images, validate_images
    from ..ai.provider import ProviderError
    data = [read_bytes(p) for p in images]
    try:
        validate_images(data, list(images))
    except ValueError as exc:
        fail(str(exc), as_json, 1)
    progress = (lambda msg, frac: None) if as_json else (lambda msg, frac: click.echo(f"[{frac:4.0%}] {msg}", err=True))
    try:
        res = ocr_images(data, mode=mode, hint=hint, model=model, provider=provider, progress=progress)
    except ProviderError as exc:
        _provider_error(exc, as_json)
        return
    if out:
        Path(out).write_text(res["text"], encoding="utf-8", newline="")
    if as_json:
        emit(res, True)
    elif not out:
        write_text(None, res["text"])
    else:
        click.echo(f"已輸出 {out}（{res['provider']} / {res['model']}；問題 {res['counts']}）", err=True)


@main.group("ai")
def ai_grp() -> None:
    """AI 寫譜、修譜、provider 清單。"""


def _compose(prompt: str, text: str | None, provider: str | None, model: str | None, as_json: bool) -> dict[str, Any] | None:
    from ..ai.compose import compose
    from ..ai.provider import ProviderError
    try:
        return compose(prompt, text, provider=provider, model=model)
    except ProviderError as exc:
        _provider_error(exc, as_json)
    return None


@ai_grp.command("compose")
@click.argument("prompt")
@click.option("--provider")
@click.option("--model")
@click.option("-o", "out")
@json_opt
def compose_cmd(prompt: str, provider: str | None, model: str | None, out: str | None, as_json: bool) -> None:
    """依描述寫一份新的 .mst。"""
    res = _compose(prompt, None, provider, model, as_json)
    if res is None:
        return
    output(out, res["text"], as_json, res)


@ai_grp.command("fix")
@click.argument("file")
@click.argument("instruction")
@click.option("--provider")
@click.option("--model")
@click.option("-o", "out")
@click.option("-i", "in_place", is_flag=True)
@json_opt
def fix_cmd(file: str, instruction: str, provider: str | None, model: str | None, out: str | None, in_place: bool,
            as_json: bool) -> None:
    """依指示修改 .mst（保留 # ✓ 鎖定行）。"""
    res = _compose(instruction, read_text(file), provider, model, as_json)
    if res is None:
        return
    output(file if in_place else out, res["text"], as_json, res)


@ai_grp.command("providers")
@json_opt
def providers_cmd(as_json: bool) -> None:
    """列出 provider、是否可用、是否支援圖片。"""
    from ..ai.registry import list_providers
    res = list_providers()
    emit(res, as_json, lambda r: "\n".join(
        f"{'*' if p['default'] else ' '} {p['name']:15} {'可用' if p['available'] else '不可用':4} "
        f"{'圖片✓' if p['supports_images'] else '僅文字'}  {p['hint']}" for p in r))
