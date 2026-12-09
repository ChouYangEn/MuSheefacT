"""Regression tests for reviewer-reported CLI / server / library / AI bugs (A..J)."""
import base64
import importlib.machinery
import io
import json
import sys
import types

import pytest
from click.testing import CliRunner

from conftest import ROOT
from mst import config
from mst import library as L
from mst.cli import main
from mst.server import create_app

AB = str(ROOT / "data" / "examples" / "abide-guitar.mst")
PNG = b"\x89PNG\r\n\x1a\n" + b"\0" * 16


@pytest.fixture()
def client():
    app = create_app()
    app.config["TESTING"] = True
    return app.test_client()


def cli(*args):
    return CliRunner().invoke(main, list(args), catch_exceptions=False)


# ---- A: image filename suffix / validation

@pytest.mark.parametrize("name", ["x.p?g", "x.b:evil", "x.exe", "noext"])
def test_image_suffix_whitelisted(name):
    e = L.save("title: A\n", "a-song", images=[(name, PNG)])
    (stored,) = e["source_images"]
    assert stored.endswith(".png") and ":" not in stored and "?" not in stored
    files = list((L.root() / "a-song.images").iterdir())
    assert [f.name for f in files] == [stored]


def test_image_jpeg_suffix_kept():
    e = L.save("title: A\n", "a-song", images=[("scan.JPEG", b"\xff\xd8\xff\xe0" + b"\0" * 8)])
    assert e["source_images"] == ["01-scan.jpeg"]


def test_non_image_rejected_before_writing():
    with pytest.raises(ValueError):
        L.save("title: A\n", "a-song", images=[("x.png", b"not an image")])
    assert not (L.root() / "a-song.mst").exists()
    assert "a-song" not in L.load_index()["songs"]


def test_put_library_bad_image_400(client):
    bad = "data:image/png;base64," + base64.b64encode(b"hello").decode()
    r = client.put("/api/library/b-song", json={"mst": "title: B\n", "images": [{"name": "x.p?g", "data": bad}]})
    assert r.status_code == 400 and r.get_json()["error"]
    assert not (L.root() / "b-song.mst").exists()
    good = "data:image/png;base64," + base64.b64encode(PNG).decode()
    r = client.put("/api/library/b-song", json={"mst": "title: B\n", "images": [{"name": "x.p?g", "data": good}]})
    assert r.status_code == 200 and r.get_json()["source_images"] == ["01-x.png"]


# ---- B: ids that slugify to nothing must not alias the song "song"

@pytest.mark.parametrize("bad", ["..", "!!!", "...", "  ", "-_-"])
def test_safe_id_rejects_empty_slug(bad):
    with pytest.raises(ValueError):
        L.safe_id(bad)


def test_cli_rm_bad_id_keeps_song():
    L.save("title: song\n", "song")
    for bad in ("!!!", ".."):
        r = cli("lib", "rm", bad, "--json")
        assert r.exit_code == 2 and json.loads(r.output)["error"]
        assert cli("lib", "get", bad).exit_code == 2
    assert L.get("song")


def test_server_bad_id_400(client):
    L.save("title: song\n", "song")
    assert client.delete("/api/library/%21%21%21").status_code == 400
    assert client.get("/api/library/%21%21%21").status_code == 400
    assert client.put("/api/library/%21%21%21", json={"mst": "title: x\n"}).status_code == 400
    assert L.get("song")["text"] == "title: song\n"


def test_new_id_still_falls_back():
    assert L.save("title: !!!\n")["id"] == "song"


# ---- C: --json must still honour -i / -o

def _copy(tmp_path, name="s.mst"):
    p = tmp_path / name
    p.write_text((ROOT / "data" / "examples" / "abide-guitar.mst").read_text(encoding="utf-8"), encoding="utf-8")
    return p


