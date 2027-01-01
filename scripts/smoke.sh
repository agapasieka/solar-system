#!/usr/bin/env bash
# Smoke test: build the image, run it on 127.0.0.1:18080 only, assert behaviour.
set -euo pipefail
cd "$(dirname "$0")/.."

IMG="solar-system:smoke"
NAME="solar-system-smoke-$$"
PORT=18080
BASE="http://127.0.0.1:${PORT}"
fail=0

cleanup() { docker rm -f "$NAME" >/dev/null 2>&1 || true; }
trap cleanup EXIT

check() { # check <description> <command...>
  local desc="$1"; shift
  if "$@"; then echo "PASS: $desc"; else echo "FAIL: $desc"; fail=1; fi
}

echo "== build"
docker build --build-arg APP_VERSION=v0.0.0-test -t "$IMG" .

echo "== run (127.0.0.1:${PORT} only)"
docker run -d --name "$NAME" -p "127.0.0.1:${PORT}:8080" \
  -e PLANET_COLOR='#ff8c42' -e CLUSTER_NAME=smoke "$IMG" >/dev/null

for _ in $(seq 1 30); do
  curl -fs -o /dev/null "$BASE/healthz" && break
  sleep 0.5
done

is_200()     { [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/healthz")" = "200" ]; }
has_config() { local c; c="$(curl -s "$BASE/config.js")"; [[ "$c" == *'#ff8c42'* && "$c" == *smoke* && "$c" == *v0.0.0-test* ]]; }
has_csp()    { curl -sI "$BASE/" | tr -d '\r' | grep -i '^content-security-policy:' | grep -q "default-src 'self'"; }
no_unsafe()  { ! curl -sI "$BASE/" | grep -i '^content-security-policy:' | grep -Eq "unsafe-(inline|eval)"; }
not_root()   { [ "$(docker run --rm --entrypoint id "$IMG" -u)" != "0" ]; }
serves_index() { [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")" = "200" ] && curl -s "$BASE/" | grep -q 'id="scene"'; }
serves_three() { [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/vendor/three.module.js")" = "200" ]; }
no_external() {
  # Our own files: no absolute http(s) URLs outside comments. (three.js under /vendor/
  # is checked separately: it must not import or fetch from a remote origin.)
  local f body hits=0
  for f in / /main.js /style.css /config.js; do
    body="$(curl -s "$BASE$f")"
    if printf '%s' "$body" | sed -E 's://.*$::; s:/\*[^*]*\*+([^/*][^*]*\*+)*/::g; s:<!--.*-->::g' | grep -Eq 'https?://'; then
      echo "  external URL in $f"; hits=1
    fi
  done
  local v
  for v in three.module.js three.core.js; do
    if curl -s "$BASE/vendor/$v" | grep -Eq "(from|import\()[[:space:]]*['\"]https?://|fetch\(['\"]https?://"; then
      echo "  remote import/fetch in vendor/$v"; hits=1
    fi
  done
  [ "$hits" = 0 ]
}

check "/healthz returns 200" is_200
check "/config.js contains colour, cluster name and version" has_config
check "CSP header has default-src 'self'" has_csp
check "CSP has no unsafe-inline/unsafe-eval" no_unsafe
check "container user is not root" not_root
check "/ serves the page (200, canvas present)" serves_index
check "three.js is served from the image" serves_three
check "no external URLs in served files" no_external

if [ "$fail" = 0 ]; then echo "SMOKE: all checks passed"; else echo "SMOKE: FAILED"; exit 1; fi
