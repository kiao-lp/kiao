#!/usr/bin/env bash
set -euo pipefail

usage() {
    cat <<'EOF'
Usage: bin/deploy-architecture.sh [--no-git-push] [--publish-with PROGRAM] [--retry]

Deploy changed architecture instructions to KIAO Developer.
  --no-git-push           Keep the release commit local. Publication still runs.
  --publish-with PROGRAM  Pass the verified snapshot directory to PROGRAM.
                          By default publish under dist/agentic-snapshots/<commit>.
  --retry                 Repeat delivery of the release at HEAD without a new version.
EOF
}

fail() { echo "ERROR: $*" >&2; exit 1; }

render_register() {
    python3 - "$1" "$2" <<'PY'
import re
import sys
from pathlib import Path

kind, path = sys.argv[1:]
source = Path(path)
principles = kind == "principles"
title, identifier, separator = (
    ("Principles", r"P-[0-9]{2}", "\n\n") if principles
    else ("Constraints", r"C-[0-9]+", "\n")
)
rules = []
for section in re.split(r"(?m)(?=^#{1,3}[ \t])", source.read_text(encoding="utf-8")):
    heading, _, body = section.partition("\n")
    match = re.fullmatch(rf"###\s+({identifier})\s+[—–:-]\s+.+", heading)
    if not match:
        continue

    statement, *subsections = re.split(r"(?m)^#{4,6}[ \t]+.*$", body)
    statement = statement.strip()
    if not principles:
        lines = []
        for line in statement.splitlines():
            if not line.strip() or re.match(r"\s*[-+*][ \t]", line):
                break
            lines.append(line)
        statement = "\n".join(lines)
    if not statement:
        sys.exit(f"Missing statement for {match[1]} in {source}")

    rule = f"{match[1]} — {statement}"
    if principles:
        details = [section.strip() for section in subsections if section.strip()]
        rule = "\n\n".join([rule, *details])
    rules.append(rule)
if not rules:
    sys.exit(f"No {kind} found in {source}")
print(f"# {title}\n\n" + separator.join(rules))
PY
}

push=true
retry=false
publisher=
while (( $# )); do
    case "$1" in
        --no-git-push) push=false ;;
        --retry) retry=true ;;
        --publish-with)
            [[ -x ${2:-} && -f ${2:-} ]] || fail 'Expected an executable publisher path.'
            publisher=$(realpath "$2")
            shift ;;
        -h|--help) usage; exit 0 ;;
        *) fail "Unknown argument $1. See --help." ;;
    esac
    shift
done

base=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd -P)
agent=agentic-resources/agent-kiao-developer
rules=$agent/.apm/instructions
names=(principles constraints structure)
temp=$(mktemp -d)
cleanup() {
    if [[ -f $temp/tree/.git ]]; then git worktree remove --force "$temp/tree"; fi
    rm -rf -- "$temp"
}
trap cleanup EXIT

changed=false
for name in "${names[@]}"; do
    source_file=$base/architecture/$name.md
    [[ -f $source_file && -r $source_file ]] || fail "Cannot read $source_file"
    instruction=kiao-$name.instructions.md
    case "$name" in
        principles|constraints) render_register "$name" "$source_file" > "$temp/$instruction" ;;
        structure) cp "$source_file" "$temp/$instruction" ;;
    esac
    cmp -s "$temp/$instruction" "$base/$rules/$instruction" || changed=true
done
if ! $changed && ! $retry; then
    echo 'KIAO Developer architecture instructions are up to date.'
    exit 0
fi

repo=$(git -C "$base" rev-parse --show-toplevel)
project=$(git -C "$base" rev-parse --show-prefix)
projects=("${project:-.}")
if [[ -n ${KIAO_AGENTIC_EXTRA_PROJECT:-} ]]; then
    extra=$KIAO_AGENTIC_EXTRA_PROJECT
    [[ $(git -C "$extra" rev-parse --show-toplevel) == "$repo" ]] || fail 'Catalogues must share the same repository.'
    extra_project=$(git -C "$extra" rev-parse --show-prefix)
    projects+=("${extra_project:-.}")
fi
cd "$repo"
branch=$(git symbolic-ref --short HEAD) || fail 'Check out a branch before deploying.'
start=$(git rev-parse HEAD)
subject='chore(agent-kiao-developer): publish architecture instructions'

if $retry; then
    if $changed || [[ $(git log -1 --format=%s) != "$subject "* ]]; then
        fail 'Retry requires the architecture release at HEAD and matching instructions.'
    fi
    revision=$start
    checkout=$repo
else
    # APM rewrites every agent lock. Keep these writes and the candidate index
    # separate from the caller until frozen installation succeeds.
    git worktree add --quiet --detach "$temp/tree" "$start"
    (
        cd "$temp/tree"
        package=$project$agent
        mkdir -p "$project$rules"
        cp "$temp/"*.instructions.md "$project$rules/"
        current=$(sed -n 's/^version: //p' "$package/apm.yml")
        [[ $current =~ ^([0-9]+\.[0-9]+)\.([0-9]+)$ ]] || fail "Invalid version in $package/apm.yml"
        version=${BASH_REMATCH[1]}.$((10#${BASH_REMATCH[2]} + 1))
        sed -i "s/^version: .*/version: $version/" "$package/apm.yml"
        git add -- "$project$rules" "$package/apm.yml"
        python3 "$base/bin/agentic-resources.py" lock "${projects[@]}"
        git add -- "$package/apm.lock.yaml"
        git commit -m "$subject v$version"
    )
    checkout=$temp/tree
    revision=$(git -C "$checkout" rev-parse HEAD)
fi

(cd "$checkout" && python3 "$base/bin/agentic-resources.py" stage "$temp/snapshot" "${projects[@]}")
[[ $(git rev-parse HEAD) == "$start" && $(git branch --show-current) == "$branch" ]] ||
    fail 'The checked-out branch changed during deployment.'
if ! $retry; then git merge --ff-only "$revision"; fi

if $push; then
    remote=$(git config --get "branch.$branch.remote" || echo origin)
    git push --no-follow-tags "$remote" "$revision:refs/heads/$branch"
fi
if [[ -n $publisher ]]; then
    "$publisher" "$temp/snapshot"
else
    destination=$base/dist/agentic-snapshots/$revision
    mkdir -p "$(dirname "$destination")"
    mv -T "$temp/snapshot" "$destination"
    echo "KIAO_AGENTIC_SNAPSHOT=$destination"
fi
echo "Published KIAO Developer at $revision."
