#!/usr/bin/env bash
# Provision command-line tools only, in a caller-selected directory.
set -euo pipefail
umask 077
[[ $# == 1 && -n "$1" ]] || { echo "Usage: $0 DIRECTORY" >&2; exit 2; }
mkdir -p -- "$1"
app=$(cd -- "$1" && pwd)

download() {
    local file="$1" url="$2" hash="$3"
    curl --fail --location --silent --show-error --retry 2 --max-time 360 "$url" -o "$file"
    printf '%s  %s\n' "$hash" "$file" | sha256sum --check --status
}

[[ $(uname -sm) == 'Linux x86_64' ]] || { echo "Requires Linux x86_64" >&2; exit 1; }
mkdir -p "$app/bin"
temp=$(mktemp -d "$app/setup.XXXXXXXX")
trap 'rm -rf "$temp"' EXIT
cd "$temp"
download osv-scanner https://github.com/google/osv-scanner/releases/download/v2.8.0/osv-scanner_linux_amd64 \
    8ef2f8645e489d8801cfa658c6e7baca2a51e8972170a09e80bedd4ccb768494
download gitleaks.tar.gz https://github.com/gitleaks/gitleaks/releases/download/v8.30.1/gitleaks_8.30.1_linux_x64.tar.gz \
    551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb
tar -xzf gitleaks.tar.gz gitleaks
GOBIN="$temp" go install golang.org/x/vuln/cmd/govulncheck@v1.11.0
python3 -m venv "$app/venv"
"$app/venv/bin/python" -m pip install --disable-pip-version-check 'semgrep==1.190.0'
install -m 700 osv-scanner gitleaks govulncheck "$app/bin/"
