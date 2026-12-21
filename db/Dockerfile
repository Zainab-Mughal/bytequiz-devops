# ---------- ByteQuiz database (PostgreSQL 16) ----------
# Official PostgreSQL image with the ByteQuiz schema + seed data baked in.
# On first start (empty data volume) Postgres runs every script in
# /docker-entrypoint-initdb.d/ automatically: 4 tables, 6 topics, 60 questions.
FROM postgres:16-alpine

COPY init.sql /docker-entrypoint-initdb.d/init.sql

EXPOSE 5432

# Docker marks the container healthy once PostgreSQL accepts connections
HEALTHCHECK --interval=10s --start-interval=2s --timeout=5s --start-period=30s --retries=5 \
  CMD pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" || exit 1
