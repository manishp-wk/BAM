# Infrastructure handover (closeout), 2026-12-04

State: **stable, documented, recoverable on this host; not disaster-recoverable** (no offsite copy). Nothing was pushed, merged, cut over, migrated, purged, rebooted or re-keyed. Full matrix with evidence: [infra-acceptance-report.md](../runbooks/infra-acceptance-report.md). Evidence: [docs/evidence/closeout-2026-12-04](../evidence/closeout-2026-12-04/README.md).

## 1. Deployed versions and commits

| Component | Version |
|---|---|
| CubeSandbox host programs | release `f522a9e18066` (commit `f522a9e1806623104741cc49a4636f24089cf712`), rollback targets `7faddced61b9`, `83910971c968`, `3e2671550b75`, `fc2bb8b32c24` |
| Template | alias `sbam-rt-8e5ec403…1e22`, hash `sha256:ce58ffe2…6286`, current |
| Hosted BAM | dev layout (source bind-mounted from `~/BAM`), not an immutable release |
| Candidate release (not deployed) | commit `8596dfd9b692`, images in `docs/evidence/closeout-2026-12-04/releases/` |
| Local branches | `infra/shared-infra-portability` (this commit), `fix/deploy-secrets-group-access` `72d3145e`, `fix/restore-drill-authoritative` `8596dfd9`, `fix/e2e-stack-login-and-repo-answer` `c28b2abe`, `cubesandbox-local-host` `cb463867` (ancestor of the infra branch) |

## 2. Results at a glance

PASS: gateway security 36/36, egress evidence (fail-closed), E13.1 8/8, immutable release + rollback, developer-branch isolation 4/4, benchmark (52× explained, nested KVM retained), control-plane TLS, secrets delivery fix (branch), backups, restore verification (application and vault), authoritative restore drill (run 4: **RTO 243 s, RPO 10 751 s**, scope in the evidence README), portability gate, monitoring, lifecycle (post-reboot acceptance 18/19).
FAIL: E19/E20 certification (D3 defects), E2E suite as shipped, `bam-stack` check (never started; deferred).
WAIVED: frozen-artifact verification (baseline has no artifacts: **not verified**).
BLOCKED: data-plane TLS (SDK), tailnet ACL, HTTPS certificates, private DNS zone, offsite backup, Prometheus scrape job, live cut-over.
NOT TESTED: T05 and independent developer connectivity, non-empty artifact restore (prepared), offsite restore, physical reboot and boot-time fail-closed vault, actual relocation, bare-metal comparison of memory first-touch.

## 3. Owner actions (exact instructions)

1. **Offsite backup (highest risk).** Read `docs/runbooks/backup-this-server.md` §"Offsite / independent copy" (options, capacity, growth, retention, cost; nothing billable was created). Choose the destination, create it, then give me its URL and credentials to wire in as a second restic repository (or run `restic copy` from `sbam-dev` and `sbam-vault`).
2. **Keys off this host.** As root: `sudo cat /etc/sbam/secrets/backup_repo_password /etc/sbam/secrets/backup_vault_repo_password` → store each in the password manager, with the LUKS passphrase of `sbam_secure`. Without them backups and the vault are unrecoverable.
3. **Tailnet ACL, HTTPS, DNS** (admin console, login = tailnet owner): paste the ACL from `private-network-names-acl-tls.md` §"Access control" (policy tests included), enable HTTPS certificates, optionally add the split-DNS zone. Then re-run `compose/sandbox-host/security_check.py` and the T05 probe.
4. **Independent machine check.** On a laptop on the tailnet: `ops/cubesandbox/t05_probe.sh digibullserver1.tail5c092b.ts.net` (exit 0 required), then the developer smoke from `cubesandbox-local-host.md` §Developer onboarding with a token from `cube_keys.py add <name> developer`.
5. **File the drafted issues**: `gh auth login`, then `gh issue create -R <target repo> --title … --body-file docs/handoffs/2026-12-04-d3-issues/0N-….md` (items 01–03 are D3 inputs to the architecture review; 04 is fixed by the branches).
6. **Push authorization.** Tell me to push; target `manishp-wk/BAM`. Order and slices: `infra-integration-plan.md`.
7. **Prometheus**: add a scrape job for the gateway `/metrics` (admin token) in the shared monitoring stack (outside this repo).
8. **When ready, separately authorize**: the frozen-artifact test (`frozen-artifact-restore-test.md`; needs a scratch repository on the backup server), the host reboot (`cubesandbox-reboot-recovery.md`; a person must be present for the LUKS passphrase), the cut-over (§6).

