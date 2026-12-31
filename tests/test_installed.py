"""Windows installer support: installed-mode paths (mst/config.py), launcher helpers (mst/desktop.py),
update check pointing at the Setup exe (mst/update.py), /api/ping + /api/quit, and packaging consistency."""
from __future__ import annotations

import json
import re
from pathlib import Path

import pytest

from conftest import ROOT
from mst import config, desktop, update
from mst.server import create_app


@pytest.fixture(autouse=True)
def _no_network(monkeypatch):
    def boom(*a, **k):
        raise AssertionError("real network call in a test")
    monkeypatch.setattr(update.urllib.request, "urlopen", boom)


# ----------------------------------------------------------------------------- installed-mode paths

def test_mode_and_local_dir_resolution(tmp_path):
    assert not config.is_installed({}) and not config.is_installed({"MUSHEEFACT_MODE": "dev"})
    assert config.is_installed({"MUSHEEFACT_MODE": "installed"}) and config.is_installed({"MUSHEEFACT_MODE": " Installed "})
    assert config.local_dir({"MUSHEEFACT_LOCAL": str(tmp_path / "L")}) == tmp_path / "L"
    lad = tmp_path / "AppData" / "Local"
    if config.os.name == "nt":
        assert config.local_dir({"LOCALAPPDATA": str(lad)}) == lad / "MuSheefacT"
    else:
        assert config.local_dir({"XDG_DATA_HOME": str(lad)}) == lad / "MuSheefacT"


def test_local_config_file_dev_vs_installed(tmp_path):
    assert config.local_config_file({}) == config.ROOT / "config.local.json"  # dev: unchanged
    env = {"MUSHEEFACT_MODE": "installed", "MUSHEEFACT_LOCAL": str(tmp_path)}
    assert config.local_config_file(env) == tmp_path / "config.local.json"
    assert config.local_config_file({**env, "MST_CONFIG_LOCAL": str(tmp_path / "x.json")}) == tmp_path / "x.json"


def test_installed_layer_only_in_installed_mode(tmp_path, monkeypatch):
    dev = config.load(environ={})
    assert dev["paths"]["cache"] == ".cache" and dev["vendor"]["vexflow"]["mode"] == "cdn"
    assert "installed" not in dev
    monkeypatch.setenv("MUSHEEFACT_LOCAL", str(tmp_path / "local"))
    inst = config.load(environ={"MUSHEEFACT_MODE": "installed"})
    assert "installed" not in inst
    assert inst["paths"]["cache"] == "{local}/cache" and inst["paths"]["exports"] == "{local}/exports"
    assert inst["vendor"]["vexflow"]["mode"] == "local" and inst["vendor"]["jspdf"]["mode"] == "local"
    assert inst["vendor"]["vexflow"]["cdn"] == dev["vendor"]["vexflow"]["cdn"]  # only the mode changes
    assert inst["paths"]["library"] == dev["paths"]["library"] == "{documents}/MuSheefacT/library"
    assert config.path("cache", inst) == tmp_path / "local" / "cache"
    assert config.path("library", inst) == config.documents_dir() / "MuSheefacT" / "library"
    assert config.path("static", inst) == config.ROOT / "static"  # program files stay in the program folder


def test_installed_mode_local_file_wins_over_layer(tmp_path, monkeypatch):
    local = tmp_path / "local"
    local.mkdir()
    (local / "config.local.json").write_text(json.dumps({"paths": {"cache": str(tmp_path / "mine")}}), encoding="utf-8")
    monkeypatch.setenv("MUSHEEFACT_MODE", "installed")
    monkeypatch.setenv("MUSHEEFACT_LOCAL", str(local))
    monkeypatch.setattr(config, "LOCAL_FILE", config.local_config_file())
    cfg = config.load()
    assert config.path("cache", cfg) == tmp_path / "mine"
    assert cfg["vendor"]["vexflow"]["mode"] == "local"
    assert config.library_is_default(cfg)


