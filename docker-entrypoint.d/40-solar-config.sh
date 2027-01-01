#!/bin/sh
# Render config.js from env vars at container start (runs as the non-root nginx user).
# Written to /tmp because the web root is read-only for that user; nginx aliases it.
set -eu

# JSON-string escape: backslash, double quote, and strip control characters.
esc() { printf '%s' "$1" | tr -d '\000-\037' | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'; }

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
