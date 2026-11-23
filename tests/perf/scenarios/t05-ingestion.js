// E15.4-T05 (#138): ingestion of 20 × 15 MB files, uploaded concurrently through the real path.
// Expected: every upload accepted and every document PARSED (PLAN §28, #138 T05 "All PARSED").
//
// The path is the portal's (client/src/app/(fde)/projects/[projectId]/documents/upload-session.ts):
//   1. announce:  POST /projects/{p}/uploads {files:[{name,size,mime}]}  server/api/sbam_api/ingest/router.py:78
//                 -> UploadToken {token, tus_endpoint, accepted, rejected}  server/contracts/sbam_contracts/documents.py:124
//   2. tus create: POST {tus_endpoint}, Upload-Length + Upload-Metadata (filename, name, filetype, type,
//                 token, project_id; the pre-create hook reads `filename`, `token`, `project_id`:
//                 server/api/sbam_api/ingest/service.py:233,251,260). No Authorization header: tusd
//                 must never see the Keycloak token (upload-session.ts:218-220).
//   3. tus PATCH: the whole 15 MB body at offset 0.
//   4. poll GET /projects/{p}/documents (ingest/router.py:103) until all 20 are PARSED, then
//      start processing as the workbench does, POST /projects/{p}/pipeline/start with an
//      Idempotency-Key (pipeline/router.py:38; uploads alone build no knowledge), and poll
//      GET /projects/{p}/knowledge (knowledge/router.py:97) until the newest version is READY.
//
// PROJECT_ID must be a FRESH synthetic project: no documents (the server allows 20 active files per
// project, MAX_ACTIVE_FILES, upload-session.ts:19), no knowledge version and no workflow, so the
// knowledge build is this run's. `seed/perf_seed.py --stage project` makes one; setup() aborts
// otherwise.
//
// KNOWLEDGE=1 opts in to step 4's knowledge build. Without it T05 ends once every document is
// PARSED: a real knowledge build of 300 MB of text runs Cognee on a paid model (the 2026-11-23
// laptop re-run had to be cancelled to cap the spend), so run it only on the LLM mock stack or on the
// perf VM with LLM budgets set.
//
// The run id that names the files comes from setup(), once: module code runs per VU, so a
// Date.now() there gave every VU its own names and the settle VU looked for files nobody uploaded.
// TUS_URL overrides the tus endpoint the API hands out (the API's TUSD_PUBLIC_URL may be a browser URL).
// Each file has unique content: identical files are linked, not stored twice (DUPLICATE).
//
// NOT encoded: "SOW ≤ 5 min after knowledge READY". The 2026-11-18 update says the SOW timing
// predates the workflow pivot; the run records `knowledge_ready_s` for the capacity notes only.
import http from "k6/http";
import { check, sleep } from "k6";
import encoding from "k6/encoding";
import exec from "k6/execution";
import { Rate, Trend } from "k6/metrics";

import crypto from "k6/crypto";

import { API, PROJECT_ID, apiGet, guard, serverErrors, token } from "../lib/config.js";
import { TARGETS, commonThresholds } from "../lib/targets.js";

guard(["PROJECT_ID"]);

/** Step 4 (pipeline/start + knowledge READY) only with -e KNOWLEDGE=1: it spends real LLM money. */
export const KNOWLEDGE = __ENV.KNOWLEDGE === "1";
const FILES = Number(__ENV.FILES || TARGETS.ingestFiles);
const BYTES = Number(__ENV.FILE_BYTES || TARGETS.ingestFileBytes);
const uploaded = new Rate("ingest_upload_ok");
const parsed = new Rate("ingest_documents_parsed");
const parsedAfter = new Trend("ingest_all_parsed_s");
const readyAfter = new Trend("knowledge_ready_s");

export const options = {
  scenarios: {
    upload: { executor: "per-vu-iterations", vus: FILES, iterations: 1, maxDuration: "20m" },
    settle: {
      executor: "per-vu-iterations",
      vus: 1,
      iterations: 1,
      startTime: __ENV.SETTLE_START || "30s",
      maxDuration: `${TARGETS.ingestSettleSeconds + 120}s`,
    },
  },
  thresholds: Object.assign(commonThresholds(), {
    ingest_upload_ok: ["rate==1"],
    ingest_documents_parsed: ["rate==1"],
  }),
};

/** File i of this run. `run` comes from setup(), the same for every VU. */
export const nameOf = (run, i) => `perf-${run}-${String(i).padStart(2, "0")}.txt`;

/** Called once, in setup(): k6 hands setup's result to every VU. */
export function runId() {
  return __ENV.RUN_ID || `${Date.now()}`;
}

