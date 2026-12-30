#!/usr/bin/env python3
"""Download new Canvi PDFs from the Worker and extract text into per-class folders."""

from __future__ import annotations

import json
import os
import re
import ssl
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable
from urllib.parse import quote

from pdf_text import extract_pdf_text

DEFAULT_CONFIG_DIR = Path.home() / ".config" / "canvi"
DEFAULT_SCHOOL_DIR = Path.home() / "School"
USER_AGENT = "canvi-sync/0.1"


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def config_dir() -> Path:
    override = os.environ.get("CANVI_CONFIG_DIR")
    return Path(override) if override else DEFAULT_CONFIG_DIR


def load_config() -> dict[str, Any]:
    cfg: dict[str, Any] = {
        "workerUrl": os.environ.get("CANVI_WORKER_URL", "").rstrip("/"),
        "token": os.environ.get("CANVI_TOKEN", ""),
        "schoolDir": os.environ.get("CANVI_SCHOOL_DIR", str(DEFAULT_SCHOOL_DIR)),
    }
    path = config_dir() / "config.json"
    if path.is_file():
        stored = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(stored, dict):
            for key in ("workerUrl", "token", "schoolDir"):
                if stored.get(key):
                    cfg[key] = stored[key]
    if not cfg["token"]:
        cfg["token"] = read_keychain_token()
    cfg["workerUrl"] = str(cfg.get("workerUrl") or "").rstrip("/")
    cfg["schoolDir"] = str(cfg.get("schoolDir") or DEFAULT_SCHOOL_DIR)
    if not cfg["workerUrl"] or not cfg["token"]:
        raise SystemExit("Missing Worker URL or token. Put them in ~/.config/canvi/config.json or CANVI_WORKER_URL / CANVI_TOKEN.")
    if not str(cfg["workerUrl"]).startswith("https://") and not str(cfg["workerUrl"]).startswith("http://127.0.0.1"):
        raise SystemExit("Worker URL must be https.")
    return cfg


def read_keychain_token() -> str:
    try:
        completed = subprocess.run(
            ["security", "find-generic-password", "-s", "canvi-worker-token", "-w"],
            check=False,
            capture_output=True,
            text=True,
            timeout=10,
        )
    except (OSError, subprocess.TimeoutExpired):
        return ""
    if completed.returncode != 0:
        return ""
    return completed.stdout.strip()


def state_path() -> Path:
    return config_dir() / "state.json"


def load_state() -> dict[str, Any]:
    path = state_path()
    if not path.is_file():
        return {"lastRun": None, "manifest": {}}
    data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        return {"lastRun": None, "manifest": {}}
    manifest = data.get("manifest") if isinstance(data.get("manifest"), dict) else {}
    return {"lastRun": data.get("lastRun"), "manifest": manifest}


def save_state(state: dict[str, Any]) -> None:
    directory = config_dir()
    directory.mkdir(parents=True, exist_ok=True)
    path = state_path()
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    tmp.replace(path)
    os.chmod(path, 0o600)


def safe_name(value: str, fallback: str) -> str:
    cleaned = re.sub(r"[^\w.\- ()]+", "_", value or "", flags=re.U).strip(" ._")
    cleaned = cleaned.replace("..", "_")
    if cleaned in {"", ".", ".."}:
        return fallback
    return cleaned[:120] or fallback


def under_school(school: Path, path: Path) -> Path:
    root = school.expanduser().resolve()
    resolved = path.expanduser().resolve()
    if resolved != root and root not in resolved.parents:
        raise RuntimeError("path_escape")
    return resolved


def request_json(url: str, token: str, opener: Callable[..., Any] | None = None) -> Any:
    req = urllib.request.Request(
        url,
        method="GET",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "User-Agent": USER_AGENT,
        },
    )
    open_url = opener or urllib.request.urlopen
    with open_url(req, timeout=60) as response:
        return json.loads(response.read().decode("utf-8"))


