"""Update check: is there a newer MuSheefacT on GitHub?

Where "latest" comes from (first one that answers wins; all unauthenticated plain GETs):
  1. GitHub API ``/repos/<repo>/releases/latest`` (published, non-draft, non-prerelease release)
  2. GitHub API ``/repos/<repo>/tags`` (highest version-looking tag)
  3. ``raw.githubusercontent.com/<repo>/HEAD/mst/__init__.py`` (``__version__`` on the default branch)

The result is cached in ``<paths.cache>/update-check.json`` and the network is hit at most once per
``update.interval_hours``. Nothing about the user is sent: only a generic User-Agent. Any failure (offline,
rate limit, malformed answer) gives a quiet ``{newer: False, error: "..."}`` — this module never raises.
"""
from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Callable

from . import __version__, config

USER_AGENT = "musheefact-update-check"
CACHE_FILE = "update-check.json"
_VER_RE = re.compile(r"^\s*v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+.]?([0-9A-Za-z.\-]+))?\s*$")

# fetch(url, timeout) -> (status, body bytes); replaced in tests
Fetch = Callable[[str, float], "tuple[int, bytes]"]


def parse_version(v: Any) -> tuple[int, int, int, int, str] | None:
    """'v1.2.3' / '1.2' / '0.3.0-rc1' -> sortable tuple (a pre-release sorts before its release); else None."""
    if not isinstance(v, str):
        return None
    m = _VER_RE.match(v)
    if not m:
        return None
    pre = m.group(4) or ""
    return (int(m.group(1)), int(m.group(2) or 0), int(m.group(3) or 0), 0 if pre else 1, pre)


def is_newer(latest: str | None, current: str) -> bool:
    a, b = parse_version(latest), parse_version(current)
    return bool(a and b and a > b)


def clean_version(v: str) -> str:
    return v.strip().lstrip("vV")


def _http_get(url: str, timeout: float) -> tuple[int, bytes]:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/vnd.github+json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:  # noqa: S310 - fixed https URLs only
            return int(getattr(r, "status", 200)), r.read(512 * 1024)
    except urllib.error.HTTPError as e:
        return int(e.code), b""


def _from_release(repo: str, fetch: Fetch, timeout: float) -> dict[str, Any] | None:
    st, body = fetch(f"https://api.github.com/repos/{repo}/releases/latest", timeout)
    if st != 200:
        return None
    d = json.loads(body.decode("utf-8"))
    tag = d.get("tag_name") if isinstance(d, dict) else None
    if not parse_version(tag):
        return None
    notes = (d.get("body") or "").strip()
    assets = [{"name": a["name"], "url": a["browser_download_url"]} for a in d.get("assets") or []
              if isinstance(a, dict) and isinstance(a.get("name"), str) and isinstance(a.get("browser_download_url"), str)]
    return {"latest": clean_version(tag), "url": d.get("html_url") or f"https://github.com/{repo}/releases",
            "notes": notes[:2000], "source": "release", "assets": assets[:30]}


def _from_tags(repo: str, fetch: Fetch, timeout: float) -> dict[str, Any] | None:
    st, body = fetch(f"https://api.github.com/repos/{repo}/tags?per_page=100", timeout)
    if st != 200:
        return None
    d = json.loads(body.decode("utf-8"))
    names = [t.get("name") for t in d if isinstance(t, dict)] if isinstance(d, list) else []
    vers = [n for n in names if parse_version(n)]
    if not vers:
        return None
    best = max(vers, key=lambda n: parse_version(n))  # type: ignore[arg-type,return-value]
    return {"latest": clean_version(best), "url": f"https://github.com/{repo}/releases/tag/{best}", "source": "tag"}


def _from_source(repo: str, fetch: Fetch, timeout: float) -> dict[str, Any] | None:
    st, body = fetch(f"https://raw.githubusercontent.com/{repo}/HEAD/mst/__init__.py", timeout)
    if st != 200:
        return None
    m = re.search(r'^__version__\s*=\s*["\']([^"\']+)["\']', body.decode("utf-8", "replace"), re.M)
    if not m or not parse_version(m.group(1)):
        return None
    return {"latest": clean_version(m.group(1)), "url": f"https://github.com/{repo}", "source": "source"}


def _cache_path() -> Path:
    return config.path("cache") / CACHE_FILE


def _read_cache() -> dict[str, Any] | None:
    try:
        d = json.loads(_cache_path().read_text(encoding="utf-8"))
        return d if isinstance(d, dict) else None
    except (OSError, ValueError):
        return None


