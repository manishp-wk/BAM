# Shared infrastructure package: what it is, how to install, upgrade, relocate, restore

One index over the pieces built for the shared testing server. Each piece is independent of BAM's database schema and of the application architecture under review; each is reusable on another host with configuration only.
Evidence and gate status: [infra-acceptance-report.md](infra-acceptance-report.md) (raw evidence in `docs/evidence/`); handover: `docs/handoffs/2026-12-04-infrastructure-handover.md`; integration order: [infra-integration-plan.md](infra-integration-plan.md). Dependencies on the architecture review: [infra-dependency-matrix.md](infra-dependency-matrix.md).

## Contents

| Component | Source | Installed by | Configured by | Runbook |
|---|---|---|---|---|
| CubeSandbox host: guest lifecycle, template builder, channels, rollback | `scripts/cubesandbox-host.sh`, `scripts/sandbox-template.sh` | `ops/cubesandbox/install.sh` (one commit = one immutable release) | `/etc/digibull/cubesandbox.env` | `cubesandbox-local-host.md` |
| Access gateway (tokens, ownership, quotas, egress-policy validation, `/metrics`) | `compose/sandbox-host/cube_gateway.py`, `cube_keys.py` | same | same + `keys.json` (hashes only) | same |
| Per-run egress evidence service | `compose/sandbox-host/egress_service.py` | same | same | same |
| Canary, load/lifecycle, security, benchmark, developer-branch and developer smoke tools | `compose/sandbox-host/*.py`, `ops/cubesandbox/{benchmark,dev_branch_check}.py` | same | env | same |
| Release manifest and compatibility check; hardware preflight; acceptance suite | `ops/cubesandbox/manifest.py`, `scripts/cubesandbox-host.sh preflight`, `ops/cubesandbox/acceptance.sh` | same | env | `shared-infra-relocation.md` |
| Monitoring (node_exporter textfile) | `ops/cubesandbox/metrics_textfile.py` | same (`cubesandbox-metrics.timer`) | env | `private-network-names-acl-tls.md` |
| Application backups (restic rest-server, append-only, TLS) | BAM's `scripts/backup.sh`, `backup-prune.sh`, `compose/backup/` | manual (see runbook) | `/etc/sbam/backup.env` | `backup-this-server.md` |
| Vault image backups (own repository, login, key, retention) | `ops/backup/vault-backup.sh`, `prune-vault.sh` | manual | `/etc/sbam/vault-backup.env` | same |
| Restore verification (application and vault) | `ops/backup/verify-restore.sh`, `verify-vault-restore.sh` | run on demand | `backup.env`, `vault-backup.env` | same |
| Server lifecycle: managed VMs, secure-volume unlock, post-reboot acceptance | `digibull-infra/files/usr/local/sbin/digibull-vmctl`, `digibull-unlock-secure`, `ops/hosted/post-reboot-acceptance.sh` | infra repo / manual | `/etc/digibull/vms.d/*.conf` | `cubesandbox-reboot-recovery.md` |
| Isolated rehearsal VM (create, push release, provision, drill, destroy; isolation verified on create) | `ops/hosted/rehearsal-vm.sh` | run on demand | env at the top of the script | `restore-drill.md` |
| Frozen-artifact restore test (prepared, not run) | `ops/backup/frozen-artifact-restore-test.sh` | on the rehearsal VM only | `DRILL_VM=1` | `frozen-artifact-restore-test.md` |
| Portability gate (no host literals in source; lists the configuration surface) | `ops/migration/portability-check.sh` | run before a relocation and in review | — | `shared-infra-relocation.md` |
| Release images and `release.env` for BAM (stand-in for CI) | `ops/hosted/build-release-images.sh` | run per release | the commit | `shared-infra-relocation.md` §5 |

## Install on a fresh host (CubeSandbox)

1. `scripts/cubesandbox-host.sh preflight` (KVM, nested virtualisation, CPU, RAM, disk, tools, ports; fix every FAIL).
2. Clone upstream CubeSandbox at the pinned commit shown by `preflight` (`fea5e749`); create `$CUBE_HOST_ROOT`.
3. `sudo ops/cubesandbox/install.sh` from a **clean commit** (inputs: `SERVICE_USER`, `CUBE_HOST_ROOT`, `INSTALL_ROOT`); edit `/etc/digibull/cubesandbox.env` (listen addresses, client-facing names, token file paths).
4. `scripts/cubesandbox-host.sh bootstrap && install && template`; mint principals with `cube_keys.py`.
5. `ops/cubesandbox/acceptance.sh` (add `--e13-1` on the BAM host). Done when it exits 0.

## Upgrade, roll back

`sudo ops/cubesandbox/install.sh` (new commit → new release, services restarted, last five releases kept); `--rollback` returns to the previous release (proved live: acceptance 10/10 after rollback and after roll-forward). Templates: build under a channel (`--channel`), verify, then switch the workers' `SANDBOX_TEMPLATE_CHANNEL`; `cubesandbox-host.sh rollback` re-points an alias.

## Relocate or restore

`shared-infra-relocation.md` (inventory, dependency graph, procedures for CubeSandbox, hosted BAM and the vault, downtime, consistency, rollback) and `backup-this-server.md` (what is backed up, how to restore, offsite options). Both end in the same acceptance commands as an install.

## Not part of the package (owner or application decisions)

Offsite backup destination and its credentials; tailnet ACL and HTTPS certificates; private DNS names; the choice of when to move hosted BAM to immutable releases; anything about the database, authentication or UI (the architecture review).
