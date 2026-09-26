# ---------- web (back office + platform console) ----------
FROM node:22-alpine AS web
WORKDIR /web
COPY web/package.json web/package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY web/ ./
RUN npm run build

# ---------- api ----------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-alpine
# postgresql16-client is what takes the backups: pg_dump to write one, pg_restore/psql to prove it
RUN apk add --no-cache curl tzdata postgresql16-client
ENV NODE_ENV=production TZ=Africa/Cairo MEDIA_DIR=/data/media
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=web /web/dist ./web/dist
COPY migrations ./migrations
COPY package.json ./
RUN mkdir -p /data/media /data/backups && chown -R node:node /data
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s CMD curl -fsS http://localhost:3000/health || exit 1
CMD ["node", "dist/index.js"]
