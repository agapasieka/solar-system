#!/usr/bin/env bash
# Install pinned CI tools into $TOOLS_DIR/bin, every download checked against a SHA-256 written here.
#   .github/scripts/install-tools.sh helm kubeconform yq ...
# Tools: actionlint helm kubeconform kustomize shellcheck yamllint yq.
# On GitHub Actions the bin dir is added to $GITHUB_PATH; locally, put it on PATH yourself.
# Platforms: linux-amd64 (the hosted runners) and darwin-arm64 (local runs).
# This file is the same in infra-helm-charts, infra-argocd, home-platform-lab and solar-system: change all four.
#
# Bumping a tool: change its version and both hashes. The hashes are the ones the project publishes
# (checksums file next to the release assets, or get.helm.sh/<file>.sha256sum); shellcheck publishes none, so its
# hashes are GitHub's asset digests (gh api repos/koalaman/shellcheck/releases/tags/<tag> --jq '.assets[].digest').
# yamllint comes from PyPI with pip --require-hashes (hashes from https://pypi.org/pypi/<pkg>/<version>/json).
set -euo pipefail

TOOLS_DIR="${TOOLS_DIR:-${RUNNER_TEMP:-/tmp}/ci-tools}"
BIN="$TOOLS_DIR/bin"
mkdir -p "$BIN"

case "$(uname -s)-$(uname -m)" in
  Linux-x86_64) PLATFORM=linux-amd64 ;;
  Darwin-arm64) PLATFORM=darwin-arm64 ;;
  *) echo "install-tools: unsupported platform $(uname -s)-$(uname -m)" >&2; exit 1 ;;
esac

ACTIONLINT_VERSION=1.7.12
HELM_VERSION=v4.3.3
KUBECONFORM_VERSION=v0.8.0
KUSTOMIZE_VERSION=v5.8.3
SHELLCHECK_VERSION=v0.12.0
YAMLLINT_VERSION=1.38.0
YQ_VERSION=v4.55.1

sha256() {
  if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
}

# fetch <url> <sha256> <file>: download and refuse anything that doesn't match the pinned hash.
fetch() {
  local url=$1 want=$2 out=$3 got
  curl -fsSL --retry 3 --retry-delay 2 -o "$out" "$url"
  got=$(sha256 "$out")
  if [[ "$got" != "$want" ]]; then
    echo "install-tools: checksum mismatch for $url" >&2
    echo "  want $want" >&2
    echo "  got  $got" >&2
    exit 1
  fi
}

