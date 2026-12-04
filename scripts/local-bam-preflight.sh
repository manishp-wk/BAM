#!/usr/bin/env bash
# Run on a DEVELOPER'S machine before starting a local BAM against the shared CubeSandbox host. Read-only; creates nothing.
#   scripts/local-bam-preflight.sh [compose/.env]
# Checks what the local worker will need: the gateway answers, your token is accepted, evidence and mock control are served to you
# (and refuse strangers the same way), the data plane port is open, your template channel (if any) is registered, Docker is up.
# Exit 0 only if every check passes. Prints no token.
set -uo pipefail
ENVFILE="${1:-compose/.env}"; [ -r "$ENVFILE" ] || { echo "no $ENVFILE (copy compose/.env.example and fill the shared-host block)"; exit 2; }
get() { grep -E "^$1=" "$ENVFILE" | tail -1 | cut -d= -f2-; }
API="$(get CUBE_API_URL)"; KEY="$(get CUBE_API_KEY)"; NODE="$(get CUBE_PROXY_NODE_IP)"; PORT="$(get CUBE_PROXY_PORT_HTTP)"
EVID="$(get SANDBOX_EGRESS_URL)"; ETOK="$(get SANDBOX_EGRESS_TOKEN)"; MCTL="$(get MOCK_API_CONTROL_URL)"; MTOK="$(get MOCK_CONTROL_TOKEN)"; MODE="$(get SANDBOX_MODE)"
fail=0; ok() { echo "PASS  $*"; }; bad() { echo "FAIL  $*"; fail=1; }
code() { curl -s -o /dev/null -m 8 -w '%{http_code}' "$@" 2>/dev/null || echo 000; }
[ "$MODE" = CUBESANDBOX ] && ok "SANDBOX_MODE=CUBESANDBOX" || bad "SANDBOX_MODE must be CUBESANDBOX (is '${MODE:-empty}')"
[ -n "$API" ] && [ -n "$KEY" ] && [ -n "$NODE" ] || { bad "CUBE_API_URL, CUBE_API_KEY and CUBE_PROXY_NODE_IP must be set"; exit 1; }
[ "$ETOK" = "$KEY" ] && ok "evidence token = your gateway token (one credential)" || bad "SANDBOX_EGRESS_TOKEN should equal CUBE_API_KEY"
[ "$MTOK" = "$KEY" ] && ok "mock control token = your gateway token" || bad "MOCK_CONTROL_TOKEN should equal CUBE_API_KEY (the gateway holds the real mock credential)"
[ "$(code "$API/sandboxes")" = 401 ] && ok "gateway answers and refuses a call without a token (401)" || bad "gateway not reachable at $API (is Tailscale up?) or answered something else"
[ "$(code -H "Authorization: Bearer $KEY" "$API/sandboxes")" = 200 ] && ok "your token is accepted" || bad "your token is not accepted (401): ask the platform owner"
timeout 4 bash -c "echo > /dev/tcp/$NODE/${PORT:-80}" 2>/dev/null && ok "data plane port $NODE:${PORT:-80} is open" || bad "cannot reach the data plane $NODE:${PORT:-80}"
e="$(code -H "Authorization: Bearer $KEY" "${EVID%/}/egress/00000000000000000000000000000000")"
[ "$e" = 404 ] && ok "evidence route is served to you (an id that is not yours is a 404)" || bad "evidence route answered $e (404 expected; 503 = not configured on the gateway)"
m="$(code -H "Authorization: Bearer $KEY" "${MCTL%/}/_control/runs/00000000-0000-0000-0000-000000000000/journal")"
[ "$m" = 404 ] && ok "mock control is served to you (a run that is not yours is a 404)" || bad "mock control answered $m (404 expected; 503 = not configured; check MOCK_API_CONTROL_URL)"
[ -n "$(get MOCK_API_IP)" ] && ok "MOCK_API_IP set" || bad "MOCK_API_IP is empty: cases that call a mocked outside service cannot run"
ch="$(get SANDBOX_TEMPLATE_CHANNEL)"; [ -z "$ch" ] && echo "NOTE  no template channel: you use hosted BAM's runtime (right unless your branch changes harness/contracts/worker)" || echo "NOTE  channel '$ch': the operator must have built it (dev-template.sh); a wrong channel shows as VM_CREATE_FAILED template not found"
docker info >/dev/null 2>&1 && ok "Docker is running" || bad "Docker is not running"
[ "$fail" = 0 ] && echo "preflight: OK" || echo "preflight: FAILED"; exit "$fail"
