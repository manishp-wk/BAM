# Infrastructure acceptance report (shared testing server) — closeout, 2026-12-04

Scope: architecture-independent infrastructure only. **Application acceptance is separate and is not claimed** (see [infra-dependency-matrix.md](infra-dependency-matrix.md)). A gate is PASS only where the evidence shows the check ran against the real host (or the isolated rehearsal VM, where stated) and succeeded.

Status words: **PASS** ran and succeeded · **FAIL** ran and did not pass · **BLOCKED** needs an owner or an upstream change · **WAIVED** a requirement was deliberately set aside and the result is *not* a verification · **NOT TESTED** never ran (prepared or not). Raw evidence: [docs/evidence/closeout-2026-12-04](../evidence/closeout-2026-12-04/README.md).

## 1. What is deployed (exact versions)

| Item | Version |
|---|---|
| CubeSandbox host programs (gateway, evidence service, canary, tools) | immutable release `f522a9e18066`, from BAM-infra commit `f522a9e1806623104741cc49a4636f24089cf712`; previous releases kept: `7faddced61b9`, `83910971c968`, `3e2671550b75`, `fc2bb8b32c24`; APIs `cube-gateway/1`, `egress-evidence/1` |
| Registered sandbox template | alias `sbam-rt-8e5ec403a2280c13dfc59616775b96b60673bb0c317f5556802e1c22`, build hash `sha256:ce58ffe2febc8bb739b949379106d96df9afa6c07586daf611a31e51ffe86286`, status current (matches the worker constant) |
| Guest / upstream | OpenCloudOS 9.6 guest (4 vCPU / 8 GB, nested KVM, XFS inside), upstream CubeSandbox pinned at `fea5e749`, Python SDK `cubesandbox==0.7.3` |
| Hosted BAM | **dev layout, not an immutable release**: containers run from the `~/BAM` checkout with source bind-mounted. Cut-over to `deploy.sh` releases is deferred to the architecture review |
| Candidate BAM release (rehearsed, **not deployed live**) | commit `8596dfd9b692`; image ids in `docs/evidence/closeout-2026-12-04/releases/release-8596dfd9b692.env` |
| Tooling | Docker Compose v5.8.1 (host and rehearsal), restic 0.19.1, PostgreSQL 16, Debian 13 host / rehearsal VM |
| Baseline backups (kept, tag `keep`) | application set `20261203T215302Z` (repo `sbam-dev`); vault image (repo `sbam-vault`) |

Git (all **local**, nothing pushed; intended future remote `manishp-wk/BAM`): `infra/shared-infra-portability` (the commit holding this file; contains `cubesandbox-local-host` `cb463867` as an ancestor), `fix/deploy-secrets-group-access` `72d3145e`, `fix/restore-drill-authoritative` `8596dfd9` (stacked on the former), `fix/e2e-stack-login-and-repo-answer` `c28b2abe`. Integration order and conflict assessment: [infra-integration-plan.md](infra-integration-plan.md).

## 2. Acceptance matrix

