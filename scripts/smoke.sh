#!/usr/bin/env bash
# Smoke test: build the image, run it on 127.0.0.1:18080 only (PORT/PORT2 env to override), assert behaviour.
set -euo pipefail
cd "$(dirname "$0")/.."

IMG="solar-system:smoke"
NAME="solar-system-smoke-$$"
PORT="${PORT:-18080}"   # override only for local runs when 18080 is taken
PORT2="${PORT2:-18081}"
BASE="http://127.0.0.1:${PORT}"
fail=0

cleanup() { docker rm -f "$NAME" "$NAME-bad" >/dev/null 2>&1 || true; }
trap cleanup EXIT

check() { # check <description> <command...>
  local desc="$1"; shift
  if "$@"; then echo "PASS: $desc"; else echo "FAIL: $desc"; fail=1; fi
}

echo "== build"
docker build --build-arg APP_VERSION=v0.0.0-test --build-arg REVISION=smokerev --build-arg CREATED=2027-01-01T00:00:00Z -t "$IMG" .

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
label() { docker inspect -f "{{index .Config.Labels \"org.opencontainers.image.$1\"}}" "$IMG"; }
has_labels() { [ "$(label version)" = v0.0.0-test ] && [ "$(label revision)" = smokerev ] && [ "$(label created)" = 2027-01-01T00:00:00Z ] \
  && [ "$(label source)" = https://github.com/agapasieka/solar-system ] && [ "$(label url)" = https://github.com/agapasieka/solar-system ]; }
no_cache() { local f; for f in / /main.js /ephemeris.js /style.css; do curl -sI "$BASE$f" | tr -d '\r' | grep -iq '^cache-control: no-cache' || { echo "  $f"; return 1; }; done
  curl -sI "$BASE/config.js" | grep -iq '^cache-control: no-store'; }
csp_everywhere() { local f; for f in / /main.js /config.js /vendor/three.module.js; do curl -sI "$BASE$f" | grep -iq "^content-security-policy:.*default-src 'self'" || { echo "  $f"; return 1; }; done; }
fallbacks() { # invalid / hostile env values fall back to defaults
  local n="$NAME-bad" c
  docker run -d --name "$n" -p "127.0.0.1:${PORT2}:8080" -e PLANET_COLOR='orange-ish' \
    -e CLUSTER_NAME='a"};alert(1);//' -e ENVIRONMENT="$(printf 'x%.0s' $(seq 1 64))" "$IMG" >/dev/null
  for _ in $(seq 1 30); do curl -fs -o /dev/null "http://127.0.0.1:${PORT2}/healthz" && break; sleep 0.5; done
  c="$(curl -s "http://127.0.0.1:${PORT2}/config.js")"
  local logs; logs="$(docker logs "$n" 2>&1)"
  docker rm -f "$n" >/dev/null 2>&1
  [[ "$c" == *'planetColor: "#4da3ff"'* && "$c" == *'clusterName: "local"'* && "$c" == *'environment: "local"'* ]] \
    && [[ "$logs" == *'invalid PLANET_COLOR'* && "$logs" != *'alert(1)'* ]]
}
multiline_empty() { # newline in a colour, empty name: fall back to defaults
  local n="$NAME-bad" c
  docker run -d --name "$n" -p "127.0.0.1:${PORT2}:8080" -e PLANET_COLOR=$'#aabbcc\nred' \
    -e SUN_COLOR=$'#aabbcc\r' -e CLUSTER_NAME= "$IMG" >/dev/null
  for _ in $(seq 1 30); do curl -fs -o /dev/null "http://127.0.0.1:${PORT2}/healthz" && break; sleep 0.5; done
  c="$(curl -s "http://127.0.0.1:${PORT2}/config.js")"
  docker rm -f "$n" >/dev/null 2>&1
  [[ "$c" == *'planetColor: "#4da3ff"'* && "$c" == *'sunColor: "#ffb347"'* && "$c" == *'clusterName: "local"'* ]]
}
serves_index() { [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")" = "200" ] && curl -s "$BASE/" | grep -q 'id="scene"'; }
serves_three() { [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/vendor/three.module.js")" = "200" ]; }
ADDONS="controls/OrbitControls.js renderers/CSS2DRenderer.js postprocessing/EffectComposer.js postprocessing/RenderPass.js
  postprocessing/UnrealBloomPass.js postprocessing/OutputPass.js postprocessing/Pass.js postprocessing/ShaderPass.js
  postprocessing/MaskPass.js shaders/CopyShader.js shaders/LuminosityHighPassShader.js shaders/OutputShader.js"
serves_addons() { # 200, and no bare 'three' import left (the page has no import map)
  local f code
  for f in $ADDONS; do
    code="$(curl -s -o /dev/null -w '%{http_code}' "$BASE/vendor/addons/$f")"
    [ "$code" = 200 ] || { echo "  $f -> $code"; return 1; }
    if curl -s "$BASE/vendor/addons/$f" | grep -Eq "from[[:space:]]*['\"]three['\"]"; then echo "  bare 'three' import in $f"; return 1; fi
  done
  curl -sI "$BASE/vendor/addons/controls/OrbitControls.js" | tr -d '\r' | grep -iq '^cache-control: public, max-age=86400'
}
serves_ephemeris() { [ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/ephemeris.js")" = "200" ] && curl -s "$BASE/ephemeris.js" | grep -q 'export function heliocentric'; }
serves_hud() { local b; b="$(curl -s "$BASE/")"; [[ "$b" == *'id="btn-today"'* && "$b" == *'id="btn-play"'* && "$b" == *'positions: real (JPL)'* ]] \
  && ! printf '%s' "$b" | grep -Eq '<script>|<script [^>]*>[^<]|style='; }

no_external() {
  # Our own files: no absolute http(s) URLs outside comments. (three.js under /vendor/
  # is checked separately: it must not import or fetch from a remote origin.)
  local f body hits=0
  for f in / /main.js /ephemeris.js /style.css /config.js; do
    body="$(curl -s "$BASE$f")"
    if printf '%s' "$body" | sed -E 's://.*$::; s:/\*[^*]*\*+([^/*][^*]*\*+)*/::g; s:<!--.*-->::g' | grep -Eq 'https?://'; then
      echo "  external URL in $f"; hits=1
    fi
  done
  local v
  for v in three.module.js three.core.js $(for a in $ADDONS; do printf 'addons/%s ' "$a"; done); do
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
check "OCI labels (version, revision, created, source, url) are ours" has_labels
check "Cache-Control: no-cache on app files, no-store on config.js" no_cache
check "CSP on every location" csp_everywhere
check "invalid/hostile env values fall back to defaults with a warning" fallbacks
check "multi-line colour and empty name fall back to defaults" multiline_empty
check "/ serves the page (200, canvas present)" serves_index
check "three.js is served from the image" serves_three
check "three.js addons are served (200, cached) with no bare 'three' import" serves_addons
check "/ephemeris.js is served" serves_ephemeris
check "page has date/Today/Pause controls, no inline script or style" serves_hud
check "no external URLs in served files" no_external

if [ "$fail" = 0 ]; then echo "SMOKE: all checks passed"; else echo "SMOKE: FAILED"; exit 1; fi