def request_bytes(url: str, token: str, opener: Callable[..., Any] | None = None) -> bytes:
    req = urllib.request.Request(
        url,
        method="GET",
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/pdf,*/*",
            "User-Agent": USER_AGENT,
        },
    )
    open_url = opener or urllib.request.urlopen
    with open_url(req, timeout=120) as response:
        return response.read()


def files_from_whats_new(payload: dict[str, Any]) -> list[dict[str, Any]]:
    diff = payload.get("diff") if isinstance(payload, dict) else None
    files = diff.get("files") if isinstance(diff, dict) else None
    added = files.get("added") if isinstance(files, dict) else []
    changed = files.get("changed") if isinstance(files, dict) else []
    rows: list[dict[str, Any]] = []
    if isinstance(added, list):
        rows.extend(item for item in added if isinstance(item, dict))
    if isinstance(changed, list):
        for item in changed:
            after = item.get("after") if isinstance(item, dict) else None
            if isinstance(after, dict):
                rows.append(after)
    return rows


def should_skip(file_id: str, updated_at: str | None, manifest: dict[str, Any]) -> bool:
    entry = manifest.get(file_id)
    if not isinstance(entry, dict):
        return False
    if updated_at and entry.get("updatedAt") and entry.get("updatedAt") != updated_at:
        return False
    return True


def sync(
    *,
    config: dict[str, Any] | None = None,
    opener: Callable[..., Any] | None = None,
    extract: Callable[[Path], str] | None = None,
    now: str | None = None,
) -> dict[str, Any]:
    cfg = config or load_config()
    state = load_state()
    worker = cfg["workerUrl"]
    token = cfg["token"]
    school = Path(str(cfg["schoolDir"])).expanduser()
    stamp = now or utc_now()
    since = state.get("lastRun") or "1970-01-01T00:00:00Z"
    payload = request_json(f"{worker}/v1/whats-new?since={quote(str(since))}", token, opener=opener)
    uploaded = request_json(f"{worker}/v1/files", token, opener=opener)
    uploaded_rows = uploaded.get("uploaded") if isinstance(uploaded, dict) else []
    by_id = {str(row.get("id")): row for row in uploaded_rows if isinstance(row, dict) and row.get("id")}

    candidates_by_id: dict[str, dict[str, Any]] = {}
    for row in files_from_whats_new(payload if isinstance(payload, dict) else {}):
        file_id = str(row.get("id") or "")
        if file_id:
            candidates_by_id[file_id] = row
    for row in by_id.values():
        file_id = str(row.get("id") or "")
        if not file_id:
            continue
        updated_at = row.get("updatedAt") if isinstance(row.get("updatedAt"), str) else None
        if file_id not in candidates_by_id and not should_skip(file_id, updated_at, state.get("manifest") or {}):
            candidates_by_id[file_id] = row
    candidates = list(candidates_by_id.values())

    extract_fn = extract or extract_pdf_text
    downloaded = 0
    skipped = 0
    manifest: dict[str, Any] = dict(state.get("manifest") or {})

    for item in candidates:
        file_id = str(item.get("id") or "")
        if not file_id:
            continue
        meta = by_id.get(file_id, item)
        updated_at = meta.get("updatedAt") or item.get("updatedAt")
        if should_skip(file_id, updated_at if isinstance(updated_at, str) else None, manifest):
            skipped += 1
            continue
        if file_id not in by_id:
            continue
        course = safe_name(str(meta.get("courseName") or item.get("courseName") or "Unknown"), "Unknown")
        display = safe_name(str(meta.get("displayName") or item.get("displayName") or f"{file_id}.pdf"), f"{file_id}.pdf")
        if not display.lower().endswith(".pdf"):
            display = f"{display}.pdf"
        folder = school / course
        folder.mkdir(parents=True, exist_ok=True)
        pdf_path = under_school(school, folder / display)
        body = request_bytes(f"{worker}/v1/files/{quote(file_id)}", token, opener=opener)
        if not body.startswith(b"%PDF-"):
            continue
        pdf_path.write_bytes(body)
        text = extract_fn(pdf_path)
        text_path = under_school(school, pdf_path.with_suffix(".txt"))
        text_path.write_text(text + ("\n" if text and not text.endswith("\n") else ""), encoding="utf-8")
        manifest[file_id] = {
            "updatedAt": updated_at,
            "path": str(pdf_path),
            "textPath": str(text_path),
            "courseName": course,
            "displayName": display,
        }
        downloaded += 1

    state = {"lastRun": stamp, "manifest": manifest}
    save_state(state)
    return {"downloaded": downloaded, "skipped": skipped, "lastRun": stamp}


def main() -> int:
    try:
        result = sync()
    except urllib.error.HTTPError as error:
        print(f"Worker request failed: HTTP {error.code}", file=sys.stderr)
        return 1
    except urllib.error.URLError as error:
        print(f"Worker request failed: {error.reason}", file=sys.stderr)
        return 1
    print(f"Downloaded {result['downloaded']} PDF(s), skipped {result['skipped']}.")
    return 0


if __name__ == "__main__":
    ssl._create_default_https_context = ssl.create_default_context
    raise SystemExit(main())
