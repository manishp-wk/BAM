**Title:** [E9/E14] The SCHEMA_SQL gate evidence is Workflow-level and never reaches a Sub-Skill's certification

**Lane:** D3 (`build/schema_sql`, `certify`) and the owner of `GateResultRepository`.

**Contract violation.** `SCHEMA_SQL` is a required certification gate (`certify/checklist.py:33-44`). The row is written once per Workflow by `server/workers/sbam_workers/build/schema_sql/activity.py:136-146` with `workflow_id` set and **no** `sub_skill_id`, `build_no`, `cycle`, `attempt`, `code_attempt_id` or bundle hash. Certification loads gate evidence only by stage key: `server/workers/sbam_workers/certify/subskill.py:198-200` calls `GateResultRepository.of_stage(sub_skill_id, build_no, cycle, attempt)`, whose query filters on exactly those four columns (`server/api/sbam_api/manifests/repository.py:132-146`). The Workflow-level row can never match, so certification always reports `MISSING_EVIDENCE:SCHEMA_SQL`, although the Workflow's schema is PASSED (`workflow_schemas.status = PASSED`, `sha256` recorded, and the manifest carries `build.schema_sql_sha256`, `build/manifest.py:131,315`).
(`checklist._same_bundle` also assumes every row carries the attempt id, `checklist.py:~190`; `subskill.py:192` papers over a missing one with `g.code_attempt_id or attempt.id`.)

**Reproduction:** as in 01; in PostgreSQL `select gate, status, sub_skill_id is null from sbam.gate_results where gate = 'SCHEMA_SQL' and workflow_id = '<id>'` shows one PASSED row with a null sub-skill; `of_stage` for the Sub-Skill's stage key does not return it.

**Proposed fix (choose one; the architecture review may prefer the second).**
1. When `build_manifest` validates `schema_sql_sha256` against the Workflow's PASSED schema, write a per-Sub-Skill PASSED `SCHEMA_SQL` row keyed to the stage key, carrying the schema hash in its findings or a column.
2. Keep one Workflow-level row and make the certify loader join it by `workflow_id` and require its hash to equal the manifest's `schema_sql_sha256` (so a stale schema fails with `EVIDENCE_HASH_MISMATCH`, not as missing).
Either way add an integration test that certifies a Sub-Skill built by the real pipeline.

**Coordination.** Evidence ownership and the `gate_results` model are inputs to the database review; do not patch ahead of it.
