"""Extract text from lecture and homework PDFs with the stdlib, plus pdftotext when present."""

from __future__ import annotations

import re
import shutil
import subprocess
import zlib
from pathlib import Path


def extract_pdf_text(path: str | Path) -> str:
    pdf_path = Path(path)
    data = pdf_path.read_bytes()
    tool = shutil.which("pdftotext")
    if tool:
        try:
            completed = subprocess.run(
                [tool, "-layout", "-q", str(pdf_path), "-"],
                check=False,
                capture_output=True,
                timeout=60,
            )
            text = completed.stdout.decode("utf-8", "replace").strip()
            if completed.returncode == 0 and text:
                return text
        except (OSError, subprocess.TimeoutExpired):
            pass
    return extract_pdf_text_bytes(data)


def extract_pdf_text_bytes(data: bytes) -> str:
    chunks: list[str] = []
    for stream in _streams(data):
        chunks.extend(_strings_from_content(stream))
    text = "\n".join(part for part in chunks if part.strip())
    return re.sub(r"[ \t]+\n", "\n", text).strip()


def _streams(data: bytes) -> list[bytes]:
    streams: list[bytes] = []
    for match in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", data, re.S):
        raw = match.group(1)
        header_start = max(0, match.start() - 180)
        header = data[header_start : match.start()]
        if b"/FlateDecode" in header:
            try:
                raw = zlib.decompress(raw)
            except zlib.error:
                continue
        streams.append(raw)
    if not streams:
        streams.append(data)
    return streams


def _strings_from_content(content: bytes) -> list[str]:
    text = content.decode("latin-1", "replace")
    found: list[str] = []
    for match in re.finditer(r"\((?:\\.|[^\\)])*\)\s*Tj", text):
        found.append(_unescape_pdf_string(match.group(0)[1 : match.group(0).rfind(")")]))
    for match in re.finditer(r"\[(.*?)\]\s*TJ", text, re.S):
        parts = re.findall(r"\((?:\\.|[^\\)])*\)", match.group(1))
        found.append("".join(_unescape_pdf_string(part[1:-1]) for part in parts))
    return found


def _unescape_pdf_string(value: str) -> str:
    out: list[str] = []
    i = 0
    while i < len(value):
        char = value[i]
        if char != "\\":
            out.append(char)
            i += 1
            continue
        i += 1
        if i >= len(value):
            break
        esc = value[i]
        mapping = {"n": "\n", "r": "\r", "t": "\t", "b": "\b", "f": "\f", "(": "(", ")": ")", "\\": "\\"}
        if esc in mapping:
            out.append(mapping[esc])
            i += 1
            continue
        if esc.isdigit():
            octal = esc
            i += 1
            for _ in range(2):
                if i < len(value) and value[i].isdigit():
                    octal += value[i]
                    i += 1
                else:
                    break
            out.append(chr(int(octal, 8)))
            continue
        out.append(esc)
        i += 1
    return "".join(out)
