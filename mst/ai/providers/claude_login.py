"""Adapter for the user's ClaudeLogin package (``claude_subscription``): drives the official ``claude`` CLI headless.

Images are not supported natively by the package; they are saved under ``<paths.cache>/ocr/`` and the
model reads them with ``tools="Read"`` (absolute paths in the prompt), as the package README describes.
"""
from __future__ import annotations

import hashlib
import importlib
import inspect
import os
import sys
from pathlib import Path
from typing import Any

from ... import config
from ..provider import Completion, ProviderError, ProviderUnavailable, install_hint, module_installed

REPO = "ClaudeLogin"


def _supported_kwargs(fn: Any, kwargs: dict[str, Any]) -> dict[str, Any]:
    """Drop kwargs ``fn`` does not accept (older ClaudeLogin v0.2 has no ``max_budget_usd``), decided up front."""
    try:
        params = inspect.signature(fn).parameters.values()
    except (TypeError, ValueError):  # no introspectable signature: pass everything
        return kwargs
    if any(p.kind is inspect.Parameter.VAR_KEYWORD for p in params):
        return kwargs
    names = {p.name for p in params if p.kind in (inspect.Parameter.KEYWORD_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)}
    return {k: v for k, v in kwargs.items() if k in names}


class ClaudeLoginProvider:
    name = "claude_login"
    supports_images = True

    def __init__(self, cfg: dict[str, Any]) -> None:
        self.cfg = cfg
        self.module_name = cfg.get("module", "claude_subscription")
        extra = cfg.get("path")
        if extra and Path(extra).is_dir() and extra not in sys.path:
            # a configured folder wins over the packages of the installed version; when it is gone those still work
            own = {str(d) for d in config.ai_package_dirs()} if config.is_installed() else set()
            sys.path.insert(next((i for i, p in enumerate(sys.path) if p in own), len(sys.path)), extra)

    def _mod(self) -> Any:
        if not module_installed(self.module_name):
            raise ProviderUnavailable(f"{self.module_name} 未安裝", install_hint(REPO))
        return importlib.import_module(self.module_name)

    def available(self) -> tuple[bool, str]:
        if not module_installed(self.module_name):
            return False, install_hint(REPO) + "；或在 config.local.json 設 ai.providers.claude_login.path 指向 ClaudeLogin 資料夾"
        try:
            mod = importlib.import_module(self.module_name)
            finder = getattr(mod, "find_claude_binary", None)
            if finder:
                finder()
        except Exception as exc:  # ClaudeNotFoundError etc.
            return False, f"找不到 claude CLI：{exc}（安裝 Claude Code 後執行一次 claude 登入）"
        creds = Path.home() / ".claude" / ".credentials.json"
        if not creds.exists() and not os.environ.get("CLAUDE_CODE_OAUTH_TOKEN"):
            return True, "已安裝；未偵測到登入憑證（若呼叫失敗請先執行 claude 登入）"
        return True, "已安裝並偵測到登入憑證"

    def _save_images(self, images: list[bytes]) -> list[Path]:
        d = config.path("cache") / "ocr"
        d.mkdir(parents=True, exist_ok=True)
        paths = []
        for img in images:
            p = d / (hashlib.sha1(img).hexdigest()[:16] + ".png")
            if not p.exists():
                p.write_bytes(img)
            paths.append(p.resolve())
        return paths

    def _hint(self, exc: Exception, kwargs: dict[str, Any]) -> str:
        return _failure_hint(exc, kwargs.get("max_budget_usd", self.cfg.get("max_budget_usd")), kwargs.get("timeout"))

    def complete(self, prompt: str, *, images: Any = (), model: str | None = None, system: str | None = None,
                 json_schema: dict[str, Any] | None = None, max_tokens: int | None = None) -> Completion:
        mod = self._mod()
        tools = self.cfg.get("tools", "")
        if images:
            paths = self._save_images(list(images))
            listing = "\n".join(f"- {p}" for p in paths)
            prompt = f"請先用 Read 工具讀取以下圖片（絕對路徑），再依指示作答：\n{listing}\n\n{prompt}"
            tools = "Read"
        kwargs: dict[str, Any] = {"model": model, "system": system or self.cfg.get("system") or None, "tools": tools,
                                  "timeout": config.get().get("ai", {}).get("timeout_s", 240)}
        if json_schema:
            kwargs["json_schema"] = json_schema
        if self.cfg.get("max_budget_usd"):
            kwargs["max_budget_usd"] = self.cfg["max_budget_usd"]
        try:
            r = mod.ask(prompt, **_supported_kwargs(mod.ask, kwargs))  # exactly one (paid) call
        except Exception as exc:
            raise ProviderError(f"claude_login 呼叫失敗：{exc}", getattr(exc, "kind", type(exc).__name__),
                                self._hint(exc, kwargs)) from exc
        return Completion(text=getattr(r, "text", str(r)), model=getattr(r, "model", None) or model or "claude",
                          raw=getattr(r, "raw", None), cost_usd=getattr(r, "cost_usd", None))


def _failure_hint(exc: Exception, budget: Any, timeout: Any) -> str:
    """Turn a ClaudeLogin exception into a concrete next step (config key to change, command to run)."""
    sub = str(getattr(exc, "subtype", "") or "")
    text = str(exc)
    name = type(exc).__name__
    if sub == "error_max_budget_usd" or "maximum budget" in text.lower():
        spent = getattr(exc, "cost_usd", 0) or 0
        return (f"這次呼叫超過單次預算上限 ${budget}" + (f"（已用 ${spent:.2f}）" if spent else "") +
                "。在 config.local.json 調高 ai.providers.claude_login.max_budget_usd（例如 2），"
                "或改用較便宜的模型、把大圖裁小後重試。")
    if name == "ClaudeAuthError":
        return "Claude 登入失效：在終端機執行 claude 重新登入（/login），再按重試。"
    if name == "ClaudeNotFoundError":
        return "找不到 claude CLI：安裝 Claude Code 並執行一次 claude 登入。"
    if "逾時" in text or "timeout" in text.lower():
        return f"呼叫超過 {timeout} 秒：調高 config.local.json 的 ai.timeout_s，或改用「逐行精讀」讓每次呼叫小一點。"
    if sub == "error_max_turns":
        return "模型用完了允許的回合數（讀圖要先用 Read 工具開圖）；請重試，或換一個模型。"
    if "overloaded" in text.lower() or "529" in text or "rate" in text.lower():
        return "服務忙碌或用量達上限，稍等幾分鐘再重試。"
    if "exit" in text and "subtype=" not in text and "stderr:" not in text:
        return ("claude 沒有說明原因就結束了。可以在終端機手動跑一次 claude -p \"hi\" 看錯誤；"
                "也確認 ClaudeLogin 是最新版（舊版不會顯示 JSON 裡的錯誤原因）。")
    return ""


def make(cfg: dict[str, Any]) -> ClaudeLoginProvider:
    return ClaudeLoginProvider(cfg)
