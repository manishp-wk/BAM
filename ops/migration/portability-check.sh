#!/usr/bin/env bash
# Portability gate: no host-specific literal may live in the infrastructure SOURCE; every address, name and path comes from configuration
# (/etc/digibull/cubesandbox.env, /etc/sbam/*.env, unit Environment=). Exit 1 and print the offending lines when one does.
#
#   ops/migration/portability-check.sh [--list]     (--list prints the allowed configuration surface instead)
#
# Literals checked: this host's tailnet and bridge addresses, its tailnet name, its user home, and its data root.
# A literal that is only the default of an overridable variable (${VAR:-x}, os.environ.get) is configuration and allowed.
# Documentation and ADRs may name them as examples; programs, units and scripts may not (they would be a source change on relocation).
set -u
cd "$(dirname "$0")/../.."
PATTERN='100\.114\.192\.63|172\.20\.3\.1|tail5c092b|digibullserver1|/home/admin|/srv/data/cubesandbox|/srv/sbam-backup|/srv/sbam-secure'
SCOPE=(ops scripts/cubesandbox-host.sh scripts/sandbox-template.sh scripts/backup-prune.sh compose/sandbox-host)
if [ "${1:-}" = --list ]; then
  echo "Per-host configuration surface (change these, not the source):"
  grep -hoE '^[A-Z][A-Z0-9_]+=' ops/cubesandbox/cubesandbox.env.example | tr -d = | sort -u | sed 's/^/  cubesandbox.env  /'
  grep -rhoE 'Environment=[A-Z_]+|EnvironmentFile=[^ ]+' ops --include=*.service | sort -u | sed 's/^/  unit            /'
  exit 0
fi
hits="$(grep -rnE "$PATTERN" "${SCOPE[@]}" --include='*' 2>/dev/null | grep -v 'cubesandbox.env.example' | grep -vE '^\S+:[0-9]+:\s*#' | grep -vE ':-|:=|environ\.get|DEFAULT_PATH|^ops/migration/portability-check' || true)"
if [ -n "$hits" ]; then echo "PORTABILITY FAIL: host-specific literals in source:"; echo "$hits"; exit 1; fi
echo "PORTABILITY OK: no host-specific literal in ${SCOPE[*]} (outside the env example and comments)"
