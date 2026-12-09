import io

import pytest

from conftest import ROOT, example_text
from mst import jobs
from mst.server import create_app


@pytest.fixture()
def client():
    app = create_app()
    app.config["TESTING"] = True
    return app.test_client()


def test_static_and_data_routes(client):
    if (ROOT / "static" / "index.html").is_file():
        assert client.get("/").status_code == 200
    assert client.get("/config.default.json").get_json()["server"]["port"]
    assert client.get("/data/theory.json").status_code == 200
    assert client.get("/data/examples/index.json").status_code == 200
    assert client.get("/data/../app.py").status_code == 404
    assert client.get("/api/nope").get_json()["error"]


def test_config_data_spec_examples(client):
    c = client.get("/api/config").get_json()
    assert c["version"] and c["ai"]["provider"] == "echo" and "paths" not in c
    assert client.get("/api/data/chords").get_json()["voicings"]
    assert client.get("/api/data/nope").status_code == 404
    assert "MST" in client.get("/api/spec").get_json()["text"]
    ex = client.get("/api/examples").get_json()
    assert isinstance(ex, list) and all(not e.get("missing") for e in ex)
    assert client.get("/api/examples/no-such-song").status_code == 404


def test_parse_validate_fmt_transpose(client):
    t = example_text("little-river-jianpu")
    r = client.post("/api/parse", json={"text": t}).get_json()
    assert r["song"]["notesCount"] == 137 and len(r["warnings"]) == 2
    assert client.post("/api/validate", json={"text": t}).get_json()["counts"]["error"] == 2
    assert client.post("/api/fmt", json={"text": t, "upgrade": True}).get_json()["text"].startswith("mst: 2")
    r = client.post("/api/transpose", json={"text": t, "semis": 2, "capo": 1}).get_json()
    assert r["key"] == "F" and "capo: 1" in r["text"]
    assert client.post("/api/parse", json={}).status_code == 400
    assert client.post("/api/timeline", json={"text": t}).get_json()["total"] > 0


def test_chords_routes(client):
    t = example_text("vineyard-guitar")
    assert client.post("/api/chords/suggest", json={"text": t}).get_json()["chords"]
    r = client.post("/api/chords/apply", json={"text": t, "ops": [{"op": "replace", "from": "D", "to": "Dadd9", "all": False}]}).get_json()
    assert r["log"][0]["n"] == 1
    r = client.post("/api/chords/simplify", json={"text": t, "known": ["D", "G", "A", "Bm", "Em"]}).get_json()
    assert "changes" in r and "unresolved" in r
    assert client.post("/api/chords/capo", json={"text": t}).get_json()["options"]
    assert client.post("/api/chords/analyze", json={"text": t}).get_json()["chords"]


def test_library_routes(client):
    t = example_text("vineyard-guitar")
    r = client.put("/api/library/my-song", json={"mst": t, "title": "x", "images": ["data:image/png;base64,iVBORw0KGgo="]}).get_json()
    assert r["id"] == "my-song" and r["source_images"]
    items = client.get("/api/library").get_json()["items"]
    assert items[0]["id"] == "my-song" and items[0]["updatedAt"] > 0
    got = client.get("/api/library/my-song").get_json()
    assert got["mst"] == t
    assert client.delete("/api/library/my-song").get_json()["deleted"]
    assert client.get("/api/library/my-song").status_code == 404


def _png():
    from PIL import Image
    buf = io.BytesIO()
    Image.new("RGB", (200, 120), "white").save(buf, "PNG")
    buf.seek(0)
    return buf


def test_ocr_job_and_sync(client):
    r = client.post("/api/ocr", data={"images[]": (_png(), "p.png"), "mode": "whole"}, content_type="multipart/form-data")
    assert r.status_code == 202
    jid = r.get_json()["job_id"]
    jobs.wait(jid, 10)
    j = client.get(f"/api/jobs/{jid}").get_json()
    assert j["status"] == "done" and j["text"].startswith("mst: 2")
    r = client.post("/api/ocr", data={"images[]": (_png(), "p.png"), "sync": "1"}, content_type="multipart/form-data").get_json()
    assert r["provider"] == "echo"
    assert client.post("/api/ocr", data={}, content_type="multipart/form-data").status_code == 400
    r = client.post("/api/ocr", data={"images[]": (_png(), "p.png"), "provider": "anthropic_api"}, content_type="multipart/form-data")
    assert r.status_code == 503 and r.get_json()["hint"]
    assert client.get("/api/jobs/nope").status_code == 404


