#!/usr/bin/env bash
# An isolated KVM rehearsal VM for restore + immutable-deploy drills (ADR 0054): create it, push a release into its registry, provision
# deploy-layout secrets and env, run BAM's restore-drill.sh, read the report, destroy it. Nothing here touches the live stack: the VM has
# no route to the host's private addresses (verified on every create), only the internet, DNS and a TLS forward to the backup repository.
#
#   ops/hosted/rehearsal-vm.sh create | push RELEASE_DIR | provision BUNDLE_DIR | drill [--set ID] | status | destroy
#
# Needs: qemu/KVM, cloud-localds, ssh, docker, socat; a Debian 13 genericcloud qcow2 in $REHEARSAL_DIR (checksummed against SHA512SUMS).
# Environment: REHEARSAL_DIR (/srv/data/rehearsal), BACKUP_REPO_HOST (172.20.0.1:8000, the repository server on this host),
# VM_CPUS (4), VM_MEM (8G), DRILL_FORBIDDEN_HOSTS (live endpoints that must stay unreachable from the VM).
set -euo pipefail
D="${REHEARSAL_DIR:-/srv/data/rehearsal}"; PORT=2299
BASE="$D/debian-13-genericcloud-amd64.qcow2"
SSH=(ssh -i "$D/rk" -p "$PORT" -o BatchMode=yes -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ConnectTimeout=8 -o LogLevel=ERROR deploy@127.0.0.1)
vm() { timeout "${VM_TIMEOUT:-120}" "${SSH[@]}" "$@"; }
FORBID="${DRILL_FORBIDDEN_HOSTS:-10.0.2.2:3000 10.0.2.2:8000 172.20.3.1:23000 100.114.192.63:23000}"

create() {
  [ -f "$BASE" ] || { echo "missing $BASE" >&2; exit 1; }
  (cd "$D" && sha512sum --ignore-missing -c SHA512SUMS >/dev/null) || { echo "base image checksum mismatch" >&2; exit 1; }
  rm -f "$D/rehearsal.qcow2" "$D/seed.iso" "$D/rk" "$D/rk.pub"
  ssh-keygen -q -t ed25519 -N '' -f "$D/rk" -C rehearsal
  qemu-img create -q -f qcow2 -b "$BASE" -F qcow2 "$D/rehearsal.qcow2" 80G
  cat > "$D/user-data" <<UD
#cloud-config
users:
  - {name: deploy, sudo: ALL=(ALL) NOPASSWD:ALL, groups: [sudo], shell: /bin/bash, ssh_authorized_keys: ["$(cat "$D/rk.pub")"]}
ssh_pwauth: false
package_update: true
packages: [docker.io, git, python3, curl, openssl, socat, jq]
UD
  printf 'instance-id: rehearsal-%s\nlocal-hostname: rehearsal\n' "$(date +%s)" > "$D/meta-data"
  cloud-localds "$D/seed.iso" "$D/user-data" "$D/meta-data"
  qemu-system-x86_64 -name sbam-rehearsal -machine q35,accel=kvm -cpu host -smp "${VM_CPUS:-4}" -m "${VM_MEM:-8G}" \
    -drive file="$D/rehearsal.qcow2",if=virtio,format=qcow2 -drive file="$D/seed.iso",if=virtio,format=raw,media=cdrom \
    -netdev "user,id=n0,hostfwd=tcp:127.0.0.1:$PORT-:22,guestfwd=tcp:10.0.2.100:8000-cmd:socat - TCP:${BACKUP_REPO_HOST:-172.20.0.1:8000}" \
    -device virtio-net-pci,netdev=n0 -display none -serial "file:$D/console.log" -pidfile "$D/qemu.pid" -daemonize
  for _ in $(seq 1 90); do vm 'cloud-init status --wait >/dev/null 2>&1; docker --version' >/dev/null 2>&1 && break; sleep 10; done
  v="$(docker compose version --short)"   # the host's Compose version: Debian's 2.26 ignores more than 5.x does
  vm "cd /tmp && curl -fsSL -o dc https://github.com/docker/compose/releases/download/v$v/docker-compose-linux-x86_64 && curl -fsSL -o dc.sha https://github.com/docker/compose/releases/download/v$v/docker-compose-linux-x86_64.sha256 && echo \"\$(cut -d' ' -f1 dc.sha)  dc\" | sha256sum -c - && sudo mkdir -p /usr/local/lib/docker/cli-plugins && sudo install -m 0755 dc /usr/local/lib/docker/cli-plugins/docker-compose && sudo usermod -aG docker deploy && docker compose version"
  vm 'sudo docker run -d --name registry --restart=always -p 127.0.0.1:5000:5000 registry:2 >/dev/null'
  # Isolation. Replies to existing connections (the ssh session: its peer looks like 10.0.2.2) and traffic to docker bridges stay open;
  # new connections to private ranges are rejected, except DNS (10.0.2.3) and the repository forward (10.0.2.100).
  vm 'sudo bash -s' <<'FW'
set -e
iptables -I OUTPUT 1 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
iptables -I OUTPUT 2 -o br+ -j ACCEPT; iptables -I OUTPUT 3 -o docker0 -j ACCEPT
iptables -I OUTPUT 4 -d 10.0.2.3 -j ACCEPT; iptables -I OUTPUT 5 -d 10.0.2.100 -j ACCEPT
for n in 10.0.0.0/8 172.16.0.0/12 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16; do iptables -A OUTPUT -d $n -j REJECT; done
iptables -N DOCKER-USER 2>/dev/null || true; iptables -F DOCKER-USER
iptables -A DOCKER-USER -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
iptables -A DOCKER-USER -d 10.0.2.3 -j RETURN; iptables -A DOCKER-USER -d 10.0.2.100 -j RETURN
for n in 10.0.0.0/8 192.168.0.0/16 100.64.0.0/10 169.254.0.0/16; do iptables -A DOCKER-USER -d $n -j REJECT; done
iptables -A DOCKER-USER -j RETURN
FW
  for h in $FORBID; do
    if vm "timeout 3 bash -c 'echo > /dev/tcp/${h%:*}/${h#*:}'" 2>/dev/null; then echo "ISOLATION FAILED: $h reachable" >&2; destroy; exit 1; fi
  done
  echo "rehearsal VM up on ssh port $PORT; isolation verified for: $FORBID"
}

