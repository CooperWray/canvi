#!/usr/bin/env python3
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import canvi_sync
from pdf_text import extract_pdf_text_bytes


MINIMAL_PDF = b"""%PDF-1.1
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj
4 0 obj << /Length 51 >> stream
BT /F1 12 Tf 10 100 Td (Hello lecture) Tj ET
endstream
endobj
5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
trailer << /Root 1 0 R >>
%%EOF
"""


class FakeResponse:
    def __init__(self, body: bytes, status: int = 200):
        self._body = body
        self.status = status

    def read(self):
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


class SyncTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.config_dir = self.root / "config"
        self.school = self.root / "School"
        self.config_dir.mkdir()
        os.environ["CANVI_CONFIG_DIR"] = str(self.config_dir)
        self.calls = []

    def tearDown(self):
        self.tmp.cleanup()
        os.environ.pop("CANVI_CONFIG_DIR", None)

    def opener(self, request, timeout=60):
        url = request.full_url
        self.calls.append((request.get_method(), url, request.get_header("Authorization")))
        if "/v1/whats-new" in url:
            payload = {
                "diff": {
                    "files": {
                        "added": [
                            {
                                "id": "41",
                                "courseId": "11",
                                "courseName": "Biology",
                                "displayName": "lecture-1.pdf",
                                "updatedAt": "2026-03-01T08:00:00.000Z",
                            }
                        ],
                        "changed": [],
                    }
                }
            }
            return FakeResponse(json.dumps(payload).encode("utf-8"))
        if url.endswith("/v1/files"):
            payload = {
                "uploaded": [
                    {
                        "id": "41",
                        "courseId": "11",
                        "courseName": "Biology",
                        "displayName": "lecture-1.pdf",
                        "updatedAt": "2026-03-01T08:00:00.000Z",
                    }
                ]
            }
            return FakeResponse(json.dumps(payload).encode("utf-8"))
        if url.endswith("/v1/files/41"):
            return FakeResponse(MINIMAL_PDF)
        raise AssertionError(f"unexpected url {url}")

    def test_manifest_dedupes_second_run(self):
        config = {
            "workerUrl": "https://canvi-bridge.example.workers.dev",
            "token": "test-token-placeholder-not-a-secret",
            "schoolDir": str(self.school),
        }
        first = canvi_sync.sync(config=config, opener=self.opener, now="2026-03-02T07:00:00Z")
        self.assertEqual(first["downloaded"], 1)
        pdf = self.school / "Biology" / "lecture-1.pdf"
        text = self.school / "Biology" / "lecture-1.txt"
        self.assertTrue(pdf.is_file())
        self.assertTrue(text.is_file())
        self.assertIn("Hello lecture", text.read_text(encoding="utf-8"))
        second = canvi_sync.sync(config=config, opener=self.opener, now="2026-03-03T07:00:00Z")
        self.assertEqual(second["downloaded"], 0)
        self.assertGreaterEqual(second["skipped"], 1)
        downloads = [call for call in self.calls if call[1].endswith("/v1/files/41")]
        self.assertEqual(len(downloads), 1)
        self.assertTrue(all(call[0] == "GET" for call in self.calls))
        self.assertTrue(all(call[2] == "Bearer test-token-placeholder-not-a-secret" for call in self.calls))

    def test_changed_file_is_downloaded_again(self):
        config = {
            "workerUrl": "https://canvi-bridge.example.workers.dev",
            "token": "test-token-placeholder-not-a-secret",
            "schoolDir": str(self.school),
        }
        canvi_sync.sync(config=config, opener=self.opener, now="2026-03-02T07:00:00Z")

        def changed_opener(request, timeout=60):
            url = request.full_url
            if "/v1/whats-new" in url:
                payload = {
                    "diff": {
                        "files": {
                            "added": [],
                            "changed": [
                                {
                                    "id": "41",
                                    "fields": ["updatedAt"],
                                    "after": {
                                        "id": "41",
                                        "courseName": "Biology",
                                        "displayName": "lecture-1.pdf",
                                        "updatedAt": "2026-03-04T08:00:00.000Z",
                                    },
                                }
                            ],
                        }
                    }
                }
                return FakeResponse(json.dumps(payload).encode("utf-8"))
            if url.endswith("/v1/files"):
                payload = {
                    "uploaded": [
                        {
                            "id": "41",
                            "courseName": "Biology",
                            "displayName": "lecture-1.pdf",
                            "updatedAt": "2026-03-04T08:00:00.000Z",
                        }
                    ]
                }
                return FakeResponse(json.dumps(payload).encode("utf-8"))
            if url.endswith("/v1/files/41"):
                return FakeResponse(MINIMAL_PDF)
            raise AssertionError(url)

        result = canvi_sync.sync(config=config, opener=changed_opener, now="2026-03-04T07:00:00Z")
        self.assertEqual(result["downloaded"], 1)

    def test_pdf_extractor_reads_literal_strings(self):
        self.assertIn("Hello lecture", extract_pdf_text_bytes(MINIMAL_PDF))

    def test_downloads_uploaded_file_missed_by_whats_new(self):
        config = {
            "workerUrl": "https://canvi-bridge.example.workers.dev",
            "token": "test-token-placeholder-not-a-secret",
            "schoolDir": str(self.school),
        }
        canvi_sync.sync(config=config, opener=self.opener, now="2026-03-02T07:00:00Z")

        def later_opener(request, timeout=60):
            url = request.full_url
            if "/v1/whats-new" in url:
                payload = {
                    "diff": {
                        "files": {
                            "added": [
                                {
                                    "id": "43",
                                    "courseName": "Biology",
                                    "displayName": "lecture-2.pdf",
                                    "updatedAt": "2026-03-05T08:00:00.000Z",
                                }
                            ],
                            "changed": [],
                        }
                    }
                }
                return FakeResponse(json.dumps(payload).encode("utf-8"))
            if url.endswith("/v1/files"):
                payload = {
                    "uploaded": [
                        {
                            "id": "41",
                            "courseName": "Biology",
                            "displayName": "lecture-1.pdf",
                            "updatedAt": "2026-03-01T08:00:00.000Z",
                        },
                        {
                            "id": "42",
                            "courseName": "Biology",
                            "displayName": "hw-1.pdf",
                            "updatedAt": "2026-03-05T08:00:00.000Z",
                        },
                        {
                            "id": "43",
                            "courseName": "Biology",
                            "displayName": "lecture-2.pdf",
                            "updatedAt": "2026-03-05T08:00:00.000Z",
                        },
                    ]
                }
                return FakeResponse(json.dumps(payload).encode("utf-8"))
            if url.endswith("/v1/files/42") or url.endswith("/v1/files/43"):
                return FakeResponse(MINIMAL_PDF)
            raise AssertionError(url)

        result = canvi_sync.sync(config=config, opener=later_opener, now="2026-03-05T07:00:00Z")
        self.assertEqual(result["downloaded"], 2)
        self.assertTrue((self.school / "Biology" / "hw-1.pdf").is_file())
        self.assertTrue((self.school / "Biology" / "lecture-2.pdf").is_file())

    def test_safe_name_blocks_parent_directory_segments(self):
        self.assertEqual(canvi_sync.safe_name("..", "Unknown"), "Unknown")
        self.assertNotIn("..", canvi_sync.safe_name("../etc", "file"))

    def test_config_reads_file_outside_repo(self):
        (self.config_dir / "config.json").write_text(
            json.dumps(
                {
                    "workerUrl": "https://canvi-bridge.example.workers.dev",
                    "token": "test-token-placeholder-not-a-secret",
                    "schoolDir": str(self.school),
                }
            ),
            encoding="utf-8",
        )
        with patch.dict(os.environ, {"CANVI_WORKER_URL": "", "CANVI_TOKEN": ""}, clear=False):
            cfg = canvi_sync.load_config()
        self.assertEqual(cfg["workerUrl"], "https://canvi-bridge.example.workers.dev")
        self.assertEqual(cfg["schoolDir"], str(self.school))


if __name__ == "__main__":
    unittest.main()
