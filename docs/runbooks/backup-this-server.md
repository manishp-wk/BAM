# Backups on the shared testing server (interim local repository, restoration, offsite options)

Status 2026-12-04. Implements BAM's existing backup automation (E16.5: `scripts/backup.sh`, `backup-prune.sh`, `restore-drill.sh`, [backup-restore.md](backup-restore.md)) on this server. Nothing new was invented
for the databases and volumes; two small scripts were added for what the E16 tooling does not cover (the encrypted vault volume and a restore check against the real repository).

## Local backups are not disaster recovery

The repository is a restic rest-server (append-only, TLS, per-environment login) on **this same server and the same NVMe**. It protects against mistakes, a bad deploy, corruption and a compromised application account
(append-only: the VM's login cannot delete). It does **not** survive loss of the machine, the disk, the site or a root compromise of this host. The independent copy is a separate decision (below) and is **not done**.

## What is backed up, by what, how often

| Data | Mechanism | Schedule | Verified |
|---|---|---|---|
| PostgreSQL: `sbam`, `temporal`, `temporal_visibility`, `keycloak`, `langfuse` | `backup.sh` → `pg_dump -Fc` per DB (consistent snapshot) | nightly 02:30 UTC (`sbam-backup.timer`) | read back from the repository and re-hashed after every upload |
| Volumes `sbam_storage` (uploaded files, **generated code bundles**, tests) and `sbam_cognee_data` | `backup.sh` → tar via a network-less container | same set | same |
| OpenBao (the vault) | `ops/backup/vault-backup.sh` → fsfreeze + LVM snapshot of the **encrypted** LV, streamed to restic into its **own repository** `sbam-vault` (own rest-server login `sbam-vault`, own restic key `backup_vault_repo_password`, env file `/etc/sbam/vault-backup.env`; tag `vault-lv`) | weekly Sun 03:20 UTC (`sbam-vault-backup.timer`) | read back and re-hashed; no plaintext ever written; restore needs the LUKS passphrase; `verify-vault-restore.sh` checks the image is the vault's LUKS2 container (UUID) without the passphrase |
| `/etc` (incl. `/etc/sbam/secrets`, `/etc/digibull`), `/home` (compose `.env`, edge Caddy config and ACME state, CubeSandbox `secrets/` and `state/`, monitoring data, infra repo) | host-level restic (`digibull-backup`, nightly) | nightly | by that job's own `restic check` (weekly subset) |
| CubeSandbox guest image (13 GB qcow2) | **deliberately not backed up** (now excluded from `digibull-backup`) | | see below |
| Regenerable: `clamav_db`, `web_node_modules`, `web_next`, `promptfoo-jobs`, `toolchain-jobs`, the local `registry` | not backed up | | rebuilt by `make up`/images |
| Other workloads' VM disks (`/home/admin/digishell-vm*`, 40 GB raw each) | copied **live** by the host-level job | | **not crash-safe** (not mine; owners should decide: stop-and-copy with `digibull-vmctl stop`, or exclude) |

Retention, independent per repository (daily 04:10 UTC, `sbam-backup-prune.timer`): application sets keep every set of the last 30 days plus the newest and anything tagged `keep` (`backup-prune.sh`); the vault repository keeps 8 weekly, 6 monthly, the newest and anything tagged `keep` (`prune-vault.sh`). A snapshot tagged `keep` is never pruned. The size on disk is 235 MB for the first two snapshots (the 8 GiB vault image compresses to almost nothing).

### Why the guest image is not backed up (and how it is recovered)

A running guest's disk copied from the host is not a consistent image. A supported consistent copy needs the guest stopped (37 s to restart, sandboxes lost) or a QEMU block-layer snapshot, and everything in it is reproducible: CubeSandbox is installed
by `cubesandbox-host.sh bootstrap && install`, the upstream commit is pinned (`fea5e749`, shown by `preflight`), and templates are rebuilt from the release (`template`, ~16 s each). What is *state* lives outside the image: principals, ledger, template state, tokens, ssh key
(`$CUBE_HOST_ROOT/secrets`, `state`), all in the host-level job. Recovery of the sandbox service = restore those, then the install steps (minutes), and `ops/cubesandbox/acceptance.sh`.

## Secrets of the backup system (owner action)

Four secrets exist only on this server, in `/etc/sbam/secrets/` (root, 0400): `backup_repo_password` and `backup_rest_password` (application sets) and `backup_vault_repo_password` and `backup_vault_rest_password` (the vault repository). Each restic key is **needed to read its repository**: keep both offline. A copy of `backup_repo_password` must be kept **offline** (password manager):
`sudo cat /etc/sbam/secrets/backup_repo_password` at your own terminal. I did not display or copy them. `/etc/sbam-backup/keys/sbam-dev.password` is the same key for retention. The LUKS passphrase is a separate secret held by its owner.

## Restoration

| Need | Command | Notes |
|---|---|---|
| Prove the newest set restores | `sudo ops/backup/verify-restore.sh` | selects the **application set by tag** (never "newest snapshot"), restores it **from the encrypted repository**, validates type (a set id, this environment, only dumps and tars), manifest hashes and PostgreSQL compatibility (dump major ≤ target), then restores every database the manifest lists into a throwaway network-less PostgreSQL and compares table counts with live. 2026-12-04: ALL MATCH (sbam 58, temporal 40, temporal_visibility 3, keycloak 101, langfuse 0 tables); RPO 47 s, restore 12 s |
| Full drill on a clean VM | `scripts/restore-drill.sh` (monthly, E16.5) | refuses to run next to live SBAM volumes: needs another machine or a fresh host |
| One database | `restic dump <set> /data/<set>/sbam.dump | docker exec -i … pg_restore -d sbam` | |
| Vault | `restic -r …/sbam-vault dump --tag vault-lv latest sbam_secure.img | dd of=/dev/<new LV> bs=4M` (login `sbam-vault`, key `backup_vault_repo_password`), `cryptsetup open`, mount, `systemctl start bam-vault` | needs the passphrase and authorization; never on a shared host without both |

## Offsite / independent copy: options (decision needed)

**What exists in OCI (read-only `oci` CLI on this host, region ap-mumbai-1, 2026-12-04):** one running instance `bam-edge` (`VM.Standard.E2.1.Micro`, 1 OCPU, 1 GB, 50 GB boot volume), no block volumes, no buckets, 1 VCN, month-to-date cost 0.
Always Free limits ([Oracle's reference](https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm)): 200 GB of block storage shared with boot volumes (so ~150 GB is unused), 20 GiB of Object Storage (an older page lists 10 GB tiers: check the console), Ampere A1 up to 4 OCPU / 24 GB in total, and a second Micro.
Always Free compute can be reclaimed when idle; confirm the account's policy before relying on a VM that does little else.

Data now: ~20 MB per set (dedup keeps nightly growth small) plus an 8 GiB vault image that compresses to ~230 MB. Plan for ≤ 5 GB for months, ≤ 20 GB for a year at current volumes.

| Option | Independent of this server? | Cost | Security | Recovery | Verdict |
|---|---|---|---|---|---|
| A. Second disk / USB on this server | no (same chassis, power, host root) | hardware | restic-encrypted | fast | **not DR**; protects only against NVMe failure |
| B. The owner's laptop (`archlinux`, tailnet) as another rest-server | yes, probably another place | none | client-side encrypted; depends on the laptop being on | ad hoc | stopgap |
| C. OCI Object Storage via restic's S3 backend (new bucket, ap-mumbai-1) | yes (different provider, host and building) | free within 20 GiB | client-side encryption; **IAM user with create/read but no delete**, bucket retention rule for immutability; restic `prune` then needs a separate credential or lifecycle rules | internet download; nothing to operate | simplest to run, no VM; prune/immutability design needs care |
| D. rest-server (the E16 design: `compose.backup-host.yaml`) on a **new** private Ampere A1 VM with a ≤150 GB free block volume, no public IP, reached over WireGuard | yes | free within limits | same append-only model as today; no internet exposure | fast over WireGuard | identical tooling and drill; needs a new VM, a WireGuard peer on the hub (`bam-edge`) and the reclaim policy check |
| E. A volume on `bam-edge` itself | partly (a different site), but it is the **internet-facing** host | free | puts backups on the most exposed machine | fast | not recommended |

**Recommendation: C if you want the least to operate, D if you want the same tooling and append-only guarantee as the local repository.** Both are free at this size. Either way: a second restic repository run after the local one
(`backup.sh` already takes `BACKUP_HOST`/`BACKUP_USER`; S3 needs a small wrapper because `backup.sh` is written for rest-server), a restore proof from it, and an offline copy of the restic key.
**Owner-side:** approve creating the OCI resource (bucket + IAM user, or a VM + volume) and its credentials; I did not create anything in OCI.

### Capacity, growth, retention and cost (measured 2026-12-04)

| Input | Measured | Used for |
|---|---|---|
| Application set (5 dumps + 2 tars, uncompressed) | 19.5 MiB; restic compression ratio 1.05× (dumps are already compressed) | nightly increment, worst case = full set |
| Biggest contributor | `temporal` dump 18 MiB (database 116 MB; `temporal_visibility` 343 MB, `sbam` 14 MB, `keycloak` 14 MB) | Temporal history grows with usage |
| Vault image | LUKS volume 8 GiB, of which ~213 MiB stored after compression (the rest is unwritten zeros); a second image added ~200 MiB (deduplication of encrypted blocks is poor) | weekly increment, worst case = one more image |
| Local repositories today | `sbam-dev` 233 MiB, `sbam-vault` 432 MiB | baseline |

| Repository | Policy | Steady state (current volumes) | Worst case (usage ×5) |
|---|---|---|---|
| Application sets | every set of the last 30 days + newest + `keep` | 30 × 20 MiB ≈ 0.6 GiB | 30 × 100 MiB ≈ 3 GiB |
| Vault images | 8 weekly + 6 monthly + newest + `keep` | 14 × ~0.2 GiB ≈ 3 GiB | the same (the volume is 8 GiB; compressed content grows only with vault data) |
| **Total offsite envelope** | | **≈ 3.6 GiB** | **≈ 6–7 GiB** (add the pinned baselines, ~0.5 GiB) |

Both fit inside the **20 GiB** Always Free Object Storage (option C) or the 100–150 GB free block volume (option D) with room to spare; a growth rate of 5× current volumes still leaves two thirds of the free object storage unused.
**Cost:** USD 0 while inside the Always Free allowances quoted above; anything beyond them is billable and I did not provision anything. Recovery time from offsite is download time of the newest set (20 MiB: seconds) plus the restore (12–15 s measured); the vault image is ~0.2–0.4 GiB transferred (the stream is compressed) plus a `dd` and the passphrase.

**Exact owner actions to finish (nothing here has been done):**

1. Decide C or D. (C is the least to operate; D keeps the append-only guarantee and the same rest-server runbook.)
2. *Option C:* in the OCI console (region ap-mumbai-1) create a bucket `sbam-backup` (Standard tier, **no public access**, versioning on, optionally a retention rule of 30 days); create an IAM user `sbam-backup` in a group whose policy allows only `OBJECT_CREATE`, `OBJECT_READ`, `OBJECT_INSPECT` and `BUCKET_INSPECT` on that bucket (no delete: prune then needs the retention rule or a separate, offline credential); create a *Customer Secret Key* for it and give me the access key id and secret through `/etc/sbam/secrets/` (root-only), never in chat. restic's S3 endpoint is `https://<tenancy namespace>.compat.objectstorage.ap-mumbai-1.oraclecloud.com`.
3. *Option D:* create an Always Free `VM.Standard.A1.Flex` (1 OCPU, 6 GB) in the existing VCN with **no public IP**, a 100 GB boot/block volume (free quota: 200 GB total minus the 50 GB `bam-edge` boot volume), a security list that admits only the WireGuard hub's source and SSH from `bam-edge`; add it as a WireGuard peer on the hub; run `compose/backup/compose.backup-host.yaml` there; send me its WireGuard address. Confirm in the console that the account's Always Free reclaim policy tolerates a lightly used instance.
4. Whichever you pick: copy `backup_repo_password` and `backup_vault_repo_password` to your password manager **before** the first offsite run (`sudo cat /etc/sbam/secrets/<name>` at your own terminal).
5. I then add a second target to the nightly (`BACKUP_HOST` / `BACKUP_USER` for D; a small `restic -r s3:` wrapper for C), run `verify-restore.sh` against it, and record the result here.

## Operations

- Status: `tail -1 /var/lib/sbam-backup/log.jsonl` (`"result": "OK"`), `systemctl list-timers 'sbam-*'`, `cat /var/lib/sbam-backup/last_success`.
- A failed set is logged (and alerted if `SBAM_ALERT_WEBHOOK_URL` is set in `/etc/sbam/backup.env`: not set yet).
- Moving the repository to another host is a copy of `/srv/sbam-backup` plus the TLS CA and the two secrets; clients only change `BACKUP_HOST`.