@pytest.mark.parametrize("args", [
    ("fmt", "{src}", "--upgrade", "-o", "{out}"),
    ("transpose", "{src}", "-s", "2", "-o", "{out}"),
    ("chords", "apply", "{src}", "--op", '{{"op":"replace","from":"D","to":"Dadd9"}}', "-o", "{out}"),
    ("chords", "simplify", "{src}", "--known", "D G A", "-o", "{out}"),
    ("ai", "fix", "{src}", "keep", "-o", "{out}"),
    ("ai", "compose", "a song", "-o", "{out}"),
])
def test_json_with_out_writes_file(tmp_path, args):
    src, out = _copy(tmp_path), tmp_path / "out.mst"
    r = cli(*[a.format(src=src, out=out) for a in args], "--json")
    assert r.exit_code == 0, r.output
    res = json.loads(r.output)
    assert out.read_text(encoding="utf-8") == res["text"]


@pytest.mark.parametrize("args", [
    ("fmt", "{src}", "--upgrade", "-i"),
    ("chords", "apply", "{src}", "--op", '{{"op":"replace","from":"D","to":"Dadd9"}}', "-i"),
    ("ai", "fix", "{src}", "keep", "-i"),
])
def test_json_with_in_place_writes_file(tmp_path, args):
    src = _copy(tmp_path)
    r = cli(*[a.format(src=src) for a in args], "--json")
    assert r.exit_code == 0, r.output
    assert src.read_text(encoding="utf-8") == json.loads(r.output)["text"]


def _fake_module(monkeypatch, name, **attrs):
    """Register an importable fake package module (module_installed() needs a __spec__)."""
    mod = types.ModuleType(name)
    mod.__spec__ = importlib.machinery.ModuleSpec(name, None)
    for k, v in attrs.items():
        setattr(mod, k, v)
    monkeypatch.setitem(sys.modules, name, mod)
    return mod


def _text_only_provider(monkeypatch):
    calls = []

    def ask(prompt, **kw):
        calls.append(prompt)
        return types.SimpleNamespace(text="```mst\nmst: 2\nkey: C\n| [C] 1 2 3 4 |\n```", model="fake")

    _fake_module(monkeypatch, "fake_copilot_mod", ask=ask, find_copilot=lambda: "copilot.exe")
    over = config.current_overrides()
    over["ai"]["providers"] = {"copilot_login": {"module": "fake_copilot_mod"}}
    config.reset(over)
    return calls


def test_lib_get_json_with_out(tmp_path):
    L.save("title: G\n", "g-song")
    out = tmp_path / "g.mst"
    r = cli("lib", "get", "g-song", "-o", str(out), "--json")
    assert json.loads(r.output)["id"] == "g-song" and out.read_text(encoding="utf-8") == "title: G\n"


# ---- D: OCR with a text-only provider must fail loudly

def _real_png():
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (40, 40), "white").save(buf, "PNG")
    return buf.getvalue()


def test_ocr_text_only_provider_cli(monkeypatch, tmp_path):
    calls = _text_only_provider(monkeypatch)
    img = tmp_path / "p.png"
    img.write_bytes(_real_png())
    r = cli("ocr", str(img), "--provider", "copilot_login", "--json")
    assert r.exit_code == 4 and "不支援圖片" in json.loads(r.output)["error"]
    assert calls == []


def test_ocr_text_only_provider_server(monkeypatch, client):
    calls = _text_only_provider(monkeypatch)
    for sync in ("1", "0"):
        r = client.post("/api/ocr", data={"images[]": (io.BytesIO(_real_png()), "p.png"), "provider": "copilot_login",
                                          "sync": sync}, content_type="multipart/form-data")
        assert r.status_code == 503 and "不支援圖片" in r.get_json()["detail"]
    assert calls == []


# ---- E: claude_login makes exactly one call and wraps every error

def _claude(monkeypatch, ask):
    _fake_module(monkeypatch, "fake_claude_mod", ask=ask)
    over = config.current_overrides()
    over["ai"]["providers"] = {"claude_login": {"module": "fake_claude_mod", "max_budget_usd": 0.5}}
    config.reset(over)


def test_claude_login_old_signature_single_call(monkeypatch):
    calls = []

    def ask(prompt, *, model=None, system=None, tools="", timeout=None):  # ClaudeLogin v0.2: no max_budget_usd
        calls.append(prompt)
        return types.SimpleNamespace(text="```mst\nkey: C\n```", model="m")

    _claude(monkeypatch, ask)
    from mst.ai import registry
    assert registry.get("claude_login").complete("hi").text.startswith("```mst")
    assert len(calls) == 1


