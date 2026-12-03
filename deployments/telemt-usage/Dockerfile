# syntax=docker/dockerfile:1
ARG TARGETARCH
FROM scratch AS archive-amd64
ADD --checksum=sha256:f1591635849e0aad31f147692b21726da2f49499aae3ece79f8760c92925133a https://github.com/telemt/telemt/releases/download/3.5.17/telemt-x86_64-linux-musl.tar.gz /telemt.tar.gz

FROM scratch AS archive-arm64
ADD --checksum=sha256:c80b0159b41cf410b2a87cf62676d67a16a537bd7207602b60dd9ce56e14d1f6 https://github.com/telemt/telemt/releases/download/3.5.17/telemt-aarch64-linux-musl.tar.gz /telemt.tar.gz

FROM archive-${TARGETARCH} AS archive

FROM alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2 AS runtime
RUN apk add --no-cache bash ca-certificates haproxy stunnel tini \
    && mkdir -p /data /usr/local/bin
RUN --mount=from=archive,source=/telemt.tar.gz,target=/tmp/telemt.tar.gz \
    tar -xzf /tmp/telemt.tar.gz -C /usr/local/bin telemt \
    && chmod 0755 /usr/local/bin/telemt
ADD --chmod=0644 --checksum=sha256:c18e6fce5574fb3c5a19c38e2cc875e9101172c98a67aa1b87004752325994e1 https://raw.githubusercontent.com/telemt/telemt/66708d2866f3f3a4541c4fa67984d408e71a8af4/LICENSE /usr/share/doc/telemt/LICENSE
COPY --chmod=0755 start-mtproxy /usr/local/bin/start-mtproxy
COPY --chmod=0644 haproxy.cfg /etc/telemt-usage/haproxy.cfg
COPY --chmod=0644 stunnel.conf /etc/mtproxy-admin.conf

# Give RouterOS a single filesystem layer to unpack.
FROM scratch
COPY --from=runtime / /
LABEL org.opencontainers.image.title="MikroTik MCP Telemt usage gateway" \
      org.opencontainers.image.description="Independent packaging of Telemt 3.5.17 with a private HTTPS API and authenticated usage counters" \
      org.opencontainers.image.source="https://github.com/mikrotik-mcp/mikrotik-mcp"
EXPOSE 2443/tcp 9444/tcp
ENTRYPOINT ["/sbin/tini", "--", "/bin/bash", "/usr/local/bin/start-mtproxy", "--run"]