| # | Gate | Status | Evidence / note |
|---|---|---|---|
| **Gateway and sandbox host** | | | |
| 1 | Gateway security: auth, 404 ownership, quotas under concurrency, egress-policy validation, path spellings, revocation without restart, upstream not exposed | PASS | `security_check.py` 36/36 on the live host (2026-12-04); 69 gateway unit tests |
| 2 | Per-run egress evidence, fail-closed (BLOCK/ALLOW per flow, 409/404/503 semantics); canary fails when the evidence service is stopped | PASS | live probes + canary; snapshot `acceptance.sh --quick` 10/10 at 01:02 UTC |
| 3 | E13.1 host acceptance | PASS (8/8) | T05 is item 14 |
| 4 | Immutable release, rollback and roll-forward | PASS | acceptance 10/10 after rollback and after roll-forward; services run from `/opt/digibull/cubesandbox/current` |
| 5 | Developer-branch isolation (harness-only change, real sandboxes) | PASS (4/4) | `dev_branch_check.py` |
| 6 | Representative benchmark and the 52× first-touch memory figure | PASS (investigated, explained) | ADR 0053: one-off warm-up of a restored VM's guest RAM (≈3 ms/MB first run, ≈0.4 ms/MB afterwards, 0.3 s for 100 MB, 1.2 s for 400 MB); typical jobs 1.1–1.3×. **Nested KVM retained; no operational blocker.** Comparison on bare metal: NOT TESTED |
| 7 | Gateway TLS, **control plane** (CubeAPI path, 23443) | PASS | chain verifies against the private CA (TLS 1.3, `Verify return code: 0`), unauthenticated call → 401; host snapshot `tls-check.txt` |
| 8 | Gateway TLS, **data plane** (envd/proxy, 23080) | BLOCKED (upstream) | SDK 0.7.3 hard-codes `http://` for the data plane; needs an SDK change. Compensating control: tailnet WireGuard encryption + private bridge. Not claimed as TLS |
| 9 | Least-privilege ACL (tailnet) | BLOCKED (owner) | draft + self-test in `private-network-names-acl-tls.md`; needs the tailnet admin console. Until applied, any tailnet member reaches every non-loopback listener |
| 10 | Tailnet HTTPS certificates | BLOCKED (owner) | not enabled for the tailnet; the private CA covers the control plane meanwhile |
| 11 | Stable private DNS names | PASS (MagicDNS name) / BLOCKED (private zone) | `digibullserver1.tail5c092b.ts.net` resolves and is the documented name; a private zone with split DNS needs the tailnet owner |
| 12 | Developer smoke via the relocated/addressed gateway | PASS | `dev_smoke.py` with a developer token |
| 13 | Concurrency and lifecycle (ramp, cancel, TTL, exhaustion, canary under saturation) | PASS | `loadtest.py` |
| 14 | E13.1 **T05** and **independent developer connectivity** from another machine | NOT TESTED | probe prepared (`ops/cubesandbox/t05_probe.sh`); no second tailnet machine was available. Owner action 6 |
| **Secrets** | | | |
| 15 | Non-root secret delivery defect (Compose ignores per-secret `uid/gid/mode` outside Swarm) | PASS on the branch; **NOT APPLIED live** | fix: files `root:sbam-secrets 0440` + `group_add` for every secret-mounting service (15 entries); `compose_lint` R8 errors on `uid/gid/mode` and on a missing `group_add`; `check-secrets.sh` enforces root:gid 0440; 126 unit tests pass; drill run 4 deployed the full stack with such secrets. The live hosted stack still uses the dev layout, so the fix reaches it only at cut-over |
| 16 | No world-readable secret workaround remains in a deployable configuration | PASS | grep of `compose/ scripts/ ops/`: no `chmod 644/444/a+r` on secret material; two hits are not secrets — `render_realm.py` writes the Keycloak realm template (documented "holds no secrets") and a login-rehearsal fixture with a synthetic key; the world-readable secrets of the first rehearsal existed only in a VM that is destroyed. `check-secrets.sh` rejects wrong mode/group (tests) |
| **Backup and recovery** | | | |
| 17 | Application backups: nightly set, retention, read-back verification | PASS | set `20261203T215302Z` verified against its manifest |
| 18 | Restore verification: type/env/manifest/PG-major compatibility, isolated restore | PASS | `verify-restore.sh` (5 databases, counts equal to live) |
| 19 | Vault image backup (own repository, login, key, retention) and restore check without the passphrase | PASS | `vault-backup.sh`, `verify-vault-restore.sh` (LUKS2 header, UUID match, 8192 MiB in 30 s) |
| 20 | `restore-drill.sh` produces an authoritative PASS/FAIL | PASS | runs 1–3 produced explicit FAIL reports with phase/reason or failed checks; run 4 PASS. Fixes: tag-selected set, manifest and PG validation, secrets wrapper for verification, readiness retry, non-empty-frozen requirement |
| 21 | Isolated restore **and** immutable deploy from digest-pinned images (`deploy.sh`) on a throwaway VM | PASS | run 4; VM isolation verified before use; release 8596dfd9b692 |
| 22 | **RTO / RPO** | PASS, with scope | RTO 243 s, RPO 10 751 s: definitions and exclusions in the evidence README. Same-site, same-host repository; **not** a disaster-recovery figure |
| 23 | Frozen-artifact verification after restore | **WAIVED / NOT VERIFIED** | baseline holds no artifacts (`frozen.checked 0`, `all.checked 0`); run 4 used `DRILL_ALLOW_EMPTY_FROZEN=1` and the report says `frozen_empty_waived: true` |
| 24 | Non-empty representative artifact restore test | NOT TESTED (prepared) | `ops/backup/frozen-artifact-restore-test.sh`, runbook `frozen-artifact-restore-test.md` |
| 25 | Offsite (independent) backup copy | BLOCKED (owner) | capacity/cost/retention analysis in `backup-this-server.md`; nothing billable provisioned |
| 26 | Restore from an offsite copy; Temporal workflow resumption after a restore | NOT TESTED | needs 25; nothing was in flight in the baseline |
| **Lifecycle, monitoring, portability** | | | |
| 27 | Host lifecycle: managed VMs (graceful ACPI stop), vault unlock, post-reboot acceptance | PASS (18/19 checks today) | the one failing check is `bam-stack active` (known, item 33). Read-only run at 01:07 UTC |
| 28 | Physical reboot and the fail-closed vault path at boot | NOT TESTED | needs explicit authorization (forbidden in this closeout) |
| 29 | Monitoring: textfile exporter (gateway, evidence, canary, units, backup and vault-backup freshness, vault unsealed) | PASS | Prometheus scrape job for the gateway `/metrics` is outside this repo: BLOCKED (owner) |
| 30 | Portability gate: no host-specific literal in infrastructure source | PASS | `ops/migration/portability-check.sh`; two scripts were made configurable (`security_check.py`: `CUBE_SEC_EXTRA_CIDRS`; `post-reboot-acceptance.sh`: `VAULT_MOUNT`, `BASELINE_CHECK`) |
| 31 | Actual relocation to another physical server or cloud host; vault move | NOT TESTED | procedure and inventory in `shared-infra-relocation.md`; rehearsal VM proved the restore + deploy half |
| **Application (not infrastructure)** | | | |
| 32 | E19/E20 certification of a real pipeline run | FAIL | `certify_sub_skill` raises `MISSING_EVIDENCE:ISATVON_CONTRACT, SCHEMA_SQL`; D3, drafts in `docs/handoffs/2026-12-04-d3-issues/` |
| 33 | `bam-stack.service` reconcile; live cut-over to immutable releases | BLOCKED (architecture review) | never performed; forbidden in this closeout |
| 34 | E2E suite | FAIL as shipped; corrections preserved | helper corrections on `fix/e2e-stack-login-and-repo-answer`; a full green run with them is not claimed |