def test_claude_login_type_error_not_retried(monkeypatch, client):
    calls = []

    def ask(prompt, **kw):
        calls.append(kw)
        raise TypeError("internal bug inside ask")

    _claude(monkeypatch, ask)
    r = cli("ai", "compose", "x", "--provider", "claude_login", "--json")
    assert r.exit_code == 4 and "claude_login" in json.loads(r.output)["error"]
    assert len(calls) == 1 and "max_budget_usd" in calls[0]
    r = client.post("/api/ai/compose", json={"prompt": "x", "provider": "claude_login"})
    assert r.status_code == 502 and r.get_json()["error"] == "ProviderError"
    assert len(calls) == 2


# ---- F: bad input -> clean errors (CLI exit 1 / HTTP 400), never tracebacks / 500

@pytest.mark.parametrize("args", [("parse", "{f}"), ("validate", "{f}"), ("fmt", "{f}"), ("transpose", "{f}", "-s", "1"),
                                  ("chords", "analyze", "{f}"), ("lib", "add", "{f}"), ("ai", "fix", "{f}", "x")])
def test_cli_missing_file(tmp_path, args):
    argv = [a.format(f=tmp_path / "nope.mst") for a in args]
    r = cli(*argv, "--json")
    assert r.exit_code == 1, r.output
    assert "nope.mst" in json.loads(r.output)["error"]
    r = cli(*argv)
    assert r.exit_code == 1 and "Traceback" not in r.output


def test_cli_ocr_missing_and_non_image(tmp_path):
    r = cli("ocr", str(tmp_path / "nope.png"), "--json")
    assert r.exit_code == 1 and json.loads(r.output)["error"]
    txt = tmp_path / "x.png"
    txt.write_text("not an image", encoding="utf-8")
    r = cli("ocr", str(txt), "--json")
    assert r.exit_code == 1 and "x.png" in json.loads(r.output)["error"]


T = "key: C\ntime: 4/4\n| [C] 1 2 3 4 | [G] 5 - - - |\n"


@pytest.mark.parametrize("route,body", [
    ("/api/parse", {"text": 123}),
    ("/api/validate", {"text": ["a"]}),
    ("/api/fmt", {"text": {"a": 1}}),
    ("/api/transpose", {"text": T, "semis": "abc"}),
    ("/api/transpose", {"text": T, "semis": 1, "capo": "x"}),
    ("/api/transpose", {"text": T, "semis": True}),
    ("/api/transpose", {"text": T, "semis": 1, "mode": "zz"}),
    ("/api/chords/suggest", {"text": T, "section": "x"}),
    ("/api/export/midi", {"text": T, "bpm": "fast"}),
    ("/api/export/html", {"text": T, "capo": "x"}),
    ("/api/chords/simplify", {"text": T, "known": 5}),
    ("/api/chords/simplify", {"text": T, "known": [1, 2]}),
    ("/api/chords/apply", {"text": T, "ops": [5]}),
    ("/api/chords/apply", {"text": T, "ops": "x"}),
    ("/api/timeline", {"text": T, "key": 5}),
    ("/api/ai/compose", {"prompt": "x", "text": 5}),
    ("/api/library/x-song", {"mst": 5}),
])
def test_server_bad_types_400(client, route, body):
    send = client.put if route.startswith("/api/library") else client.post
    r = send(route, json=body)
    assert r.status_code == 400, r.get_data(as_text=True)
    assert r.get_json()["error"] and r.get_json()["detail"]


def test_server_int_strings_still_ok(client):
    r = client.post("/api/transpose", json={"text": T, "semis": "2", "capo": "1"})
    assert r.status_code == 200 and r.get_json()["key"] == "D"
    assert client.post("/api/chords/suggest", json={"text": T, "section": "0"}).status_code == 200


def test_server_ocr_non_image_400(client):
    for sync in ("1", "0"):
        r = client.post("/api/ocr", data={"images[]": (io.BytesIO(b"hello"), "x.txt"), "sync": sync},
                        content_type="multipart/form-data")
        assert r.status_code == 400 and "x.txt" in r.get_json()["detail"]


