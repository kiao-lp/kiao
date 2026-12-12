#!/bin/sh
# Create one independent local Git/APM fixture, with the same commit on each replay.
set -eu
case "$1" in courtier-jira|courtier-asana) ;; *) exit 2 ;; esac
source_dir=$(dirname "$0")/$1
mkdir "$2"
cp -R "$source_dir/." "$2/"
cd "$2"
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null
export GIT_AUTHOR_NAME="Broker fixture" GIT_COMMITTER_NAME="Broker fixture"
export GIT_AUTHOR_EMAIL=fixture@example.invalid GIT_COMMITTER_EMAIL=fixture@example.invalid
export GIT_AUTHOR_DATE="2000-01-01T00:00:00Z" GIT_COMMITTER_DATE="2000-01-01T00:00:00Z"
git init -q --template= --object-format=sha1 -b main
git -c core.autocrlf=false add -f .
git -c core.hooksPath=/dev/null -c commit.gpgSign=false commit -qm "fixture $1"
git rev-parse HEAD
