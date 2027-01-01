#!/bin/sh
# Stage the pinned three.js build plus the addons src/main.js imports into OUT_DIR.
# Addons import the bare specifier 'three'; the page has no import map (CSP), so rewrite it to a
# relative path to three.module.js. Every addon sits two levels below OUT_DIR/addons/.
# Used by the Dockerfile (OUT_DIR=/out/vendor) and for local dev (OUT_DIR=src/vendor).
set -eu
out="${1:?usage: scripts/vendor.sh OUT_DIR [THREE_DIR]}"
src="${2:-node_modules/three}"

ADDONS="controls/OrbitControls.js
renderers/CSS2DRenderer.js
postprocessing/EffectComposer.js
postprocessing/RenderPass.js
postprocessing/UnrealBloomPass.js
postprocessing/OutputPass.js
postprocessing/Pass.js
postprocessing/ShaderPass.js
postprocessing/MaskPass.js
shaders/CopyShader.js
shaders/LuminosityHighPassShader.js
shaders/OutputShader.js"

mkdir -p "$out/addons"
cp "$src/build/three.module.js" "$src/build/three.core.js" "$src/LICENSE" "$out/"
for f in $ADDONS; do
  mkdir -p "$out/addons/$(dirname "$f")"
  sed -e "s#from ['\"]three['\"]#from '../../three.module.js'#" "$src/examples/jsm/$f" > "$out/addons/$f"
done

if grep -rqE "from[[:space:]]*['\"]three['\"]" "$out/addons"; then
  echo "vendor.sh: bare 'three' import left in $out/addons" >&2; exit 1
fi
echo "vendor.sh: staged three.js and $(printf '%s\n' "$ADDONS" | wc -l | tr -d ' ') addons in $out"