push() { # release dir written by build-release-images.sh (release.env with local image ids and tags rel/<n>:<sha>)
  local rel="$1" sha; sha="$(ls "$rel"/src >/dev/null 2>&1 && basename "$rel" | sed 's/^release-//')"
  ssh -f -N -L 5001:127.0.0.1:5000 -i "$D/rk" -p "$PORT" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR deploy@127.0.0.1; sleep 1
  : > "$D/release-vm.env"
  declare -A var=([api]=SBAM_API_IMAGE [worker]=SBAM_WORKER_IMAGE [worker-lean]=SBAM_WORKER_LEAN_IMAGE [web]=SBAM_WEB_IMAGE [proxy]=SBAM_PROXY_IMAGE
                  [mock-api]=SBAM_MOCK_API_IMAGE [toolchain]=SBAM_TOOLCHAIN_IMAGE [promptfoo]=SBAM_PROMPTFOO_IMAGE [llm-mock]=SBAM_LLM_MOCK_IMAGE)
  for n in "${!var[@]}"; do
    tag="rel/$n:${RELEASE_SHA:?set RELEASE_SHA to the commit tag the images carry}"
    docker tag "$tag" "localhost:5001/$tag" && docker push -q "localhost:5001/$tag" >/dev/null
    echo "${var[$n]}=localhost:5000/rel/$n@$(docker inspect --format '{{index .RepoDigests 0}}' "localhost:5001/$tag" | sed 's/.*@//')" >> "$D/release-vm.env"
  done
  scp -q -i "$D/rk" -P "$PORT" -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR "$D/release-vm.env" deploy@127.0.0.1:~/release.env
  pkill -u "$(id -un)" -f "ssh -f -N -L 5001:127.0.0.1:5000" 2>/dev/null || true
  echo "pushed $(wc -l < "$D/release-vm.env") images by digest"
}

