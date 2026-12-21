// Database connection pool for PostgreSQL.
// Connection details come from environment variables set in docker-compose.yml.
const { Pool } = require("pg");

const pool = new Pool({
  host: process.env.DB_HOST || "db",
  port: Number(process.env.DB_PORT || 5432),
  user: process.env.DB_USER || "bytequiz",
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME || "bytequiz",
  max: 10,
  idleTimeoutMillis: 30000,
});

pool.on("error", (err) => {
  console.error("[db] unexpected pool error:", err.message);
});

// Waits until the database accepts connections (useful on first start-up).
async function waitForDatabase(retries = 20, delayMs = 2000) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await pool.query("SELECT 1");
      console.log("[db] connected");
      return;
    } catch (err) {
      console.log(`[db] waiting for database (attempt ${attempt}/${retries}): ${err.message}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw new Error("Database not reachable");
}

module.exports = { pool, waitForDatabase };