# ---- G: invalid keys must not silently become C

@pytest.mark.parametrize("bad", ["H", "Zm", "xyz", ""])
def test_cli_bad_key(tmp_path, bad):
    src = _copy(tmp_path)
    for args in (("transpose", str(src), "-k", bad), ("render", str(src), "-o", str(tmp_path / "o.html"), "--key", bad),
                 ("export", "midi", str(src), "-o", str(tmp_path / "o.mid"), "--key", bad)):
        r = cli(*args, "--json")
        assert r.exit_code == 2, (args, r.output)
        assert "調" in json.loads(r.output)["error"]
        n = 2 if args[0] == "export" else 1  # --json before -k / --key must give the same result
        r = cli(*args[:n], "--json", *args[n:])
        assert r.exit_code == 2 and json.loads(r.output)["error"]


@pytest.mark.parametrize("good,name", [("E", "E"), ("F#m", "F#"), ("Bb", "Bb"), ("ebmaj", "Eb")])
def test_cli_good_keys(tmp_path, good, name):
    src = tmp_path / "c.mst"
    src.write_text(T, encoding="utf-8")
    r = cli("transpose", str(src), "-k", good, "--json")
    assert r.exit_code == 0, r.output
    assert json.loads(r.output)["key"] == name


@pytest.mark.parametrize("route", ["/api/transpose", "/api/timeline", "/api/export/midi", "/api/export/html"])
def test_server_bad_key_400(client, route):
    for bad in ("H", "Zm", "xyz"):
        r = client.post(route, json={"text": T, "key": bad})
        assert r.status_code == 400 and "調" in r.get_json()["detail"], (route, bad)
    assert client.post("/api/transpose", json={"text": T, "key": "E"}).get_json()["key"] == "E"


# ---- H: missing prompt / unset provider fail loudly

def test_missing_ocr_rules_prompt(monkeypatch, tmp_path, client):
    from mst import datafiles
    from mst.ai import prompts
    real = datafiles.read_text

    def fake(rel):
        if rel == "prompts/ocr_rules.md":
            raise FileNotFoundError(rel)
        return real(rel)

    monkeypatch.setattr(datafiles, "read_text", fake)
    with pytest.raises(prompts.PromptMissing):
        prompts.load("ocr_rules")
    assert prompts.load("ocr_whole")  # built-in fallback still works
    img = tmp_path / "p.png"
    img.write_bytes(_real_png())
    r = cli("ocr", str(img), "--json")
    assert r.exit_code == 4 and "ocr_rules" in json.loads(r.output)["error"]
    r = client.post("/api/ocr", data={"images[]": (io.BytesIO(_real_png()), "p.png"), "sync": "1"},
                    content_type="multipart/form-data")
    assert r.status_code == 503 and "ocr_rules" in r.get_json()["detail"]


@pytest.mark.parametrize("value", ["", None])
def test_unset_provider(value, client):
    from mst.ai import registry
    from mst.ai.provider import ProviderUnavailable
    over = config.current_overrides()
    over["ai"]["provider"] = value
    config.reset(over)
    with pytest.raises(ProviderUnavailable, match="ai.provider"):
        registry.get()
    r = cli("ai", "compose", "x", "--json")
    assert r.exit_code == 4 and "ai.provider" in json.loads(r.output)["error"]
    assert client.post("/api/ai/compose", json={"prompt": "x"}).status_code == 503
    assert registry.get("echo").name == "echo"


# ---- I: --set a=1 --set a.b=2 must not crash

def test_set_dotted_replaces_scalar():
    d = {}
    config.set_dotted(d, "ai", 1)
    config.set_dotted(d, "ai.provider", "echo")
    assert d == {"ai": {"provider": "echo"}}


def test_cli_set_scalar_then_nested():
    r = cli("--set", "ai=1", "--set", "ai.provider=echo", "ai", "compose", "x", "--json")
    assert r.exit_code == 0, r.output
    assert json.loads(r.output)["text"]


# ---- J: unknown manifest format -> 400