def _write_cache(d: dict[str, Any]) -> None:
    try:
        p = _cache_path()
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(json.dumps(d, ensure_ascii=False, indent=1), encoding="utf-8")
    except OSError:
        pass


def how_to_update(installed: bool | None = None) -> str:
    if config.is_installed() if installed is None else installed:
        return ("到下載頁下載新版的 MuSheefacT-Setup-<版本>.exe 直接執行（會先結束執行中的 MuSheefacT），"
                "就地升級；曲庫與設定都會保留，下次啟動時自動調整成新版格式。")
    return "在程式資料夾執行 update.bat（或手動：git pull，再 .venv\\Scripts\\pip install -r requirements.txt）後重新啟動。"


def download_page(repo: str) -> str:
    """Where the installed version sends users for a new Setup exe."""
    return f"https://github.com/{repo}/releases/latest"


def installer_asset(assets: Any, repo: str, latest: str | None, pattern: str = "MuSheefacT-Setup-{version}.exe") -> dict[str, str] | None:
    """The release's Setup exe (+ its .sha256) -> {name, url, sha256_url?}; None when the release has none.

    Only links into the project's own release downloads are accepted (the URL is shown as a button)."""
    if not isinstance(assets, list) or not latest:
        return None
    prefix = f"https://github.com/{repo}/releases/download/"
    ok = {a["name"]: a["url"] for a in assets if isinstance(a, dict) and isinstance(a.get("name"), str)
          and isinstance(a.get("url"), str) and a["url"].startswith(prefix) and len(a["url"]) < 400}
    name = pattern.replace("{version}", latest)
    if name not in ok:
        return None
    out = {"name": name, "url": ok[name]}
    if name + ".sha256" in ok:
        out["sha256_url"] = ok[name + ".sha256"]
    return out


def check_latest(timeout: float | None = None, *, force: bool = False, fetch: Fetch | None = None,
                 now: float | None = None) -> dict[str, Any]:
    """-> {current, latest, newer, url, notes?, source?, checked_at, cached, error?}; never raises."""
    cur = __version__
    try:
        cfg = config.get().get("update", {})
        repo = str(cfg.get("repo") or "ChouYangEn/MuSheefacT")
        installed = config.is_installed()
        base = {"current": cur, "latest": None, "newer": False, "url": f"https://github.com/{repo}",
                "how": how_to_update(installed), "installed": installed}
        if installed:
            base["download_url"] = download_page(repo)

        def finish(res: dict[str, Any]) -> dict[str, Any]:
            assets = res.pop("assets", None)
            if installed and res.get("newer"):
                inst = installer_asset(assets, repo, res.get("latest"),
                                       str(cfg.get("installer_asset") or "MuSheefacT-Setup-{version}.exe"))
                if inst:
                    res["installer"] = inst
            return res

        if not cfg.get("check", True) and not force:
            return {**base, "disabled": True, "cached": False}
        now = time.time() if now is None else now
        interval = float(cfg.get("interval_hours", 24)) * 3600
        cached = _read_cache()
        if cached and cached.get("error"):
            interval = min(interval, 3600.0)  # a failed check (offline) is retried sooner
        if (not force and cached and cached.get("repo") == repo and isinstance(cached.get("checked_at"), (int, float))
                and 0 <= now - cached["checked_at"] < interval):
            latest = cached.get("latest")
            return finish({**base, **{k: v for k, v in cached.items() if k not in ("repo",)},
                           "current": cur, "newer": is_newer(latest, cur), "cached": True})
        fetch = fetch or _http_get
        t = float(timeout if timeout is not None else cfg.get("timeout_s", 5))
        found, errors = None, []
        for step in (_from_release, _from_tags, _from_source):
            try:
                found = step(repo, fetch, t)
            except Exception as exc:  # noqa: BLE001 - offline / malformed: try the next source
                errors.append(f"{step.__name__[6:]}: {type(exc).__name__}: {exc}")
                found = None
            if found:
                break
        rec: dict[str, Any] = {"repo": repo, "checked_at": now}
        if found:
            rec.update(found)
        else:
            rec["error"] = "; ".join(errors) or "找不到版本資訊（沒有 release／tag，也讀不到原始碼版本）"
        _write_cache(rec)
        latest = rec.get("latest")
        return finish({**base, **{k: v for k, v in rec.items() if k != "repo"}, "current": cur,
                       "newer": is_newer(latest, cur), "cached": False})
    except Exception as exc:  # noqa: BLE001 - the update check must never break the app
        return {"current": cur, "latest": None, "newer": False, "error": f"{type(exc).__name__}: {exc}"}
