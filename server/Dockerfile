# ============================================
# VELT Server - Multi-stage Dockerfile
# Target: < 20MB final image
# ============================================

# Stage 1: Build
FROM golang:1.22-alpine AS builder

WORKDIR /build

RUN apk add --no-cache ca-certificates

# Copy go mod files first (cache layer)
COPY go.mod go.sum ./
RUN go mod download

COPY . .

# CGO_ENABLED=0: static binary
# -ldflags="-w -s": strip debug info and symbols
ARG VERSION=dev
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build \
    -ldflags="-w -s -X main.version=${VERSION}" \
    -o velt-server \
    ./cmd/server

# Stage 2: Runtime (distroless, minimal attack surface)
FROM gcr.io/distroless/static-debian12

WORKDIR /app

COPY --from=builder /build/velt-server .
COPY --from=builder /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/

USER 10001:10001

# Port is configurable via PORT env var
EXPOSE 8080

# Requires the server to implement a "-health" flag (FASE 1)
HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD ["/app/velt-server", "-health"]

ENTRYPOINT ["/app/velt-server"]