def test_local_token_resolves_in_any_mode(tmp_path, monkeypatch):
    monkeypatch.setenv("MUSHEEFACT_LOCAL", str(tmp_path))
    assert config.resolve_path("{local}/logs") == tmp_path / "logs"
    assert config.resolve_path("{local}") == tmp_path


# ----------------------------------------------------------------------------- launcher helpers

def test_candidate_ports_start_at_5002_and_skip_karastrum_range():
    ports = desktop.candidate_ports()
    assert ports[0] == 5002 and len(ports) == desktop.PORT_COUNT
    near = desktop.candidate_ports(8760, 50)
    assert 8764 in near and 8800 in near and not any(8765 <= p <= 8799 for p in near)
    assert desktop.candidate_ports(65530, 50)[-1] == 65535


def test_pick_port_first_free_and_none_when_full():
    taken = {5002, 5003}
    assert desktop.pick_port(lambda p: p not in taken) == 5004
    assert desktop.pick_port(lambda p: False) is None
    seen: list[int] = []
    desktop.pick_port(lambda p: seen.append(p) or False, start=8760, count=60)
    assert seen and not any(p in desktop.RESERVED_PORTS for p in seen)


def test_free_port_falls_back_to_os_but_never_reserved():
    answers = iter([8770, 8799, 41234])
    assert desktop.free_port(is_free=lambda p: False, os_port=lambda: next(answers)) == 41234
    assert desktop.free_port(is_free=lambda p: p == 5010) == 5010


def test_port_is_free_detects_a_listener():
    import socket
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        s.listen(1)
        assert not desktop.port_is_free(s.getsockname()[1])


def test_mutex_name_per_data_folder():
    a = desktop.mutex_name(r"C:\Users\X\AppData\Local\MuSheefacT")
    assert a.startswith("Local\\MuSheefacT-") and len(a) == len("Local\\MuSheefacT-") + 16
    assert a == desktop.mutex_name(r"c:\users\x\appdata\local\musheefact")  # Windows paths: case-insensitive
    assert a != desktop.mutex_name(r"D:\other\MuSheefacT")


def test_single_instance_mutex(tmp_path):
    name = desktop.mutex_name(tmp_path)
    first, h1 = desktop.acquire_mutex(name)
    second, h2 = desktop.acquire_mutex(name)
    assert first
    if config.os.name == "nt":
        assert not second and h1 and h2
        import ctypes
        ctypes.windll.kernel32.CloseHandle(ctypes.c_void_p(h1))
        ctypes.windll.kernel32.CloseHandle(ctypes.c_void_p(h2))


def test_is_inside_guards_pid_reuse(tmp_path):
    py = tmp_path / "MuSheefacT" / "python"
    assert desktop.is_inside(py / "python.exe", [py])
    assert desktop.is_inside(str(py / "Lib" / "x.exe").upper() if config.os.name == "nt" else py / "Lib" / "x.exe", [py])
    assert not desktop.is_inside(tmp_path / "MuSheefacT" / "python2" / "python.exe", [py])  # prefix, not inside
    assert not desktop.is_inside(r"C:\Windows\System32\notepad.exe", [py])
    assert not desktop.is_inside(None, [py]) and not desktop.is_inside("", [py])


def test_run_file_roundtrip(tmp_path):
    f = tmp_path / "run" / "launcher.json"
    assert desktop.read_run(f) == {}
    desktop.write_run(f, {"launcher_pid": 11, "port": 5002, "token": "t"})
    assert desktop.read_run(f)["port"] == 5002
    desktop.clear_run(f, 12)  # someone else's run file: kept
    assert f.is_file()
    desktop.clear_run(f, 11)
    assert not f.exists()
    f.write_text("[1, 2]", encoding="utf-8")
    assert desktop.read_run(f) == {}