provision() { # bundle dir = the release's source tree (git archive)
  local b="$1"
  tar -C "$b" -cf - . | vm 'mkdir -p ~/bundle && tar -C ~/bundle -xf -'
  sudo cat /etc/sbam/secrets/backup_repo_password | vm 'sudo install -d -m 0700 /etc/sbam/secrets && sudo tee /etc/sbam/secrets/backup_repo_password >/dev/null && sudo chmod 0400 /etc/sbam/secrets/backup_repo_password'
  sudo cat /etc/sbam/secrets/backup_rest_password | vm 'sudo tee /etc/sbam/secrets/backup_rest_password >/dev/null && sudo chmod 0400 /etc/sbam/secrets/backup_rest_password'
  sudo cat /etc/sbam/backup-ca.pem | vm 'sudo tee /etc/sbam/backup-ca.pem >/dev/null'
  vm 'sudo bash -s' <<'PROV'
set -e
B=/home/deploy/bundle; S=/etc/sbam/secrets
getent group sbam-secrets >/dev/null || groupadd --gid 10100 sbam-secrets
gen() { openssl rand -hex 24; }
declare -A V
for n in postgres_password sbam_db_password sbam_app_db_password temporal_db_password keycloak_db_password langfuse_db_password keycloak_admin_password keycloak_admin_client_secret tusd_hook_secret upload_token_key mock_control_token storage_signing_key auth_secret cognee_user_secret bifrost_virtual_key openrouter_api_key; do
  V[$n]=$(gen); printf '%s' "${V[$n]}" > $S/$n
done
printf '*k1:%s' "$(openssl rand -base64 32)" > $S/sbam_secrets_keys      # SECRETS_KEYS format: *<active id>:<base64 key>[,<id>:<base64>]
for f in $S/*; do case "$f" in */backup_*) ;; *) chown root:sbam-secrets "$f"; chmod 0440 "$f" ;; esac; done
cp $B/compose/.env.example /home/deploy/drill.env
sed -i "s#^POSTGRES_PASSWORD=.*#POSTGRES_PASSWORD=${V[postgres_password]}#; s#^SBAM_DB_PASSWORD=.*#SBAM_DB_PASSWORD=${V[sbam_db_password]}#; s#^SBAM_APP_DB_PASSWORD=.*#SBAM_APP_DB_PASSWORD=${V[sbam_app_db_password]}#; s#^TEMPORAL_DB_PASSWORD=.*#TEMPORAL_DB_PASSWORD=${V[temporal_db_password]}#; s#^KEYCLOAK_DB_PASSWORD=.*#KEYCLOAK_DB_PASSWORD=${V[keycloak_db_password]}#; s#^LANGFUSE_DB_PASSWORD=.*#LANGFUSE_DB_PASSWORD=${V[langfuse_db_password]}#; s#^KEYCLOAK_ADMIN_PASSWORD=.*#KEYCLOAK_ADMIN_PASSWORD=${V[keycloak_admin_password]}#; s#^KEYCLOAK_ADMIN_CLIENT_SECRET=.*#KEYCLOAK_ADMIN_CLIENT_SECRET=${V[keycloak_admin_client_secret]}#; s#^SEED_USER_PASSWORD=.*#SEED_USER_PASSWORD=$(gen)#; s#^SBAM_PORTAL_HOST=.*#SBAM_PORTAL_HOST=portal.rehearsal.test#; s#^SBAM_AUTH_HOST=.*#SBAM_AUTH_HOST=auth.rehearsal.test#; s#^SBAM_TLS=.*#SBAM_TLS=internal#; s#^SBAM_ACME_EMAIL=.*#SBAM_ACME_EMAIL=ops@rehearsal.test#" /home/deploy/drill.env
grep -q '^MOCK_CONTROL_TOKEN=' /home/deploy/drill.env && sed -i "s#^MOCK_CONTROL_TOKEN=.*#MOCK_CONTROL_TOKEN=${V[mock_control_token]}#" /home/deploy/drill.env || echo "MOCK_CONTROL_TOKEN=${V[mock_control_token]}" >> /home/deploy/drill.env
echo "127.0.0.1 portal.rehearsal.test auth.rehearsal.test" >> /etc/hosts
python3 $B/compose/keycloak/render_realm.py --origin https://portal.rehearsal.test --out /etc/sbam/realm-bullm.json >/dev/null 2>&1
echo "SBAM_REALM_FILE=/etc/sbam/realm-bullm.json" >> /home/deploy/drill.env
chown deploy /home/deploy/drill.env; install -d -m 0755 -o deploy -g deploy /opt/sbam /opt/sbam/releases /var/lib/sbam-drill
cp /home/deploy/drill.env /etc/sbam/dev.env; chgrp deploy /etc/sbam/dev.env; chmod 0640 /etc/sbam/dev.env
PROV

  # A known internal CA for the edge proxy, seeded into its data volume before the drill creates the stack, so the smoke test verifies
  # the certificate chain; Caddy needs the root to outlive its default 7-day intermediate (a random per-volume CA would force curl -k, which proves nothing).
  vm 'bash -s' <<'CA'
