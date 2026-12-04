"""Hosted BAM and two independently modified LOCAL BAM workers on the one shared CubeSandbox host.

The product's own adapter and egress reader against the real gateway: `CubeSandboxBackend` and `HttpEgressReader`, as a
local worker uses them with `SANDBOX_MODE=CUBESANDBOX`. Three workers run at the same time:

  hosted : a service principal, the default template alias, evidence read from the collector (the hosted path);
  dev A  : a developer principal, channel `alice` (modified harness), evidence read THROUGH THE GATEWAY;
  dev B  : another developer principal, channel `bobx` (a different modified harness), evidence through the gateway.

Opt in with LOCAL_BAM_ACCEPTANCE=1 and the files named in `need()` (token files, never token values). Once opted in nothing
skips. Run from a machine that reaches the gateway; see docs/runbooks/local-bam-on-shared-cubesandbox.md.
"""

import asyncio
import os
import uuid
from collections.abc import Awaitable
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest
from sbam_contracts.sandbox import (
    VM_TAG_KEY,
    InfraReason,
    SandboxLimits,
    normalize_digest,
    template_alias,
)
from sbam_workers.sandbox.backend import SandboxInfraError, VmHandle, VmSpec
from sbam_workers.sandbox.cube_backend import CubeSandboxBackend, CubeSettings
from sbam_workers.sandbox.egress import HttpEgressReader
from sbam_workers.sandbox.executor import RUNTIME_PATH
from sbam_workers.sandbox.template_build import TEMPLATE_BUILD_HASH

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(
        os.environ.get("LOCAL_BAM_ACCEPTANCE") != "1",
        reason="set LOCAL_BAM_ACCEPTANCE=1 (see the module docstring)",
    ),
]


@pytest.fixture(scope="module", autouse=True)
def _stack_up() -> None:
    """Replaces conftest's skip: this suite needs the shared host, not the Compose stack."""


