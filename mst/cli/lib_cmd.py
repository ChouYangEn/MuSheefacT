"""lib list|get|add|rm|search, data show|add-chord."""
from __future__ import annotations

import json
import re
from typing import Any

import click

from .. import datafiles
from .. import library as L
from . import emit, fail, json_opt, main, output, read_text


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
