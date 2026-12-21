// ByteQuiz API server entry point.
const express = require("express");
const routes = require("./routes");
const { pool, waitForDatabase } = require("./db");

const app = express();
const PORT = Number(process.env.PORT || 5000);

app.disable("x-powered-by");
app.use(express.json({ limit: "10kb" }));

// Simple request logger (visible with: docker compose logs -f backend)
app.use((req, res, next) => {
  const start = Date.now();
  res.on("finish", () => {
    console.log(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - start}ms`);
  });
  next();
});

app.use("/api", routes);

app.use((req, res) => res.status(404).json({ error: "Not found" }));

// Central error handler
app.use((err, req, res, next) => {
  console.error("[error]", err.message);
  res.status(500).json({ error: "Something went wrong on the server." });
});

let server;

async function start() {
  await waitForDatabase();
  server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`[api] ByteQuiz API listening on port ${PORT}`);
  });
}

// Graceful shutdown when Docker stops the container
function shutdown(signal) {
  console.log(`[api] received ${signal}, shutting down`);
  if (server) server.close(() => pool.end().then(() => process.exit(0)));
  else process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

start().catch((err) => {
  console.error("[api] failed to start:", err.message);
  process.exit(1);
});
