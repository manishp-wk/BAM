#!/usr/bin/env bash
# OPERATOR: build (or rebuild) a developer's independent sandbox template channel from a git ref of their BAM branch, without touching
# hosted BAM's template, alias or runtime.
#
#   ops/cubesandbox/dev-template.sh <channel> <git-url-or-path> <ref> [--image skill-runtime:local]
#   ops/cubesandbox/dev-template.sh --list
#
# A channel is 1-12 lowercase letters/digits (the developer sets SANDBOX_TEMPLATE_CHANNEL=<channel> in their compose/.env). The alias
# becomes sbam-rt-<channel>-<hex>; the template records the build hash of THEIR branch's harness, contracts and worker code, so their
# worker (whose own TEMPLATE_BUILD_HASH matches) accepts it and hosted BAM's worker refuses it. Run as the service user (the one that
# owns the guest's ssh key), after the developer pushed the branch somewhere the operator can read. The checkout is temporary and removed.
# The developer must have run `python scripts/sandbox_template_hash.py update` on that ref (this script refuses a ref whose recorded hash
# does not match its files: such a worker would be refused by its own template).
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; REPO="$(cd "$HERE/../.." && pwd)"
STATE="${CUBE_STATE_DIR:-/srv/data/cubesandbox/state}"
die() { echo "dev-template: $*" >&2; exit 1; }
if [ "${1:-}" = --list ]; then for f in "$STATE"/template.*.env; do [ -e "$f" ] && echo "$(basename "$f" .env | sed 's/^template\.//')  $(grep -E '^(ALIAS|BUILD_HASH)=' "$f" | tr '\n' ' ' | cut -c1-150)"; done; exit 0; fi
channel="${1:-}"; src="${2:-}"; ref="${3:-}"; shift 3 || die "usage: dev-template.sh <channel> <git-url-or-path> <ref> [--image REF]"
image="skill-runtime:local"; [ "${1:-}" = --image ] && image="${2:?--image needs a reference}"
[[ "$channel" =~ ^[a-z0-9]{1,12}$ ]] || die "channel must be 1-12 lowercase letters or digits"
[ "$channel" != default ] || die "'default' is hosted BAM's own alias"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
git clone -q --no-checkout "$src" "$tmp/src" && git -C "$tmp/src" checkout -q --detach "$ref" || die "cannot check out $ref from $src"
root="$tmp/src"
recorded="$(python3 -I - "$root" <<'PY'
import re, sys
print(re.search(r'"(sha256:[0-9a-f]{64})"', open(sys.argv[1] + "/server/workers/sbam_workers/sandbox/template_build.py").read()).group(1))
PY
)"
actual="$(python3 -I "$root/scripts/sandbox_template_hash.py" hash)"
[ "$recorded" = "$actual" ] || die "the ref's TEMPLATE_BUILD_HASH ($recorded) does not match its files ($actual): the developer must run 'python scripts/sandbox_template_hash.py update' and commit"
conf="${CUBESANDBOX_ENV:-/etc/digibull/cubesandbox.env}"
sed "s#^CUBE_BAM_ROOT=.*#CUBE_BAM_ROOT=$root#" "$conf" > "$tmp/env"   # the env file would otherwise point the build at the hosted release
CUBESANDBOX_ENV="$tmp/env" bash "$REPO/scripts/cubesandbox-host.sh" template --channel "$channel" --image "$image" --force
echo "channel $channel: $(grep -E '^(ALIAS|BUILD_HASH)=' "$STATE/template.$channel.env" | tr '\n' ' ')"
echo "tell the developer: SANDBOX_TEMPLATE_CHANNEL=$channel (their worker's own TEMPLATE_BUILD_HASH is $actual)"
