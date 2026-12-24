FROM oven/bun:1.5.0-alpine
USER root
RUN apk add --no-cache qemu-system-x86_64 qemu-img
WORKDIR /app
COPY --chmod=0444 runner.js .
USER bun
ENTRYPOINT ["bun","runner.js"]
