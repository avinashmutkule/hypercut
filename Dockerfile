# ─── HYPERCUT portfolio ───────────────────────────────────────────────
# Works on any VPS with Docker. Media and database live on mounted volumes,
# so container rebuilds never touch your videos or photos.
FROM node:20-alpine

WORKDIR /app

# Install dependencies first (better layer caching)
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force

# App code
COPY . .

# Run as the unprivileged "node" user (uid 1000), never as root.
# Create the writable folders and hand them over to that user.
RUN mkdir -p /app/uploads /app/data && chown -R node:node /app/uploads /app/data
USER node

# These are mounted as volumes in docker-compose.yml — declared here so the
# container still runs standalone (`docker run` without compose).
VOLUME ["/app/uploads", "/app/data"]

ENV NODE_ENV=production
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server.js"]
