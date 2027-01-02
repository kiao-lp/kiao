ARG KIAO_IMAGE=ghcr.io/kiao-lp/kiao:latest
FROM ${KIAO_IMAGE}

RUN /sbin/apk add --no-cache make \
    && if [ -n "${KIAO_WORKER_TOOLBOX_IMAGE_INVENTORY:-}" ]; then \
        inventory="$KIAO_WORKER_TOOLBOX_IMAGE_INVENTORY"; \
        { /sbin/apk info -v && sed -n '/^\//p' "$inventory"; } > "$inventory.new" \
            && mv "$inventory.new" "$inventory"; \
    fi
COPY --chmod=0755 scripts/project-check /usr/local/bin/project-check
COPY catalog/project.json /opt/kiao/catalog/project.json
