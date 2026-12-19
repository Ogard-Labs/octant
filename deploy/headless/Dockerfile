# Dedicated Octant Headless container image (separate from desktop and apps/share).
# Registry: ghcr.io/ogard-labs/octant-headless (linux/amd64, linux/arm64).
#
# Build from a clean staging directory holding ONLY this Dockerfile, entrypoint.sh
# and verified signed headless release tarballs (see scripts/build-headless-container.sh),
# so repository files and local secrets can never enter an image layer.
#
# Run on Linux (no --privileged required):
#   The local HTTP server stays loopback-only (127.0.0.1:${OCTANT_SERVER_PORT:-4096}),
#   never 0.0.0.0, so Docker bridge port publishing cannot forward into it.
#   Use `--network host` so local HTTP stays on host loopback 127.0.0.1 and the
#   authenticated HTTPS remote listener (port 8443) binds your real private LAN
#   or Tailscale address directly:
#
#   docker run -d --name octant-headless \
#     --network host \
#     -v octant-data:/data -v octant-config:/config -v octant-state:/state \
#     ghcr.io/ogard-labs/octant-headless:<version>
#
#   Then enable authenticated remote access and pair a device:
#     docker exec octant-headless octant listener enable --hostname <private-or-tailscale-ip> --port 8443
#     docker exec octant-headless octant pair
FROM debian:bookworm-slim

ARG OCTANT_VERSION
ARG OCTANT_TARBALL_AMD64
ARG OCTANT_TARBALL_AMD64_SHA256
ARG OCTANT_TARBALL_ARM64
ARG OCTANT_TARBALL_ARM64_SHA256
ARG OCTANT_RING=stable
ARG TARGETARCH

LABEL org.opencontainers.image.title="Octant Headless" \
      org.opencontainers.image.description="Self-contained Octant Headless host and CLI (non-root, no systemd required)" \
      org.opencontainers.image.url="https://octant.sh" \
      org.opencontainers.image.source="https://github.com/Ogard-Labs/octant" \
      org.opencontainers.image.version="${OCTANT_VERSION}"

RUN set -eux; \
    apt-get update; \
    DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
      ca-certificates \
      curl \
      git \
      libatomic1 \
      lsof \
      procps \
      util-linux \
      bubblewrap; \
    rm -rf /var/lib/apt/lists/*; \
    groupadd --gid 10001 --system octant; \
    useradd --uid 10001 --gid 10001 --system --home-dir /data --shell /usr/sbin/nologin octant

COPY entrypoint.sh /usr/local/bin/octant-entrypoint
COPY *.tar.gz /tmp/octant-stage/

RUN set -eux; \
    chmod 0755 /usr/local/bin/octant-entrypoint; \
    test -n "${OCTANT_VERSION}"; \
    case "${TARGETARCH}" in \
      amd64) tarball="${OCTANT_TARBALL_AMD64}"; expected_sha="${OCTANT_TARBALL_AMD64_SHA256}"; target="linux-x64" ;; \
      arm64) tarball="${OCTANT_TARBALL_ARM64}"; expected_sha="${OCTANT_TARBALL_ARM64_SHA256}"; target="linux-arm64" ;; \
      *) echo "Unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
    esac; \
    test -n "${tarball}"; \
    test -n "${expected_sha}"; \
    archive="/tmp/octant-stage/${tarball}"; \
    test -f "${archive}"; \
    actual_sha="$(sha256sum "${archive}" | awk '{print $1}')"; \
    test "${actual_sha}" = "${expected_sha}"; \
    mkdir -p /opt/octant-headless/versions /tmp/octant-unpack; \
    tar -xzf "${archive}" -C /tmp/octant-unpack --no-same-owner; \
    top_dir="/tmp/octant-unpack/octant-${OCTANT_VERSION}-${target}"; \
    test -d "${top_dir}"; \
    test -f "${top_dir}/octant-artifact.json"; \
    mv "${top_dir}" "/opt/octant-headless/versions/${OCTANT_VERSION}"; \
    ln -s "versions/${OCTANT_VERSION}" /opt/octant-headless/current; \
    printf '{"schemaVersion":1,"owner":"container","origin":"container","ring":"%s","installedAt":"1970-01-01T00:00:00.000Z","updatedAt":"1970-01-01T00:00:00.000Z","lastHealthyVersion":"%s"}\n' \
      "${OCTANT_RING}" "${OCTANT_VERSION}" > /opt/octant-headless/installation.json; \
    chown -R root:root /opt/octant-headless; \
    chmod 0644 /opt/octant-headless/installation.json; \
    ln -s /opt/octant-headless/current/bin/octant /usr/local/bin/octant; \
    mkdir -p /data /config /state; \
    chown -R 10001:10001 /data /config /state; \
    chmod 0700 /data /config /state; \
    rm -rf /tmp/octant-stage /tmp/octant-unpack

ENV OCTANT_DATA_DIR=/data \
    OCTANT_CONFIG_DIR=/config \
    OCTANT_STATE_DIR=/state \
    OCTANT_INSTALL_ROOT=/opt/octant-headless \
    OCTANT_SERVER_PORT=4096 \
    HOME=/data

USER 10001:10001
WORKDIR /data
EXPOSE 8443
VOLUME ["/data", "/config", "/state"]
STOPSIGNAL SIGTERM

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD ["sh", "-c", "curl -fsS \"http://127.0.0.1:${OCTANT_SERVER_PORT:-4096}/health\""]

ENTRYPOINT ["/usr/local/bin/octant-entrypoint", "/opt/octant-headless/current/bin/octant"]
CMD ["server", "run"]
