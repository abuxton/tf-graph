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

# Install terraform
ARG TERRAFORM_VERSION=1.7.5
RUN apk add --no-cache curl unzip && \
    ARCH=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/') && \
    curl -fsSL "https://releases.hashicorp.com/terraform/${TERRAFORM_VERSION}/terraform_${TERRAFORM_VERSION}_linux_${ARCH}.zip" \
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
