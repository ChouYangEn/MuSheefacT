"""Update check (mst/update.py): never touches the network in tests (fetch is injected / urlopen is blocked)."""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest
from click.testing import CliRunner

from mst import __version__, config, update
from mst.cli import main

ROOT = Path(__file__).resolve().parent.parent


@pytest.fixture(autouse=True)
def _no_network(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("real network call in a test")
    monkeypatch.setattr(update.urllib.request, "urlopen", boom)


def fake(routes: dict[str, tuple[int, object]], calls: list[str] | None = None):
    """routes: url substring -> (status, body as dict/list/str/bytes/Exception)."""
    def fetch(url: str, timeout: float):
        if calls is not None:
            calls.append(url)
        for part, (st, body) in routes.items():
            if part in url:
                if isinstance(body, Exception):
                    raise body
                if isinstance(body, (dict, list)):
                    body = json.dumps(body)
                return st, body if isinstance(body, bytes) else str(body).encode()
        return 404, b""
    return fetch


def test_parse_and_compare_versions():
    assert update.parse_version("v1.2.3") == update.parse_version("1.2.3")
    assert update.is_newer("v0.10.0", "0.9.9")
    assert update.is_newer("1.0", "0.9.0")
    assert not update.is_newer("0.2.0", "0.2.0")
    assert not update.is_newer("0.1.9", "0.2.0")
    assert update.is_newer("0.3.0", "0.3.0-rc1") and not update.is_newer("0.3.0-rc1", "0.3.0")
    assert update.parse_version("latest") is None and not update.is_newer("garbage", "0.2.0")


def test_newer_release():
    r = update.check_latest(fetch=fake({"releases/latest": (200, {"tag_name": "v9.0.0", "html_url": "https://x/rel", "body": "notes"})}))
    assert r["newer"] and r["latest"] == "9.0.0" and r["url"] == "https://x/rel" and r["notes"] == "notes"
    assert r["source"] == "release" and r["current"] == __version__ and not r["cached"]


def test_same_version_falls_back_to_tags_then_source():
    calls: list[str] = []
    r = update.check_latest(fetch=fake({"/tags": (200, [{"name": "nightly"}, {"name": "v0.1.0"}, {"name": f"v{__version__}"}])}, calls))
    assert r["source"] == "tag" and r["latest"] == __version__ and not r["newer"]
    assert any("releases/latest" in c for c in calls)
    src = f'"""x"""\n__version__ = "{__version__}"\n'
    r = update.check_latest(force=True, fetch=fake({"raw.githubusercontent.com": (200, src)}))
    assert r["source"] == "source" and not r["newer"] and "error" not in r


def test_older_remote_is_not_newer():
    r = update.check_latest(fetch=fake({"releases/latest": (200, {"tag_name": "v0.0.1"})}))
    assert r["latest"] == "0.0.1" and r["newer"] is False


def test_offline_is_quiet():
    r = update.check_latest(fetch=fake({"github": (0, OSError("network down"))}))
    assert r["newer"] is False and "network down" in r["error"] and r["latest"] is None


def test_malformed_and_rate_limited_responses():
    r = update.check_latest(fetch=fake({"releases/latest": (200, "<html>not json"), "/tags": (403, ""),
                                        "raw.githubusercontent.com": (200, "no version here")}))
    assert r["newer"] is False and r["error"]
    r = update.check_latest(force=True, fetch=fake({"releases/latest": (200, {"tag_name": "banana"}), "/tags": (200, {"message": "x"})}))
    assert r["newer"] is False and r["latest"] is None


def test_never_raises_even_if_config_is_broken(monkeypatch):
    monkeypatch.setattr(config, "get", lambda: (_ for _ in ()).throw(RuntimeError("bad")))
    r = update.check_latest()
    assert r == {"current": __version__, "latest": None, "newer": False, "error": "RuntimeError: bad"}


def test_cache_interval_respected():
    calls: list[str] = []
    f = fake({"releases/latest": (200, {"tag_name": "v9.0.0"})}, calls)
    update.check_latest(fetch=f, now=1000.0)
    n = len(calls)
    r = update.check_latest(fetch=f, now=1000.0 + 3600)
    assert len(calls) == n and r["cached"] and r["newer"] and r["latest"] == "9.0.0"
    r = update.check_latest(fetch=f, now=1000.0 + 25 * 3600)
    assert len(calls) == n + 1 and not r["cached"]
    r = update.check_latest(fetch=f, force=True, now=1000.0 + 25 * 3600)
    assert len(calls) == n + 2
    assert (config.path("cache") / update.CACHE_FILE).is_file()


def test_failed_check_is_retried_within_an_hour():
    calls: list[str] = []
    f = fake({"github": (0, OSError("down"))}, calls)
    update.check_latest(fetch=f, now=0.0)
    n = len(calls)
    update.check_latest(fetch=f, now=1800.0)
    assert len(calls) == n
    update.check_latest(fetch=f, now=3700.0)
    assert len(calls) > n


def test_disabled_by_config():
    config.reset(config.deep_merge(config.current_overrides(), {"update": {"check": False}}))
    calls: list[str] = []
    r = update.check_latest(fetch=fake({}, calls))
    assert r["disabled"] and not r["newer"] and calls == []


def test_api_update_and_public_config(monkeypatch):
    from mst.server import create_app
    monkeypatch.setattr(update, "_http_get", fake({"releases/latest": (200, {"tag_name": "v99.1.0"})}))
    c = create_app().test_client()
    d = c.get("/api/update").get_json()
    assert d["newer"] and d["latest"] == "99.1.0"
    cfg = c.get("/api/config").get_json()
    assert cfg["update"]["check"] is True and cfg["update"]["repo"]


def test_cli_update_check(monkeypatch):
    monkeypatch.setattr(update, "_http_get", fake({"releases/latest": (200, {"tag_name": "v99.0.0", "html_url": "https://r"})}))
    r = CliRunner().invoke(main, ["update", "--check"])
    assert r.exit_code == 0 and "99.0.0" in r.output and "update.bat" in r.output
    r = CliRunner().invoke(main, ["update", "--check", "--json"])
    assert json.loads(r.output)["newer"] is True
    r = CliRunner().invoke(main, ["update"])
    assert r.exit_code == 0 and __version__ in r.output and "update.bat" in r.output


def test_user_agent_is_generic():
    assert update.USER_AGENT == "musheefact-update-check" and "@" not in update.USER_AGENT


def test_version_numbers_agree():
    """pyproject.toml must carry the same version as mst/__init__.py (the update check compares the latter)."""
    m = re.search(r'^version\s*=\s*"([^"]+)"', (ROOT / "pyproject.toml").read_text(encoding="utf-8"), re.M)
    assert m and m.group(1) == __version__


def test_update_bat_refuses_dirty_tree_and_migrates():
    bat = (ROOT / "update.bat").read_text(encoding="utf-8")
    assert "git diff --quiet" in bat and "git pull --ff-only" in bat and "-m mst migrate" in bat
    assert "pip install -q -r requirements.txt" in bat and "pip install -q -e ." in bat