export function setup() {
  const fresh = [
    ["/documents", "/projects/{project_id}/documents", (b) => b.items.length === 0, "has documents (20-file limit)"],
    ["/knowledge", "/projects/{project_id}/knowledge", (b) => b.versions.length === 0, "already has knowledge"],
    ["/workflows", "/projects/{project_id}/workflows", (b) => b.items.length === 0, "already has a workflow"],
  ];
  for (const [path, route, ok, why] of fresh) {
    const res = apiGet(`/projects/${PROJECT_ID}${path}`, route);
    if (res.status !== 200) exec.test.abort(`${route} answered ${res.status}`);
    if (!ok(res.json())) exec.test.abort(`PROJECT_ID ${why}: use a fresh one (perf_seed.py --stage project)`);
  }
  return { started: Date.now(), run: runId() };
}

/** Synthetic text, unique per file (first line), padded to exactly BYTES. */
function body(run, i) {
  const head = `synthetic perf file ${i} run ${run} ${Math.random()}\n`;
  const line = "Synthetic SBAM performance-test content. No customer data. ".repeat(16) + "\n";
  const reps = Math.ceil((BYTES - head.length) / line.length);
  return (head + line.repeat(reps)).slice(0, BYTES);
}

function upload(run, i) {
  const name = nameOf(run, i);
  const announce = http.post(
    `${API}/projects/${PROJECT_ID}/uploads`,
    JSON.stringify({ files: [{ name, size: BYTES, mime: "text/plain" }] }),
    {
      headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
      tags: { name: "POST /projects/{project_id}/uploads" },
    },
  );
  if (announce.status >= 500) serverErrors.add(1);
  if (!check(announce, { "announce 201": (r) => r.status === 201 })) return false;
  const t = announce.json();
  if (!check(t, { "file accepted": (x) => x.accepted.length === 1 })) return false;

  const b64 = (s) => encoding.b64encode(s);
  const meta = { filename: name, name, filetype: "text/plain", type: "text/plain", token: t.token, project_id: PROJECT_ID };
  const tus = __ENV.TUS_URL || t.tus_endpoint;
  const create = http.post(tus, null, {
    headers: {
      "Tus-Resumable": "1.0.0",
      "Upload-Length": String(BYTES),
      "Upload-Metadata": Object.entries(meta).map(([k, v]) => `${k} ${b64(v)}`).join(","),
    },
    tags: { name: "tus create" },
  });
  if (!check(create, { "tus create 201": (r) => r.status === 201 })) return false;
  const loc = create.headers.Location || create.headers.location;
  const url = /^https?:/.test(loc) ? loc : /^https?:\/\/[^/]+/.exec(tus)[0] + loc; // k6 has no global URL
  const patch = http.patch(url, body(run, i), {
    headers: { "Tus-Resumable": "1.0.0", "Upload-Offset": "0", "Content-Type": "application/offset+octet-stream" },
    tags: { name: "tus patch" },
    timeout: "300s",
  });
  return check(patch, { "tus patch 204": (r) => r.status === 204 });
}

function startProcessing() {
  const res = http.post(`${API}/projects/${PROJECT_ID}/pipeline/start`, "{}", {
    headers: {
      Authorization: `Bearer ${token()}`,
      "Content-Type": "application/json",
      "Idempotency-Key": crypto.hexEncode(crypto.randomBytes(16)),
    },
    tags: { name: "POST /projects/{project_id}/pipeline/start" },
  });
  if (res.status >= 500) serverErrors.add(1);
  return check(res, { "pipeline/start 202": (r) => r.status === 202 });
}

export function settle(started, run) {
  const deadline = Date.now() + TARGETS.ingestSettleSeconds * 1000;
  const mine = new Set(Array.from({ length: FILES }, (_, i) => nameOf(run, i)));
  let docs = [];
  while (Date.now() < deadline) {
    const res = apiGet(`/projects/${PROJECT_ID}/documents`, "/projects/{project_id}/documents");
    docs = res.status === 200 ? res.json().items.filter((d) => mine.has(d.title)) : [];
    const done = docs.filter((d) => ["PARSED", "PARSE_FAILED", "REJECTED", "SCAN_FAILED"].includes(d.state));
    if (docs.length === FILES && done.length === FILES) break;
    sleep(5);
  }
  for (const name of mine) parsed.add(docs.some((d) => d.title === name && d.state === "PARSED"));
  parsedAfter.add((Date.now() - started) / 1000);
  if (!KNOWLEDGE) {
    return console.log("T05: documents settled; knowledge build skipped (set -e KNOWLEDGE=1 to run it)");
  }
  if (!startProcessing()) return console.error("pipeline/start refused: no knowledge build");

  while (Date.now() < deadline) {
    const res = apiGet(`/projects/${PROJECT_ID}/knowledge`, "/projects/{project_id}/knowledge");
    const newest = res.status === 200 ? res.json().versions[0] : null;
    if (newest && newest.status === "READY") return readyAfter.add((Date.now() - started) / 1000);
    if (newest && newest.status === "FAILED") return console.error(`knowledge version FAILED: ${newest.error_reason}`);
    sleep(10);
  }
  console.error("knowledge never READY before the deadline");
}

export default function (data) {
  if (exec.scenario.name === "upload") uploaded.add(upload(data.run, exec.vu.idInTest - 1));
  else settle(data.started, data.run);
}
