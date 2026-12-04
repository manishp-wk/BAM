# Local BAM on the shared CubeSandbox host (developer onboarding)

Decision and gaps closed: [ADR 0056](../adr/0056-local-bam-on-shared-cubesandbox.md). Host, gateway, tokens: [cubesandbox-local-host.md](cubesandbox-local-host.md).

**What you get:** clone BAM, change your own branch, run the **whole application on your laptop**, and every sandbox test your BAM triggers (project → skill generation → test stage) runs in a real microVM on the shared host, with real per-run egress evidence that only you can read. You install no CubeSandbox, deploy nothing to the server, and need no server, OpenBao or administrator access.

## Three ways to use the host (do not confuse them)

| Level | What runs where | Who uses it | Certifies? |
|---|---|---|---|
| **1. Direct SDK** (`dev_smoke.py`, your own script) | your script → gateway → microVM; no BAM involved | infrastructure checks, quick experiments | no |
| **2. Local BAM** (this runbook) | your BAM (UI, API, workers, database) on your laptop; `worker-test` in `SANDBOX_MODE=CUBESANDBOX` → gateway → microVM; evidence and mock control through the gateway | every developer, day to day | runs the full testing and certification **logic** against your local database; your records are yours, never hosted BAM's |
| **3. Hosted BAM** | the team's BAM on the server; its worker uses a service principal and the internal collector | the platform | the only authoritative certification records |

## One-time setup

**Owner / platform side (once per developer):**
1. Tailnet invitation for the developer (tailnet admin console). No other server access is created.
2. `python3 compose/sandbox-host/cube_keys.py add <name> developer` → send the token **privately** (it is shown once; only its hash is stored). It is used for the SDK, for evidence and for the mock control: one credential.
3. Send the **onboarding message** with: the gateway address (tailnet name or IP), `CUBE_PROXY_PORT_HTTP` (23080), the mock API address for `MOCK_API_IP`, and the default template (nothing to set: hosted runtime).
4. Only if the developer's branch changes the sandbox harness, contracts or worker code: build their channel (§Your own template).

**Developer side:**
1. Join the tailnet; `git clone` BAM; copy `compose/.env.example` to `compose/.env` as usual.
2. In `compose/.env` set the block documented there under "A developer's LOCAL BAM using the shared CubeSandbox host":
   ```
   SANDBOX_MODE=CUBESANDBOX
   CUBE_API_URL=http://<gateway>:23000          CUBE_API_KEY=<your token>
   CUBE_PROXY_NODE_IP=<gateway>                 CUBE_PROXY_PORT_HTTP=23080
   SANDBOX_EGRESS_URL=http://<gateway>:23000    SANDBOX_EGRESS_TOKEN=<your token>
   MOCK_API_URL=http://sbam-mock-api:8090       MOCK_API_IP=<mock address from the message>
   MOCK_API_CONTROL_URL=http://<gateway>:23000/mock   MOCK_CONTROL_TOKEN=<your token>
   ```
