FROM node:22-bookworm-slim
ARG NPM_REGISTRY=https://registry.npmmirror.com
RUN npm config set registry ${NPM_REGISTRY}
RUN set -e; \
    for i in 1 2 3 4 5 6 7 8; do apt-get update -o Acquire::Retries=3 -o Acquire::http::Timeout=30 && break || sleep 4; done; \
    for i in 1 2 3 4 5 6 7 8; do \
      apt-get install -y --no-install-recommends -o Acquire::Retries=5 -o Acquire::http::Timeout=30 \
        git python3 python3-pandas python3-openpyxl zip ca-certificates && break || sleep 4; \
    done; \
    apt-get install -y --no-install-recommends git python3 python3-pandas python3-openpyxl zip ca-certificates; \
    rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY server ./server
COPY public ./public
COPY scripts ./scripts
RUN useradd -m agent && mkdir -p /data && chown -R agent:agent /data /app
USER agent
ENV DATA_DIR=/data PORT=8080 CODEX_HOME=/data/codex-home
EXPOSE 8080
CMD ["node", "server/index.js"]
