# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM golang:1.27-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS gate
WORKDIR /src
COPY go.mod main.go control.go usage.go audit.go ingress.go ./
ARG TARGETOS
ARG TARGETARCH
RUN CGO_ENABLED=0 GOOS="$TARGETOS" GOARCH="$TARGETARCH" go build -trimpath -buildvcs=false -ldflags="-s -w" -o /out/socks5-access .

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
COPY --from=gate /usr/local/go/LICENSE /runtime/usr/share/doc/golang/copyright
# HAProxy's license is identical across the 3.2 release series.
ADD --chmod=0644 --checksum=sha256:0717ca51fceaa25ac9e5ccc62e0c727dcf27796057201fb5fded56a25ff6ca28 https://raw.githubusercontent.com/haproxy/haproxy/v3.2.0/LICENSE /runtime/usr/share/doc/haproxy/copyright
COPY LICENSE /runtime/usr/share/doc/mikrotik-socks5-access/copyright

FROM scratch
COPY --from=runtime /runtime/ /
LABEL org.opencontainers.image.title="MikroTik SOCKS5 Access" \
      org.opencontainers.image.description="SOCKS5 with per-account policy, RADIUS authentication and TLS" \
      org.opencontainers.image.source="https://github.com/mikrotik-mcp/mikrotik-mcp"
EXPOSE 1080/tcp
ENTRYPOINT ["/bin/bash", "/opt/socks5-access/start-socks"]