## 4. Outstanding application defects and ownership

| Defect | Owner | Where |
|---|---|---|
| `build_manifest` writes `ISATVON_CONTRACT` only on failure → certify never finds PASSED evidence | D3 | `docs/handoffs/2026-12-04-d3-issues/01…` |
| `SCHEMA_SQL` PASSED row is workflow-level (no sub-skill/build/bundle hash) | D3 | `02…` |
| `state_handoff_id` required by the judge but never produced | D3 (template E11.1, contracts, judge E13.6) | `03…` |
| Deploy-layout secret modes ignored by Compose; drill selection/verification | D1/D2 — **fixed on branches A and B, awaiting review** | `04…` |
| E2E helpers (hydration wait, `choose_repo`) | auth/UI owners — corrections on branch C, to be re-validated after the rework | — |
| E13.6-T02 / E14.1-T01 certifying tests (fixture vs judge: `jwt_token: None`) | D3 | ADR 0053 |

## 5. Future multi-node migration procedure (no application source change)

Full procedure: `shared-infra-relocation.md` (inventory, dependency graph, rollback, acceptance). Summary:
1. Run `ops/migration/portability-check.sh` (must print OK) and `ops/migration/portability-check.sh --list` for the configuration surface.
2. **CubeSandbox host**: new machine → `scripts/cubesandbox-host.sh preflight` → `sudo ops/cubesandbox/install.sh` from a clean commit → edit `/etc/digibull/cubesandbox.env` (listen addresses, client-facing name, token files, `CUBE_SEC_EXTRA_CIDRS`) → `bootstrap && install && template` → `acceptance.sh`. Point the stable name (`cubesandbox.<zone>`) at the new node; workers and developers need no change.
3. **Hosted BAM**: restore with `restore-drill.sh` into the new node (isolated first, `rehearsal-vm.sh`), deploy digest-pinned images with `deploy.sh`, provision `/etc/sbam/secrets` (root:sbam-secrets 0440, `check-secrets.sh`), then switch the edge proxy and DNS.
4. **Vault**: LUKS volume image restored from `sbam-vault` (header + UUID verified), unlocked by a person; OpenBao on its own node last.
5. Cloud host: needs nested virtualisation or bare metal for the guest (preflight says which); everything else is containers and systemd.
Not rehearsed end to end on a second physical host (NOT TESTED).

## 6. Security and recovery limitations

- No offsite copy; local backups die with the machine. LUKS passphrase and restic keys must be held by a person elsewhere.
- Data plane plaintext (inside the tailnet); until the ACL is applied every tailnet member reaches every non-loopback listener.
- Tokens: SHA-256 digests only, no expiry beyond revocation; the evidence reader token and gateway TLS private CA key live under `/srv/data/cubesandbox/secrets` (root/service-user only).
- Secrets fix is on branches; the live dev-layout stack has not adopted it.
- Single-host: one QEMU guest for all sandboxes, one Docker host for BAM; host reboot needs a person (vault unlock).
- Frozen-artifact integrity after restore is unproven on real data.
- Restore times measured on the same host; a disaster restore will be slower by the offsite transfer.

## 7. Integration requirements for the revised BAM architecture

See `infra-integration-plan.md` §5. In short: any new or renamed database must be added to the backup set, restore loop, PG-compat check and secrets list in the same change; keep `sbam_api.artifacts.verify` (or update the drill); keep a single Alembic head and `/api/health`; the secrets list in `check-secrets.sh` and `compose.deploy.yaml` must track new secrets (each needs `group_add`); re-validate the E2E helpers against the new sign-in; schedule the cut-over (deploy.sh releases, `bam-stack.service`, secrets group) together with the rework; D3 owns the certification evidence contracts.
