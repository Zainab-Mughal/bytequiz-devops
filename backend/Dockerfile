# ---------- ByteQuiz backend (Node.js + Express) ----------
FROM node:22-alpine

# Run in production mode
ENV NODE_ENV=production

WORKDIR /app

# Install dependencies first so this layer is cached between builds
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# Copy the application source
COPY src ./src

# Run as the non-root "node" user that ships with the image
USER node

EXPOSE 5000

# Docker marks the container healthy only when the API and database respond
HEALTHCHECK --interval=15s --start-interval=2s --timeout=5s --start-period=20s --retries=3 \
  CMD wget -qO- http://127.0.0.1:5000/api/health || exit 1

CMD ["node", "src/server.js"]
