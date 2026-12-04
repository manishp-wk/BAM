# Infrastructure work vs. the architecture review: dependency matrix, ownership, baselines

Written 2026-12-04 after the coordination notice that a separate review covers database redesign, tenant isolation/RLS, persistent user state and chat history, storage ownership, authentication/UI and future CI/CD.
Rule for this page: **infrastructure acceptance** (can the platform host, move, back up and recover whatever BAM becomes) is separate from **application acceptance** (does BAM behave); results below are labelled accordingly.

## Working agreement (avoiding overlap)

- Infrastructure work happens on branch `infra/shared-infra-portability`, in its own worktree (`~/worktrees/infra`). The shared checkout `~/BAM` (branch `cubesandbox-local-host`, which the hosted dev stack hot-reloads from) is no longer edited by me except for the finishing steps of the running E19/E20 baseline.
- Paths I own on that branch: `ops/**` (cubesandbox, backup, hosted), `compose/sandbox-host/**`, `scripts/cubesandbox-host.sh`, `scripts/sandbox-template.sh`, `docs/runbooks/{cubesandbox-*,backup-this-server,shared-infra-relocation,private-network-names-acl-tls,infra-dependency-matrix}.md`, ADRs 0052–0054.
- Paths I do **not** change from now on without the owners: `server/api/**`, DB models/migrations, `compose/compose*.yaml` service definitions, `client/**` application code, auth/identity. Already changed and handed over as small, separable commits for review: the judge's NO_OP rule (`server/workers/sbam_workers/test/assertions.py`, D3), template channels (`sbam_contracts/template_channel.py`, `cube_backend.py`, `factory.py`, `settings.py`, D3), and the e2e helper fixes (`client/e2e/**`, uncommitted, see below).
- Nothing is pushed. The live database, schema, volumes and the verified backups are untouched and kept as the reference baseline (below).

## Baselines preserved

| Baseline | What | Where | Protected by |
|---|---|---|---|
| Live database and volumes as of 2026-12-04 | 5 databases (sbam head `0078_tenant_licenses`), `storage`, `cognee_data` | the running stack | not modified by any of this work |
| Verified backup set `20261203T215302Z` | `pg_dump -Fc` ×5, volume tars, manifest; restored into an isolated PostgreSQL with equal table counts | restic repo `sbam-dev`, tag **`keep`** | retention now honours `--keep-tag keep` (`scripts/backup-prune.sh`, one line, for review) |
| Encrypted vault image | LUKS volume snapshot | `sbam-dev` repo (original) **and** copied to the separate `sbam-vault` repo, tags `vault-lv`, **`keep`** | same; the original is untouched |
| E19/E20 run | the current end-to-end workflow as a reference | `~/rehearsal/e2e-diag-*` + the run log | recorded in the matrix below |

Take one more pinned set when the E19/E20 baseline ends (`sudo systemctl start sbam-backup`, then tag it `keep` on the backup host) so the baseline includes its data.

## Design constraints that keep deployment automation schema-agnostic

1. **Migrations belong to the release, not to the infrastructure.** `scripts/deploy.sh` runs `api-migrate` with the new images before `up -d`; a failed migration stops the deploy and the old version keeps serving; migrations are expand/contract so an image rollback needs no downgrade. A redesigned schema, RLS, new databases or new migration jobs need **no change to deploy.sh**: they are compose services and a release.
2. **No schema or database names in the tooling I added.** `ops/backup/verify-restore.sh` discovers databases and volumes from the set's manifest; `post-reboot-acceptance.sh` checks health endpoints and unit states, not tables; the CubeSandbox host knows nothing about the application database. Coupling that remains, in E16 scripts owned elsewhere: `scripts/backup.sh` and `restore-drill.sh` hold `DATABASES=(sbam temporal temporal_visibility keycloak langfuse)` and `VOLUMES=(storage cognee_data)` as arrays. When the review changes what persists, those two arrays (or an env override) are the single place to change; I did not edit them.
3. **Service placement is configuration.** CubeSandbox, the vault and the backup repository are reached by name from `/etc/digibull/cubesandbox.env`, `/etc/sbam/backup.env` and the BAM env file; moving a service means changing a name and re-running acceptance (`shared-infra-relocation.md`).
4. **Protected CI/CD fits.** `deploy.sh` already takes a release by digest from a file, keeps releases, and rolls back automatically; a pipeline that produces `release.env` can call it unchanged. The CubeSandbox installer deploys one commit as an immutable release with a manifest.
5. **Tenant isolation is outside the sandbox gateway's concerns today:** principals are infrastructure identities (developer, service, admin), not BAM tenants. If the review wants per-tenant sandbox quotas or evidence retention, that is a new principal attribute (`cube_keys.py`), not a redesign.

## Dependency matrix

Legend: **I** independent of the review (final now) · **A** depends on the architecture review (hold or design with it) · **R** done now, must be repeated after the database/application rework.

### CubeSandbox and runtime

| Task | Class | Status |
|---|---|---|
| Shared host, gateway (auth, ownership, quotas, egress-policy validation, hot-reloaded keys), evidence service, canary, reconcile | I | done, live; 66 unit tests, 36/36 live security checks |
| Egress evidence (per-run, fail-closed) and E13.1 host acceptance | I | done, 8/8 |
| Template channels, release manifest, preflight, acceptance suite, installer (rendered units, own venv) | I | committed; installer deploy pending a quiet window (it restarts the gateway for seconds) |
| Nested-KVM representative benchmarks | I | pending (after the E19 run stops using the guest) |
| Developer-branch check (`dev_branch_check.py`) | I | script written; needs one channel template build + run |
| Gateway TLS, tailnet ACL, MagicDNS names | I | designed (`private-network-names-acl-tls.md`); **owner actions**: ACL, HTTPS certificates |
| Monitoring (textfile exporter) | I | written, tested; deployed with the installer |
| `state_handoff_id` contract (template/judge) | **A** | issue drafted (D3); the answer may change with output/state design |
| Judge NO_OP rule, cube-test fixture body | I (small) → **R** | committed; re-run E13.6/E14.1 after any contract change |
| E13.6-T02 / E14.1-T01 certification tests | **R** | pass today with the corrected fixture; repeat after the rework |

