# syntax=docker/dockerfile:1
FROM rust:1.96-alpine3.23@sha256:14b9b5f47dcc6644d0f0c1b35a2c2c5d0124f67159aaee28a348627523459b55 AS telemt
RUN apk add --no-cache build-base cmake perl linux-headers
WORKDIR /src
ADD --checksum=sha256:45b8bab22b0c9b1de568d6c03d24812d3c43dd9a1628cbf105fd9b90800443f3 https://codeload.github.com/telemt/telemt/tar.gz/refs/tags/3.5.17 /tmp/telemt.tar.gz
COPY session-control.patch session-audit.patch /tmp/
RUN tar xzf /tmp/telemt.tar.gz --strip-components=1 \
    && patch -p1 < /tmp/session-control.patch && patch -p1 < /tmp/session-audit.patch
COPY session_audit.rs src/proxy/session_audit.rs
ARG TARGETARCH
RUN --mount=type=cache,target=/usr/local/cargo/registry \
    --mount=type=cache,target=/src/target,id=telemt-build-${TARGETARCH} \
    CARGO_PROFILE_RELEASE_LTO=thin CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16 cargo build --locked --release --bin telemt \
    && cp target/release/telemt /usr/local/bin/telemt && strip /usr/local/bin/telemt

FROM alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2 AS runtime
RUN apk add --no-cache bash ca-certificates haproxy stunnel tini \
    && mkdir -p /data /usr/local/bin
COPY --from=telemt /usr/local/bin/telemt /usr/local/bin/telemt
ADD --chmod=0644 --checksum=sha256:c18e6fce5574fb3c5a19c38e2cc875e9101172c98a67aa1b87004752325994e1 https://raw.githubusercontent.com/telemt/telemt/66708d2866f3f3a4541c4fa67984d408e71a8af4/LICENSE /usr/share/doc/telemt/LICENSE
COPY --chmod=0755 start-mtproxy /usr/local/bin/start-mtproxy
COPY --chmod=0644 haproxy.cfg /etc/telemt-usage/haproxy.cfg
COPY --chmod=0644 stunnel.conf /etc/mtproxy-admin.conf

# Give RouterOS a single filesystem layer to unpack.
FROM scratch
COPY --from=runtime / /
LABEL org.opencontainers.image.title="MikroTik MCP Telemt usage gateway" \
      org.opencontainers.image.description="Telemt 3.5.17 with a private HTTPS API, per-user usage and an authenticated connection audit" \
      org.opencontainers.image.source="https://github.com/mikrotik-mcp/mikrotik-mcp"
EXPOSE 2443/tcp 9444/tcp
ENTRYPOINT ["/sbin/tini", "--", "/bin/bash", "/usr/local/bin/start-mtproxy", "--run"]
