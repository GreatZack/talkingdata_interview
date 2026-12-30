FROM node:22-bookworm-slim
ARG NPM_REGISTRY=https://registry.npmmirror.com
RUN npm config set registry ${NPM_REGISTRY}
RUN apt-get update && apt-get install -y --no-install-recommends \
    git python3 python3-pandas python3-openpyxl zip ca-certificates \
    && rm -rf /var/lib/apt/lists/*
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
