#!/bin/sh
# Render config.js from env vars at container start (runs as the non-root nginx user).
# Written to /tmp because the web root is read-only for that user; nginx aliases it.
set -eu

# JSON-string escape: backslash, double quote, and strip control characters.
esc() { printf '%s' "$1" | tr -d '\000-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

nl=$(printf '\n_'); nl=${nl%_}; cr=$(printf '\r')
# Validate: invalid -> baked default + one warning (variable NAME only, never the raw value).
check_color() { # check_color VAR default
  eval "v=\${$1:-$2}"
  case "$v" in *"$nl"*|*"$cr"*) v=__invalid__ ;; esac
  if printf '%s' "$v" | grep -Eq '^#[0-9a-fA-F]{6}$'; then eval "$1=\$v"; else
    echo "40-solar-config.sh: WARNING: invalid $1, using default $2" >&2; eval "$1=$2"; fi
}
check_name() { # check_name VAR default
  eval "v=\${$1:-$2}"
  case "$v" in *"$nl"*|*"$cr"*) v=__invalid__ ;; esac
  if printf '%s' "$v" | grep -Eq '^[A-Za-z0-9._-]{1,63}$'; then eval "$1=\$v"; else
    echo "40-solar-config.sh: WARNING: invalid $1, using default $2" >&2; eval "$1=$2"; fi
}
check_color PLANET_COLOR '#4da3ff'
check_color SUN_COLOR '#ffb347'
check_name CLUSTER_NAME local
check_name ENVIRONMENT local

mkdir -p /tmp/solar
cat > /tmp/solar/config.js <<EOF
window.SOLAR = {
  clusterName: "$(esc "${CLUSTER_NAME:-local}")",
  environment: "$(esc "${ENVIRONMENT:-local}")",
  planetColor: "$(esc "${PLANET_COLOR:-#4da3ff}")",
  sunColor: "$(esc "${SUN_COLOR:-#ffb347}")",
  version: "$(esc "${APP_VERSION:-dev}")"
};
EOF
echo "40-solar-config.sh: wrote /tmp/solar/config.js"
