#!/usr/bin/env bash
# Linux x86-64 test binaries. Never put a partial download on PATH.
set -euo pipefail
tool=$1
work=$2
test "$(uname -sm)" = 'Linux x86_64'

download() {
    curl -fsSL --proto '=https' --retry 2 --connect-timeout 15 --max-time 240 "$1" -o "$work/$tool.download"
    echo "$2  $work/$tool.download" | sha256sum -c -
}

case "$tool" in
    codex)
        version=0.179.0
        npm install --prefix "$work/cli" --ignore-scripts --no-audit --no-fund "@openai/codex@$version"
        "$work/cli/node_modules/.bin/codex" --version | grep -Fx "codex-cli $version"
        ;;
    ffmpeg)
        # The imageio-ffmpeg Linux wheel includes libaom-av1 and libopus.
        download 'https://files.pythonhosted.org/packages/a0/2d/43c8522a2038e9d0e7dbdf3a61195ecc31ca576fb1527a528c877e87d973/imageio_ffmpeg-0.6.0-py3-none-manylinux2014_x86_64.whl' \
            c7e46fcec401dd990405049d2e2f475e2b397779df2519b544b8aab515195282
        unzip -p "$work/$tool.download" imageio_ffmpeg/binaries/ffmpeg-linux-x86_64-v7.0.2 > "$work/ffmpeg"
        chmod 755 "$work/ffmpeg"
        "$work/ffmpeg" -version | grep '^ffmpeg version 7\.0\.2-static '
        ;;
    *) exit 2 ;;
esac
