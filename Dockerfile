# ==================== Stage 1: Build Frontend & Standalone Web Server ====================
FROM node:22-slim AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html tsconfig.json tsconfig.electron.json vite.config.ts ./
COPY shared ./shared
COPY core ./core
COPY server ./server
COPY src ./src
COPY scripts/build-server.mjs ./scripts/build-server.mjs

RUN npm run build:web && npm run build:server

# ==================== Stage 2: Minimal Runtime Image ====================
FROM node:22-slim AS runtime

WORKDIR /app

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3456 \
    MOXU_DATA_DIR=/data

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY website ./website

RUN mkdir -p /data

VOLUME ["/data"]
EXPOSE 3456

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3456) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist-server/index.mjs"]
