# Infrastructure integration plan (audit of the five local branches), 2026-12-04

Audit date base: `origin/dev` = `026e5e73`. Everything below is **local**; nothing was pushed, merged into `main`, or sent to any remote. The intended future remote is `manishp-wk/BAM` (currently holds only `codex/synced-dev-20261204` = `026e5e73`, and `1419-compose-activation-plan`). Pushing needs an explicit instruction.

## 1. Branches and worktrees

| Branch | Worktree | Head | Base | vs `origin/dev` | Files | Clean? |
|---|---|---|---|---|---|---|
| `cubesandbox-local-host` | `~/BAM` | `cb463867` | `3a5debea` | 23 ahead, 14 behind | 55 | yes |
| `infra/shared-infra-portability` | `~/worktrees/infra` | holds this file | `3a5debea` | 41+ ahead (contains all of `cubesandbox-local-host`), 14 behind | 71+ | after the closeout commit |
| `fix/deploy-secrets-group-access` | `~/worktrees/deploy-secrets` | `72d3145e` | `026e5e73` | 1 ahead, 0 behind | 9 | yes |
| `fix/restore-drill-authoritative` | `~/worktrees/restore-drill` | `8596dfd9` | `026e5e73` | 3 ahead (1 is the deploy-secrets commit) | 11 | yes |
| `fix/e2e-stack-login-and-repo-answer` | `~/worktrees/e2e-helpers` | `c28b2abe` | `026e5e73` | 1 ahead, 0 behind | 2 | yes |

Duplicate commits: exactly one, intentional: `72d3145e` is the base of `fix/restore-drill-authoritative` (stacked). No other patch-id repeats. `cubesandbox-local-host` is a strict ancestor of the infra branch (the infra branch adds 18 commits), so it needs no separate integration. No stray untracked files or stashes in any worktree.

## 2. Dependency graph and integration order

```
origin/dev 026e5e73
 ├─ A  fix/deploy-secrets-group-access        (compose.deploy*.yaml, check-secrets, compose_lint, docs)   independent
 │    └─ B  fix/restore-drill-authoritative    (restore-drill.sh + tests)  needs A (secrets wrapper / group_add layout)
 ├─ C  fix/e2e-stack-login-and-repo-answer     (2 e2e helper files)         independent, but see §4 (auth/UI rework)
 └─ D  infra/shared-infra-portability          (3a5debea base; ops/, sandbox gateway, worker sandbox adapter, docs, ADRs 0052–0054)
        rehearsal tooling D uses A+B only at runtime (ops/hosted/rehearsal-vm.sh drives restore-drill.sh from the release bundle)
```

Order: **A → B** (one PR each, or one stacked pair), **C** any time, **D** last and split (§3). Merge `origin/dev` into each before opening a PR (project rule: merge, never rebase a pushed branch).

## 3. Splitting D (the infra branch) into reviewable PRs

D is 41+ commits / 71+ files and is too big for one PR (project limit ≈ 400 lines). Suggested slices, each independently green:

1. **Sandbox worker adapter + contract** (`server/workers/sbam_workers/sandbox/{cube_backend,factory,template_build}.py`, `settings.py`, `test/assertions.py`, `server/contracts/sbam_contracts/template_channel.py`, their unit/contract tests): **D3 review** (contracts and the worker are D3 hot files).
2. **Gateway + egress evidence service + tests** (`compose/sandbox-host/**`, `server/tests/unit/test_cube_{gateway,egress_service}.py`).
3. **Host operations** (`ops/cubesandbox/**`, `scripts/cubesandbox-host.sh`, `scripts/sandbox-template.sh`, `compose/docker/sandbox-template.Dockerfile`).
4. **Backups** (`ops/backup/**`, `scripts/backup-prune.sh`) and **lifecycle** (`ops/hosted/**`, `ops/migration/**`).
5. **Docs/ADRs/evidence** (`docs/**`).

## 4. Conflict assessment

