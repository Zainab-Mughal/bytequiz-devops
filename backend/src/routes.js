// =========================================================
// ByteQuiz REST API
// All scoring happens on the server, so players cannot cheat by editing the page.
// =========================================================
const express = require("express");
const os = require("os");
const { pool } = require("./db");

const router = express.Router();

const QUESTIONS_PER_QUIZ = 10;
const TIME_LIMIT_MS = 20000;            // 20 seconds per question
const SERVER_NAME = process.env.SERVER_NAME || os.hostname();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Wraps async route handlers so errors reach the central error handler
const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

// Points: 100 for a correct answer + up to 50 speed bonus + streak bonus (max 50)
function calculatePoints(isCorrect, timeMs, streak) {
  if (!isCorrect) return 0;
  const speedBonus = Math.round(50 * (1 - timeMs / TIME_LIMIT_MS));
  const streakBonus = Math.min(50, 10 * (streak - 1));
  return 100 + Math.max(0, speedBonus) + Math.max(0, streakBonus);
}

// ---------- Health (used by Docker, Nginx and the AWS Load Balancer) ----------
// "manualHealthy" lets an admin mark THIS instance unhealthy on purpose (maintenance mode),
// so the ALB target group stops sending it traffic. It is kept in memory per instance.
let manualHealthy = true;

