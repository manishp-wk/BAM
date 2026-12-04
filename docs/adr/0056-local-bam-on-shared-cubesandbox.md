# ADR 0056: A developer's local BAM runs its sandbox tests on the shared CubeSandbox host

- Status: Accepted
- Date: 2026-12-04
- Implementation: Gateway, worker setting, Compose overlay and tests implemented; the laptop UI end-to-end run is **not yet done** (see "Acceptance"). Runbook: [local-bam-on-shared-cubesandbox.md](../runbooks/local-bam-on-shared-cubesandbox.md).

## The requirement (unchanged since ADR 0052)

ADR 0052 §Context: "Hosted BAM, **and each developer on their own laptop**, must run code in real CubeSandbox microVMs": a colleague clones BAM, changes their own branch, runs **the whole application on their laptop**, and every sandbox test their BAM triggers runs on the shared host, with no CubeSandbox installed locally and nothing deployed to the shared server. Direct SDK access and `dev_smoke.py` were extra tools for the infrastructure layer, not the way developers use BAM.

## Why the runbook contradicted it

The onboarding section of `cubesandbox-local-host.md` stopped at "pip install the SDK, run `dev_smoke.py`", and the ADR sentence "developers need the SDK and a token only" (meaning: no local CubeSandbox, no host access) was read as the whole integration. Checking what a local BAM worker actually needs, three things were missing, and the first one made certification impossible:

| Need of a local BAM worker | State before | State now |
|---|---|---|
| `SANDBOX_MODE=CUBESANDBOX`, `CUBE_*` endpoints | worker settings existed (`settings.py`); Compose passed them; documented only for the team's own host | documented; `compose.sandbox-shared.yaml` overlay |
| **Per-run egress evidence** (`SANDBOX_EGRESS_URL`), required for any certifying run | only the internal collector (private Docker bridge, one shared reader token) had it: a laptop could not read it, and the collector must not be exposed | gateway route `GET /egress/<sandbox id>`: the sandbox's **owner** (or an admin) only; unknown, foreign and malformed ids are the same 404; the collector's token never leaves the gateway |
| Sandbox → **mock API** (E13.5) and worker → mock API control | developer role cannot set `allow_out`, and the mock API control token is a shared hosted secret on a private bridge: tests that call a mocked outside service could not run | operator-approved destinations for developer `allow_out` (`CUBE_GW_DEVELOPER_ALLOW_OUT`), and an owner-scoped `/mock/_control/runs/<id>` control proxy (first installer owns a run id; the gateway adds the real token); the worker takes `MOCK_API_CONTROL_URL` |
| Developer-specific templates (modified harness, contracts, worker code) | channels existed (ADR 0053 decision 6); built by hand | `ops/cubesandbox/dev-template.sh <channel> <git url> <ref>` (operator, validates the ref's recorded hash), `SANDBOX_TEMPLATE_CHANNEL` in Compose |

## Decisions

1. **Extend the existing gateway; expose nothing new.** Evidence and mock control are routes on the authenticated gateway (the only listener developers reach). The collector, the mock API and the vault stay private.
2. **Owner scoping everywhere.** Evidence by sandbox ownership (kept after deletion: evidence is read after the kill), mock runs by first-installer ownership, quotas per principal (unchanged). A developer cannot read another developer's or hosted BAM's evidence or mock journal.
3. **Same code path as hosted.** A local BAM runs the same adapter, executor and egress reader with `SANDBOX_MODE=CUBESANDBOX`; only the credentials and endpoints differ. Nothing is stubbed: the VMs, the egress capture, the templates and the mock API are the real shared services.
4. **Results stay separate by construction.** A local BAM writes its runs, evidence copies and certification rows to **its own database**; hosted BAM's database is never written by a developer's instance. Authoritative certification is the hosted worker's, in the hosted database. The gateway ledger and logs name the developer principal for every sandbox.
5. **Developers get one individual token** (`cube_keys.py add <name> developer`), used for the SDK path, the gateway evidence and the mock control: no server access, no OpenBao, no local CubeSandbox.

## Acceptance (what is evidenced, what is not)

See the matrix in the runbook. Evidenced on the live host: the product's own E13.1 suite as a developer (8/8 through the gateway, evidence included); hosted-style worker plus two differently modified developer workers at once (distinct template builds, own evidence only, foreign evidence 404, quotas incl. hosted's reserve, cancel, abandoned VM); 112 unit tests (gateway, evidence service, worker mock control). **Not evidenced:** the UI-driven run from a separate laptop (project creation, skill generation, sandbox execution, evidence display). It needs a second machine on the tailnet with the full BAM stack; until it is run the integration is verified at the worker level, not at the application level, and is reported that way.

## Coordination with the database / authentication / UI rework

Touches `compose/compose.yaml` (D2: two additive `worker-test` variables), `compose/.env.example` (D2), `server/workers/**/sandbox/activity.py` and `settings.py` (one helper, one setting). It adds no migration and touches no contract, pipeline, API or UI code. If the rework changes how workers are configured or how certification rows are written, re-check §Decision 4 (separate records) and the overlay.
