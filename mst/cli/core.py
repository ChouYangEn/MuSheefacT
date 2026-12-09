"""parse / validate / fmt / transpose / render / export."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import click

from .. import config
from .. import theory as T
from ..parser import parse, transpose_text
from ..serializer import fmt as fmt_text
from ..serializer import set_header
from ..validate import validate
from ..export_html import check_key
from . import emit, fail, json_opt, main, output, read_text


def _valid_key(key: str | None, as_json: bool) -> str | None:
    """Reject keys theory cannot parse (H, Zm, xyz) with exit 2 instead of silently using C."""
    try:
        return check_key(key)
    except ValueError as exc:
        fail(str(exc), as_json)
        raise


def _song_summary(song: dict[str, Any]) -> str:
    meta = song["meta"]
    lines = [f"{meta.get('title') or '(無標題)'}  key={song['key']['name']}  time={song['time']['num']}/{song['time']['den']}"
             f"  tempo={meta.get('tempo') or '-'}  format=v{song['format']}"]
    for s in song["sections"]:
        nm = sum(len(l.get("measures") or []) for l in s["lines"])
        lines.append(f"  [{s['name'] or '-'}{' x' + str(s['repeat']) if s['repeat'] > 1 else ''}] 行數 {len(s['lines'])}  小節 {nm}")
    lines.append(f"音符 {song['notesCount']}  警告 {len(song['warnings'])}  待確認 {len(song['issues'])}")
    lines += [f"  第 {w['line']} 行：{w['msg']}" for w in song["warnings"]]
    return "\n".join(lines)


@main.command("parse")
@click.argument("file")
@json_opt
@click.option("--schema", is_flag=True, help="同時用 schemas/song.schema.json 驗證輸出")
def parse_cmd(file: str, as_json: bool, schema: bool) -> None:
    """解析 .mst → Song JSON。"""
    song = parse(read_text(file))
    if schema:
        import jsonschema
        sch = json.loads((config.path("schemas") / "song.schema.json").read_text(encoding="utf-8"))
        errs = [f"{e.json_path}: {e.message}" for e in jsonschema.Draft202012Validator(sch).iter_errors(json.loads(json.dumps(song)))]
        if errs:
            fail("schema 驗證失敗", as_json, 1, errors=errs[:20])
        if not as_json:
            click.echo("schema OK")
    emit(song, as_json, _song_summary)


@main.command("validate")
@click.argument("file")
@json_opt
def validate_cmd(file: str, as_json: bool) -> None:
    """檢查拍數、歌詞、反覆、和弦；有 error 時 exit 1。"""
    res = validate(read_text(file))

    def human(r: dict[str, Any]) -> str:
        out = [f"{i['severity']:7} 第 {i['line']} 行 [{i['code']}] {i['msg']}" for i in r["issues"]]
        c = r["counts"]
        out.append(f"error {c['error']} / warning {c['warning']} / info {c['info']}")
        return "\n".join(out)

    emit({k: res[k] for k in ("issues", "counts", "ok")}, as_json, human)
    raise SystemExit(0 if res["ok"] else 1)


@main.command("inspect")
@click.argument("file")
@json_opt
def inspect_cmd(file: str, as_json: bool) -> None:
    """逐行校對報表：每小節拍數、每個音配到的字、和弦落在第幾拍哪個字（拿來對照原圖）。"""
    from ..inspect import human, inspect_text
    rep = inspect_text(read_text(file))
    emit(rep, as_json, human)


@main.command("fmt")
@click.argument("file")
@click.option("--upgrade", is_flag=True, help="升級成 v2（加 mst: 2）")
@click.option("-i", "in_place", is_flag=True, help="直接改寫原檔")
@click.option("-o", "out", help="輸出檔（預設 stdout）")
@json_opt
def fmt_cmd(file: str, upgrade: bool, in_place: bool, out: str | None, as_json: bool) -> None:
    """正規化 .mst（保留註解與 # ✓ 鎖定）；--upgrade 升級 v1→v2。"""
    src = read_text(file)
    text = fmt_text(src, upgrade)
    output(file if in_place else out, text, as_json, {"text": text, "changed": text != src})


def _semis_for(text: str, key: str | None, semis: int | None) -> int:
    if key:
        d = T.key_distance(parse(text)["key"], T.parse_key(check_key(key)))
        return d if d <= 6 else d - 12
    return int(semis or 0)


