"""#784 part 2: `POST /admin/masters/parse` through the real app and auth, with a fake clamd."""

from pathlib import Path
from typing import Any

import pytest
from clamd_fake import FakeClamd
from fixtures import eicar_bytes
from test_auth import problem
from test_masters_import import ImportHarness, clamd, harness, quarantine_key

__all__ = ["clamd"]  # the fixture, used by name


@pytest.fixture
def h(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, clamd: FakeClamd) -> ImportHarness:
    return harness(tmp_path, monkeypatch, clamd)


def parse(h: ImportHarness, data: bytes, filename: str = "agents.csv", token: str = "") -> Any:
    return h.call(
        "POST",
        "/admin/masters/parse",
        token or h.admin_a(),
        files={"file": (filename, data, "application/octet-stream")},
    )


def test_e784_parse_admin_gets_the_preview_and_nothing_is_written(
    h: ImportHarness, clamd: FakeClamd
) -> None:
    res = parse(h, b"Name,Kind\nBOM check,=1+1\n")
    assert res.status_code == 200, res.text
    assert res.json() == {
        "file_name": "agents.csv",
        "file_format": "csv",
        "sheets": [
            {
                "name": "agents",
                "headers": ["Name", "Kind"],
                "rows": [{"Name": "BOM check", "Kind": "=1+1"}],
                "row_count": 1,
            }
        ],
        "warnings": [],
    }
    assert clamd.scans == 1 and h.counts() == (0, 0)
    assert h.actions("MASTERS_IMPORTED") == [] and h.actions("MASTERS_IMPORT_REJECTED") == []


def test_e784_parse_fde_is_refused_like_the_other_admin_masters_routes(h: ImportHarness) -> None:
    res = parse(h, b"a\n1\n", token=h.realm.token())
    assert res.status_code == h.call("GET", "/admin/masters/RULES", h.realm.token()).status_code
    assert res.status_code in (403, 404)


def test_e784_parse_eicar_is_422_malware_quarantined_like_import(h: ImportHarness) -> None:
    problem(parse(h, eicar_bytes()), 422, "MALWARE")
    [audit] = h.actions("MASTERS_IMPORT_REJECTED")
    assert audit.after is not None and audit.after["quarantine_key"] == quarantine_key(
        eicar_bytes()
    )


def test_e784_parse_oversize_is_413_and_never_scanned(h: ImportHarness, clamd: FakeClamd) -> None:
    problem(parse(h, b"a" * (15 * 1024 * 1024 + 1)), 413, "FILE_TOO_LARGE")
    problem(parse(h, b"a" * (16 * 1024 * 1024 + 1)), 413, "PAYLOAD_TOO_LARGE")
    assert clamd.scans == 0


def test_e784_parse_bad_extension_is_415_and_empty_is_422(h: ImportHarness) -> None:
    problem(parse(h, b"a,b\n", filename="agents.xls"), 415, "UNSUPPORTED_TYPE")
    problem(parse(h, b""), 422, "EMPTY")
    problem(parse(h, b"{bad", filename="a.json"), 422, "CORRUPT")