def test_ping_and_release_link_checks():
    assert desktop.is_our_ping(200, {"app": "MuSheefacT", "version": "1"})
    assert not desktop.is_our_ping(200, {"app": "KaraStrum"}) and not desktop.is_our_ping(404, None)
    repo = "ChouYangEn/MuSheefacT"
    ok = "https://github.com/ChouYangEn/MuSheefacT/releases/download/v1.0.0/MuSheefacT-Setup-1.0.0.exe"
    assert desktop.release_link(ok, repo) == ok
    assert desktop.release_link("https://evil.example/releases/x.exe", repo) is None
    assert desktop.release_link("https://github.com/someone/else/releases/x", repo) is None
    assert desktop.release_link(None, repo) is None


# ----------------------------------------------------------------------------- update check, installed mode

def _fake_release(assets):
    def fetch(url, timeout):
        if "releases/latest" in url:
            return 200, json.dumps({"tag_name": "v9.0.0", "html_url": "https://github.com/ChouYangEn/MuSheefacT/releases/tag/v9.0.0",
                                    "body": "notes", "assets": assets}).encode()
        return 404, b""
    return fetch


DL = "https://github.com/ChouYangEn/MuSheefacT/releases/download/v9.0.0/"
ASSETS = [{"name": "MuSheefacT-Setup-9.0.0.exe", "browser_download_url": DL + "MuSheefacT-Setup-9.0.0.exe"},
          {"name": "MuSheefacT-Setup-9.0.0.exe.sha256", "browser_download_url": DL + "MuSheefacT-Setup-9.0.0.exe.sha256"},
          {"name": "Source.zip", "browser_download_url": DL + "Source.zip"}]


def test_update_installed_points_to_setup_exe(monkeypatch):
    monkeypatch.setenv("MUSHEEFACT_MODE", "installed")
    r = update.check_latest(fetch=_fake_release(ASSETS))
    assert r["newer"] and r["installed"] and "update.bat" not in r["how"] and "Setup" in r["how"]
    assert r["download_url"] == "https://github.com/ChouYangEn/MuSheefacT/releases/latest"
    assert r["installer"] == {"name": "MuSheefacT-Setup-9.0.0.exe", "url": DL + "MuSheefacT-Setup-9.0.0.exe",
                              "sha256_url": DL + "MuSheefacT-Setup-9.0.0.exe.sha256"}
    assert "assets" not in r
    again = update.check_latest(fetch=_fake_release([]))  # from the cache: same answer
    assert again["cached"] and again["installer"]["url"] == r["installer"]["url"]


def test_update_installed_ignores_foreign_asset_urls(monkeypatch):
    monkeypatch.setenv("MUSHEEFACT_MODE", "installed")
    bad = [{"name": "MuSheefacT-Setup-9.0.0.exe", "browser_download_url": "https://evil.example/MuSheefacT-Setup-9.0.0.exe"}]
    r = update.check_latest(fetch=_fake_release(bad))
    assert r["newer"] and "installer" not in r and r["download_url"].endswith("/releases/latest")


def test_update_dev_mode_unchanged():
    r = update.check_latest(fetch=_fake_release(ASSETS))
    assert r["newer"] and not r["installed"] and "update.bat" in r["how"]
    assert "installer" not in r and "download_url" not in r and "assets" not in r


def test_installer_asset_helper():
    assets = [{"name": a["name"], "url": a["browser_download_url"]} for a in ASSETS]
    assert update.installer_asset(assets, "ChouYangEn/MuSheefacT", "9.0.0")["name"] == "MuSheefacT-Setup-9.0.0.exe"
    assert update.installer_asset(assets, "ChouYangEn/MuSheefacT", "8.0.0") is None
    assert update.installer_asset(None, "ChouYangEn/MuSheefacT", "9.0.0") is None


# ----------------------------------------------------------------------------- /api/ping, /api/quit

def test_ping_and_quit_without_token():
    app = create_app()
    app.config["TESTING"] = True
    c = app.test_client()
    j = c.get("/api/ping").get_json()
    assert j["app"] == "MuSheefacT" and j["version"] and j["installed"] is False
    assert c.post("/api/quit").status_code == 404  # not started by the launcher: no remote stop at all