def test_tools_manifest_bad_format(client):
    r = client.get("/api/tools-manifest?format=bogus")
    assert r.status_code == 400 and r.get_json()["formats"] == ["openai", "anthropic", "mcp"]
    assert "bogus" in r.get_json()["detail"]
    for fmt in ("openai", "anthropic", "mcp"):
        assert client.get(f"/api/tools-manifest?format={fmt}").status_code == 200
    assert client.get("/api/tools-manifest").status_code == 200
    with pytest.raises(ValueError):
        __import__("mst.ai.design", fromlist=["manifest"]).manifest("bogus")


# ---- K: library source images are served; re-sent names keep stored images

def _durl(data):
    return "data:image/png;base64," + base64.b64encode(data).decode()


def test_library_image_route_and_urls(client):
    png = _real_png()
    r = client.put("/api/library/k-song", json={"mst": "title: K\n", "images": [_durl(png)]}).get_json()
    assert r["source_images"] == ["01-image1.png"]
    assert r["source_image_urls"] == ["/api/library/k-song/images/01-image1.png"]
    got = client.get("/api/library/k-song").get_json()
    assert got["source_image_urls"] == r["source_image_urls"]
    assert client.get("/api/library").get_json()["items"][0]["source_image_urls"] == r["source_image_urls"]
    img = client.get(got["source_image_urls"][0])
    assert img.status_code == 200 and img.data == png and img.mimetype == "image/png"
    for bad in ("../k-song.mst", "..%2Fk-song.mst", "index.json", "02-image2.png", "%2e%2e"):
        assert client.get(f"/api/library/k-song/images/{bad}").status_code == 404, bad
    assert client.get("/api/library/%21%21/images/01-image1.png").status_code == 400
    assert client.get("/api/library/nope/images/01-image1.png").status_code == 404


def test_put_resent_names_keep_images(client):
    png = _real_png()
    client.put("/api/library/k-song", json={"mst": "title: K\n", "images": [_durl(png), _durl(png)]})
    names = client.get("/api/library/k-song").get_json()["source_images"]
    assert names == ["01-image1.png", "02-image2.png"]
    # client re-sends the bare stored names (and a bogus one): nothing is decoded / overwritten
    r = client.put("/api/library/k-song", json={"mst": "title: K2\n", "images": names + ["10-image10.png"]}).get_json()
    assert r["source_images"] == names
    assert client.get(r["source_image_urls"][1]).data == png
    # names as {name} objects + one new upload: new file numbered after the kept ones
    r = client.put("/api/library/k-song", json={"mst": "title: K3\n",
                                               "images": [{"name": names[1]}, {"name": "new.png", "data": _durl(png)}]}).get_json()
    assert r["source_images"] == ["02-image2.png", "03-new.png"]
    assert sorted(p.name for p in (L.root() / "k-song.images").iterdir()) == ["02-image2.png", "03-new.png"]
    # no images field: unchanged
    r = client.put("/api/library/k-song", json={"mst": "title: K4\n"}).get_json()
    assert r["source_images"] == ["02-image2.png", "03-new.png"]


# ---- POST /api/library: create without an id, server de-duplicates (frontend saves new songs this way)

def test_library_post_never_overwrites_same_title(client):
    a = client.post("/api/library", json={"mst": "title: 新歌\nkey: C\n"}).get_json()
    b = client.post("/api/library", json={"mst": "title: 新歌\nkey: G\n"}).get_json()
    assert a["id"] != b["id"]
    assert "key: C" in client.get(f"/api/library/{a['id']}").get_json()["mst"]
    ids = {r["id"] for r in client.get("/api/library").get_json()["items"]}
    assert {a["id"], b["id"]} <= ids
    assert client.post("/api/library", json={}).status_code == 400


def test_manual_beam_marks_parse_and_roundtrip():
    from mst.parser import parse
    from mst.serializer import serialize
    s = parse("key: C\n\n| 5. 6_; 5_ 1__= 1__~= 1_ 3_ |\n")
    notes = [ln for ln in s["sections"][0]["lines"] if ln.get("measures")][0]["measures"][0]["notes"]
    assert not s["warnings"]
    assert [n.get("beam") or "" for n in notes] == ["", "break", "", "join", "join", "", ""]
    assert "| 5. 6_; 5_ 1__= 1__~= 1_ 3_ |" in serialize(s)
