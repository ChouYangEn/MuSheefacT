"""lib list|get|add|rm|search|import|export, pack/unpack (.mstz song packages), data show|add-chord."""
from __future__ import annotations

import json
import re
import shutil
from pathlib import Path
from typing import Any

import click

from .. import datafiles
from .. import library as L
from .. import songpkg as P
from . import emit, fail, json_opt, main, output, read_bytes, read_text


def _list_human(rows: list[dict[str, Any]]) -> str:
    body = "\n".join(f"{e['id']:24} {e.get('key', ''):4} {e.get('title', '')}  {e.get('subtitle', '')}" for e in rows) or "（空）"
    return f"曲庫：{L.root()}\n{body}"


def _sid(song_id: str, as_json: bool) -> str:
    """Validated library id (exit 2 for ids like '..' or '!!!' that slugify to nothing)."""
    try:
        return L.safe_id(song_id)
    except ValueError as exc:
        fail(str(exc), as_json)
        raise  # unreachable (fail exits)


@main.group("lib")
def lib_grp() -> None:
    """本機曲庫（config paths.library；預設在「文件」資料夾的 MuSheefacT/library，`mst lib path` 顯示實際位置）。"""


@lib_grp.command("path")
@json_opt
def lib_path(as_json: bool) -> None:
    """顯示曲庫實際所在的資料夾。"""
    from .. import config
    p = config.path("library")
    emit({"path": str(p), "default": config.library_is_default(), "exists": p.is_dir()}, as_json,
         lambda d: d["path"] + ("" if d["default"] else "（config paths.library 自訂）"))


@lib_grp.command("list")
@json_opt
def lib_list(as_json: bool) -> None:
    emit(L.list_songs(), as_json, _list_human)


@lib_grp.command("get")
@click.argument("song_id")
@click.option("-o", "out")
@json_opt
def lib_get(song_id: str, out: str | None, as_json: bool) -> None:
    e = L.get(_sid(song_id, as_json))
    if not e:
        fail(f"找不到 {song_id}", as_json, 1)
    output(out, e["text"], as_json, e)


@lib_grp.command("add")
@click.argument("file")
@click.option("--id", "song_id", help="指定 id（預設由 id:/title: 產生）")
@json_opt
def lib_add(file: str, song_id: str | None, as_json: bool) -> None:
    try:
        e = L.save(read_text(file), song_id)
    except ValueError as exc:
        fail(str(exc), as_json)
    emit(e, as_json, lambda r: f"已存入 {r['id']}")


@lib_grp.command("rm")
@click.argument("song_id")
@json_opt
def lib_rm(song_id: str, as_json: bool) -> None:
    ok = L.delete(_sid(song_id, as_json))
    emit({"deleted": ok, "id": song_id}, as_json, lambda r: ("已刪除 " if ok else "不存在 ") + song_id)
    raise SystemExit(0 if ok else 1)


@lib_grp.command("search")
@click.argument("query")
@json_opt
def lib_search(query: str, as_json: bool) -> None:
    emit(L.search(query), as_json, _list_human)


@lib_grp.command("import")
@click.argument("file")
@json_opt
def lib_import(file: str, as_json: bool) -> None:
    """匯入 .mstz 歌曲包或 .mst 純文字成曲庫新的一首（id 被占用就換新 id，不覆蓋）。"""
    try:
        e, info = L.import_file(read_bytes(file), file)
    except ValueError as exc:
        fail(str(exc), as_json, 1, file=file)
    emit({**e, "imported": info["kind"], "requested_id": info["requested_id"], "ignored": info["ignored"]}, as_json,
         lambda r: f"已匯入 {r['id']}（{r.get('title', '')}）"
         + (f"；原本的 id {r['requested_id']} 已被占用" if r["requested_id"] and r["requested_id"] != r["id"] else ""))


def _write_package(data: bytes, out: str) -> None:
    try:
        Path(out).write_bytes(data)
    except OSError as exc:
        fail(f"寫不進 {out}：{exc.strerror or exc}", False, 1)


@lib_grp.command("export")
@click.argument("song_id")
@click.option("-o", "out", help="輸出檔（預設 <id>.mstz）")
@json_opt
def lib_export(song_id: str, out: str | None, as_json: bool) -> None:
    """把曲庫的一首匯出成 .mstz 歌曲包（內容、排版、原稿圖片）。"""
    r = L.export_package(_sid(song_id, as_json))
    if not r:
        fail(f"找不到 {song_id}", as_json, 1)
        return
    data, m = r
    out = out or f"{m['id']}{P.EXT}"
    _write_package(data, out)
    emit({"id": m["id"], "file": out, "bytes": len(data), "images": len(m.get("images") or [])}, as_json,
         lambda d: f"已匯出 {d['file']}（{d['bytes']} bytes，{d['images']} 張原稿圖片）")