def test_quit_needs_the_launcher_token(monkeypatch):
    monkeypatch.setenv("MUSHEEFACT_CONTROL_TOKEN", "s3cret")
    app = create_app()
    app.config["TESTING"] = True
    assert "MUSHEEFACT_CONTROL_TOKEN" not in config.os.environ  # read once, not inherited by children
    c = app.test_client()
    assert c.post("/api/quit").status_code == 403
    assert c.post("/api/quit", headers={"X-MuSheefacT-Control": "wrong"}).status_code == 403
    assert c.post("/api/quit", headers={"X-MuSheefacT-Control": "s3cret"}).get_json() == {"ok": True}


# ----------------------------------------------------------------------------- packaging consistency

def test_installer_lock_matches_requirements():
    lock = (ROOT / "packaging" / "requirements-installer.txt").read_text(encoding="utf-8")
    pinned = dict(re.findall(r"^([a-z0-9-]+)==(\S+) \\\n\s+--hash=sha256:[0-9a-f]{64}", lock, re.M))
    assert pinned, "no hash-locked lines"
    norm = lambda n: re.sub(r"[-_.]+", "-", n).lower()  # noqa: E731
    for raw in (ROOT / "requirements.txt").read_text(encoding="utf-8").splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line:
            continue
        name, ver = line.split("==")
        if norm(name) == "pytest":
            assert "pytest" not in pinned
            continue
        assert pinned.get(norm(name)) == ver, f"{name}=={ver}: run packaging/lock_requirements.py"


def test_ai_packages_order(tmp_path, monkeypatch):
    """configured path > the user's ai-packages > the bundled ClaudeLogin; a path that is gone is ignored"""
    from mst.ai.providers import claude_login
    user, bundled, own = tmp_path / "L" / "ai-packages", tmp_path / "ai-bundled", tmp_path / "ClaudeLogin"
    monkeypatch.setenv("MUSHEEFACT_MODE", "installed")
    monkeypatch.setenv("MUSHEEFACT_LOCAL", str(tmp_path / "L"))
    monkeypatch.setattr(config, "BUNDLED_AI", bundled)
    assert config.ai_package_dirs() == []
    bundled.mkdir()
    assert config.ai_package_dirs() == [bundled]
    user.mkdir(parents=True)
    own.mkdir()
    monkeypatch.setattr(claude_login.sys, "path", ["app", *map(str, config.ai_package_dirs())])
    claude_login.make({"path": str(tmp_path / "gone")})
    assert claude_login.sys.path == ["app", str(user), str(bundled)]
    claude_login.make({"path": str(own)})
    assert claude_login.sys.path == ["app", str(own), str(user), str(bundled)]


def test_installer_bundles_claude_login_pinned():
    build = (ROOT / "packaging" / "build.ps1").read_text(encoding="utf-8")
    assert re.search(r'\$AiCommit = "[0-9a-f]{40}"', build) and re.search(r'\$AiSha\s+= "[0-9a-f]{64}"', build)
    assert 'Join-Path $App "ai-bundled"' in build and config.BUNDLED_AI.name == "ai-bundled"


def test_build_pins_match_config_vendor_and_port_rules():
    build = (ROOT / "packaging" / "build.ps1").read_text(encoding="utf-8")
    vendor = json.loads((ROOT / "config.default.json").read_text(encoding="utf-8"))["vendor"]
    for name, spec in vendor.items():
        assert f'Url = "{spec["cdn"]}"' in build, f"build.ps1 does not pin vendor.{name}.cdn"
    assert build.isascii(), "Windows PowerShell 5.1 reads build.ps1 as ANSI: keep it ASCII"
    launcher = (ROOT / "packaging" / "launcher.pyw").read_text(encoding="utf-8")
    code = "\n".join(ln for ln in launcher.split('"""', 2)[2].splitlines() if not ln.lstrip().startswith("#"))
    assert "8765" not in code and "desktop.free_port()" in code  # ports only via mst/desktop.py
    iss = (ROOT / "packaging" / "musheefact.iss").read_text(encoding="utf-8")
    assert "PrivilegesRequired=lowest" in iss and "MUSHEEFACT_LOCAL" in iss and "WantShortcuts" in iss