def test_ai_routes(client):
    provs = client.get("/api/ai/providers").get_json()
    assert {p["name"] for p in provs} >= {"claude_login", "echo", "local_outsider"}
    r = client.post("/api/ai/compose", json={"prompt": "x"}).get_json()
    assert r["text"].startswith("mst: 2")
    r = client.post("/api/ai/compose", json={"prompt": "fix", "text": example_text("vineyard-guitar")}).get_json()
    assert "葡萄園的午後" in r["text"]
    assert len(client.get("/api/tools-manifest?format=mcp").get_json()["tools"]) >= 10


def test_export_routes(client):
    t = example_text("morning-path-staff")
    r = client.post("/api/export/midi", json={"text": t})
    assert r.status_code == 200 and r.data[:4] == b"MThd" and r.mimetype == "audio/midi"
    if (ROOT / "static" / "index.html").is_file():
        r = client.post("/api/export/html", json={"text": t, "view": "chart"})
        assert r.status_code == 200 and b"mst-embedded" in r.data


def test_library_verified_flag(client):
    t = "title: 驗證測試\nkey: C\n\n| 1 2 3 4 |\n"
    client.put("/api/library/v-song", json={"mst": t})
    assert client.get("/api/library/v-song").get_json()["verified"] is False
    r = client.post("/api/library/v-song/verify", json={"verified": True}).get_json()
    assert r["verified"] and not r["verifiedStale"] and r["verifiedAt"] > 0
    # saving the same text keeps it fresh; changing the text keeps the mark but flags it stale
    assert client.put("/api/library/v-song", json={"mst": t}).get_json()["verifiedStale"] is False
    r = client.put("/api/library/v-song", json={"mst": t.replace("4", "5")}).get_json()
    assert r["verified"] and r["verifiedStale"]
    assert [x for x in client.get("/api/library").get_json()["items"] if x["id"] == "v-song"][0]["verifiedStale"]
    assert client.post("/api/library/v-song/verify", json={"verified": False}).get_json()["verified"] is False
    assert client.post("/api/library/nope/verify", json={}).status_code == 404


def test_examples_public_then_local(client, tmp_path, monkeypatch):
    """data/examples/index.json (public) first, then the untracked data/examples/local/index.json;
    either may be missing; a local id that clashes with a public one becomes local-<id>."""
    import json as _json
    from mst import datafiles
    monkeypatch.setattr(datafiles, "data_dir", lambda: tmp_path)
    assert client.get("/api/examples").get_json() == []  # no examples folder at all
    ex = tmp_path / "examples"
    (ex / "local").mkdir(parents=True)
    (ex / "index.json").write_text("[]", encoding="utf-8")
    assert client.get("/api/examples").get_json() == []  # public list empty, no local index
    (ex / "index.json").write_text(_json.dumps([{"id": "hymn", "title": "Hymn", "file": "data/examples/hymn.mst"}]), encoding="utf-8")
    (ex / "hymn.mst").write_text("title: Hymn\n| 1 2 3 4 |\n", encoding="utf-8")
    (ex / "local" / "index.json").write_text(_json.dumps([
        {"id": "hymn", "title": "Mine", "file": "hymn.mst"},
        {"id": "gone", "title": "Gone", "file": "data/examples/local/gone.mst"},
    ]), encoding="utf-8")
    (ex / "local" / "hymn.mst").write_text("title: Mine\n| 5 - - - |\n", encoding="utf-8")
    datafiles.clear_cache()
    items = client.get("/api/examples").get_json()
    assert [(e["id"], bool(e.get("local"))) for e in items] == [("hymn", False), ("local-hymn", True), ("gone", True)]
    assert items[1]["file"] == "data/examples/local/hymn.mst"
    assert client.get("/api/examples/hymn").get_json()["text"].startswith("title: Hymn")
    assert client.get("/api/examples/local-hymn").get_json()["text"].startswith("title: Mine")
    assert client.get("/api/examples/gone").status_code == 404  # listed but file missing → 404, not 500
