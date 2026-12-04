#!/usr/bin/env python3
"""A developer's modified branch against the shared host: independent template, real remote sandboxes, hosted BAM untouched.

  dev_branch_check.py DEV_CHECKOUT CHANNEL

Run on a machine with the BAM server venv and the developer's token (CUBE_API_URL, CUBE_API_KEY, CUBE_PROXY_NODE_IP,
CUBE_PROXY_PORT_HTTP). It does NOT build the template (an operator does: `cubesandbox-host.sh template --channel CHANNEL` with
CUBE_BAM_ROOT=DEV_CHECKOUT); it proves what the build is for:

  1. the branch's template build hash differs from hosted BAM's (the branch changed what runs in the VM);
  2. a worker configured like the developer's (their hash, SANDBOX_TEMPLATE_CHANNEL=CHANNEL) creates a VM from the channel alias, the
     VM runs the BRANCH's harness (a marker the branch added), and the in-VM template check passes;
  3. a worker configured like hosted BAM (its hash, no channel) still gets the unchanged harness from the default alias;
  4. the hosted BAM worker pointed at the channel alias is REFUSED (template hash mismatch): the branch cannot be run by mistake as BAM.
Exit 0 only if all four hold. Nothing here touches hosted state.
"""

from __future__ import annotations

import asyncio
import subprocess
import sys
import uuid
from pathlib import Path

from sbam_contracts.sandbox import (
    VM_TAG_KEY,
    InfraReason,
    SandboxLimits,
    normalize_digest,
    template_alias,
)
from sbam_workers.sandbox.backend import SandboxInfraError, VmSpec
from sbam_workers.sandbox.cube_backend import CubeSandboxBackend, CubeSettings
from sbam_workers.sandbox.template_build import TEMPLATE_BUILD_HASH


def tpl_hash(root: Path) -> str:
    return subprocess.run([sys.executable, "-I", str(root / "scripts" / "sandbox_template_hash.py"), "hash"],
                          capture_output=True, text=True, check=True).stdout.strip()


async def run_vm(settings: CubeSettings, digest: str, probe: str) -> tuple[str | None, str | None]:
    backend = CubeSandboxBackend(settings)
    rid = uuid.uuid4()
    spec = VmSpec(run_id=rid, template_alias=template_alias(digest), runtime_digest=normalize_digest(digest),
                  limits=SandboxLimits(), allow_out=(), hosts={}, ttl_seconds=120,
                  metadata={VM_TAG_KEY: str(rid), "environment": "dev-branch-check"})
    try:
        vm = await backend.create(spec)
    except SandboxInfraError as exc:
        return None, f"{exc.reason.value if isinstance(exc.reason, InfraReason) else exc.reason}"
    try:
        res = await backend.exec(vm, ["sh", "-c", probe], timeout_s=30, env={}, max_output_bytes=4000)
        return (res.stdout if isinstance(res.stdout, str) else res.stdout.decode()).strip(), None
    finally:
        await backend.destroy(vm.vm_id)


def main() -> int:
    import os

    dev_root, channel = Path(sys.argv[1]), sys.argv[2]
    base = dict(api_url=os.environ["CUBE_API_URL"], api_key=os.environ["CUBE_API_KEY"],
                proxy_node_ip=os.environ["CUBE_PROXY_NODE_IP"], proxy_port=int(os.environ.get("CUBE_PROXY_PORT_HTTP", "80")))
    digest = os.environ["SBAM_CUBE_RUNTIME_DIGEST"]
    branch_hash, hosted_hash = tpl_hash(dev_root), TEMPLATE_BUILD_HASH
    probe = "tail -n 1 /opt/sbam/harness/run_cases.py"
    results: list[tuple[str, bool]] = []

    results.append(("branch template hash differs from hosted BAM's", branch_hash != hosted_hash))
    out, err = asyncio.run(run_vm(CubeSettings(**base, template_build_hash=branch_hash, template_channel=channel), digest, probe))
    marker = (dev_root / "compose/sandbox-runner/harness/run_cases.py").read_text().strip().splitlines()[-1].strip()
    results.append((f"developer worker: VM from the channel alias runs the BRANCH harness ({err or 'created'})", err is None and out == marker))
    out, err = asyncio.run(run_vm(CubeSettings(**base, template_build_hash=hosted_hash), digest, probe))
    hosted_marker = Path(__file__).resolve().parents[2].joinpath("compose/sandbox-runner/harness/run_cases.py").read_text().strip().splitlines()[-1].strip()
    results.append((f"hosted-style worker: default alias still runs the unchanged harness ({err or 'created'})", err is None and out == hosted_marker and out != marker))
    out, err = asyncio.run(run_vm(CubeSettings(**base, template_build_hash=hosted_hash, template_channel=channel), digest, probe))
    results.append((f"hosted worker pointed at the channel alias is refused ({err})", out is None and err is not None))

    for name, ok in results:
        print(("PASS " if ok else "FAIL ") + name)
    return 0 if all(ok for _, ok in results) else 1


if __name__ == "__main__":
    sys.exit(main())
