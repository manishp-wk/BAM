#!/usr/bin/env bash
# E13.1 T05 from an INDEPENDENT machine: the upstream CubeSandbox services must not be reachable from outside the gateway's policy.
# Run it on a laptop that is on the tailnet (not on the server itself):
#
#   ./t05_probe.sh digibullserver1.tail5c092b.ts.net          # or the host's tailnet address
#
# Expected: the gateway ports answer (23000/23080 plain, 23443 TLS) and everything upstream is refused or filtered. It prints only
# reachable/unreachable per port; exit 0 only if no upstream port is reachable and the gateway answers an unauthenticated call with 401.
set -u
host="${1:?usage: t05_probe.sh <host name or tailnet address>}"
open_port() { timeout 4 bash -c "echo > /dev/tcp/$host/$1" 2>/dev/null; }
bad=0
for p in 13000:CubeAPI 28080:CubeProxy 12088:web-UI 11443:TLS-proxy 10022:guest-ssh 3000:CubeAPI-in-guest 8089:CubeMaster; do
  port="${p%%:*}"
  if open_port "$port"; then echo "FAIL  upstream ${p#*:} :$port is reachable"; bad=1; else echo "PASS  :$port (${p#*:}) not reachable"; fi
done
for p in 23000 23080 23443; do open_port "$p" && echo "OK    gateway :$p answers" || { echo "FAIL  gateway :$p is not reachable"; bad=1; }; done
code="$(curl -s -m 8 -o /dev/null -w '%{http_code}' "http://$host:23000/sandboxes" || true)"
[ "$code" = 401 ] && echo "PASS  unauthenticated API call -> 401" || { echo "FAIL  unauthenticated API call -> $code"; bad=1; }
echo "evidence service (:23090) and OpenBao (:8200) must not be on the tailnet at all:"
for p in 23090 8200; do if open_port "$p"; then echo "FAIL  :$p is reachable"; bad=1; else echo "PASS  :$p not reachable"; fi; done
[ "$bad" = 0 ] && echo "T05: PASS" || echo "T05: FAIL"; exit "$bad"
