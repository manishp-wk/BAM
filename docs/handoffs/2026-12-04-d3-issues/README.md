# Issues drafted for D3 (not filed: `gh` is not logged in on this host)

Found on 2026-12-04 by the E19/E20 baseline on the hosted stack (real UI login, mock LLM, real CubeSandbox host) and by an isolated restore rehearsal. Each file is a ready issue body (title, evidence with file:line, reproduction, contract violation, proposed fix).
They touch persistence and evidence contracts that the architecture review (database, tenancy, persistent state) may redesign: **file them as inputs to that review, do not patch independently.** No application code was changed for any of them.

| File | Summary | Likely owner |
|---|---|---|
| `01-isatvon-contract-gate-has-no-success-row.md` | `build_manifest` writes an ISATVON_CONTRACT gate row only when it fails, so certification can never find PASSED evidence | D3 (build, certify) |
| `02-schema-sql-gate-row-is-not-keyed-to-the-sub-skill.md` | the SCHEMA_SQL PASSED row is Workflow-level (no sub_skill/build/cycle/attempt) and the certify loader selects by stage key | D3 (build/schema_sql, certify), repository owner |
| `03-state-handoff-id-has-no-producer.md` | the judge requires `state_handoff_id`, nothing in the generated bundle or harness returns one | D3 (template E11.1, contracts, judge E13.6) |
| `04-deploy-layout-secrets-and-restore-drill.md` | deploy layout secret modes ignored by Compose; drill verification and snapshot selection (fixes are on `fix/deploy-secrets-group-access` and `fix/restore-drill-authoritative`) | D1 (platform) |