### Server, backup, recovery

| Task | Class | Status |
|---|---|---|
| Server inventory, lifecycle (`digibull-vms`, `digibull-unlock-secure`, OpenBao restart policy), reboot runbook, post-reboot script | I (infra parts) / **R** (application checks inside the script) | done; app section (health paths, `bam-stack`) repeated after the rework |
| LUKS manual unlock retained; no TPM, no key files, no keyslot change | I | unchanged by decision |
| Encrypted local backups, retention, pinned baseline, vault image backup | I | done and verified |
| What is backed up (databases, volumes, chat history, storage ownership) | **A** | `backup.sh` arrays follow the review's persistence decisions |
| Restore verification (`verify-restore.sh`, manifest-driven) | I tool / **R** result | passes today; repeat on the first backup of the new schema |
| Full restore drill on a clean VM (`restore-drill.sh`) | **R** | after the rework |
| Offsite destination (OCI Object Storage or a private rest-server VM) | I (decision) | needs your approval and OCI credentials; recommendation in `backup-this-server.md` |
| Backup RPO/RTO, data consistency strategy | **R** | numbers re-measured on the new schema |

### Deployment and application

| Task | Class | Status |
|---|---|---|
| Immutable release **tooling** (`deploy.sh`, `release.env`, drain, rollback) and its isolated rehearsal in a throwaway VM | I (tooling) | next; rehearses the mechanism, not the schema |
| Rehearsal with the **new** schema, migration jobs, service placement | **A → R** | after the review fixes them |
| **Live cut-over of hosted BAM to immutable releases** | **A** | deferred by decision; also removes the dev bind mounts and hot reload from hosted |
| `bam-stack.service` reconcile (one authoritative manager) | **A** | wait: it is the cut-over's first step and depends on the compose layout |
| E19/E20 end-to-end workflow | **R** | baseline only (below); not acceptance of the future architecture |
| Modified-branch end-to-end through the application | **R** | infrastructure part (templates, sandboxes) is I; the application part repeats |
| Auth/UI-dependent e2e helpers | **A** | the login helper fixes below may be superseded by the auth/UI changes |

## E19/E20 reference baseline (actual defects found, application side)

Run against the hosted dev-layout stack through the real UI (Keycloak login, public edge), 2026-12-04. Each item blocked the run until worked around **in the test helper or the stack, never by weakening an assertion**:

1. `client/e2e/stack/stack.ts`, `keycloak.spec.ts`: button label drift (`Sign in with Keycloak` → `Sign in`, UI PR #1275) with an unbounded locator wait (the run hangs instead of failing).
2. Same helper: submits before hydration; the page CSP (`form-action 'self'`) then blocks the native submit's redirect to Keycloak. Reproduced with a probe; waiting for network idle fixes it. A dev server over a slow edge loses the race; a production build likely does not.
3. The scenario assumes the stack's runtime registry is loaded (`make runtime-registry-load`); without it `generate` answers 409. Loaded for the digest the host template uses.
4. `client/e2e/stack-build/build.ts`: builds with no catalogue repository pause at `choose_repo` and wait for the FDE (72 h timer, #756); the helper never answered. It now answers "no repository" through the API.
5. Running through `localhost` fails (`InvalidCheck: state value could not be parsed`): the app's auth URL is the public name; the suite needs the public base URL and `E2E_STAGING_HOST`.
**Result (run `e2e-cubehost6`, stopped by me after the outcome was known):** sign-in works end to end; the pipeline ran from the UI through project, knowledge, SOW approval, workflow generation, repository question, code generation, assembly, 20 gate rows (PASSED), test generation and the Promptfoo suite; **the hosted `worker-test` ran the Sub-Skill in a real CubeSandbox microVM (sandbox run 1, mode `CUBESANDBOX`, FINISHED, no failure category) and read per-run egress evidence from the evidence service**; then `certify_sub_skill` was blocked with `MISSING_EVIDENCE:ISATVON_CONTRACT, SCHEMA_SQL` (no ISATVON_CONTRACT row is written on the success path; the SCHEMA_SQL row is Workflow-level with no bundle hash) and the Sub-Skill stayed `TESTING`.
Infrastructure verdict (class I): the sandbox, egress evidence, gateway and template path work under the real application. Application verdict (class A/R): **a real pipeline run cannot yet certify**; the integration test that passes does so because it inserts the gate rows by hand. Drafted for D3 (not filed: `gh` is not logged in): `state_handoff_id` and the missing-evidence issue (`~/rehearsal/issue-*.md`). Both overlap the architecture review's persistence/evidence topics.
These helper fixes belong with the owners of the e2e suite and the auth/UI work (the auth/UI review may replace them).

## What I will do next without waiting (all class I)

Finish the E19/E20 baseline and record it; KVM benchmarks; the developer-branch check; deploy the CubeSandbox installer in a quiet window; rehearse `deploy.sh` in an isolated VM against the **baseline** backup (mechanism only); keep the matrix current. What I will not do: cut over hosted BAM, edit application source or the database, change what persists, reboot.
