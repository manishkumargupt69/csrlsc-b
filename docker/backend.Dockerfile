FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci \
    && npm install --no-save --no-package-lock --no-audit --no-fund form-data mkdirp@^1.0.4 uuid@^9.0.1

COPY prisma ./prisma
RUN npx prisma generate

COPY app.js ./
COPY bin ./bin
COPY app ./app
COPY docs ./docs
COPY labels ./labels
COPY locales ./locales
COPY tools ./tools

RUN mkdir -p /app/uploads /app/files /app/logs

ENV NODE_ENV=production
ENV PORT=5014

EXPOSE 5014

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD curl -fsS http://localhost:5014/test-version || exit 1

CMD ["node", "bin/run.js"]