def need(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        pytest.fail(f"{name} is not set")
    return value


def token(var: str) -> str:
    return Path(need(var)).read_text(encoding="utf-8").strip()


def state(var: str, key: str) -> str:
    for line in Path(need(var)).read_text(encoding="utf-8").splitlines():
        if line.startswith(key + "="):
            return line.split("=", 1)[1].strip()
    pytest.fail(f"{key} not in {need(var)}")


@dataclass
class Instance:
    name: str
    backend: CubeSandboxBackend
    reader: HttpEgressReader
    channel: str | None
    build_hash: str
    mock_ip: str | None
    digest: str

    def spec(self, ttl_s: int = 300, allow_mock: bool = True) -> VmSpec:
        rid = uuid.uuid4()
        return VmSpec(
            run_id=rid,
            template_alias=template_alias(self.digest),
            runtime_digest=normalize_digest(self.digest),
            limits=SandboxLimits(),
            allow_out=(f"{self.mock_ip}/32",) if (self.mock_ip and allow_mock) else (),
            hosts={},
            ttl_seconds=ttl_s,
            metadata={VM_TAG_KEY: str(rid), "environment": f"local-bam-{self.name}"},
        )


def make(
    name: str,
    key_var: str,
    channel: str | None,
    build_hash: str,
    evidence_url: str,
    evidence_token: str,
) -> Instance:
    settings = CubeSettings(
        api_url=need("CUBE_API_URL"),
        api_key=token(key_var),
        proxy_node_ip=need("CUBE_PROXY_NODE_IP"),
        proxy_port=int(os.environ.get("CUBE_PROXY_PORT_HTTP", "80")),
        template_build_hash=build_hash,
        template_channel=channel,
    )
    return Instance(
        name,
        CubeSandboxBackend(settings),
        HttpEgressReader(evidence_url, evidence_token),
        channel,
        build_hash,
        os.environ.get("MOCK_API_IP"),
        need("SBAM_CUBE_RUNTIME_DIGEST"),
    )


@pytest.fixture(scope="module")
def hosted() -> Instance:  # the hosted path: service principal, collector read directly, no channel
    return make(
        "hosted",
        "HOSTED_STYLE_TOKEN_FILE",
        None,
        TEMPLATE_BUILD_HASH,
        need("COLLECTOR_URL"),
        token("COLLECTOR_TOKEN_FILE"),
    )


@pytest.fixture(scope="module")
def dev_a() -> Instance:
    return make(
        "a",
        "DEV_A_TOKEN_FILE",
        "alice",
        state("CHANNEL_A_ENV", "BUILD_HASH"),
        need("CUBE_API_URL"),
        token("DEV_A_TOKEN_FILE"),
    )


@pytest.fixture(scope="module")
def dev_b() -> Instance:
    return make(
        "b",
        "DEV_B_TOKEN_FILE",
        "bobx",
        state("CHANNEL_B_ENV", "BUILD_HASH"),
        need("CUBE_API_URL"),
        token("DEV_B_TOKEN_FILE"),
    )


PROBE = r"""
import socket, sys
print("TEMPLATE", open("/etc/sbam-template").read().strip())
print("MARKER", open("/opt/sbam/harness/run_cases.py").read().strip().splitlines()[-1].strip())
for name, host, port in (("PUBLIC", "1.1.1.1", 80), ("MOCK", sys.argv[1], 8090)):
    try:
        socket.create_connection((host, port), timeout=4).close(); print(name, "CONNECTED")
    except OSError as exc:
        print(name, "REFUSED", type(exc).__name__)
"""


async def probe(inst: Instance, handle: VmHandle) -> dict[str, str]:
    argv = [
        "env",
        f"PATH={RUNTIME_PATH}",
        "/opt/venv/bin/python",
        "-I",
        "-c",
        PROBE,
        inst.mock_ip or "10.255.255.1",
    ]
    res = await inst.backend.exec(handle, argv, timeout_s=60, max_output_bytes=8192)
    out = res.stdout if isinstance(res.stdout, str) else res.stdout.decode()
    return {
        line.split(" ", 1)[0]: line.split(" ", 1)[1] for line in out.splitlines() if " " in line
    }


async def evidence(inst: Instance, vm_id: str, wait_s: float = 90.0) -> list[Any]:
    """Events for a VM, retried while the collector is still joining its logs (409/404 right after the run)."""
    end = asyncio.get_event_loop().time() + wait_s
    while True:
        try:
            return await inst.reader(vm_id)
        except SandboxInfraError:
            if asyncio.get_event_loop().time() > end:
                raise
            await asyncio.sleep(3)


def run[T](coro: Awaitable[T]) -> T:
    return asyncio.run(coro)  # type: ignore[arg-type]


def test_three_workers_run_together_each_in_its_own_template_with_its_own_evidence(
    hosted: Instance, dev_a: Instance, dev_b: Instance
) -> None:
    async def case() -> None:
        handles = await asyncio.gather(
            *(i.backend.create(i.spec()) for i in (hosted, dev_a, dev_b))
        )
        try:
            results = await asyncio.gather(
                *(probe(i, h) for i, h in zip((hosted, dev_a, dev_b), handles, strict=True))
            )
            h, a, b = results
            assert h["TEMPLATE"] == TEMPLATE_BUILD_HASH
            assert a["TEMPLATE"] == dev_a.build_hash and b["TEMPLATE"] == dev_b.build_hash
            assert (
                len({h["TEMPLATE"], a["TEMPLATE"], b["TEMPLATE"]}) == 3
            ), "three different template builds ran at once"
            assert (
                len({h["MARKER"], a["MARKER"], b["MARKER"]}) == 3
            ), "each worker ran its own harness code"
            for r in results:
                assert r["PUBLIC"].startswith("REFUSED")  # the internet stays off for everyone
            assert (
                a["MOCK"] == "CONNECTED" and b["MOCK"] == "CONNECTED"
            )  # developers reach the shared mock API (approved)
            for inst, handle in zip((dev_a, dev_b), handles[1:], strict=True):
                events = await evidence(inst, handle.vm_id)
                assert any(
                    e.vm_id == handle.vm_id for e in events
                ), "each developer reads their own evidence through the gateway"
                assert any(
                    str(getattr(e.verdict, "value", e.verdict)) == "BLOCK" for e in events
                ), "the refused public attempt is evidenced"
        finally:
            await asyncio.gather(
                *(
                    i.backend.destroy(h.vm_id)
                    for i, h in zip((hosted, dev_a, dev_b), handles, strict=True)
                )
            )

    run(case())


def test_a_developer_cannot_read_anothers_or_hosted_evidence(
    hosted: Instance, dev_a: Instance, dev_b: Instance
) -> None:
    async def case() -> None:
        ha, hb, hh = await asyncio.gather(
            dev_a.backend.create(dev_a.spec()),
            dev_b.backend.create(dev_b.spec()),
            hosted.backend.create(hosted.spec()),
        )
        try:
            await asyncio.gather(evidence(dev_a, ha.vm_id), evidence(dev_b, hb.vm_id))  # own: fine
            for reader_inst, victim in ((dev_a, hb), (dev_b, ha), (dev_a, hh), (dev_b, hh)):
                with pytest.raises(SandboxInfraError) as exc:
                    await reader_inst.reader(victim.vm_id)
                assert exc.value.reason is InfraReason.EGRESS_LOG_UNAVAILABLE and "404" in str(
                    exc.value
                )
        finally:
            await asyncio.gather(
                dev_a.backend.destroy(ha.vm_id),
                dev_b.backend.destroy(hb.vm_id),
                hosted.backend.destroy(hh.vm_id),
            )

    run(case())


def test_quotas_hold_per_developer_and_the_shared_pool_never_takes_hosteds_reserve(
    hosted: Instance, dev_a: Instance, dev_b: Instance
) -> None:
    async def case() -> None:
        made: list[tuple[Instance, VmHandle]] = []
        try:
            for inst in (
                dev_a,
                dev_a,
                dev_b,
                dev_b,
            ):  # two each: the developers' shared pool of four is now full
                made.append((inst, await inst.backend.create(inst.spec(ttl_s=240))))
            with pytest.raises(
                SandboxInfraError
            ):  # a third for dev A: per-principal limit (and the full shared pool)
                await dev_a.backend.create(dev_a.spec())
            with pytest.raises(
                SandboxInfraError
            ):  # even dev B's next one is refused: the pool is full
                await dev_b.backend.create(dev_b.spec())
            h = await hosted.backend.create(
                hosted.spec()
            )  # hosted BAM still gets its VM: its reserve is untouched
            made.append((hosted, h))
            assert (await probe(hosted, h))["TEMPLATE"] == TEMPLATE_BUILD_HASH
        finally:
            await asyncio.gather(*(i.backend.destroy(x.vm_id) for i, x in made))

    run(case())


def test_cancelling_a_run_frees_the_slot_and_the_vm(dev_a: Instance) -> None:
    async def case() -> None:
        first = await dev_a.backend.create(dev_a.spec())
        second = await dev_a.backend.create(dev_a.spec())
        long_exec = asyncio.create_task(
            dev_a.backend.exec(second, ["sleep", "120"], timeout_s=130, max_output_bytes=1024)
        )
        await asyncio.sleep(3)
        long_exec.cancel()  # what a cancelled Temporal activity does...
        with pytest.raises((asyncio.CancelledError, Exception)):
            await long_exec
        await dev_a.backend.destroy(second.vm_id)  # ...followed by its cleanup
        third = await dev_a.backend.create(
            dev_a.spec()
        )  # the quota slot is free again (limit is two)
        await asyncio.gather(dev_a.backend.destroy(first.vm_id), dev_a.backend.destroy(third.vm_id))

    run(case())


def test_an_abandoned_vm_frees_its_slot_by_its_ttl_and_the_worker_keeps_working(
    dev_b: Instance,
) -> None:
    async def case() -> None:
        lost = await dev_b.backend.create(
            dev_b.spec(ttl_s=45)
        )  # a worker that died after creating a VM never destroys it
        other = await dev_b.backend.create(dev_b.spec(ttl_s=240))
        with pytest.raises(
            SandboxInfraError
        ):  # both slots are taken: the abandoned VM still counts while it lives
            await dev_b.backend.create(dev_b.spec())
        await asyncio.sleep(55)  # past the abandoned VM's TTL: nobody destroyed it
        again = await dev_b.backend.create(
            dev_b.spec(ttl_s=60)
        )  # its slot is back without any destroy call
        assert (await probe(dev_b, again))["TEMPLATE"] == dev_b.build_hash
        await asyncio.gather(dev_b.backend.destroy(other.vm_id), dev_b.backend.destroy(again.vm_id))

    run(case())