## 3. Outstanding risks

1. **No offsite copy**: losing this machine loses every backup and the vault image (both are local). Highest risk.
2. **Any tailnet member** can reach every non-loopback listener until the ACL is applied.
3. Data plane is plaintext inside the tailnet (SDK limitation).
4. Nested KVM guest is a single QEMU process (restored in 37 s) and a 1.9× small-file cost; capacity is 8 one-vCPU sandboxes.
5. Frozen-artifact integrity after restore is unproven on real data (item 23/24).
6. The live hosted stack is a hand-started dev layout; its first managed start (`bam-stack`) coincides with the cut-over or reboot.
7. Restic keys and the LUKS passphrase must exist off this host (owner confirmation outstanding).
8. Boot-time behaviour (fail-closed vault, Wi-Fi-only connectivity) is reasoned, not observed.

## 4. Remaining owner-side actions

Exact instructions are in the handover: [../handoffs/2026-12-04-infrastructure-handover.md](../handoffs/2026-12-04-infrastructure-handover.md).

## 5. Defects in my own work found during closeout

Drill runs 1–3 failed because of my rehearsal harness, not the product (waiver not forwarded; unverifiable proxy CA; a seeded CA whose root was too short-lived; a redirecting smoke URL). Each was fixed without weakening the drill, and each failure is kept. Earlier: a broad `pkill -f` stopped the live gateway for ~5 s (use units); my first VM firewall cut its own SSH replies; the verification once selected the vault image as "latest" (now by tag); the benchmark left root-owned scratch directories. Process note: infrastructure commits were authored as `prateek` from an identity passed per command (no git identity was configured); from the closeout on, commits use the identity configured in the repository.
