#!/usr/bin/env bash
# Render deploy/ the way infra-argocd's ApplicationSet (appsets/apps/solar-system.yaml) does, then validate it.
#   .github/scripts/render-deploy.sh
# For each deploy/clusters/<cluster>/<env>/ folder (= Application solar-system-<env>, namespace <env>):
#   helm template solar-system-<env> <infra-helm-charts microservice @ argocd.chart.targetRevision>
#     -f deploy/base/default.yaml -f deploy/clusters/<cluster>/<env>/values.yaml --set service.type=ClusterIP
#   then kubeconform -strict. Fails when:
#   - deploy/base/default.yaml sets anything under argocd: but chart.targetRevision (the ApplicationSet's guard)
#   - an env values.yaml has no image.tag (the base leaves it empty: it would deploy "agi83/solar-system:")
#   - the chart doesn't render or the output doesn't match the Kubernetes/CRD schemas
# The chart source and the service.type parameter are fixed in the ApplicationSet: keep them in step with it.
# Needs helm, kubeconform, yq and git on PATH (.github/scripts/install-tools.sh).
set -euo pipefail
export GIT_TERMINAL_PROMPT=0  # a wrong repo URL fails at once instead of waiting for a password
export GIT_ALLOW_PROTOCOL=https  # no file://, ssh, ext:: transports

# Fixed by infra-argocd appsets/apps/solar-system.yaml (sources[0]).
CHART_REPO=https://github.com/agapasieka/infra-helm-charts.git
CHART_PATH=microservice
SET_PARAMS=(--set service.type=ClusterIP)
# Kubernetes version of the lab (home-platform-lab k3d/*.yaml: rancher/k3s:v1.36.8-k3s1).
KUBE_VERSION="${KUBE_VERSION:-1.36.8}"
# Schemas, pinned to a commit: Kubernetes (yannh/kubernetes-json-schema) and CRDs (datreeio/CRDs-catalog, for
# HTTPRoute). A kind with no schema fails: no -ignore-missing-schemas.
K8S_SCHEMAS="https://raw.githubusercontent.com/yannh/kubernetes-json-schema/d1c4696e4196b30341bd6831f1eaead0585ce936/{{.NormalizedKubernetesVersion}}-standalone{{.StrictSuffix}}/{{.ResourceKind}}{{.KindSuffix}}.json"
CRD_SCHEMAS="https://raw.githubusercontent.com/datreeio/CRDs-catalog/30883252474b5f2f5eba6a187d7bdc40da0678da/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json"

cd "$(git rev-parse --show-toplevel)"
BASE=deploy/base/default.yaml
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cache="${KUBECONFORM_CACHE:-$work/schemas}"
mkdir -p "$cache"

failed=()
fail() { echo "::error::$*"; failed+=("$*"); }
done_or_fail() {
  if [[ ${#failed[@]} -gt 0 ]]; then
    printf '\nFAILED:\n'; printf '  %s\n' "${failed[@]}"
    exit 1
  fi
}

[[ -f "$BASE" ]] || { fail "$BASE is missing"; done_or_fail; }

# The ApplicationSet's templatePatch guard: only argocd.chart.targetRevision.
while IFS= read -r k; do
  [[ -z "$k" || "$k" == chart ]] || fail "$BASE: argocd.$k is not allowed (only argocd.chart.targetRevision)"
done < <(yq '.argocd // {} | keys | .[]' "$BASE")
while IFS= read -r k; do
  [[ -z "$k" || "$k" == targetRevision ]] || fail "$BASE: argocd.chart.$k is not allowed (the chart source is fixed in the ApplicationSet)"
done < <(yq '.argocd.chart // {} | keys | .[]' "$BASE")
rev=$(yq '.argocd.chart.targetRevision // ""' "$BASE")
[[ -n "$rev" ]] || fail "$BASE: argocd.chart.targetRevision is required"
# The ref comes from a file a pull request can change and becomes a git argument: plain values only.
if [[ -n "$rev" && ! ( "$rev" =~ ^[A-Za-z0-9._/-]+$ && "$rev" != -* ) ]]; then
  fail "$BASE: invalid ref '$rev' in argocd.chart.targetRevision (letters, digits, ./_- only, no leading -)"
fi
done_or_fail

# The chart at that ref, over HTTPS (branch, tag, commit or HEAD).
git init -q "$work/charts"
git -C "$work/charts" fetch -q --depth 1 -- "$CHART_REPO" "$rev"
git -C "$work/charts" -c advice.detachedHead=false checkout -q FETCH_HEAD
chart="$work/charts/$CHART_PATH"
echo "chart: $CHART_REPO $CHART_PATH @ $rev ($(git -C "$work/charts" rev-parse --short HEAD))"

n=0
for dir in deploy/clusters/*/*/; do
  [[ -d "$dir" ]] || continue
  n=$((n + 1))
  dir=${dir%/}
  env=$(basename "$dir")
  app="solar-system-$env"
  if [[ ! "$env" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?$ ]]; then
    fail "$dir: invalid env folder name '$env' (it becomes the namespace: lowercase letters, digits and -)"; continue
  fi
  values="$dir/values.yaml"
  out="$work/$app.yaml"
  echo "::group::$app ($dir)"
  if [[ ! -f "$values" ]]; then echo "::endgroup::"; fail "$app: $values is missing"; continue; fi
  if [[ -z "$(yq '.image.tag // ""' "$values")" ]]; then
    echo "::endgroup::"; fail "$app: $values must set image.tag (the base leaves it empty)"; continue
  fi
  echo "helm template $app -n $env -f $BASE -f $values ${SET_PARAMS[*]}"
  if ! helm template --namespace "$env" --include-crds --kube-version "$KUBE_VERSION" \
      -f "$BASE" -f "$values" "${SET_PARAMS[@]}" -- "$app" "$chart" >"$out"; then
    echo "::endgroup::"; fail "$app: helm template failed (see above)"; continue
  fi
  if ! kubeconform -strict -summary -cache "$cache" -kubernetes-version "$KUBE_VERSION" \
      -schema-location "$K8S_SCHEMAS" -schema-location "$CRD_SCHEMAS" "$out"; then
    echo "::endgroup::"; fail "$app: kubeconform failed (see above)"; continue
  fi
  echo "::endgroup::"
  echo "ok: $app"
done
[[ $n -gt 0 ]] || fail "no deploy/clusters/<cluster>/<env>/ folders"
done_or_fail
echo "deploy/ OK"
