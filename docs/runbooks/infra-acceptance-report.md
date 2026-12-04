# Infrastructure acceptance report (shared testing server), 2026-12-04

Scope: architecture-independent infrastructure only. Application acceptance is separate and is **not** claimed (see the dependency matrix). A gate is "passed" only where the evidence column shows the check ran against the real host and succeeded; a check that ran but did not pass is listed as failed.

## Passed

| Gate | Evidence |
|---|---|
| CubeSandbox gateway: authentication, 404 ownership, quotas under concurrency, egress-policy validation, path-spelling tricks, key revocation without restart, upstream not exposed | `security_check.py` 36/36 on the live host; 66 unit tests (gateway + evidence service) |
| Per-run egress evidence, fail-closed | live probe (BLOCK/ALLOW per flow, empty 200 for a clean VM, 409/503 on capture gaps); canary green, and **fails** when the evidence service is stopped |
| E13.1 host acceptance | 8/8 (T05 is a manual network check, see untested) |
| Immutable CubeSandbox release (installer, manifest, units from `/opt`), rollback and roll-forward | release `fc2bb8b32c24` → `7faddced61b9`; `acceptance.sh` 10/10 after rollback and again after roll-forward; source edits and branch switches in the checkout cannot reach the services (they run from `/opt/digibull/cubesandbox/current`, build inputs come from the release) |
| Developer-branch isolation, harness-only change, real sandboxes | `dev_branch_check.py` **4/4**: branch hash `29b9…` ≠ hosted `ce58…`; developer worker's VM from `sbam-rt-alice-…` runs the **branch** harness; hosted-style worker still gets the unchanged harness from the default alias; hosted worker pointed at the channel alias is refused (`TEMPLATE_DIGEST_MISMATCH`) |
| Representative nested-KVM benchmark (native container vs microVM, median of 3) | cpu 1.10×, sqlite 1.08×, json 1.33×, subprocess spawn 1.26×, small files 1.90×, **first-touch memory 52×** (2.23 s for 400 MB), VM create + first exec 0.19 s. Typical BAM jobs 1.1–1.3×; allocation-heavy jobs are the outlier |
| Application backups: nightly set, retention, read-back verification | set `20261203T215302Z` (7 files) verified against its manifest after upload |
| Restore from the encrypted repository, validating type/env/manifest/PostgreSQL compatibility | `verify-restore.sh`: type = application set for env dev, dumps PG16 → target PG16, 5 databases restored into an isolated container with table counts equal to live (58/101/40/3/0), 15 s |
| Vault backup: consistent snapshot of the encrypted volume, **own repository, login, key and retention**; restore check without the passphrase | `vault-backup.sh` run twice (and once through its systemd unit); `verify-vault-restore.sh`: LUKS2 header, UUID matches the live volume, 8192 MiB restored in 30 s; existing image preserved in both repositories, tagged `keep`; OpenBao stayed healthy |
| Baseline preserved | live DB untouched; set + vault image pinned with `keep` (retention honours it) |
| Isolated restore + immutable-deploy rehearsal in a throwaway KVM VM, using BAM's own `restore-drill.sh` and `deploy.sh` | restore of the pinned set from the encrypted repository over TLS ✓ (manifest verified); `deploy.sh` brought the whole stack up from digest-pinned release images ✓ after the workarounds below; the release's `api-migrate` migrated the restored baseline `0078_tenant_licenses` → `0081_rule_settings` ✓; Keycloak realm restored, 2 signing keys ✓; proxy: portal 307, login 200, OIDC 200, Keycloak admin console on the public host 404 ✓; VM was isolated (live endpoints blocked, verified) |
| Monitoring | textfile exporter deployed (gateway, evidence, canary, units, backup and vault-backup freshness, vault unsealed) |
| Server lifecycle | `digibull-vms` adopts the three VMs and powers them off gracefully (tested on a throwaway guest: login in 8 s, ACPI shutdown in 2 s); `digibull-unlock-secure`; OpenBao restart policy `no`; `post-reboot-acceptance.sh` 17/19 on the live host before its two fixes (stack manager inactive, health path) |
| Developer path | `dev_smoke.py` OK with a developer token (also via a relocated gateway addressed by host name) |
| E19/E20 baseline: infrastructure side | the real UI-driven pipeline ran a Sub-Skill in a real microVM, mode CUBESANDBOX, FINISHED, and read per-run egress evidence |

