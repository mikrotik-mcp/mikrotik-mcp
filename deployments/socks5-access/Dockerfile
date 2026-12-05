# syntax=docker/dockerfile:1
FROM rust:1.96-alpine AS gate
WORKDIR /src
COPY rust/Cargo.toml rust/Cargo.lock ./
COPY rust/src ./src
RUN cargo build --release --locked && mkdir -p /out/licenses && cp target/release/socks5-access /out/socks5-access \
    && for dep in /usr/local/cargo/registry/src/*/*; do \
        dest="/out/licenses/${dep##*/}"; mkdir -p "$dest"; \
        for f in "$dep"/LICENSE* "$dep"/COPYING* "$dep"/NOTICE*; do [ ! -f "$f" ] || cp "$f" "$dest/"; done; \
    done

FROM scratch AS gate-binary
COPY --from=gate /out/socks5-access /socks5-access

FROM haproxy:3.2-trixie@sha256:1333a4043a1ede2a5573958dc4cd640248c14f67d046b4db25b7d089ab0dc30f AS haproxy

FROM ubuntu:26.04@sha256:a8417def3fc37c2d8cf513fe69ef871d415a45a27847779fae461c5047710edd AS runtime
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends \
        dante-server liblua5.4-0 libpam-modules libpam-radius-auth libpcre2-8-0 netbase openssl tini \
    && rm -rf /var/lib/apt/lists/*
COPY --from=haproxy /usr/local/sbin/haproxy /usr/local/sbin/haproxy
COPY build-runtime /tmp/build-runtime
RUN /bin/sh /tmp/build-runtime
COPY pam-sockd /runtime/etc/pam.d/sockd
COPY haproxy.cfg /runtime/opt/socks5-access/
COPY --chmod=0755 start-socks /runtime/opt/socks5-access/start-socks
COPY --from=gate /out/socks5-access /runtime/opt/socks5-access/socks5-access
COPY --from=gate /out/licenses /runtime/usr/share/doc/socks5-access/licenses
# HAProxy's license is identical across the 3.2 release series.
ADD --chmod=0644 --checksum=sha256:0717ca51fceaa25ac9e5ccc62e0c727dcf27796057201fb5fded56a25ff6ca28 https://raw.githubusercontent.com/haproxy/haproxy/v3.2.0/LICENSE /runtime/usr/share/doc/haproxy/copyright
COPY LICENSE /runtime/usr/share/doc/mikrotik-socks5-access/copyright

FROM scratch
COPY --from=runtime /runtime/ /
LABEL org.opencontainers.image.title="MikroTik SOCKS5 Access" \
      org.opencontainers.image.description="SOCKS5 with per-account policy, RADIUS authentication and TLS" \
      org.opencontainers.image.authors="Ali Torki" \
      org.opencontainers.image.source="https://github.com/mikrotik-mcp/mikrotik-mcp"
EXPOSE 1080/tcp
ENTRYPOINT ["/bin/bash", "/opt/socks5-access/start-socks"]
