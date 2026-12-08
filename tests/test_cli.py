import json

import pytest
from click.testing import CliRunner

from conftest import ROOT
from mst.cli import main

EX = str(ROOT / "data" / "examples" / "in-christ-staff.mst")
JP = str(ROOT / "data" / "examples" / "in-christ-jianpu.mst")
AB = str(ROOT / "data" / "examples" / "abide-guitar.mst")


def run(*args, ok=True):
    r = CliRunner().invoke(main, list(args), catch_exceptions=False)
    if ok:
        assert r.exit_code == 0, r.output
    return r


def js(*args, ok=True):
    r = run(*args, "--json", ok=ok)
    return json.loads(r.output)


def test_parse_json_and_schema():
    song = js("parse", EX)
    assert song["key"]["name"] == "D" and song["notesCount"] == 239
    assert "schema OK" in run("parse", EX, "--schema").output


def test_validate_exit_codes():
    assert js("validate", EX)["ok"] is True
    r = run("validate", JP, "--json", ok=False)
    assert r.exit_code == 1 and json.loads(r.output)["counts"]["error"] == 6


def test_fmt_and_upgrade(tmp_path):
    out = js("fmt", AB, "--upgrade")
    assert out["text"].startswith("mst: 2\n")
    f = tmp_path / "a.mst"
    f.write_text(open(AB, encoding="utf-8").read(), encoding="utf-8")
    run("fmt", str(f), "--upgrade", "-i")
    assert f.read_text(encoding="utf-8").startswith("mst: 2")


def test_transpose():
    r = js("transpose", AB, "-k", "E")
    assert r["key"] == "E" and r["semis"] == 2 and "[B/D#]" in r["text"]
    r = js("transpose", AB, "-s", "-2", "--capo", "2", "--mode", "shape")
    assert "capo: 2" in r["text"] and "capo-mode: shape" in r["text"]


def test_chords_commands():
    sg = js("chords", "suggest", AB)
    assert sg["chords"] and "progressions" in sg
    applied = js("chords", "apply", AB, "--op", '{"op":"replace","from":"G","to":"Gmaj7"}')
    assert "[Gmaj7]" in applied["text"]
    simp = js("chords", "simplify", EX, "--known", "g_6p2")
    assert "changes" in simp
    cap = js("chords", "capo", JP)
    assert cap["options"][0]["capo"] >= 0
    an = js("chords", "analyze", AB)
    assert an["detected_keys"][0]["key"] == "D"
    assert "strums" in js("patterns", "list", "--time", "3/4")


def test_export_midi_and_render(tmp_path):
    out = tmp_path / "x.mid"
    r = js("export", "midi", EX, "-o", str(out))
    assert out.read_bytes()[:4] == b"MThd" and r["bytes"] > 100
    html = tmp_path / "x.html"
    if (ROOT / "static" / "index.html").is_file():
        js("render", EX, "--view", "jianpu", "-o", str(html))
        text = html.read_text(encoding="utf-8")
        assert 'id="mst-embedded"' in text and 'id="mst-data-chords"' in text
    assert run("export", "wav", EX, ok=False).exit_code == 3


def test_ocr_and_ai_with_echo(tmp_path):
    from PIL import Image
    img = tmp_path / "p.png"
    Image.new("RGB", (300, 200), "white").save(img)
    res = js("--set", "ai.provider=echo", "ocr", str(img))
    assert res["provider"] == "echo" and res["text"].startswith("mst: 2")
    comp = js("ai", "compose", "一首 C 大調短歌", "--provider", "echo")
    assert "title: Echo" in comp["text"]
    fixed = js("ai", "fix", AB, "改成 E 調", "--provider", "echo")
    assert fixed["restored_locked"] == 0 and "住在祢裡面" in fixed["text"]
    provs = js("ai", "providers")
    assert any(p["name"] == "echo" and p["available"] for p in provs)


def test_ai_unavailable_provider_message():
    r = run("ai", "compose", "x", "--provider", "anthropic_api", "--json", ok=False)
    assert r.exit_code == 4 and "hint" in json.loads(r.output)


def test_lib_and_data(tmp_path):
    e = js("lib", "add", AB)
    assert any(x["id"] == e["id"] for x in js("lib", "list"))
    assert js("lib", "get", e["id"])["text"]
    assert js("lib", "search", "葡萄")[0]["id"] == e["id"]
    assert js("lib", "rm", e["id"])["deleted"] is True
    d = js("data", "show", "chords", "--grep", "Bm7")
    assert "Bm7" in d["voicings"]


@pytest.mark.parametrize("fmt", ["openai", "anthropic", "mcp"])
def test_tools_manifest(fmt):
    out = json.loads(run("tools-manifest", "--format", fmt).output)
    tools = out["tools"] if fmt == "mcp" else out
    assert len(tools) >= 10
    first = tools[0]
    assert ("function" in first) if fmt == "openai" else ("input_schema" in first or "inputSchema" in first)
