"""The "design" hook: a tool / function-calling manifest describing this project's CLI and HTTP API for AI agents.

``manifest(fmt)`` -> openai ``tools`` list, anthropic ``tools`` list, or an MCP ``tools/list`` result.
Every tool carries ``x-mst`` with the equivalent CLI command and HTTP route so an agent can call either.
"""
from __future__ import annotations

from typing import Any

from .. import __version__, config

_TEXT = {"type": "string", "description": "完整的 .mst 文字內容（MST v2 格式）"}
_FILE = {"type": "string", "description": ".mst 檔案路徑（CLI 用；HTTP 請改傳 text）"}


def _obj(props: dict[str, Any], required: list[str]) -> dict[str, Any]:
    return {"type": "object", "properties": props, "required": required, "additionalProperties": False}


TOOLS: list[dict[str, Any]] = [
    {"name": "mst_parse", "description": "解析 .mst 文字成 Song JSON（含小節、音符 tick、和弦、歌詞、警告）。Parse MST text into the Song model.",
     "params": _obj({"text": _TEXT}, ["text"]), "cli": "mst parse FILE --json", "http": "POST /api/parse"},
    {"name": "mst_validate", "description": "檢查拍數、歌詞對音、反覆配對、和弦可解析；回傳 issues（error/warning/info）。",
     "params": _obj({"text": _TEXT}, ["text"]), "cli": "mst validate FILE --json", "http": "POST /api/validate"},
    {"name": "mst_inspect", "description": "逐行校對報表：每小節拍數 vs 拍號、每個音配到的歌詞字、每個和弦落在第幾拍哪個音。讀圖轉譜後拿來對照原圖。",
     "params": _obj({"text": _TEXT}, ["text"]), "cli": "mst inspect FILE --json", "http": "POST /api/inspect"},
    {"name": "mst_transpose", "description": "移調整份譜（key: 與所有 [和弦]），可加 capo。",
     "params": _obj({"text": _TEXT, "semis": {"type": "integer", "description": "半音數，-11..11"},
                     "key": {"type": "string", "description": "目標調（例 E、F#m）；給了就忽略 semis"},
                     "capo": {"type": "integer", "minimum": 0, "maximum": 12},
                     "mode": {"type": "string", "enum": ["shape", "raise"]}}, ["text"]),
     "cli": "mst transpose FILE (-k KEY | -s N) [--capo N --mode shape|raise] --json", "http": "POST /api/transpose"},
    {"name": "mst_format", "description": "正規化 .mst（parse→serialize），可升級 v1→v2；保留註解與 # ✓ 鎖定。",
     "params": _obj({"text": _TEXT, "upgrade": {"type": "boolean"}}, ["text"]), "cli": "mst fmt FILE [--upgrade] --json",
     "http": "POST /api/fmt"},
    {"name": "mst_chords_suggest", "description": "和弦美化／同功能替代／過渡和弦／整段進行模板建議（每條附 why）。",
     "params": _obj({"text": _TEXT, "section": {"type": "integer", "description": "段落索引（0 起）"}}, ["text"]),
     "cli": "mst chords suggest FILE [--section S] --json", "http": "POST /api/chords/suggest"},
    {"name": "mst_chords_apply", "description": "套用建議：ops = [{op:'replace',from,to,all?} | {op:'passing',from,to,insert} | {op:'progression',section,spec} | {op:'remove',chord}]。",
     "params": _obj({"text": _TEXT, "ops": {"type": "array", "items": {"type": "object"}}}, ["text", "ops"]),
     "cli": "mst chords apply FILE --op JSON --json", "http": "POST /api/chords/apply"},
    {"name": "mst_chords_simplify", "description": "簡化和弦；給 known（我會的和弦）就盡量只用那些（必要時建議 capo）。",
     "params": _obj({"text": _TEXT, "known": {"type": "array", "items": {"type": "string"}},
                     "level": {"type": "string", "enum": ["basic", "triad"]}}, ["text"]),
     "cli": "mst chords simplify FILE --known \"C G Am F\" --json", "http": "POST /api/chords/simplify"},
    {"name": "mst_chords_capo", "description": "建議 capo 位置與手型調（實際音高不變），依指法難度排序。",
     "params": _obj({"text": _TEXT, "prefer_open": {"type": "boolean"}}, ["text"]), "cli": "mst chords capo FILE --json",
     "http": "POST /api/chords/capo"},
    {"name": "mst_chords_analyze", "description": "級數分析（roman/nashville/簡譜）、功能（在家/出門/想回家）、調性偵測、旋律衝突。",
     "params": _obj({"text": _TEXT}, ["text"]), "cli": "mst chords analyze FILE --json", "http": "POST /api/chords/analyze"},
    {"name": "mst_patterns_list", "description": "列出刷法與分散指法（可依拍號過濾）。",
     "params": _obj({"time": {"type": "string", "description": "例 4/4、3/4、6/8"}}, []), "cli": "mst patterns list [--time 4/4] --json",
     "http": "GET /api/data/patterns"},
    {"name": "mst_export_midi", "description": "把譜轉成標準 MIDI（旋律＋和弦＋節拍器）。HTTP 回傳 .mid 位元組。",
     "params": _obj({"text": _TEXT, "key": {"type": "string"}, "bpm": {"type": "integer"}}, ["text"]),
     "cli": "mst export midi FILE -o out.mid", "http": "POST /api/export/midi"},
    {"name": "mst_ocr", "description": "讀圖（照片／掃描）轉成 .mst；mode whole（整張）或 strips（逐行切條）。",
     "params": _obj({"images": {"type": "array", "items": {"type": "string"}, "description": "圖片路徑（CLI）或 multipart images[]（HTTP）"},
                     "mode": {"type": "string", "enum": ["whole", "strips"]}, "hint": {"type": "string"},
                     "model": {"type": "string"}, "provider": {"type": "string"}}, ["images"]),
     "cli": "mst ocr IMAGE... [--mode whole|strips] [--hint TEXT] -o out.mst --json", "http": "POST /api/ocr (multipart)"},
    {"name": "mst_ai_compose", "description": "AI 寫譜（只給 prompt）或修譜（prompt＋text；保留 # ✓ 鎖定行）。",
     "params": _obj({"prompt": {"type": "string"}, "text": _TEXT, "provider": {"type": "string"}, "model": {"type": "string"}}, ["prompt"]),
     "cli": "mst ai compose \"描述\" --json / mst ai fix FILE \"指示\" --json", "http": "POST /api/ai/compose"},
    {"name": "mst_library", "description": "本機曲庫：list / get / save / delete / search。",
     "params": _obj({"action": {"type": "string", "enum": ["list", "get", "save", "delete", "search"]},
                     "id": {"type": "string"}, "text": _TEXT, "query": {"type": "string"}}, ["action"]),
     "cli": "mst lib list|get ID|add FILE|rm ID|search Q --json", "http": "GET/PUT/DELETE /api/library[/<id>]"},
    {"name": "mst_song_package", "description": "歌曲包 .mstz（內容＋排版＋原稿圖片，MST-SPEC §14）：匯出曲庫的一首、匯入 .mstz/.mst 成新的一首、打包／解開資料夾。",
     "params": _obj({"action": {"type": "string", "enum": ["export", "import", "pack", "unpack"]},
                     "id": {"type": "string"}, "file": {"type": "string"}, "out": {"type": "string"}}, ["action"]),
     "cli": "mst lib export ID -o F.mstz / mst lib import F.mstz|F.mst / mst pack ID|FOLDER -o F.mstz / mst unpack F.mstz [--to DIR] --json",
     "http": "GET /api/library/<id>/export.mstz, POST /api/library/import (multipart file)"},
    {"name": "mst_data_show", "description": "查看資料表（chords/patterns/subst/progressions/theory），可 grep。",
     "params": _obj({"name": {"type": "string", "enum": ["chords", "patterns", "subst", "progressions", "theory"]},
                     "grep": {"type": "string"}}, ["name"]), "cli": "mst data show NAME [--grep X] --json", "http": "GET /api/data/<name>"},
]


FORMATS = ("openai", "anthropic", "mcp")


def manifest(fmt: str = "openai") -> Any:
    """Tool manifest in ``openai`` / ``anthropic`` / ``mcp`` shape (plus ``x-mst`` routing info)."""
    if fmt not in FORMATS:
        raise ValueError(f"不支援的 format：{fmt}（可用：{'、'.join(FORMATS)}）")
    srv = config.get().get("server", {})
    base = f"http://{srv.get('host')}:{srv.get('port')}"
    route = lambda t: {"cli": t["cli"], "http": t["http"], "base_url": base}  # noqa: E731
    if fmt == "anthropic":
        return [{"name": t["name"], "description": t["description"], "input_schema": t["params"], "x-mst": route(t)} for t in TOOLS]
    if fmt == "mcp":
        return {"tools": [{"name": t["name"], "description": t["description"], "inputSchema": t["params"], "x-mst": route(t)}
                          for t in TOOLS],
                "serverInfo": {"name": "musheefact", "version": __version__}}
    return [{"type": "function", "function": {"name": t["name"], "description": t["description"], "parameters": t["params"]},
             "x-mst": route(t)} for t in TOOLS]