set -e
d=$HOME/rehearsal-ca; mkdir -p $d; cd $d
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 30 -subj "/CN=rehearsal root" -keyout root.key -out root.crt \
  -addext basicConstraints=critical,CA:TRUE -addext keyUsage=critical,keyCertSign,cRLSign 2>/dev/null
openssl req -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -subj "/CN=rehearsal intermediate" -keyout intermediate.key -out i.csr 2>/dev/null
printf 'basicConstraints=critical,CA:TRUE,pathlen:0\nkeyUsage=critical,keyCertSign,cRLSign\n' > ext.cnf
openssl x509 -req -in i.csr -CA root.crt -CAkey root.key -CAcreateserial -days 14 -extfile ext.cnf -out intermediate.crt 2>/dev/null
sudo docker volume create sbam_caddy_data >/dev/null
sudo docker run --rm -v sbam_caddy_data:/data -v $d:/ca:ro busybox:1.37.0 sh -c 'mkdir -p /data/caddy/pki/authorities/local && cp /ca/root.crt /ca/root.key /ca/intermediate.crt /ca/intermediate.key /data/caddy/pki/authorities/local/ && chown -R 0:0 /data'
CA
  vm 'cd ~/bundle && sudo SBAM_SECRETS_OWNER_UID=0 bash scripts/check-secrets.sh --env dev 2>&1 | grep -v "^WARN" | tail -4' || true
}

drill() {
  local set_args="${*:-}"
  vm "cat > ~/rundrill.sh <<'EOS'
cd ~/bundle
env DRILL_FORBIDDEN_HOSTS=\"$FORBID\" SMOKE_URLS=${SMOKE_URLS:-https://portal.rehearsal.test/api/health} SMOKE_CACERT=/home/deploy/rehearsal-ca/root.crt BACKUP_HOST=10.0.2.100:8000 BACKUP_USER=sbam-dev BACKUP_CACERT=/etc/sbam/backup-ca.pem SBAM_SECRETS_DIR=/etc/sbam/secrets ${DRILL_ENV_EXTRA:-} sudo -E bash scripts/restore-drill.sh --env-file ~/drill.env --release ~/release.env --bundle ~/bundle $set_args > ~/drill.log 2>&1
echo \$? > ~/drill.rc
EOS
rm -f ~/drill.rc"
  timeout 15 "${SSH[@]}" -f -n 'setsid bash ~/rundrill.sh >/dev/null 2>&1 < /dev/null &' || true
  echo "drill started; poll with: $0 status"
}

status() { vm 'if [ -f ~/drill.rc ]; then echo "drill exit code: $(cat ~/drill.rc)"; sudo cat /var/lib/sbam-drill/drill-*.json 2>/dev/null | tail -c 1500; else echo "drill running or not started"; tail -2 ~/drill.log 2>/dev/null | cut -c1-160; fi'; }

destroy() {
  if [ -f "$D/qemu.pid" ] && ps -p "$(cat "$D/qemu.pid")" -o args= 2>/dev/null | grep -q "name sbam-rehearsal"; then kill "$(cat "$D/qemu.pid")"; sleep 3; fi
  rm -f "$D/rehearsal.qcow2" "$D/seed.iso" "$D/user-data" "$D/meta-data" "$D/rk" "$D/rk.pub" "$D/console.log" "$D/qemu.pid" "$D/release-vm.env"
  echo "rehearsal VM and its keys removed (the base image stays)"
}

case "${1:-}" in create) create ;; push) push "${2:?release dir}" ;; provision) provision "${2:?bundle dir}" ;; drill) shift; drill "$@" ;; status) status ;; destroy) destroy ;;
  *) sed -n '2,13p' "$0"; exit 2 ;; esac
