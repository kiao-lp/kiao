# Sourced by both delivery scripts. Use the digest published with the GitHub release.
PLANTUML_VERSION="1.2026.10"
PLANTUML_SHA256="e9bc9e6b2eb715e8c0c929f3dcb5fc1923be13f37599b09c293c66d354e88686"

plantuml_is_pinned() {
    local checksum
    [ -f "$1" ] && checksum="$(sha256sum < "$1")" && [ "${checksum%% *}" = "$PLANTUML_SHA256" ]
}

# Stage the pinned JAR, optionally reusing an installed copy when offline.
stage_pinned_plantuml() {
    local destination="$1" installed="${2:-}"
    local cache_dir="$PROJECT_ROOT/dist/cache/plantuml"
    local cached="$cache_dir/plantuml-$PLANTUML_VERSION.jar"
    local url="https://github.com/plantuml/plantuml/releases/download/v$PLANTUML_VERSION/plantuml-$PLANTUML_VERSION.jar"
    local download

    echo "== Staging PlantUML $PLANTUML_VERSION =="
    if plantuml_is_pinned "$cached"; then
        echo "   reusing the cached jar ($cached)"
    else
        mkdir -p "$cache_dir" || return 1
        download="$(mktemp "$cached.XXXXXX")" || return 1
        if ! curl -fSL --progress-bar -o "$download" "$url"; then
            rm -f "$download"
            if plantuml_is_pinned "$installed"; then
                echo "   reusing the installed jar ($installed)"
                install -m 0644 "$installed" "$destination"
                return
            fi
            echo "ERROR: cannot download PlantUML $PLANTUML_VERSION from $url" >&2
            return 1
        fi
        if ! plantuml_is_pinned "$download"; then
            rm -f "$download"
            echo "ERROR: the PlantUML download does not match SHA-256 $PLANTUML_SHA256" >&2
            return 1
        fi
        mv "$download" "$cached" || return 1
    fi
    install -m 0644 "$cached" "$destination"
}