def transpose_full(text: str, semis: int, capo: int | None = None, mode: str | None = None) -> str:
    out = transpose_text(text, semis) if semis else text
    if capo is not None:
        out = set_header(out, "capo", str(capo) if capo else None)
    if mode:
        out = set_header(out, "capo-mode", mode)
    return out


@main.command("transpose")
@click.argument("file")
@click.option("-k", "--key", "key", help="目標調，例 E、F#m")
@click.option("-s", "--semis", type=int, help="半音數")
@click.option("--capo", type=int, help="設定 capo: 格數")
@click.option("--mode", type=click.Choice(["shape", "raise"]), help="capo-mode")
@click.option("-o", "out", help="輸出檔（預設 stdout）")
@json_opt
def transpose_cmd(file: str, key: str | None, semis: int | None, capo: int | None, mode: str | None, out: str | None,
                  as_json: bool) -> None:
    """移調（key: 與所有 [和弦]）。"""
    if key is None and semis is None and capo is None:
        fail("請給 -k KEY 或 -s N（或 --capo）", as_json)
    key = _valid_key(key, as_json)
    text = read_text(file)
    n = _semis_for(text, key, semis)
    res = transpose_full(text, n, capo, mode)
    output(out, res, as_json, {"text": res, "semis": n, "key": parse(res)["key"]["name"]})


@main.command("render")
@click.argument("file")
@click.option("--view", type=click.Choice(["staff", "jianpu", "chart", "arp", "piano", "tab", "pianofull", "bass"]))
@click.option("-o", "out", required=True, help="out.html / out.png / out.pdf（PNG/PDF 需 Playwright）")
@click.option("--key", help="顯示調")
@click.option("--capo", type=int)
@json_opt
def render_cmd(file: str, view: str | None, out: str, key: str | None, capo: int | None, as_json: bool) -> None:
    """輸出單檔離線 HTML（或用無頭瀏覽器出 PNG/PDF）。"""
    from ..export_html import build_html, render_file
    key = _valid_key(key, as_json)
    try:
        html = build_html(read_text(file), view=view, key=key, capo=capo)
        path = render_file(html, Path(out))
    except (RuntimeError, FileNotFoundError) as exc:
        fallback = str(Path(out).with_suffix(".html"))
        if isinstance(exc, RuntimeError) and "html" in locals():
            Path(fallback).write_text(html, encoding="utf-8", newline="\n")
            fail(str(exc), as_json, 3, wrote=fallback)
        fail(str(exc), as_json, 3)
    emit({"out": str(path)}, as_json, lambda r: f"已輸出 {r['out']}")


@main.group("export")
def export_grp() -> None:
    """匯出 MIDI / WAV。"""


@export_grp.command("midi")
@click.argument("file")
@click.option("-o", "out", required=True)
@click.option("--key", help="播放調")
@click.option("--bpm", type=int)
@click.option("--no-click", is_flag=True, help="不要節拍器軌")
@click.option("--no-repeats", is_flag=True, help="不展開反覆")
@json_opt
def export_midi(file: str, out: str, key: str | None, bpm: int | None, no_click: bool, no_repeats: bool, as_json: bool) -> None:
    """Song → 標準 MIDI（旋律＋和弦＋節拍器）。"""
    from ..midi import song_to_midi
    key = _valid_key(key, as_json)
    data = song_to_midi(parse(read_text(file)), key=key, bpm=bpm, click=not no_click, repeats=not no_repeats)
    Path(out).write_bytes(data)
    emit({"out": out, "bytes": len(data)}, as_json, lambda r: f"已輸出 {r['out']}（{r['bytes']} bytes）")


@export_grp.command("wav")
@click.argument("file")
@click.option("-o", "out")
@json_opt
def export_wav(file: str, out: str | None, as_json: bool) -> None:
    """WAV 需要瀏覽器音訊引擎（請在網頁的練習模式按「匯出 WAV」）。"""
    fail("WAV 匯出使用瀏覽器的 OfflineAudioContext：請執行 mst serve，在練習模式按「匯出 WAV」；"
         "或用 mst export midi 產生 .mid 再以其他軟體轉檔。", as_json, 3)
