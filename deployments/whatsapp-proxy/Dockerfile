# syntax=docker/dockerfile:1
FROM rust:1.96-alpine AS portal
WORKDIR /src/rust
COPY rust/Cargo.toml rust/Cargo.lock rust/build.rs ./
COPY rust/src ./src
COPY rust/templates ./templates
COPY rust/central ./central
COPY portal/pwa ../portal/pwa
RUN cargo build --locked --release && mkdir -p /out/licenses && cp target/release/whatsapp-portal /out/whatsapp-portal \
    && for dep in /usr/local/cargo/registry/src/*/*; do \
        dest="/out/licenses/${dep##*/}"; mkdir -p "$dest"; \
        for f in "$dep"/LICENSE* "$dep"/COPYING* "$dep"/NOTICE*; do [ ! -f "$f" ] || cp "$f" "$dest/"; done; \
    done

FROM alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2 AS runtime
RUN apk add --no-cache bash ca-certificates curl haproxy openssl tini \
    && mkdir -p /run/whatsapp-usage /usr/local/lib/whatsapp-proxy
ADD --chmod=0755 --checksum=sha256:ff80888ca5f3511ed4084286d6ba4b1b3494cb1f4bc0e5193a1b0d25ceee6242 https://raw.githubusercontent.com/WhatsApp/proxy/f48d4b1271e01f61674d5e20980dd06d2e002857/proxy/src/generate-certs.sh /usr/local/lib/whatsapp-proxy/generate-certs.sh
ADD --chmod=0644 --checksum=sha256:da6d3703ed11cbe42bd212c725957c98da23cbff1998c05fa4b3d976d1a58e93 https://raw.githubusercontent.com/WhatsApp/proxy/f48d4b1271e01f61674d5e20980dd06d2e002857/LICENSE /usr/share/doc/whatsapp-proxy/LICENSE
COPY --chmod=0644 haproxy.cfg counters.awk /usr/local/lib/whatsapp-proxy/
COPY --chmod=0755 start-proxy /usr/local/bin/start-proxy
COPY --from=portal /out/whatsapp-portal /usr/local/bin/whatsapp-portal
COPY --from=portal /out/licenses /usr/share/doc/whatsapp-portal/licenses

FROM scratch
COPY --from=runtime / /
LABEL org.opencontainers.image.title="WhatsApp Proxy for MikroTik MCP" \
      org.opencontainers.image.description="Rust WhatsApp chat and media relay and central RADIUS account portal for personal VPN profiles, proxy access, devices and usage reports" \
      org.opencontainers.image.authors="Ali Torki" \
      org.opencontainers.image.version="1.2.0" \
      org.opencontainers.image.source="https://github.com/mikrotik-mcp/mikrotik-mcp"
EXPOSE 443/tcp 5222/tcp 587/tcp 8443/tcp 80/tcp
ENTRYPOINT ["/sbin/tini", "-g", "--", "/usr/local/bin/start-proxy"]