# pick <linux-amd64 hash> <darwin-arm64 hash>
pick() { if [[ $PLATFORM == linux-amd64 ]]; then echo "$1"; else echo "$2"; fi; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

install_actionlint() {
  local a=${PLATFORM/-/_}
  fetch "https://github.com/rhysd/actionlint/releases/download/v${ACTIONLINT_VERSION}/actionlint_${ACTIONLINT_VERSION}_${a}.tar.gz" \
    "$(pick 8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8 \
            aba9ced2dee8d27fecca3dc7feb1a7f9a52caefa1eb46f3271ea66b6e0e6953f)" "$tmp/actionlint.tgz"
  tar -xzf "$tmp/actionlint.tgz" -C "$BIN" actionlint
}

install_helm() {
  fetch "https://get.helm.sh/helm-${HELM_VERSION}-${PLATFORM}.tar.gz" \
    "$(pick 6cdf79e68da335e67f615c89c9ff090ff4733dbfef5ee8fd5f93ffbdd7460656 \
            f9159afca8952e25e7fd4f9b74b07cb402b11a6c38c5366f930cfd2ef27f5462)" "$tmp/helm.tgz"
  tar -xzf "$tmp/helm.tgz" -C "$tmp" "${PLATFORM}/helm"
  install -m 0755 "$tmp/${PLATFORM}/helm" "$BIN/helm"
}

install_kubeconform() {
  fetch "https://github.com/yannh/kubeconform/releases/download/${KUBECONFORM_VERSION}/kubeconform-${PLATFORM}.tar.gz" \
    "$(pick 9bc2bffbf71f261128533edaf912153948b7ff238f9a531ae6d34466ec287883 \
            f84f4dfbebf4a6b0b230385fa065a39ea35e02608c2b50d025dcf64775a69d67)" "$tmp/kubeconform.tgz"
  tar -xzf "$tmp/kubeconform.tgz" -C "$BIN" kubeconform
}

install_kustomize() {
  local a=${PLATFORM/-/_}
  fetch "https://github.com/kubernetes-sigs/kustomize/releases/download/kustomize%2F${KUSTOMIZE_VERSION}/kustomize_${KUSTOMIZE_VERSION}_${a}.tar.gz" \
    "$(pick cb9e31198d3f63b44848bd0afc4c8efc56e6cfef9c93a4a39a211940e6decd61 \
            4cbb08e209d8fff47cd60bfb6407daaf5ee699f9b9295849a1065024fac2d1ef)" "$tmp/kustomize.tgz"
  tar -xzf "$tmp/kustomize.tgz" -C "$BIN" kustomize
}

install_shellcheck() {
  local a; a=$(pick linux.x86_64 darwin.aarch64)
  fetch "https://github.com/koalaman/shellcheck/releases/download/${SHELLCHECK_VERSION}/shellcheck-${SHELLCHECK_VERSION}.${a}.tar.gz" \
    "$(pick 11b3672390576d2dc9d7172d52d51a90f917100b07e0f840a1a96bcc6bc9294e \
            c014f7e5f766d68c9ce6f2cd322f8c2b7e531dc7ad7f008b30ec76b6d606a307)" "$tmp/shellcheck.tgz"
  tar -xzf "$tmp/shellcheck.tgz" -C "$tmp" "shellcheck-${SHELLCHECK_VERSION}/shellcheck"
  install -m 0755 "$tmp/shellcheck-${SHELLCHECK_VERSION}/shellcheck" "$BIN/shellcheck"
}

install_yq() {
  local a=${PLATFORM/-/_}
  fetch "https://github.com/mikefarah/yq/releases/download/${YQ_VERSION}/yq_${a}" \
    "$(pick 6e92be74575f4a03255b0aff9f7fcba37071a26c955387d4f62ca21ed4e190e9 \
            62907c8dd0e5b1679716271c7f9b1e21f09678f0a2d3b02cbad27d86b3189c13)" "$tmp/yq"
  install -m 0755 "$tmp/yq" "$BIN/yq"
}

# yamllint and its two dependencies, wheels only, every file hash-pinned (pip refuses anything else).
install_yamllint() {
  cat >"$tmp/yamllint-requirements.txt" <<EOF
yamllint==${YAMLLINT_VERSION} \\
    --hash=sha256:fc394a5b3be980a4062607b8fdddc0843f4fa394152b6da21722f5d59013c220 \\
    --hash=sha256:09e5f29531daab93366bb061e76019d5e91691ef0a40328f04c927387d1d364d
pathspec==1.1.1 \\
    --hash=sha256:a00ce642f577bf7f473932318056212bc4f8bfdf53128c78bbd5af0b9b20b189 \\
    --hash=sha256:17db5ecd524104a120e173814c90367a96a98d07c45b2e10c2f3919fff91bf5a
pyyaml==6.0.5 \\
    --hash=sha256:4669bbe5e38dc123de3f08337093f3e611152519c271209ba8fcd3d7ffc5e783 \\
    --hash=sha256:b8af7b47814023c0a0be0a7d33e1d33100c02d11a3adbd77c04eb9e1d25c32b6 \\
    --hash=sha256:20923b6b33608f3d296a1ad81f123046fd7a75bdc0fd2e6f5e91919e501dff54 \\
    --hash=sha256:de71486f7196b2a0300b1df9688baefd98f4795ef18d9b67d0b284a62bec6fae \\
    --hash=sha256:33484b3c959ab405a3b120f664b0d8eb6aeae302b4e3fe3eab0e558d9eac7b5c \\
    --hash=sha256:16aa9de7f6e3f71936a4bd131b00fe968a35c5964ae7a2af6395c69686860426 \\
    --hash=sha256:a4b16f83777eef76db37cc56ff6a00db7a9fd140e3b3eac8e3c10ba8bde7fe9b \\
    --hash=sha256:7ff4001d34d9ff63ad938638843db68848258d6c7f5d3590b2fd95ace847002e \\
    --hash=sha256:cc7d000b00dad317f2a7498e5a1dad502aab02e1e174e6bd209e9c7b4eaece4b \\
    --hash=sha256:33a42822785818bfb7622680a044ac602ff6552c4fd42b126d6ffeee0829e041 \\
    --hash=sha256:b3d0974632f0810bc6e2e31d7d09ffa7a58c4e9dd26aa1a0cf2ddbe0a0509ac2 \\
    --hash=sha256:14f372f8aebda41c9b59772dd2bd1dc130c2200b0e8c00772ea9e9ebcff6cf88 \\
    --hash=sha256:898692e16e960e3fc48a300f4b005b89041eb6381cfbf09a9fdfc8cdbb03daac \\
    --hash=sha256:0ad91b16a4731b59f48a9cf700b05bd47d4d32f12a86ea239c31e7154c435fc6 \\
    --hash=sha256:e0266cb4c1362d126ed25049dd57c8504411c9a6c1a545d286a1a364801f437b \\
    --hash=sha256:22cacb3b1e63564251e61185f2c37af5e5b86766f4c83a08d8eadb1bb799fcef \\
    --hash=sha256:0a4ff1cc504d5eb9d6b29df2b701379809d9a98a6d30c09a0ae135feb9b3b5f4
EOF
  python3 -m venv "$TOOLS_DIR/yamllint-venv"
  "$TOOLS_DIR/yamllint-venv/bin/pip" install --quiet --disable-pip-version-check \
    --require-hashes --only-binary=:all: -r "$tmp/yamllint-requirements.txt"
  ln -sf "$TOOLS_DIR/yamllint-venv/bin/yamllint" "$BIN/yamllint"
}

[[ $# -gt 0 ]] || { echo "usage: $0 <tool>..." >&2; exit 2; }
for t in "$@"; do
  case "$t" in
    actionlint|helm|kubeconform|kustomize|shellcheck|yamllint|yq) "install_$t" ;;
    *) echo "install-tools: unknown tool $t" >&2; exit 2 ;;
  esac
  echo "installed $t -> $BIN/$t"
done

if [[ -n "${GITHUB_PATH:-}" ]]; then echo "$BIN" >>"$GITHUB_PATH"; fi
