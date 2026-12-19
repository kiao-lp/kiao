ARG KIAO_IMAGE=ghcr.io/kiao-lp/kiao:latest
FROM ${KIAO_IMAGE}

RUN /sbin/apk add --no-cache make
COPY --chmod=0755 scripts/project-check /usr/local/bin/project-check
COPY catalog/project.json /opt/kiao/catalog/project.json
