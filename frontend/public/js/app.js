/* =========================================================
   app.js — ByteQuiz application logic
   Every request goes to /api/... and Nginx forwards it to the backend container.
   ========================================================= */
(function () {
  "use strict";

  const { $, $$, escapeHtml, icon, avatar, toast, countUp, transition, observeReveals, tilt, typeTerminal, confetti, pointsPop, store } = window.UI;

  const LETTERS = ["A", "B", "C", "D"];
  const DIFFICULTY = { 1: "● ○ ○  easy", 2: "● ● ○  medium", 3: "● ● ●  hard" };
  const MIXED = { slug: "mixed", name: "Mixed Mode", tagline: "10 random questions from every track", color: "#a78bfa", icon: "shuffle" };
  const RING_LENGTH = 2 * Math.PI * 52;

  const state = {
    topics: [],
    selectedTopic: null,
    quiz: null,          // { attemptId, topic, questions, index, timeLimitMs, startedAt, answered, score, results[] }
    timerFrame: null,
    lastAttemptId: store.get("bq:lastAttempt"),
    lbTopic: "all",
  };

  /* ================= API ================= */
  async function api(path, options = {}) {
    const res = await fetch(`/api${path}`, {
      ...options,
      headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  const topicBySlug = (slug) => (slug === "mixed" ? MIXED : state.topics.find((t) => t.slug === slug) || MIXED);

  /* ================= Status + stats ================= */
  async function checkHealth() {
    const pill = $("#status");
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      const h = await res.json().catch(() => ({}));
      if (h.server) $("#server-name").textContent = h.server;
      if (res.ok) {
        pill.className = "status is-live";
        $("#status-text").textContent = "api · db online";
        $("#health-state").textContent = "HEALTHY";
        $("#health-state").className = "health-state is-ok";
      } else if (h.status === "unhealthy") {
        pill.className = "status is-maint";
        $("#status-text").textContent = "unhealthy · maintenance";
        $("#health-state").textContent = "UNHEALTHY";
        $("#health-state").className = "health-state is-bad";
      } else {
        throw new Error("down");
      }
    } catch (e) {
      pill.className = "status is-down";
      $("#status-text").textContent = "api offline";
    }
  }

  // Admin: flip THIS instance between healthy and unhealthy (ALB target group demo)
  async function toggleHealth() {
    const key = window.prompt("Admin key (ADMIN_KEY from .env):");
    if (!key) return;
    try {
      const r = await api("/admin/health-toggle", { method: "POST", headers: { "x-admin-key": key }, body: "{}" });
      toast(`${r.server} is now ${r.healthy ? "HEALTHY ✔" : "UNHEALTHY ✖"}`);
    } catch (err) { toast(err.message); }
    checkHealth();
  }

  async function loadStats() {
    try {
      const s = await api("/stats");
      countUp($("#stat-questions"), s.questions);
      countUp($("#stat-games"), s.games);
      countUp($("#stat-players"), s.players);
      countUp($("#stat-accuracy"), s.accuracy);
      $("#hero-qcount").textContent = s.questions;
    } catch (e) { /* optional */ }
  }

  /* ================= Tracks ================= */
  function trackCard(t, i) {
    const isMixed = t.slug === "mixed";
    const meta = isMixed
      ? `<span>10 questions</span><span>all tracks</span>`
      : `<span>${t.question_count} questions</span><span>${t.plays} plays</span><span>best ${t.top_score}</span>`;
    return `
      <button class="track${isMixed ? " track--mixed" : ""}" type="button" data-topic="${t.slug}"
              data-testid="track-card" style="--c:${t.color}; animation-delay:${i * 70}ms">
        <span class="track__icon">${icon(t.icon)}</span>
        <span>
          <h3>${escapeHtml(t.name)}</h3>
          <p>${escapeHtml(t.tagline)}</p>
        </span>
        <span class="track__meta">${meta}</span>
        <span class="track__go">play →</span>
      </button>`;
  }

  async function loadTopics() {
    try {
      state.topics = await api("/topics");
      const cards = state.topics.map(trackCard);
      cards.push(trackCard(MIXED, state.topics.length));
      $("#tracks-grid").innerHTML = cards.join("");
      buildLeaderboardTabs();
      $("#bank-topic").innerHTML = state.topics.map((t) => `<option value="${t.slug}">${escapeHtml(t.name)}</option>`).join("");
    } catch (e) {
      $("#tracks-grid").innerHTML = `<p class="empty">Could not load tracks. Is the backend running?</p>`;
    }
  }

  $("#tracks-grid").addEventListener("click", (e) => {
    const card = e.target.closest("[data-topic]");
    if (card) openStartDialog(card.dataset.topic);
  });

  /* ================= Start dialog ================= */
  function openStartDialog(slug) {
    const t = topicBySlug(slug);
    state.selectedTopic = slug;
    $("#start-title").textContent = t.name;
    $("#start-tagline").textContent = t.tagline;
    $("#start-icon").innerHTML = `<span class="track__icon" style="--c:${t.color}">${icon(t.icon)}</span>`;
    $("#start-error").textContent = "";
    $("#player-input").value = store.get("bq:player") || "";
    $("#start-dialog").showModal();
    setTimeout(() => $("#player-input").focus(), 50);
  }

  $("[data-close-start]").addEventListener("click", () => $("#start-dialog").close());

  $("#start-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const player = $("#player-input").value.trim();
    if (player.length < 2) {
      $("#start-error").textContent = "Please enter a player name (at least 2 characters).";
      $("#player-input").focus();
      return;
    }
    const btn = $("#start-btn");
    btn.disabled = true;
    try {
      const data = await api("/attempts", { method: "POST", body: JSON.stringify({ player, topic: state.selectedTopic }) });
      store.set("bq:player", player);
      $("#start-dialog").close();
      startQuiz(data);
    } catch (err) {
      $("#start-error").textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });

  /* ================= Views ================= */
  function showView(name) {
    transition(() => {
      $("#home-view").hidden = name !== "home";
      $("#quiz-view").hidden = name !== "quiz";
      $("#result-view").hidden = name !== "result";
      document.body.classList.toggle("is-playing", name !== "home");
      window.scrollTo({ top: 0, behavior: "instant" });
    });
  }

  /* ================= Quiz ================= */
  function startQuiz(data) {
    state.quiz = {
      attemptId: data.attemptId,
      topic: data.topic,
      questions: data.questions,
      timeLimitMs: data.timeLimitMs,
      index: 0,
      score: 0,
      answered: false,
      results: [],
    };
    const t = topicBySlug(data.topic);
    const chip = $("#quiz-topic");
    chip.textContent = t.name;
    chip.style.setProperty("--c", t.color);
    $("#quiz-progress").innerHTML = data.questions.map(() => "<i></i>").join("");
    $("#quiz-score").textContent = "0";
    $("#quiz-score").dataset.value = 0;
    $("#quiz-streak").hidden = true;
    showView("quiz");
    renderQuestion();
  }

  function renderQuestion() {
    const q = state.quiz;
    const question = q.questions[q.index];
    q.answered = false;

    $$("#quiz-progress i").forEach((el, i) => el.classList.toggle("is-current", i === q.index));
    $("#quiz-counter").textContent = `Question ${q.index + 1} of ${q.questions.length}`;
    const text = $("#question-text");
    text.textContent = question.prompt;
    text.classList.remove("question-enter");
    void text.offsetWidth;
    text.classList.add("question-enter");
    $("#question-difficulty").textContent = DIFFICULTY[question.difficulty] || "";

    $("#options").innerHTML = question.options.map((opt, i) => `
      <button class="option" type="button" data-index="${i}" data-testid="option" style="animation-delay:${80 + i * 70}ms">
        <span class="option__key">${LETTERS[i]}</span>
        <span class="option__text">${escapeHtml(opt)}</span>
      </button>`).join("");
    $("#feedback").hidden = true;
    startTimer();
  }

  function startTimer() {
    stopTimer();
    const q = state.quiz;
    const ring = $("#timer-ring");
    const timer = $("#timer");
    q.startedAt = performance.now();
    (function frame(now) {
      const elapsed = now - q.startedAt;
      const remaining = Math.max(0, q.timeLimitMs - elapsed);
      ring.style.strokeDashoffset = String(RING_LENGTH * (1 - remaining / q.timeLimitMs));
      $("#timer-text").textContent = Math.ceil(remaining / 1000);
      timer.classList.toggle("is-warn", remaining <= 8000 && remaining > 4000);
      timer.classList.toggle("is-danger", remaining <= 4000);
      if (remaining <= 0) { submitAnswer(null); return; }
      state.timerFrame = requestAnimationFrame(frame);
    })(q.startedAt);
  }

  function stopTimer() {
    if (state.timerFrame) cancelAnimationFrame(state.timerFrame);
    state.timerFrame = null;
    $("#timer").classList.remove("is-danger");
  }

  async function submitAnswer(choice) {
    const q = state.quiz;
    if (!q || q.answered) return;
    q.answered = true;
    stopTimer();
    const timeMs = Math.round(performance.now() - q.startedAt);
    const question = q.questions[q.index];
    const buttons = $$("#options .option");
    buttons.forEach((b) => { b.disabled = true; });
    if (choice !== null) buttons[choice].classList.add("is-picked");

    let result;
    try {
      result = await api(`/attempts/${q.attemptId}/answers`, {
        method: "POST",
        body: JSON.stringify({ questionId: question.id, choice, timeMs }),
      });
    } catch (err) {
      toast(err.message);
      q.answered = false;
      buttons.forEach((b) => { b.disabled = false; });
      return;
    }

    // Mark the options
    buttons.forEach((b, i) => {
      if (i === result.correctIndex) b.classList.add("is-right");
      else if (i === choice) b.classList.add("is-wrong");
      else b.classList.add("is-dim");
    });
    const seg = $$("#quiz-progress i")[q.index];
    seg.classList.remove("is-current");
    seg.classList.add(result.correct ? "is-right" : "is-wrong");

    // Score + streak
    q.score = result.score;
    q.results.push(result.correct);
    countUp($("#quiz-score"), result.score, 700);
    const streakEl = $("#quiz-streak");
    if (result.streak >= 2) {
      streakEl.hidden = false;
      $("#quiz-streak-n").textContent = result.streak;
      streakEl.style.animation = "none"; void streakEl.offsetWidth; streakEl.style.animation = "";
    } else {
      streakEl.hidden = true;
    }
    if (result.correct) pointsPop(buttons[result.correctIndex], `+${result.points}`);

    // Feedback panel
    const fb = $("#feedback");
    fb.className = `feedback ${result.correct ? "is-right" : "is-wrong"}`;
    $("#feedback-title").textContent = result.correct
      ? (result.streak >= 3 ? `Correct! ${result.streak} in a row` : "Correct!")
      : (choice === null ? "Time's up!" : "Not quite.");
    $("#feedback-points").textContent = result.correct ? `+${result.points} pts` : "+0 pts";
    $("#feedback-text").textContent = result.explanation;
    const last = q.index === q.questions.length - 1;
    $("#next-btn").innerHTML = last ? 'See results <span class="btn__arrow">→</span>' : 'Next question <span class="btn__arrow">→</span>';
    fb.hidden = false;
    $("#next-btn").focus({ preventScroll: true });
  }

  $("#options").addEventListener("click", (e) => {
    const btn = e.target.closest(".option");
    if (btn && !btn.disabled) submitAnswer(Number(btn.dataset.index));
  });

  $("#next-btn").addEventListener("click", () => {
    const q = state.quiz;
    if (!q) return;
    if (q.index < q.questions.length - 1) {
      q.index++;
      renderQuestion();
    } else {
      finishQuiz();
    }
  });

  document.addEventListener("keydown", (e) => {
    if ($("#quiz-view").hidden || !state.quiz || document.querySelector("dialog[open]")) return;
    if (!state.quiz.answered && ["1", "2", "3", "4"].includes(e.key)) {
      submitAnswer(Number(e.key) - 1);
    } else if (state.quiz.answered && e.key === "Enter" && !$("#feedback").hidden && document.activeElement !== $("#next-btn")) {
      $("#next-btn").click();
    }
  });

  $("#quit-btn").addEventListener("click", () => {
    stopTimer();
    state.quiz = null;
    showView("home");
    toast("Quiz cancelled. It won't appear on the leaderboard.");
  });

  /* ================= Results ================= */
  const GRADES = [
    [90, "Principal Engineer"],
    [70, "Senior Engineer"],
    [50, "Mid-level Engineer"],
    [30, "Junior Engineer"],
    [0, "Intern — keep going!"],
  ];

  async function finishQuiz() {
    const q = state.quiz;
    $("#next-btn").disabled = true;
    try {
      const r = await api(`/attempts/${q.attemptId}/finish`, { method: "POST" });
      state.lastAttemptId = r.attemptId;
      store.set("bq:lastAttempt", r.attemptId);
      showResult(r);
    } catch (err) {
      toast(err.message);
    } finally {
      $("#next-btn").disabled = false;
    }
  }

  function showResult(r) {
    const t = topicBySlug(r.topic);
    $("#result-topic").textContent = `// ${t.name.toLowerCase()} · complete`;
    $("#result-grade").textContent = GRADES.find(([min]) => r.accuracy >= min)[1];
    $("#result-score").dataset.value = 0;
    $("#result-correct").textContent = `${r.correct}/${r.total}`;
    $("#result-streak").textContent = r.bestStreak;
    $("#result-time").textContent = `${r.durationSec}s`;
    $("#result-rank").textContent = `#${r.globalRank}`;
    $("#result-accuracy").textContent = `${r.accuracy}%`;
    $("#review").hidden = true;
    $("#review").innerHTML = "";
    $("#review-btn").textContent = "Review answers";
    const ring = $("#result-ring");
    ring.style.setProperty("--p", 0);
    showView("result");
    setTimeout(() => {
      countUp($("#result-score"), r.score, 1400);
      ring.style.setProperty("--p", r.accuracy);
      if (r.accuracy >= 70) confetti($("#confetti"));
    }, 350);
    loadStats();
    loadTopics();
    loadLeaderboard();
  }

  $("#again-btn").addEventListener("click", () => {
    const slug = state.quiz ? state.quiz.topic : "mixed";
    showView("home");
    setTimeout(() => openStartDialog(slug), 300);
  });
  $("#home-btn").addEventListener("click", () => {
    showView("home");
    setTimeout(() => $("#tracks").scrollIntoView({ behavior: "smooth" }), 250);
  });
  $("#review-btn").addEventListener("click", async () => {
    const list = $("#review");
    if (!list.hidden) { list.hidden = true; $("#review-btn").textContent = "Review answers"; return; }
    try {
      const rows = await api(`/attempts/${state.quiz.attemptId}`);
      list.innerHTML = rows.map((r) => `
        <li class="${r.is_correct ? "is-right" : "is-wrong"}">
          <span class="review__q">${r.position}. ${escapeHtml(r.prompt)}</span>
          <span class="review__a">
            ${r.is_correct ? "" : `Your answer: <s>${r.chosen_index === null ? "no answer (time out)" : escapeHtml(r.options[r.chosen_index])}</s> · `}
            Correct: <b>${escapeHtml(r.options[r.correct_index])}</b>
          </span>
          <span class="review__e">${escapeHtml(r.explanation)}</span>
        </li>`).join("");
      list.hidden = false;
      $("#review-btn").textContent = "Hide review";
    } catch (err) { toast(err.message); }
  });

  /* ================= Leaderboard ================= */
  function buildLeaderboardTabs() {
    const tabs = [{ slug: "all", name: "All" }, ...state.topics, MIXED];
    $("#lb-tabs").innerHTML = tabs.map((t) => `
      <button class="tab${t.slug === state.lbTopic ? " is-active" : ""}" data-topic="${t.slug}" role="tab"
              aria-selected="${t.slug === state.lbTopic}">${escapeHtml(t.slug === "mixed" ? "Mixed" : t.name)}</button>`).join("");
  }

  $("#lb-tabs").addEventListener("click", (e) => {
    const tab = e.target.closest("[data-topic]");
    if (!tab) return;
    state.lbTopic = tab.dataset.topic;
    $$("#lb-tabs .tab").forEach((b) => {
      b.classList.toggle("is-active", b === tab);
      b.setAttribute("aria-selected", String(b === tab));
    });
    loadLeaderboard();
  });

  async function loadLeaderboard() {
    try {
      const rows = await api(`/leaderboard?topic=${encodeURIComponent(state.lbTopic)}&limit=10`);
      if (!rows.length) {
        $("#podium").innerHTML = "";
        $("#board").innerHTML = `<li class="empty">No games yet for this track. Be the first!</li>`;
        return;
      }
      $("#podium").innerHTML = rows.slice(0, 3).map((r, i) => `
        <div class="podium__slot" data-testid="podium-slot">
          ${avatar(r.player)}
          <span class="podium__name">${escapeHtml(r.player)}</span>
          <span class="podium__score">${r.score.toLocaleString()} pts</span>
          <div class="podium__block">${i + 1}</div>
        </div>`).join("");
      $("#board").innerHTML = rows.slice(3).map((r, i) => `
        <li class="board__row${r.id === state.lastAttemptId ? " is-me" : ""}" data-testid="board-row" style="animation-delay:${i * 60}ms">
          <span class="board__rank">#${i + 4}</span>
          ${avatar(r.player, true)}
          <span class="board__player">${escapeHtml(r.player)}</span>
          <span class="board__topic">${escapeHtml(topicBySlug(r.topic).name)}</span>
          <span class="board__score">${r.score.toLocaleString()}</span>
        </li>`).join("");
    } catch (e) {
      $("#board").innerHTML = `<li class="empty">Leaderboard unavailable.</li>`;
    }
  }

  /* ================= Question bank (admin) ================= */
  $("#open-bank").addEventListener("click", () => {
    $("#bank-error").textContent = "";
    $("#bank-dialog").showModal();
  });
  $("[data-close-bank]").addEventListener("click", () => $("#bank-dialog").close());

  $("#bank-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const options = $$("#bank-options input[type='text']").map((i) => i.value.trim());
    const payload = {
      topic: $("#bank-topic").value,
      prompt: $("#bank-prompt").value.trim(),
      options,
      correctIndex: Number(document.querySelector("input[name='bank-correct']:checked").value),
      explanation: $("#bank-explanation").value.trim(),
    };
    try {
      await api("/questions", { method: "POST", headers: { "x-admin-key": $("#bank-key").value }, body: JSON.stringify(payload) });
      $("#bank-dialog").close();
      e.target.reset();
      toast("Question saved to the database ✔");
      loadTopics();
      loadStats();
    } catch (err) {
      $("#bank-error").textContent = err.message;
    }
  });

  /* ================= Boot ================= */
  $("#logo").addEventListener("click", (e) => {
    e.preventDefault();
    if (!$("#quiz-view").hidden) return;   // don't leave a running quiz by accident
    showView("home");
  });

  typeTerminal($("#terminal-body"));
  tilt($("#terminal"));
  observeReveals();
  checkHealth();
  loadStats();
  loadTopics().then(loadLeaderboard);
  $("#health-toggle").addEventListener("click", toggleHealth);
  setInterval(checkHealth, 5000);
})();
