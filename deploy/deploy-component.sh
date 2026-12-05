#!/usr/bin/env bash
set -euo pipefail
umask 077

# Run from /opt/twoormore/{staging,production}; pass a GHCR token on stdin.
component="${1:-}"
image="${2:-}"
migration_image="${3:-}"
registry_user="${GHCR_USER:-}"
owner="${EXPECTED_IMAGE_OWNER:-leonelprestes}"
[[ "$owner" =~ ^[a-z0-9][a-z0-9-]{0,38}$ ]] || { echo 'Invalid image owner.' >&2; exit 1; }
[[ "$registry_user" =~ ^[A-Za-z0-9][A-Za-z0-9-]*(\[bot\])?$ ]] || { echo 'Set a valid GHCR_USER.' >&2; exit 1; }
[[ "$component" = api || "$component" = web ]] || { echo 'Component must be api or web.' >&2; exit 1; }

tag_pattern='[a-f0-9]{40}'
digest_pattern='sha256:[a-f0-9]{64}'
image_suffix="(:$tag_pattern|@$digest_pattern)"
if [ "$component" = api ]; then
  [[ "$image" =~ ^ghcr\.io/$owner/twoormore-api$image_suffix$ ]] || { echo 'Invalid API image reference.' >&2; exit 1; }
  [[ "$migration_image" =~ ^ghcr\.io/$owner/twoormore-api-migrate$image_suffix$ ]] || { echo 'Invalid migration image reference.' >&2; exit 1; }
else
  [[ "$image" =~ ^ghcr\.io/$owner/twoormore-web$image_suffix$ ]] || { echo 'Invalid web image reference.' >&2; exit 1; }
  [ "$#" = 2 ] || { echo 'Web accepts exactly one image reference.' >&2; exit 1; }
fi

app_dir="$(pwd -P)"
case "$app_dir" in /opt/twoormore/staging|/opt/twoormore/production) ;; *) echo 'Run from the provisioned staging or production directory.' >&2; exit 1 ;; esac
test -f compose.yaml && test -f .env && test -f images.env || { echo 'compose.yaml, .env and images.env are required.' >&2; exit 1; }
command -v flock >/dev/null || { echo 'Install flock (util-linux) on the host.' >&2; exit 1; }
exec 9>.deploy.lock
flock -w 300 9 || { echo 'Another component deployment is in progress.' >&2; exit 1; }

registry_config="$(mktemp -d /tmp/twoormore-ghcr.XXXXXX)"
export DOCKER_CONFIG="$registry_config"
previous_images="$(mktemp "$app_dir/.images.previous.XXXXXX")"
next_images="$(mktemp "$app_dir/.images.next.XXXXXX")"
cp images.env "$previous_images"
changed=0
committed=0
compose=(docker compose --project-directory "$app_dir" --env-file "$app_dir/.env" --env-file "$app_dir/images.env" -f "$app_dir/compose.yaml")

cleanup() {
  result=$?
  set +e
  trap - EXIT
  if [ "$changed" = 1 ] && [ "$committed" != 1 ]; then
    cp "$previous_images" images.env
    echo 'Deployment failed; restoring the previous component image reference.' >&2
    if ! "${compose[@]}" up -d --no-deps --wait --wait-timeout 120 "$component"; then
      echo 'Previous component could not be confirmed healthy; inspect the environment.' >&2
    fi
    # Image rollback does not roll back schema changes or database contents.
  fi
  rm -f -- "$previous_images" "$next_images"
  case "$registry_config" in /tmp/twoormore-ghcr.*) rm -rf -- "$registry_config" ;; esac
  exit "$result"
}
trap cleanup EXIT
trap 'exit 129' HUP
trap 'exit 130' INT
trap 'exit 143' TERM

docker login ghcr.io --username "$registry_user" --password-stdin
if [ "$component" = api ]; then
  awk '!/^(API_IMAGE|MIGRATION_IMAGE)=/' images.env > "$next_images"
  printf 'API_IMAGE=%s\nMIGRATION_IMAGE=%s\n' "$image" "$migration_image" >> "$next_images"
else
  awk '!/^WEB_IMAGE=/' images.env > "$next_images"
  printf 'WEB_IMAGE=%s\n' "$image" >> "$next_images"
fi
chmod 600 "$next_images"
mv "$next_images" images.env
changed=1

check_revision() {
  local reference="$1" revision
  revision="$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$reference")"
  [[ "$revision" =~ ^[a-f0-9]{40}$ ]] || { echo 'Image is missing its full commit revision label.' >&2; return 1; }
  if [[ "$reference" != *@* ]] && [ "${reference##*:}" != "$revision" ]; then
    echo 'Image tag and revision label do not match.' >&2
    return 1
  fi
  printf '%s' "$revision"
}

if [ "$component" = api ]; then
  "${compose[@]}" --profile ops pull api migrate
  api_revision="$(check_revision "$image")"
  migration_revision="$(check_revision "$migration_image")"
  [ "$api_revision" = "$migration_revision" ] || { echo 'API and migration revisions must match.' >&2; exit 1; }
  "${compose[@]}" --profile ops run --rm --no-deps -T migrate
else
  "${compose[@]}" pull web
  check_revision "$image" >/dev/null
fi
"${compose[@]}" up -d --no-deps --wait --wait-timeout 120 "$component"
committed=1
printf '%s is healthy in %s.\n' "$component" "${app_dir##*/}"