- `git merge-tree` of D into `origin/dev`: **no conflicts**. D with B, and D with C: no conflicts. No file changed by D was changed on `dev` since D's base (D is 14 commits behind, none touch its files).
- Hot files touched (owner review needed): `server/contracts/**` (D3: one new file, `template_channel.py`, kept outside the template hash closure on purpose), `server/workers/**` sandbox adapter (D3 lane), `compose/compose.deploy*.yaml` and `compose/.env.example` (D2: branch A), `scripts/compose_lint.py` and `scripts/restore-drill.sh` (deploy tooling: A, B). No Alembic migration, no `main.py`, no pipeline/workflow code, no CI files changed.

## 5. What must be coordinated with the database / authentication / UI architecture rework

| Area of the rework | Interacts with | What to re-check after the rework lands |
|---|---|---|
| **Database** (separate BAM database, roles, migrations) | A, B | `DATABASES=(sbam temporal temporal_visibility keycloak langfuse)` in `backup.sh`/`restore-drill.sh`/`verify-restore.sh`: any added, renamed or split database must be added to the backup set, the restore loop, the PG-compatibility check and `check-secrets` (new DB password files). The drill runs the release's `api-migrate` on the restored baseline and expects a single Alembic head. `sbam_api.artifacts.verify` is the drill's integrity hook: keep its CLI and JSON (`checked/matched/ok`) or update B in the same PR |
| **Authentication** (Keycloak, sessions, secrets) | A, C | the list of secret files `check-secrets.sh` requires and `compose.deploy.yaml` mounts (new or removed secrets change both and need `group_add`); `render_realm.py` output (0644 by design, no secrets) must stay secret-free; restore of the Keycloak realm (2 signing keys verified in rehearsal) |
| **UI / client** | C, B | C edits `client/e2e/stack/stack.ts` (hydration wait) and `stack-build/build.ts` (answers `choose_repo`): a rewritten sign-in page changes the selectors/labels they rely on, so C should be re-validated or dropped by the auth/UI owners; the drill's smoke target is `/api/health` (not `/`, which redirects to the login) and its login expectation must follow any route change |
| **Deploy layout / cut-over** | A, B, D | the live stack is still the dev layout; cut-over to `deploy.sh` releases, `bam-stack.service` and the secrets group (`SBAM_SECRETS_GID`, default 10100) is one operation to schedule with the rework |
| **Sandbox / certification** | D | `ISATVON_CONTRACT`, `SCHEMA_SQL` evidence and `state_handoff_id` (D3 issue drafts) change contracts the rework may also touch: file them, do not patch them here |

Do not rebase or edit overlapping application files from the infrastructure branches; keep application changes behind the rework owners' PRs.

## 6. Temporary files, obsolete scripts, leftovers

- **On the host (outside git):** `/srv/data/rehearsal/` holds the Debian base image (kept, checksummed) and `release2/` (47 MB build bundle, kept until the release is deployed or discarded); `~/rehearsal/` (400 KB, evidence copies and issue drafts: copied into `docs/evidence/` and `docs/handoffs/`); nine local `rel/*:8596dfd9b692` Docker images (kept to repeat the drill; remove with `docker rmi` when no longer needed). The rehearsal VM, its keys and its disk are destroyed.
- **Obsolete:** none removed from the repository. Superseded behaviour is in place (restore verification selects by tag; the world-readable-secret workaround existed only in a destroyed VM). `ops/hosted/build-release-images.sh` is a stand-in for CI image builds and should be retired when CI publishes release images.
- **Live host changes outside git** (reproduced by the package, not by the repo): `/etc/digibull/cubesandbox.env`, `/etc/sbam/{backup,vault-backup}.env`, `/etc/sbam-backup/*`, systemd units installed by `install.sh`, `/usr/local/sbin/digibull-{vmctl,unlock-secure}`.

## 7. Integration checklist (when authorized)

1. Push the five branches to `manishp-wk/BAM` **only on instruction**; keep `solutionsDigibull/BAM` untouched until told.
2. A → B → C; for D, the five slices in §3; each: merge `origin/dev`, `make check`, PR with the area scope and the issue number.
3. After A+B merge: build release images in CI, run `restore-drill.sh` on a clean VM (`ops/hosted/rehearsal-vm.sh`), then the frozen-artifact test (`frozen-artifact-restore-test.md`).
4. Coordinate §5 with the rework owners before the cut-over.
