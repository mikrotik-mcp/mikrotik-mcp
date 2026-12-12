# syntax=docker/dockerfile:1
# The public account portal, Telegram and SOCKS5 use one deployment context.
FROM rust:1.96-alpine AS rust-workspace
WORKDIR /src

# Install only required build dependencies (gzip is used by build.rs to precompress static assets)
RUN apk add --no-cache musl-dev gzip

COPY Cargo.toml Cargo.lock ./
COPY crates ./crates
COPY assets/pwa ./assets/pwa

# The release profile (fat LTO, one codegen unit, strip) lives in Cargo.toml.
ARG TARGETARCH
RUN --mount=type=cache,target=/usr/local/cargo/registry,id=portal-cargo-registry-${TARGETARCH} \
    --mount=type=cache,target=/src/target,id=portal-build-${TARGETARCH} \
    cargo build --locked --release --workspace \
    && mkdir -p /out/licenses \
    && cp target/release/whatsapp-portal target/release/socks5-access /out/ \
    && for dep in /usr/local/cargo/registry/src/*/*; do \
        dest="/out/licenses/${dep##*/}"; mkdir -p "$dest"; \
        for f in "$dep"/LICENSE* "$dep"/COPYING* "$dep"/NOTICE*; do [ ! -f "$f" ] || cp "$f" "$dest/"; done; \
    done

FROM scratch AS gate-binary
COPY --from=rust-workspace /out/socks5-access /socks5-access

FROM haproxy:3.2-trixie@sha256:1333a4043a1ede2a5573958dc4cd640248c14f67d046b4db25b7d089ab0dc30f AS haproxy

FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd AS socks5-runtime
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        dante-server liblua5.4-0 libpam-modules libpam-radius-auth libpcre2-8-0 netbase openssl tini \
    && rm -rf /var/lib/apt/lists/*
COPY --from=haproxy /usr/local/sbin/haproxy /usr/local/sbin/haproxy
COPY relays/socks5/build-runtime /tmp/build-runtime
RUN /bin/sh /tmp/build-runtime
COPY relays/socks5/pam-sockd /runtime/etc/pam.d/sockd
COPY relays/socks5/haproxy.cfg /runtime/opt/socks5-access/
COPY --chmod=0755 relays/socks5/start-socks /runtime/opt/socks5-access/start-socks
COPY --from=rust-workspace /out/socks5-access /runtime/opt/socks5-access/socks5-access
COPY --from=rust-workspace /out/licenses /runtime/usr/share/doc/socks5-access/licenses
# HAProxy's license is identical across the 3.2 release series.
ADD --chmod=0644 --checksum=sha256:0717ca51fceaa25ac9e5ccc62e0c727dcf27796057201fb5fded56a25ff6ca28 https://raw.githubusercontent.com/haproxy/haproxy/v3.2.0/LICENSE /runtime/usr/share/doc/haproxy/copyright
COPY relays/socks5/LICENSE /runtime/usr/share/doc/mikrotik-socks5-access/copyright

FROM scratch AS socks5
COPY --from=socks5-runtime /runtime/ /
LABEL org.opencontainers.image.title="MikroTik SOCKS5 Access" \
      org.opencontainers.image.description="SOCKS5 with per-account policy, RADIUS authentication and TLS" \
      org.opencontainers.image.authors="Ali Torki" \
      org.opencontainers.image.source="https://github.com/mikrotik-mcp/mikrotik-mcp"
EXPOSE 1080/tcp
ENTRYPOINT ["/bin/bash", "/opt/socks5-access/start-socks"]

FROM rust:1.96-alpine3.23@sha256:14b9b5f47dcc6644d0f0c1b35a2c2c5d0124f67159aaee28a348627523459b55 AS telemt
RUN apk add --no-cache build-base cmake perl linux-headers
WORKDIR /src
ADD --checksum=sha256:45b8bab22b0c9b1de568d6c03d24812d3c43dd9a1628cbf105fd9b90800443f3 https://codeload.github.com/telemt/telemt/tar.gz/refs/tags/3.5.17 /tmp/telemt.tar.gz
COPY relays/telegram/session-control.patch relays/telegram/session-audit.patch /tmp/
RUN tar xzf /tmp/telemt.tar.gz --strip-components=1 \
    && patch -p1 < /tmp/session-control.patch && patch -p1 < /tmp/session-audit.patch
COPY relays/telegram/session_audit.rs src/proxy/session_audit.rs
ARG TARGETARCH
RUN --mount=type=cache,target=/usr/local/cargo/registry,id=telemt-cargo-registry-${TARGETARCH} \
    --mount=type=cache,target=/src/target,id=telemt-build-${TARGETARCH} \
    CARGO_PROFILE_RELEASE_LTO=thin CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo build --locked --release --bin telemt \
    && cp target/release/telemt /usr/local/bin/telemt && strip /usr/local/bin/telemt

FROM alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2 AS telegram-runtime
RUN apk add --no-cache bash ca-certificates haproxy stunnel tini \
    && mkdir -p /data /usr/local/bin
COPY --from=telemt /usr/local/bin/telemt /usr/local/bin/telemt
ADD --chmod=0644 --checksum=sha256:c18e6fce5574fb3c5a19c38e2cc875e9101172c98a67aa1b87004752325994e1 https://raw.githubusercontent.com/telemt/telemt/66708d2866f3f3a4541c4fa67984d408e71a8af4/LICENSE /usr/share/doc/telemt/LICENSE
COPY --chmod=0755 relays/telegram/start-mtproxy /usr/local/bin/start-mtproxy
COPY --chmod=0644 relays/telegram/haproxy.cfg /etc/telemt-usage/haproxy.cfg
COPY --chmod=0644 relays/telegram/stunnel.conf /etc/mtproxy-admin.conf

# Give RouterOS a single filesystem layer to unpack
FROM scratch AS telegram
COPY --from=telegram-runtime / /
LABEL org.opencontainers.image.title="MikroTik MCP Telemt usage gateway" \
      org.opencontainers.image.description="Telemt 3.5.17 with a private HTTPS API, per-user usage and an authenticated connection audit" \
      org.opencontainers.image.authors="Ali Torki" \
      org.opencontainers.image.source="https://github.com/mikrotik-mcp/mikrotik-mcp"
EXPOSE 2443/tcp 9444/tcp
ENTRYPOINT ["/sbin/tini", "--", "/bin/bash", "/usr/local/bin/start-mtproxy", "--run"]

FROM alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2 AS portal-runtime
RUN apk add --no-cache bash ca-certificates curl haproxy openssl tini \
    && mkdir -p /run/whatsapp-usage /usr/local/lib/whatsapp-proxy
ADD --chmod=0755 --checksum=sha256:ff80888ca5f3511ed4084286d6ba4b1b3494cb1f4bc0e5193a1b0d25ceee6242 https://raw.githubusercontent.com/WhatsApp/proxy/f48d4b1271e01f61674d5e20980dd06d2e002857/proxy/src/generate-certs.sh /usr/local/lib/whatsapp-proxy/generate-certs.sh
ADD --chmod=0644 --checksum=sha256:da6d3703ed11cbe42bd212c725957c98da23cbff1998c05fa4b3d976d1a58e93 https://raw.githubusercontent.com/WhatsApp/proxy/f48d4b1271e01f61674d5e20980dd06d2e002857/LICENSE /usr/share/doc/whatsapp-proxy/LICENSE
COPY --chmod=0644 relays/whatsapp/haproxy.cfg relays/whatsapp/counters.awk /usr/local/lib/whatsapp-proxy/
COPY --chmod=0755 relays/whatsapp/start-proxy /usr/local/bin/start-proxy
COPY --from=rust-workspace /out/whatsapp-portal /usr/local/bin/whatsapp-portal
COPY --from=rust-workspace /out/licenses /usr/share/doc/whatsapp-portal/licenses

FROM scratch AS portal
COPY --from=portal-runtime / /
LABEL org.opencontainers.image.title="MikroTik MCP Portal Atlas" \
      org.opencontainers.image.description="Official MikroTik MCP account portal for RADIUS sign-in, personal VPN profiles, proxy access, device management and usage reports" \
      org.opencontainers.image.authors="Ali Torki" \
      org.opencontainers.image.version="1.7.0" \
      org.opencontainers.image.url="https://mikrotik-mcp.usestrict.dev/docs/guides/proxy-portal" \
      org.opencontainers.image.source="https://github.com/mikrotik-mcp/mikrotik-mcp"
EXPOSE 443/tcp 5222/tcp 587/tcp 8443/tcp 80/tcp
ENTRYPOINT ["/sbin/tini", "-g", "--", "/usr/local/bin/start-proxy"]
