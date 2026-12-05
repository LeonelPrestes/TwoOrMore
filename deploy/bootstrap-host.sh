#!/usr/bin/env bash
set -euo pipefail
environment=${1:-}
domain=${2:-}
[[ "$environment" == staging || "$environment" == production ]] || { echo 'Use bootstrap-host.sh staging|production dominio'; exit 2; }
[[ "$domain" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]+[a-zA-Z0-9]$ && "$domain" != *example.com ]] || { echo 'Informe o domínio real do ambiente.'; exit 2; }
[[ $(id -u) == 0 ]] || { echo 'Execute como administrador no servidor Ubuntu.'; exit 2; }
[[ $(uname -m) == x86_64 ]] || { echo 'As imagens validadas deste release exigem servidor Linux amd64.'; exit 2; }
source /etc/os-release
[[ "$ID" == ubuntu && ( "$VERSION_ID" == 24.04 || "$VERSION_ID" == 22.04 ) ]] || { echo 'Bootstrap suportado em Ubuntu 22.04/24.04.'; exit 2; }
source_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
for file in compose.yaml Caddyfile deploy-component.sh .env.example images.env.example scripts/prepare-environment.mjs scripts/backup.mjs; do
  [[ -f "$source_dir/$file" ]] || { echo 'Use o pacote gerado por scripts/deployment-bundle.mjs.'; exit 2; }
done
apt-get update -qq
apt-get install -y -qq ca-certificates curl gnupg xz-utils
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu %s stable\n' "$(dpkg --print-architecture)" "$VERSION_CODENAME" > /etc/apt/sources.list.d/docker.list
  apt-get update -qq
  apt-get install -y -qq docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
if ! command -v node >/dev/null || [[ $(node -p 'Number(process.versions.node.split(".")[0])') -lt 22 ]]; then
  case $(uname -m) in x86_64) arch=x64;; aarch64) arch=arm64;; *) echo 'Arquitetura Node não suportada.'; exit 2;; esac
  tmp_dir=$(mktemp -d /tmp/twoormore-node.XXXXXX)
  trap '[[ "$tmp_dir" == /tmp/twoormore-node.* ]] && rm -rf -- "$tmp_dir"' EXIT
  curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt -o "$tmp_dir/SHASUMS256.txt"
  archive=$(awk -v architecture="$arch" '$2 ~ "^node-v22[.].*-linux-" architecture "[.]tar[.]xz$" { print $2; exit }' "$tmp_dir/SHASUMS256.txt")
  [[ "$archive" =~ ^node-v22\.[0-9]+\.[0-9]+-linux-(x64|arm64)\.tar\.xz$ ]] || { echo 'Distribuição Node inválida.'; exit 2; }
  curl -fsSL "https://nodejs.org/dist/latest-v22.x/$archive" -o "$tmp_dir/$archive"
  (cd "$tmp_dir" && grep "  $archive$" SHASUMS256.txt | sha256sum --check --status)
  install -d /opt/twoormore-node
  tar -xJf "$tmp_dir/$archive" -C /opt/twoormore-node --strip-components=1
  for binary in node npm npx; do ln -sf "/opt/twoormore-node/bin/$binary" "/usr/local/bin/$binary"; done
fi
id twoormore >/dev/null 2>&1 || useradd --create-home --shell /bin/bash twoormore
usermod -aG docker twoormore
destination="/opt/twoormore/$environment"
install -d -m 0750 -o twoormore -g twoormore "$destination"
for file in compose.yaml Caddyfile deploy-component.sh .env.example images.env.example; do
  install -m 0640 -o twoormore -g twoormore "$source_dir/$file" "$destination/$file"
done
for directory in postgres monitoring scripts; do
  cp -R "$source_dir/$directory" "$destination/"
done
chmod +x "$destination/deploy-component.sh"
if [[ ! -f "$destination/.env" ]]; then
  node "$destination/scripts/prepare-environment.mjs" "$environment" --directory "$destination" --domain "$domain"
fi
if [[ ! -f "$destination/backup.key" ]]; then
  node -e 'require("node:fs").writeFileSync(process.argv[1],require("node:crypto").randomBytes(32).toString("hex"),{mode:0o600,flag:"wx"})' "$destination/backup.key"
fi
chown -R twoormore:twoormore "$destination"
chmod 0600 "$destination/.env" "$destination/images.env" "$destination/backup.key"
cat > /etc/systemd/system/twoormore-backup@.service <<'UNIT'
[Unit]
Description=TwoOrMore encrypted backup %i
After=docker.service
Requires=docker.service
[Service]
Type=oneshot
User=twoormore
Group=twoormore
Environment=DEPLOY_DIRECTORY=/opt/twoormore/%i
Environment=DEPLOY_ENV_DIR=/opt/twoormore/%i
ExecStart=/usr/local/bin/node /opt/twoormore/%i/scripts/backup.mjs %i create
NoNewPrivileges=true
UMask=0077
UNIT
cat > /etc/systemd/system/twoormore-backup@.timer <<'UNIT'
[Unit]
Description=Daily TwoOrMore encrypted backup %i
[Timer]
OnCalendar=*-*-* 03:15:00 UTC
RandomizedDelaySec=15m
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
echo "Host preparado em $destination. Configure imagens publicadas e o acesso SSH do usuário twoormore."
echo "Após iniciar o ambiente, ative: systemctl enable --now twoormore-backup@$environment.timer"
