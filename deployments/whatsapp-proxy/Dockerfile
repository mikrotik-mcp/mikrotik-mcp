# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM golang:1.27-alpine@sha256:70bd7ddea8b6cbe5d6943cde279d6b67feb10cc924fb9100d1d8757c1575b280 AS portal
WORKDIR /src
COPY portal/go.mod portal/go.sum ./
RUN go mod download
COPY portal/*.go portal/form.html ./
COPY portal/pwa/ ./pwa/
ARG TARGETOS
ARG TARGETARCH
RUN CGO_ENABLED=0 GOOS="$TARGETOS" GOARCH="$TARGETARCH" go build -trimpath -buildvcs=false -ldflags="-s -w" -o /out/whatsapp-portal . \
    && mkdir -p /out/licenses \
    && go list -m -f '{{if .Dir}}{{.Dir}}{{end}}' all | while read -r dir; do \
        case "$dir" in /go/pkg/mod/*) \
            dest="/out/licenses/${dir#/go/pkg/mod/}"; mkdir -p "$dest"; \
            for f in "$dir"/LICENSE* "$dir"/COPYING* "$dir"/NOTICE*; do [ ! -f "$f" ] || cp "$f" "$dest/"; done;; esac; \
        done \
    && cp /usr/local/go/LICENSE /out/licenses/Go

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
      org.opencontainers.image.description="WhatsApp chat and media proxy with an HTTPS RADIUS portal, IP access leases and private usage snapshots" \
      org.opencontainers.image.version="1.2.0" \
      org.opencontainers.image.source="https://github.com/mikrotik-mcp/mikrotik-mcp"
EXPOSE 443/tcp 5222/tcp 587/tcp 8443/tcp 80/tcp
ENTRYPOINT ["/sbin/tini", "-g", "--", "/usr/local/bin/start-proxy"]
