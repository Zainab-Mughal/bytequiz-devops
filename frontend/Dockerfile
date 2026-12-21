# ---------- ByteQuiz frontend (Nginx serving static files) ----------
FROM nginx:1.27-alpine

# Replace the default Nginx site with our config (serves files + proxies /api)
RUN rm /etc/nginx/conf.d/default.conf
COPY nginx.conf /etc/nginx/conf.d/bytequiz.conf

# Copy the website
COPY public /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=15s --start-interval=2s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1/healthz || exit 1
