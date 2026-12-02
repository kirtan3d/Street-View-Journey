# Street View Journey — production container
FROM node:22-alpine

# dumb-init forwards SIGTERM cleanly; ttf-dejavu supplies bold sans-serif overlay fonts
RUN apk add --no-cache dumb-init ttf-dejavu

WORKDIR /app

# Install dependencies first for better layer caching
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY config.js ./
COPY server ./server
COPY public ./public

# Writable scratch space (temp/) and persistent SQLite + outputs storage (data/)
RUN mkdir -p /app/temp /app/data/outputs
ENV NODE_ENV=production \
    PORT=3000 \
    TEMP_DIR=/app/temp \
    DATA_DIR=/app/data

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD wget -qO- http://127.0.0.1:3000/health || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "server/index.js"]
