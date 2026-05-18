# ============================================================
# Stage 1 – Build the Go tfparser binary
# ============================================================
FROM golang:1.21-alpine AS go-builder

WORKDIR /build
COPY go.mod ./
COPY cmd/ ./cmd/
RUN go build -ldflags="-s -w" -o tfparser ./cmd/tfparser/main.go

# ============================================================
# Stage 2 – Node.js application
# ============================================================
FROM node:20-alpine

# Install Terraform CLI required by the runtime server process
ARG TERRAFORM_VERSION=1.7.5
ARG TARGETARCH
RUN apk add --no-cache curl unzip ca-certificates && \
    case "${TARGETARCH:-$(uname -m)}" in \
      amd64|x86_64) TF_ARCH="amd64" ;; \
      arm64|aarch64) TF_ARCH="arm64" ;; \
      *) echo "Unsupported architecture: ${TARGETARCH:-$(uname -m)}" >&2; exit 1 ;; \
    esac && \
    curl -fsSL "https://releases.hashicorp.com/terraform/${TERRAFORM_VERSION}/terraform_${TERRAFORM_VERSION}_linux_${TF_ARCH}.zip" \
      -o /tmp/tf.zip && \
    unzip /tmp/tf.zip -d /usr/local/bin/ && \
    rm /tmp/tf.zip && \
    terraform version

# Copy Go binary from build stage
COPY --from=go-builder /build/tfparser /usr/local/bin/tfparser
RUN chmod +x /usr/local/bin/tfparser

# App dependencies
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev

# Application source
COPY src/ ./src/

# Terraform data mount point
RUN mkdir -p /terraform
VOLUME ["/terraform"]

# Configurable port (default 3000)
ENV PORT=3000 \
    TF_DATA_DIR=/terraform \
    TFPARSER_BIN=/usr/local/bin/tfparser \
    NODE_ENV=production

EXPOSE ${PORT}

HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://localhost:${PORT}/api/info || exit 1

CMD ["node", "src/server/index.js"]
