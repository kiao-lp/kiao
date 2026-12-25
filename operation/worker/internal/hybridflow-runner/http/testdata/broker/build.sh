#!/bin/sh
# Build only from a locally available CLI and image with curl, Python, Node and Git.
set -eu
cd "$(dirname "$0")"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp Dockerfile peer.py pi harness-profiles.json "$stage/"
cp ../../../harnesses/pi/testdata/fake-pi.mjs "$stage/"
cp "$2" "$stage/codex"
docker build --network=none --pull=false --build-arg "BASE=$1" -q "$stage"