router.get("/health", wrap(async (req, res) => {
  if (!manualHealthy) {
    return res.status(503).json({ status: "unhealthy", reason: "maintenance mode (set by admin)",
      database: "unknown", server: SERVER_NAME, time: new Date().toISOString() });
  }
  try {
    await pool.query("SELECT 1");
    res.json({ status: "ok", database: "connected", server: SERVER_NAME, time: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({ status: "error", database: "disconnected", server: SERVER_NAME });
  }
}));

// ---------- Toggle this instance healthy <-> unhealthy (protected by ADMIN_KEY) ----------
// Body (optional): { "healthy": true | false }. Without a body it simply flips the state.
router.post("/admin/health-toggle", (req, res) => {
  const adminKey = process.env.ADMIN_KEY;
  if (!adminKey || req.get("x-admin-key") !== adminKey) {
    return res.status(403).json({ error: "Invalid admin key." });
  }
  manualHealthy = typeof req.body?.healthy === "boolean" ? req.body.healthy : !manualHealthy;
  console.log(`[health] ${SERVER_NAME} manually marked ${manualHealthy ? "HEALTHY" : "UNHEALTHY"}`);
  res.json({ server: SERVER_NAME, healthy: manualHealthy });
});

// ---------- Topics with question counts ----------
router.get("/topics", wrap(async (req, res) => {
  const { rows } = await pool.query(`
    SELECT t.slug, t.name, t.tagline, t.color, t.icon,
           (SELECT COUNT(*) FROM questions q WHERE q.topic_slug = t.slug)::int AS question_count,
           (SELECT COUNT(*) FROM attempts a WHERE a.topic_slug = t.slug AND a.finished_at IS NOT NULL)::int AS plays,
           (SELECT COALESCE(MAX(score), 0) FROM attempts a WHERE a.topic_slug = t.slug AND a.finished_at IS NOT NULL)::int AS top_score
    FROM topics t
    ORDER BY t.position`);
  res.json(rows);
}));

// ---------- Platform statistics ----------
router.get("/stats", wrap(async (req, res) => {
  const { rows } = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM questions)::int AS questions,
      (SELECT COUNT(*) FROM attempts WHERE finished_at IS NOT NULL)::int AS games,
      (SELECT COUNT(DISTINCT LOWER(player_name)) FROM attempts WHERE finished_at IS NOT NULL)::int AS players,
      (SELECT COALESCE(ROUND(100.0 * SUM(correct_count) / NULLIF(SUM(total_questions), 0)), 0)
         FROM attempts WHERE finished_at IS NOT NULL)::int AS accuracy`);
  res.json({ ...rows[0], server: SERVER_NAME });
}));

// ---------- Start a quiz ----------
router.post("/attempts", wrap(async (req, res) => {
  const player = String(req.body.player || "").trim().replace(/\s+/g, " ");
  const topic = String(req.body.topic || "").trim().toLowerCase();

  if (player.length < 2 || player.length > 30) {
    return res.status(400).json({ error: "Player name must be 2 to 30 characters." });
  }

  let questions;
  if (topic === "mixed") {
    ({ rows: questions } = await pool.query(
      "SELECT id, topic_slug, prompt, options, difficulty FROM questions ORDER BY random() LIMIT $1",
      [QUESTIONS_PER_QUIZ]));
  } else {
    const t = await pool.query("SELECT 1 FROM topics WHERE slug = $1", [topic]);
    if (!t.rowCount) return res.status(400).json({ error: "Unknown topic." });
    ({ rows: questions } = await pool.query(
      "SELECT id, topic_slug, prompt, options, difficulty FROM questions WHERE topic_slug = $1 ORDER BY random() LIMIT $2",
      [topic, QUESTIONS_PER_QUIZ]));
  }
  if (!questions.length) return res.status(400).json({ error: "This topic has no questions yet." });

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: [attempt] } = await client.query(
      "INSERT INTO attempts (player_name, topic_slug, total_questions) VALUES ($1, $2, $3) RETURNING id",
      [player, topic, questions.length]);
    for (let i = 0; i < questions.length; i++) {
      await client.query(
        "INSERT INTO attempt_questions (attempt_id, question_id, position) VALUES ($1, $2, $3)",
        [attempt.id, questions[i].id, i + 1]);
    }
    await client.query("COMMIT");
    // Correct answers are NOT sent to the browser
    res.status(201).json({
      attemptId: attempt.id,
      topic,
      timeLimitMs: TIME_LIMIT_MS,
      questions: questions.map((q) => ({
        id: q.id, topic: q.topic_slug, prompt: q.prompt, options: q.options, difficulty: q.difficulty,
      })),
    });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

// ---------- Submit one answer ----------
router.post("/attempts/:id/answers", wrap(async (req, res) => {
  const attemptId = req.params.id;
  if (!UUID_RE.test(attemptId)) return res.status(400).json({ error: "Invalid attempt id." });

  const questionId = Number.parseInt(req.body.questionId, 10);
  const rawChoice = req.body.choice;
  const choice = rawChoice === null || rawChoice === undefined ? null : Number.parseInt(rawChoice, 10);
  if (!Number.isInteger(questionId)) return res.status(400).json({ error: "Invalid question id." });
  if (choice !== null && !(choice >= 0 && choice <= 3)) return res.status(400).json({ error: "Choice must be 0-3 or null." });
  const timeMs = Math.min(TIME_LIMIT_MS, Math.max(0, Number(req.body.timeMs) || TIME_LIMIT_MS));

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const { rows: [attempt] } = await client.query(
      "SELECT id, finished_at FROM attempts WHERE id = $1 FOR UPDATE", [attemptId]);
    if (!attempt) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Attempt not found." }); }
    if (attempt.finished_at) { await client.query("ROLLBACK"); return res.status(409).json({ error: "This quiz is already finished." }); }

    const { rows: [row] } = await client.query(
      `SELECT aq.position, aq.answered_at, q.correct_index, q.explanation
         FROM attempt_questions aq JOIN questions q ON q.id = aq.question_id
        WHERE aq.attempt_id = $1 AND aq.question_id = $2`, [attemptId, questionId]);
    if (!row) { await client.query("ROLLBACK"); return res.status(404).json({ error: "Question is not part of this quiz." }); }
    if (row.answered_at) { await client.query("ROLLBACK"); return res.status(409).json({ error: "Question already answered." }); }

    const isCorrect = choice !== null && choice === row.correct_index;

    // Current streak = consecutive correct answers just before this one
    const { rows: previous } = await client.query(
      `SELECT is_correct FROM attempt_questions
        WHERE attempt_id = $1 AND answered_at IS NOT NULL ORDER BY position DESC`, [attemptId]);
    let streak = 0;
    for (const p of previous) { if (p.is_correct) streak++; else break; }
    streak = isCorrect ? streak + 1 : 0;

    const points = calculatePoints(isCorrect, timeMs, streak);

    await client.query(
      `UPDATE attempt_questions
          SET chosen_index = $3, is_correct = $4, time_ms = $5, points = $6, answered_at = NOW()
        WHERE attempt_id = $1 AND question_id = $2`,
      [attemptId, questionId, choice, isCorrect, timeMs, points]);
    const { rows: [totals] } = await client.query(
      `UPDATE attempts
          SET score = score + $2,
              correct_count = correct_count + $3,
              best_streak = GREATEST(best_streak, $4)
        WHERE id = $1 RETURNING score, correct_count`,
      [attemptId, points, isCorrect ? 1 : 0, streak]);
    await client.query("COMMIT");

    res.json({
      correct: isCorrect,
      correctIndex: row.correct_index,
      explanation: row.explanation,
      points,
      streak,
      score: totals.score,
      correctCount: totals.correct_count,
    });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

// ---------- Finish a quiz and get the rank ----------
router.post("/attempts/:id/finish", wrap(async (req, res) => {
  const attemptId = req.params.id;
  if (!UUID_RE.test(attemptId)) return res.status(400).json({ error: "Invalid attempt id." });

  const { rows: [a] } = await pool.query(
    `UPDATE attempts SET finished_at = COALESCE(finished_at, NOW())
      WHERE id = $1
      RETURNING id, player_name, topic_slug, total_questions, score, correct_count, best_streak, started_at, finished_at`,
    [attemptId]);
  if (!a) return res.status(404).json({ error: "Attempt not found." });

  const { rows: [r] } = await pool.query(
    `SELECT
       (SELECT COUNT(*) FROM attempts WHERE finished_at IS NOT NULL AND score > $1)::int + 1 AS global_rank,
       (SELECT COUNT(*) FROM attempts WHERE finished_at IS NOT NULL AND topic_slug = $2 AND score > $1)::int + 1 AS topic_rank,
       (SELECT COUNT(*) FROM attempts WHERE finished_at IS NOT NULL)::int AS total_games`,
    [a.score, a.topic_slug]);

  res.json({
    attemptId: a.id,
    player: a.player_name,
    topic: a.topic_slug,
    score: a.score,
    correct: a.correct_count,
    total: a.total_questions,
    accuracy: Math.round((100 * a.correct_count) / a.total_questions),
    bestStreak: a.best_streak,
    durationSec: Math.round((new Date(a.finished_at) - new Date(a.started_at)) / 1000),
    globalRank: r.global_rank,
    topicRank: r.topic_rank,
    totalGames: r.total_games,
  });
}));

// ---------- Review answers (only after the quiz is finished) ----------
router.get("/attempts/:id", wrap(async (req, res) => {
  const attemptId = req.params.id;
  if (!UUID_RE.test(attemptId)) return res.status(400).json({ error: "Invalid attempt id." });
  const { rows: [a] } = await pool.query("SELECT finished_at FROM attempts WHERE id = $1", [attemptId]);
  if (!a) return res.status(404).json({ error: "Attempt not found." });
  if (!a.finished_at) return res.status(403).json({ error: "Finish the quiz to see the answers." });
  const { rows } = await pool.query(
    `SELECT aq.position, q.prompt, q.options, q.correct_index, q.explanation,
            aq.chosen_index, aq.is_correct, aq.points, aq.time_ms
       FROM attempt_questions aq JOIN questions q ON q.id = aq.question_id
      WHERE aq.attempt_id = $1 ORDER BY aq.position`, [attemptId]);
  res.json(rows);
}));

// ---------- Leaderboard ----------
router.get("/leaderboard", wrap(async (req, res) => {
  const topic = String(req.query.topic || "all").toLowerCase();
  const limit = Math.min(50, Math.max(1, Number.parseInt(req.query.limit, 10) || 10));
  const params = [limit];
  let filter = "";
  if (topic !== "all") { params.push(topic); filter = "AND topic_slug = $2"; }
  const { rows } = await pool.query(
    `SELECT id, player_name AS player, topic_slug AS topic, score, correct_count AS correct,
            total_questions AS total, best_streak AS "bestStreak", finished_at AS "finishedAt"
       FROM attempts
      WHERE finished_at IS NOT NULL ${filter}
      ORDER BY score DESC, finished_at ASC
      LIMIT $1`, params);
  res.json(rows);
}));

// ---------- Add a question (protected by ADMIN_KEY from the .env file) ----------
router.post("/questions", wrap(async (req, res) => {
  const adminKey = process.env.ADMIN_KEY;
  if (!adminKey || req.get("x-admin-key") !== adminKey) {
    return res.status(403).json({ error: "Invalid admin key." });
  }
  const { topic, prompt, options, correctIndex, explanation = "", difficulty = 1 } = req.body;
  if (!Array.isArray(options) || options.length !== 4 || options.some((o) => !String(o).trim())) {
    return res.status(400).json({ error: "Provide exactly 4 non-empty options." });
  }
  if (!String(prompt || "").trim()) return res.status(400).json({ error: "Question text is required." });
  const ci = Number.parseInt(correctIndex, 10);
  if (!(ci >= 0 && ci <= 3)) return res.status(400).json({ error: "correctIndex must be 0-3." });
  const t = await pool.query("SELECT 1 FROM topics WHERE slug = $1", [topic]);
  if (!t.rowCount) return res.status(400).json({ error: "Unknown topic." });

  const { rows: [q] } = await pool.query(
    `INSERT INTO questions (topic_slug, prompt, options, correct_index, explanation, difficulty)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, topic_slug, prompt`,
    [topic, String(prompt).trim().slice(0, 300), options.map((o) => String(o).trim().slice(0, 200)),
     ci, String(explanation).slice(0, 400), Math.min(3, Math.max(1, Number(difficulty) || 1))]);
  res.status(201).json(q);
}));

module.exports = router;