3. Run `scripts/local-bam-preflight.sh` (read-only; exit 0 means the gateway, your token, evidence, mock control, the data plane port and Docker are all in order). Then load the runtime registry digest the host runs (same as hosted: `make runtime-registry` builds `skill-runtime`; its digest must equal the host's; the template alias is derived from it) and start the stack with the overlay:
   `docker compose -f compose/compose.yaml -f compose/compose.override.yaml -f compose/compose.sandbox-shared.yaml -p sbam up -d`
4. Use BAM normally: create a project, upload sources, run the pipeline; when a Sub-Skill reaches the test stage its worker creates a VM on the shared host, runs the cases, reads **your** evidence through the gateway, and the UI shows the result. Nothing in the UI changes.

## Your own template (changed harness, contracts or worker code)

The template records a hash of the harness, contracts and sandbox-side worker code. If you change any of them: run `python scripts/sandbox_template_hash.py update`, commit, push the branch somewhere the operator can read, and ask the operator to run `ops/cubesandbox/dev-template.sh <channel> <git url> <ref>` (about 20 seconds; it refuses a ref whose recorded hash does not match its files). Then set `SANDBOX_TEMPLATE_CHANNEL=<channel>` in `compose/.env`. Your worker then uses `sbam-rt-<channel>-…`; hosted BAM's worker would refuse it (`TEMPLATE_DIGEST_MISMATCH`), and yours refuses hosted's. Changing only application code (API, UI, pipeline, tests) needs no template.

## Limits you will meet

| Limit | Value | When hit |
|---|---|---|
| Your live sandboxes | 2 | a third create is refused (429) until one ends or its TTL passes |
| Developers' shared pool | 4 of 8 (hosted BAM keeps 4) | refused while other developers hold all four |
| TTL / size | ≤ 900 s, 1 vCPU, 1 GiB | clamped |
| Internet from the sandbox | off; only the mock API address, only if the gateway approves it | everything else is blocked and shows up as `BLOCK` evidence |
| Evidence | yours only, also after the sandbox ended | someone else's id is a 404, exactly like an unknown id |

## When something fails

| You see | Cause | Do |
|---|---|---|
| Sub-Skill waits in `TESTING_BLOCKED`, worker log `EGRESS_LOG_UNAVAILABLE ... 404` | evidence not yet joined (409/404 right after the run) or wrong token for the sandbox | the worker retries; check `SANDBOX_EGRESS_TOKEN` is the same token as `CUBE_API_KEY` |
| `VM_CREATE_FAILED ... 429` | your two slots or the shared pool are full | wait for TTL, or `DELETE /sandboxes/<id>` with your token |
| `VM_CREATE_FAILED ... 401` | token wrong or revoked | ask the owner |
| `TEMPLATE_DIGEST_MISMATCH` | your branch changed the harness/contracts/worker and no channel (or an old one) is set | §Your own template |
| a case that calls a mocked outside service fails with connection refused | `MOCK_API_IP` missing or not approved by the gateway | use the address from the onboarding message |

## Acceptance matrix (2026-12-04) — what is proven at which level

Status: PASS ran and succeeded · NOT TESTED never ran · BLOCKED needs an owner. Evidence: `docs/evidence/local-bam-2026-12-04/`.

| # | Gate | Level | Status | Evidence |
|---|---|---|---|---|
| 1 | SDK smoke with a developer token | 1 SDK | PASS | `dev_smoke.py`; acceptance.sh 10/10 |
| 2 | `SANDBOX_MODE=CUBESANDBOX`, configurable endpoints, the product's own adapter against the gateway | 2 local, worker | PASS | E13.1 suite as a developer: 8/8 (`e13-1-as-developer-run2-with-mock.txt`); first run 7/8, T02 exposed the mock-API gap that is now closed |
| 3 | Per-run egress evidence read through the gateway with the developer's token | 2 local, worker | PASS | E13.1 T03/T04 and the multi-instance test |
| 4 | Foreign and hosted evidence is a 404; owner reads it also after deletion | 2 | PASS | multi-instance test; 12 gateway unit tests |
| 5 | Mock API: sandbox reaches it (approved `allow_out`); worker controls it through the gateway, owner-scoped | 2 | PASS | E13.1 T02; `mock-control-through-gateway.txt` (live, two developers) |
| 6 | Hosted-style worker and two differently modified developer workers at the same time: three distinct template builds and harnesses, no cross-reads | 1+2+3 | PASS | `multi-instance-run2.txt` (5/5) |
| 7 | Quotas: per developer 2, shared pool 4, hosted keeps its reserve | 2/3 | PASS | multi-instance test |
| 8 | Cancellation frees the slot; an abandoned VM frees it by TTL; workers keep working | 2 | PASS | multi-instance test |
| 9 | Independent developer templates without changing hosted's runtime | 2/3 | PASS | channels `alice`, `bobx` (distinct hashes); `dev-template.sh` end to end for `devchk`; hosted alias and hash unchanged |
| 10 | Hosted BAM path unchanged after the gateway release | 3 | PASS | acceptance 10/10, canary, hosted-style instance in test 6 |
| 11 | **Complete UI-driven flow from a separate developer laptop**: local BAM UI → project → skill generation → sandbox execution → evidence → result display | 2 local, application | **NOT TESTED** | needs a second machine on the tailnet running the full BAM stack; this host cannot be its own laptop. Procedure below |
| 12 | Developer results stay out of hosted certification records | 2/3 | by construction (separate databases); verification **NOT TESTED** | part of gate 11 |
| 13 | Gateway TLS for the data plane | all | BLOCKED | SDK 0.7.3 limitation; the tailnet encrypts the path |

### Gate 11: the run to do on a laptop

On a laptop on the tailnet, with the setup above done: (1) `curl -s -o /dev/null -w '%{http_code}' http://<gateway>:23000/` must answer 401; (2) start the stack, sign in, create a project, upload the sample sources, run the pipeline to a Sub-Skill's test stage; (3) the stage must end with a result and an evidence list, no `TESTING_BLOCKED`; (4) on the server, `GET /sandboxes` as admin shows the sandbox owned by your principal, and your database holds the run (hosted BAM's does not); (5) repeat with a second developer's laptop at the same time. Record the worker log lines and a screenshot of the result in the PR.
