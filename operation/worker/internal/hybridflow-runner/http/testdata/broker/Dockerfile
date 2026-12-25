ARG BASE
FROM ${BASE}
COPY --chmod=0555 codex /usr/local/bin/codex
COPY --chmod=0555 peer.py /usr/local/bin/claude
COPY --chmod=0555 peer.py /usr/local/bin/muse
COPY --chmod=0555 pi /usr/local/bin/pi
COPY fake-pi.mjs /opt/test/fake-pi.mjs
COPY harness-profiles.json /etc/kiao/harness-profiles.json
