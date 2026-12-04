**Title:** [E11/E14] A Sub-Skill built by the real pipeline cannot certify: no PASSED `ISATVON_CONTRACT` gate row is ever written

**Lane:** D3 (`build_manifest`, `certify_sub_skill`).

**Contract violation.** Certification requires PASSED evidence for every gate except `CODEGEN, BANDIT, LOOP_TESTS, REVIEW, UI_BUNDLE, IMPORT_RESOLUTION` (`server/workers/sbam_workers/certify/checklist.py:33-44`, `REQUIRED_GATES`; a missing row yields `MISSING_EVIDENCE:<gate>` at `checklist.py:156-166`). `ISATVON_CONTRACT` is therefore required. The only writer of that gate row is the *failure* path `SqlManifestStore.gate_failed` (`server/workers/sbam_workers/build/manifest.py:398-415`: `status=GateStatus.FAILED.value`). The success path of `build_for` (`manifest.py:420` onward) stores the manifest and returns without a gate row. So every successful build lacks the row certification demands.

**Reproduction** (hosted stack, mock LLM, runtime registry loaded):
1. `E2E_STACK=1 E2E_BUILD_STACK=1 E2E_CERTIFYING_SANDBOX=1 … playwright test e2e/stack-build/e19-e20-certify.spec.ts --project=stack-build` with the fixes on branch `fix/e2e-stack-login-and-repo-answer` (login hydration wait, `choose_repo` answer).
2. The Sub-Skill reaches `run_sandbox_tests` (sandbox run FINISHED, no failure category), then `certify_sub_skill` raises `CertificationBlocked: MISSING_EVIDENCE:ISATVON_CONTRACT, MISSING_EVIDENCE:SCHEMA_SQL`; `SubSkillBuild` fails; Sub-Skill stays `TESTING`.
3. In PostgreSQL: `select gate, status from sbam.gate_results where sub_skill_id = '<id>'` returns 20 PASSED rows and none named `ISATVON_CONTRACT` (Temporal history of the build: `choose_repo, notify, … static_gate, compliance_gates, review_code, generate_tests, build_promptfoo_suite, apply_pipeline_transition, run_sandbox_tests, certify_sub_skill`).

**Why tests were green.** `server/tests/integration/test_e13_6_e14_1_cubesandbox.py::seed_cube_build` inserts a PASSED `GateResultRow` for every gate in `ALL_GATES` by hand (keyed to the sub-skill and attempt), which the real pipeline never does.

**Proposed fix.** In `build_for`, write a PASSED `ISATVON_CONTRACT` row in the same transaction that stores the manifest, keyed with the stage key (`sub_skill_id, build_no, cycle, attempt`), idempotent on activity retry (the stage already has `store.existing`). Add a unit test that the success path leaves exactly one PASSED row, and an integration test that runs `build_manifest` → `certify_sub_skill` without hand-seeded gate rows.

**Coordination.** The `gate_results` keys and the evidence model are in scope of the persistence/tenancy review; apply the fix to whatever shape they settle on.
