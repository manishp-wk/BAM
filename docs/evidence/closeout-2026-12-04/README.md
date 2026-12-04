# Closeout evidence (2026-12-04)

Everything here is a copy of what the host and the throwaway rehearsal VM produced; nothing was edited. Interpretation and status: [infra-acceptance-report.md](../../runbooks/infra-acceptance-report.md).

| Path | What it is |
|---|---|
| `drills/drill-run1-FAIL-harness/` | Drill run 1. **FAIL**: my rehearsal harness did not pass the empty-frozen waiver into the VM, and the smoke check could not verify the proxy's random internal CA. Report (`report.json`) + log (`drill-log.txt`; image-pull noise removed). |
| `drills/drill-run2-FAIL-harness-ca/` | Run 2. **FAIL, `phase: deploy`**: the CA I seeded for the proxy had a 3-day root; Caddy refuses an intermediate (7 days) that outlives its root. Shows the script now writes an authoritative FAIL with a phase and reason. |
| `drills/drill-run3-FAIL-smoke-target/` | Run 3. **FAIL**: TLS verified and the waiver was applied, but the smoke target `/` answers 307 (login redirect), not 2xx. |
| `drills/drill-run4-PASS/` | Run 4. **PASS**: RPO 10 751 s, RTO 243 s (restore 24 s, deploy to green 219 s), smoke `/api/health` 200 over verified TLS. Frozen verification **WAIVED** (`frozen_checked: 0`, `frozen_empty_waived: true`). |
| `releases/release-8596dfd9b692.env` | Image ids of the release the drills deployed (built from commit `8596dfd9b692` = branch `fix/restore-drill-authoritative`): api, worker, worker-lean, web, proxy, mock-api, toolchain, promptfoo, llm-mock. The digests inside the VM's registry (`localhost:5000/rel/<n>@sha256:…`) are VM-local and were destroyed with it; the ids here let the release be rebuilt and compared. |
| `releases/release-rehearsal-1.env` | The release of the first rehearsal (earlier commit). |
| `host-snapshot/` | Read-only snapshot of the live CubeSandbox host at 01:02 UTC: `acceptance.sh --quick` 10/10, the active release manifest (`f522a9e18066`, BAM commit `f522a9e1…`), installed releases, TLS chain check of the gateway control-plane listener. |

## Evidence that exists elsewhere, and what was not kept as a raw file

- Security suite **36/36**, E13.1 **8/8**, the 4/4 developer-branch check, the load/cancel/TTL tests and the benchmark were run on 2026-12-03/04 and recorded as figures in `docs/adr/0053-…` and `docs/runbooks/cubesandbox-local-host.md`; their raw terminal output was not saved to files. They are reproducible: `compose/sandbox-host/security_check.py`, `ops/cubesandbox/dev_branch_check.py`, `ops/cubesandbox/benchmark.py`, `ops/cubesandbox/memprobe.py`. They were not repeated for this closeout (no code changed in the gateway paths they cover since, other than the TLS option, which has its own tests).
- E13.1 suite log from 2026-12-03: `/srv/data/cubesandbox/logs/e13-1-suite.log` on the host (not copied).
- Rehearsal logs of the first (workaround) rehearsal: `~/rehearsal/immutable-deploy-rehearsal-20261204/` on the host.
- Backups and restore checks: set `20261203T215302Z` pinned `keep`; the vault image pinned `keep`; `verify-restore.sh` and `verify-vault-restore.sh` results are in the acceptance report.

## RTO/RPO: what the numbers mean (and do not)

- **RPO 10 751 s** = age of the backup set at the moment the drill started (set ended 21:53:07 UTC, drill began 00:52:18 UTC next day). The set was the manual baseline, not a nightly one; nightly sets bound the RPO at 24 h by design. It is **not** a measured loss window of a real failure.
- **RTO 243 s** = drill start → smoke green. It covers: pulling the set from the encrypted repository (24 s restore of 5 databases and 2 volumes), starting the whole stack from digest-pinned images and running the release's migrations (219 s), and a verified-TLS GET of `/api/health` through the proxy.
- It **excludes**: provisioning the machine, building or pushing the release images (they were already in the VM's local registry), DNS or edge cutover, and Temporal workflow resumption. The repository server was on the **same physical host** (a TLS forward into the VM), so an offsite transfer would add time proportional to the set size (see the capacity section of `backup-this-server.md`).
- Run 1–3 numbers (RTO 291 s, 257 s) belong to runs that **failed**; they are kept as evidence only and are not RTO claims.
- Treat 243 s as a lower bound for same-site recovery on equal hardware, not as a disaster-recovery commitment. A disaster-recovery RTO needs an offsite restore on a new machine (NOT TESTED).