@main.command("pack")
@click.argument("source")
@click.option("-o", "out", help="輸出檔（預設 <id>.mstz）")
@json_opt
def pack_cmd(source: str, out: str | None, as_json: bool) -> None:
    """SOURCE = 曲庫 id 或歌曲資料夾（含 content.mst）→ .mstz 歌曲包。"""
    try:
        if Path(source).is_dir():
            parts = P.read_folder(Path(source))
            data, m = P.pack(parts), parts["manifest"]
        else:
            r = L.export_package(_sid(source, as_json))
            if not r:
                fail(f"找不到曲庫的 {source}，也不是資料夾", as_json, 1)
                return
            data, m = r
    except ValueError as exc:
        fail(str(exc), as_json, 1)
        return
    out = out or f"{m['id']}{P.EXT}"
    _write_package(data, out)
    emit({"id": m["id"], "file": out, "bytes": len(data), "images": len(m.get("images") or [])}, as_json,
         lambda d: f"已打包 {d['file']}（{d['bytes']} bytes，{d['images']} 張原稿圖片）")


@main.command("unpack")
@click.argument("file")
@click.option("--to", "dest", help="解到哪個資料夾（預設：檔案旁邊、同名資料夾）")
@click.option("--force", is_flag=True, help="資料夾已存在且不是空的也寫入（覆蓋同名檔案）")
@json_opt
def unpack_cmd(file: str, dest: str | None, force: bool, as_json: bool) -> None:
    """驗證 .mstz 歌曲包（路徑、sha256、格式、大小）並解成歌曲資料夾。"""
    try:
        parts = P.read_package(read_bytes(file))
    except ValueError as exc:
        fail(str(exc), as_json, 1, file=file)
        return
    folder = Path(dest) if dest else Path(file).with_suffix("")
    if folder.exists() and (not folder.is_dir() or (any(folder.iterdir()) and not force)):
        fail(f"{folder} 已存在且不是空的（加 --force 覆蓋）", as_json, 1)
    m = parts["manifest"]
    lay = parts["layouts_bytes"] or P.dump_json(parts["layouts"])
    manifest = P.build_manifest(m, sid=L.slugify(str(m.get("id") or "")) or "song", content=parts["content"],
                                layouts_bytes=lay, images=parts["images"], touch=False)
    if force and (folder / P.IMAGES).is_dir():
        shutil.rmtree(folder / P.IMAGES)
    P.write_folder(folder, {**parts, "layouts_bytes": lay, "manifest": manifest})
    emit({"folder": str(folder), "id": manifest["id"], "images": len(parts["images"]), "ignored": parts["ignored"]},
         as_json, lambda d: f"已解開到 {d['folder']}（{d['images']} 張原稿圖片）"
         + (f"；忽略不認得的條目 {', '.join(d['ignored'])}" if d["ignored"] else ""))


@main.group("data")
def data_grp() -> None:
    """查看／擴充 data/*.json。"""


_ALIASES = {"subst": "subst_rules"}


@data_grp.command("show")
@click.argument("name", type=click.Choice(["chords", "patterns", "subst", "subst_rules", "progressions", "theory"]))
@click.option("--grep", help="只顯示包含此字串的條目")
@json_opt
def data_show(name: str, grep: str | None, as_json: bool) -> None:
    data = datafiles.get(_ALIASES.get(name, name))
    if grep:
        data = _grep(data, grep)
    if as_json:
        emit(data, True)
    else:
        click.echo(json.dumps(data, ensure_ascii=False, indent=1))


def _grep(obj: Any, needle: str) -> Any:
    """Keep dict entries / list items whose key or JSON text contains ``needle``."""
    if isinstance(obj, dict):
        out = {}
        for k, v in obj.items():
            if needle in str(k) or needle in json.dumps(v, ensure_ascii=False):
                out[k] = v if needle in str(k) or not isinstance(v, (dict, list)) else _grep(v, needle)
        return out
    if isinstance(obj, list):
        return [x for x in obj if needle in json.dumps(x, ensure_ascii=False)]
    return obj


@data_grp.command("add-chord")
@click.argument("spec")
@json_opt
def data_add_chord(spec: str, as_json: bool) -> None:
    """新增吉他指法到 data/chords.json，例 "Bm7 = x24232 f=x13121 b=1"。"""
    m = re.match(r"^\s*([^=]+?)\s*=\s*([xX0-9\-\s]+?)(?:\s+(.*))?$", spec)
    if not m:
        fail('格式：名稱 = 六弦格數 [f=指法] [b=起始格]，例 "Bm7 = x24232 f=x13121"', as_json)
    entry: dict[str, Any] = {"frets": re.sub(r"[\s\-]", "", m.group(2)).lower()}
    for opt in (m.group(3) or "").split():
        om = re.match(r"^(f|b)=(\S+)$", opt)
        if om:
            if om.group(1) == "f":
                entry["fingers"] = om.group(2).lower()
            else:
                entry["base"] = int(om.group(2))
    db = json.loads(json.dumps(datafiles.get("chords")))
    name = m.group(1).strip()
    db["voicings"][name] = entry
    path = datafiles.save_json("chords", db)
    emit({"name": name, "voicing": entry, "file": str(path)}, as_json, lambda r: f"已加入 {name} = {entry['frets']}")