## Failed (or passed only with a workaround)

| Gate | What happened | Owner |
|---|---|---|
| `restore-drill.sh` as shipped: **no PASS/FAIL report was produced** | the script ended `drill: the restored stack did not become healthy` three times. Causes: (1) Compose ignores `uid/gid/mode` on secrets outside Swarm, so root-owned `0400` secrets are unreadable by the services (reproduced on Compose 5.8.1 = the host's) ; (2) its hash-verification step `exec`s without the secrets wrapper (`DATABASE_URL` missing; passes through the wrapper, but `checked: 0`, so it is vacuous for this baseline); (3) `--set latest` would restore the newest snapshot of any kind; (4) `up --wait` reported "unhealthy" for Bifrost within seconds of a start that became healthy. Rehearsal-only workaround for (1): world-readable secret files in the throwaway VM. **So RPO/RTO from the script do not exist.** Manual equivalents: backup-set age at stack-up ≈ 2 h 14 min (< 24 h); data restore 15 s; compose pull + start of the whole stack a few minutes; end-to-end RTO from a clean VM **not measured** | D1 (deploy layout, deploy.sh, drill); draft: `~/rehearsal/issue-deploy-layout-secrets-and-drill.md` |
| E19/E20 certification of a real pipeline run | after a passing sandbox run, `certify_sub_skill` raised `MISSING_EVIDENCE:ISATVON_CONTRACT, SCHEMA_SQL` (no success-path ISATVON_CONTRACT row; the SCHEMA_SQL row is Workflow-level with no bundle hash); Sub-Skill stuck in `TESTING`. The passing integration test inserts those rows by hand | D3; draft: `~/rehearsal/issue-certify-missing-evidence.md`; also `state_handoff_id` |
| E2E suite as shipped | sign-in helper drift (button label), pre-hydration submit blocked by CSP `form-action 'self'`, missing runtime registry, unanswered `choose_repo` question; helper fixes are uncommitted in `client/e2e` | e2e/auth-UI owners |
| `bam-stack.service` | enabled but never started this stack (containers were started by hand); reconcile deferred to the cut-over | after the architecture review |

## Blocked on an owner

| Gate | Needed |
|---|---|
| Independent (offsite) backup copy | choose destination (OCI Object Storage or a private rest-server VM; recommendation in `backup-this-server.md`), create it and its credentials; offline copies of **both** restic keys (`backup_repo_password`, `backup_vault_repo_password`) |
| Tailnet ACL, HTTPS certificates, stable private DNS names | tailnet admin console (this node's login is the owner): ACL draft and name plan in `private-network-names-acl-tls.md` |
| Gateway TLS | follows HTTPS certificates (or a private CA) |
| Deploy-layout secret handling | decision by D1 (per-service group/ACL, root-start wrapper, or Swarm) before any cut-over |
| Live cut-over of hosted BAM to immutable releases; `bam-stack` reconcile | the architecture review (database, authentication, UI, CI/CD) |
| Filing the drafted issues | `gh` is not logged in here |
| Physical reboot | explicit authorization; the checklist and acceptance script are ready |

## Untested

Gateway TLS (not enabled); the host reboot and the fail-closed vault path at boot (reasoned from unit files, never observed); E13.1 T05 (needs a probe from another machine on the tailnet); relocation to another machine, cloud or bare metal; a vault move; restoring from an offsite copy; disk I/O under nesting beyond the small-file test and bare-metal comparison of the 52× memory outlier; verification of **real frozen artifacts** after a restore (the baseline holds none, so `artifacts.verify` checked 0); Temporal workflow resumption after a restore (nothing was in flight in the baseline); a developer on a second physical machine.

## Defects in my own work, found and fixed during the rehearsal

A broad `pkill -f` stopped the live gateway for about five seconds (systemd restarted it; use units). My first VM firewall rules cut the VM's own SSH replies (restarted the VM), and a later version also caught the Docker bridge range and reset connections to published ports (fixed, isolation re-verified). The restore verification once selected the vault image as "latest" (now selects by tag and validates type). The benchmark left root-owned scratch directories (cleanup now goes through a container).
