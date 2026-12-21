// ByteQuiz API tests (Node.js built-in test runner, no extra packages).
// Run against a running stack:  API_URL=http://localhost npm test
const { test } = require("node:test");
const assert = require("node:assert/strict");

const BASE = (process.env.API_URL || "http://localhost:5000").replace(/\/$/, "");

async function api(path, options = {}) {
  const res = await fetch(BASE + "/api" + path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

test("health check reports API and database connected", async () => {
  const { status, body } = await api("/health");
  assert.equal(status, 200);
  assert.equal(body.status, "ok");
  assert.equal(body.database, "connected");
});

test("topics are loaded from the database (6 topics)", async () => {
  const { status, body } = await api("/topics");
  assert.equal(status, 200);
  assert.equal(body.length, 6);
  for (const t of body) assert.ok(t.question_count >= 10, `${t.slug} has 10+ questions`);
});

test("leaderboard returns a list of scores", async () => {
  const { status, body } = await api("/leaderboard?limit=5");
  assert.equal(status, 200);
  assert.ok(Array.isArray(body));
});

test("starting a quiz without a valid player name is rejected", async () => {
  const { status, body } = await api("/attempts", {
    method: "POST", body: JSON.stringify({ player: "a", topic: "docker" }),
  });
  assert.equal(status, 400);
  assert.match(body.error, /Player name/);
});

test("unknown topic is rejected", async () => {
  const { status } = await api("/attempts", {
    method: "POST", body: JSON.stringify({ player: "ci_tester", topic: "cooking" }),
  });
  assert.equal(status, 400);
});

test("a full quiz is played, scored and saved to the leaderboard", async () => {
  const player = `ci_${Date.now() % 100000}`;
  const start = await api("/attempts", {
    method: "POST", body: JSON.stringify({ player, topic: "docker" }),
  });
  assert.equal(start.status, 201);
  assert.equal(start.body.questions.length, 10);
  assert.equal(start.body.questions[0].correctIndex, undefined, "correct answers are not sent to the browser");

  for (const q of start.body.questions) {
    const ans = await api(`/attempts/${start.body.attemptId}/answers`, {
      method: "POST", body: JSON.stringify({ questionId: q.id, choice: 0, timeMs: 3000 }),
    });
    assert.equal(ans.status, 200);
    assert.equal(typeof ans.body.correct, "boolean");
  }

  const fin = await api(`/attempts/${start.body.attemptId}/finish`, { method: "POST" });
  assert.equal(fin.status, 200);
  assert.equal(fin.body.total, 10);
  assert.ok(fin.body.globalRank >= 1);

  const board = await api("/leaderboard?topic=docker&limit=50");
  assert.ok(board.body.some((row) => row.player === player), "player appears on the leaderboard");
});