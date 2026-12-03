#!/usr/bin/env bash
# Builds the release images of one commit with the SAME Dockerfiles, targets and build args that compose.yaml and CI use, from a
# clean `git archive` (never the working tree), and writes release.env in the format scripts/deploy.sh expects. This is a stand-in for
# the CI image build when there is no registry pipeline yet (a rehearsal, a first deployment); a protected CI/CD pipeline replaces it and
# produces the same release.env, which is why nothing here knows about the application's schema or services beyond their Dockerfiles.
#
#   ops/hosted/build-release-images.sh [--commit HEAD] [--registry host:port] [--out DIR]
#
# Without --registry the images are tagged rel/<name>:<commit12> locally and release.env holds image IDs (not accepted by deploy.sh: it
# wants @sha256 registry digests). With --registry each image is pushed there and release.env records the pushed digests.
set -euo pipefail
commit=HEAD; registry=""; out=""
while (($#)); do case "$1" in --commit) commit="$2"; shift 2 ;; --registry) registry="$2"; shift 2 ;; --out) out="$2"; shift 2 ;; *) echo "unknown $1" >&2; exit 1 ;; esac; done
sha="$(git rev-parse --short=12 "$commit")"; out="${out:-/srv/data/rehearsal/release-$sha}"
src="$out/src"; rm -rf "$src"; mkdir -p "$src"; git archive "$commit" | tar -x -C "$src"
cd "$src"
declare -A build=(
  [api]="-f compose/docker/server.Dockerfile --target prod --build-arg PACKAGE=sbam-api --build-arg ROLE=api"
  [worker]="-f compose/docker/server.Dockerfile --target prod --build-arg PACKAGE=sbam-workers --build-arg ROLE=worker --build-arg EXTRAS=knowledge"
  [worker-lean]="-f compose/docker/server.Dockerfile --target prod --build-arg PACKAGE=sbam-workers --build-arg ROLE=worker --build-arg EXTRAS="
  [web]="-f compose/docker/web.Dockerfile --target prod"
  [proxy]="-f compose/docker/proxy.Dockerfile"
  [mock-api]="-f compose/docker/mock-api.Dockerfile"
  [toolchain]="-f compose/docker/toolchain.Dockerfile"
  [promptfoo]="-f compose/docker/promptfoo.Dockerfile"
  [llm-mock]="-f compose/docker/llm-mock.Dockerfile"
)
declare -A var=([api]=SBAM_API_IMAGE [worker]=SBAM_WORKER_IMAGE [worker-lean]=SBAM_WORKER_LEAN_IMAGE [web]=SBAM_WEB_IMAGE [proxy]=SBAM_PROXY_IMAGE
                [mock-api]=SBAM_MOCK_API_IMAGE [toolchain]=SBAM_TOOLCHAIN_IMAGE [promptfoo]=SBAM_PROMPTFOO_IMAGE [llm-mock]=SBAM_LLM_MOCK_IMAGE)
: > "$out/release.env"
for n in api worker worker-lean web proxy mock-api toolchain promptfoo llm-mock; do
  tag="${registry:+$registry/}rel/$n:$sha"
  echo "== building $n"
  # shellcheck disable=SC2086
  docker build -q ${build[$n]} -t "$tag" . >/dev/null
  if [ -n "$registry" ]; then
    docker push -q "$tag" >/dev/null
    digest="$(docker inspect --format '{{index .RepoDigests 0}}' "$tag")"
    echo "${var[$n]}=$digest" >> "$out/release.env"
  else
    echo "${var[$n]}=$(docker image inspect --format '{{.Id}}' "$tag")" >> "$out/release.env"
  fi
done
echo "release $sha: $out/release.env"
