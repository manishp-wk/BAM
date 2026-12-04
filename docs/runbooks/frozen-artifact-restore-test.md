# Frozen-artifact restore test (representative, non-empty)

**Status: prepared, not run.** The baseline backup contains no artifacts, so the restore drill's integrity check verified nothing (`checked: 0`) and the drill ran with `DRILL_ALLOW_EMPTY_FROZEN=1`: that result is **WAIVED / NOT VERIFIED**, never PASS. This test removes the waiver for real data.

## What it proves

That artifacts stored by the application's own code path (`StorageBackend.put`, `ArtifactRepository.index`, `is_frozen`) survive backup → restore with byte-identical sha256, across two tenants and four sizes (1 KiB, 64 KiB, 5 MiB, 50 MiB; 9 artifacts, 8 of them frozen), and that the check is not vacuous (a flipped byte makes it fail).

## Procedure (throwaway VM only; never the live stack)

1. `ops/hosted/rehearsal-vm.sh create`, push a release, `provision` (see `restore-drill.md`). The VM's isolation is verified on create.
2. Create a **scratch backup repository** on the backup host for this test only (own login and key, e.g. `sbam-artifact-test`; the repository server is append-only and supports per-repository logins, `backup-this-server.md`). Do not point the test at `sbam-dev`.
3. Deploy the release into the VM with an empty database (`deploy.sh`), then, with `DRILL_VM=1`: `ops/backup/frozen-artifact-restore-test.sh seed` → prints `seeded frozen=8 all=9`; `… verify` must print `RESULT: PASS (frozen 8/8, all 9/9)`.
4. Run `scripts/backup.sh --env dev` against the scratch repository (`BACKUP_USER=sbam-artifact-test`).
5. Destroy the stack and its volumes in the VM, then run `scripts/restore-drill.sh --set <new set>` **without** `DRILL_ALLOW_EMPTY_FROZEN`. Expected: `result: PASS`, `frozen_checked: 8`, `frozen_empty_waived: false`.
6. Negative control: `… tamper` prints a stored key; flip one byte of that object in the volume, run `… verify`: it must exit non-zero (`mismatched` lists the key).
7. Record the report next to the other evidence and change item 23/24 of the acceptance report to PASS. Destroy the VM; delete the scratch repository.

## Known unknowns

The seed script uses the application's modules as they are in the release (`sbam_api.db.repository.TenantContext`, `sbam_api.artifacts.repository.ArtifactRepository`); if the architecture rework changes them, update the seed in the same PR. Step 2 creates a repository on the live backup server (small, owner-side); it was not done during the closeout.
