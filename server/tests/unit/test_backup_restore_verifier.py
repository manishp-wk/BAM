"""Restore verification must fail on restore errors and clean up only its own container."""

import json
import os
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[3]
OWNED_ID = "d" * 64
DOCKER = r"""#!/usr/bin/env python3
import hashlib, json, os, pathlib, sys
from datetime import datetime, timezone
a = sys.argv[1:]
with open(os.environ["FAKE_DOCKER_LOG"], "a") as f:
    f.write(json.dumps(a) + "\n")
if a[0] == "run" and "restore" in a:
    target = next(x[:-9] for x in a if x.endswith(":/restore"))
    d = pathlib.Path(target) / "set"
    d.mkdir()
    data = b"synthetic database dump"
    (d / "sbam.dump").write_bytes(data)
    (d / "manifest.json").write_text(json.dumps({
        "set": "20261204T000000Z", "env": "dev",
        "finished": datetime.now(timezone.utc).isoformat(),
        "files": {"sbam.dump": {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}}
    }))
elif a[0] == "run" and "--list" in a:
    print("; Dumped from database version: 16.15")
elif a[0] == "run" and "--version" in a:
    print("postgres (PostgreSQL) 16.15")
elif a[0] == "run" and "-d" in a:
    if os.environ.get("FAKE_CREATE_FAIL") == "1":
        sys.exit(1)
    print("d" * 64)
elif a[0] == "exec":
    if "pg_restore" in a and os.environ.get("FAKE_RESTORE_FAIL") == "1":
        print("synthetic restore failure", file=sys.stderr)
        sys.exit(1)
    if "psql" in a:
        print("1")
elif a[0] == "ps":
    print("live-source")
elif a[0] == "rm":
    assert a == ["rm", "-f", "d" * 64], "cleanup touched an unowned container"
else:
    raise AssertionError(a)
"""


@pytest.mark.parametrize("failure", ["none", "restore", "create"])
def test_restore_verifier_failure_and_owned_cleanup(tmp_path: Path, failure: str) -> None:
    executable = tmp_path / "docker"
    executable.write_text(DOCKER)
    executable.chmod(0o755)
    secrets = tmp_path / "secrets"
    secrets.mkdir()
    (secrets / "backup_rest_password").write_text("synthetic")
    config = tmp_path / "backup.env"
    config.write_text("BACKUP_HOST=example.test\nBACKUP_USER=synthetic\nBACKUP_CACERT=/unused\n")
    log = tmp_path / "docker.jsonl"
    result = subprocess.run(  # noqa: S603 - fixed repository script; Docker is a synthetic fixture
        ["/usr/bin/bash", str(ROOT / "ops/backup/verify-restore.sh")],
        env={
            **os.environ,
            "PATH": f"{tmp_path}:{os.environ['PATH']}",
            "BACKUP_ENV_FILE": str(config),
            "BACKUP_SECRET_DIR": str(secrets),
            "FAKE_DOCKER_LOG": str(log),
            "FAKE_RESTORE_FAIL": str(int(failure == "restore")),
            "FAKE_CREATE_FAIL": str(int(failure == "create")),
        },
        capture_output=True,
        text=True,
        timeout=15,
    )
    calls = [json.loads(line) for line in log.read_text().splitlines()]
    if failure == "none":
        assert result.returncode == 0, result.stderr
        assert "RESTORE VERIFIED" in result.stdout
    else:
        assert result.returncode != 0
        assert "RESTORE VERIFIED" not in result.stdout
    if failure == "restore":
        assert "FAIL database restore failed" in result.stderr
        assert any("--exit-on-error" in call for call in calls)
    cleanup = [call for call in calls if call[0] == "rm"]
    assert cleanup == ([] if failure == "create" else [["rm", "-f", OWNED_ID]])
