/* =========================================================
   ui.js — reusable UI helpers for ByteQuiz
   (DOM helpers, icons, toast, counters, confetti, terminal typing, effects)
   ========================================================= */
(function () {
  "use strict";

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  const escapeHtml = (str) =>
    String(str).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  /* ---------- Icons (inline SVG, stroke = currentColor) ---------- */
  const ICONS = {
    container: '<rect x="3" y="11" width="5" height="5" rx="1"/><rect x="9.5" y="11" width="5" height="5" rx="1"/><rect x="16" y="11" width="5" height="5" rx="1"/><rect x="9.5" y="4.5" width="5" height="5" rx="1"/><path d="M2 19.5h20"/>',
    cloud: '<path d="M7 18.5a4.5 4.5 0 0 1-.7-8.95A6 6 0 0 1 17.8 8.6 4.75 4.75 0 0 1 17.5 18.5H7z"/>',
    terminal: '<rect x="3" y="4" width="18" height="16" rx="2.5"/><path d="M7 9.5l3 2.5-3 2.5M13 15h4"/>',
    branch: '<circle cx="6" cy="5" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="7" r="2"/><path d="M6 7v10M18 9v1a4 4 0 0 1-4 4H9a3 3 0 0 0-3 3"/>',
    network: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
    loop: '<path d="M7 8.5c-2 0-3.5 1.6-3.5 3.5S5 15.5 7 15.5c3.7 0 6.3-7 10-7 2 0 3.5 1.6 3.5 3.5S19 15.5 17 15.5c-3.7 0-6.3-7-10-7z"/>',
    shuffle: '<path d="M3 7h3.5L17 17h4M3 17h3.5l3-3M14.5 10L17 7h4M18.5 4.5 21 7l-2.5 2.5M18.5 14.5 21 17l-2.5 2.5"/>',
  };
  const icon = (name) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.terminal}</svg>`;

  /* ---------- Avatar colour from a name ---------- */
  const AVATAR_COLORS = ["#a78bfa", "#22d3ee", "#a3e635", "#fb7185", "#fbbf24", "#2dd4bf", "#f472b6", "#60a5fa"];
  function avatar(name, small) {
    let h = 0;
    for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const initials = String(name).trim().split(/[\s_.-]+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase() || "?";
    return `<span class="avatar${small ? " avatar--sm" : ""}" style="--c:${AVATAR_COLORS[h % AVATAR_COLORS.length]}">${escapeHtml(initials)}</span>`;
  }

  /* ---------- Toast ---------- */
  let toastTimer;
  function toast(message) {
    const el = $("#toast");
    el.textContent = message;
    el.classList.add("is-visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("is-visible"), 3000);
  }

  /* ---------- Animated number ---------- */
  function countUp(el, to, duration = 1100) {
    const from = Number(el.dataset.value || 0);
    el.dataset.value = to;
    if (reduceMotion) { el.textContent = to.toLocaleString(); return; }
    const start = performance.now();
    (function step(now) {
      const p = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - p, 4);
      el.textContent = Math.round(from + (to - from) * eased).toLocaleString();
      if (p < 1) requestAnimationFrame(step);
    })(start);
  }

  /* ---------- Switch views with the View Transitions API (if supported) ---------- */
  function transition(update) {
    if (document.startViewTransition && !reduceMotion) document.startViewTransition(update);
    else update();
  }

  /* ---------- Scroll reveal ---------- */
  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add("is-visible"); revealObserver.unobserve(e.target); }
    });
  }, { threshold: 0.12 });
  function observeReveals(root = document) {
    $$(".reveal:not(.is-visible)", root).forEach((el, i) => {
      el.style.transitionDelay = `${(i % 4) * 80}ms`;
      revealObserver.observe(el);
    });
  }

  /* ---------- Spotlight that follows the cursor on cards ---------- */
  document.addEventListener("pointermove", (e) => {
    const card = e.target.closest && e.target.closest(".track");
    if (!card) return;
    const r = card.getBoundingClientRect();
    card.style.setProperty("--mx", `${e.clientX - r.left}px`);
    card.style.setProperty("--my", `${e.clientY - r.top}px`);
  });

  /* ---------- 3D tilt for the hero terminal ---------- */
  function tilt(el) {
    if (reduceMotion || !el) return;
    const wrap = el.parentElement;
    wrap.addEventListener("pointermove", (e) => {
      const r = wrap.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      el.style.transform = `rotateY(${x * 16}deg) rotateX(${-y * 12}deg)`;
    });
    wrap.addEventListener("pointerleave", () => { el.style.transform = ""; });
  }

  /* ---------- Typing terminal animation in the hero ---------- */
  const SCRIPT = [
    [{ c: "t-prompt", t: "$ " }, { t: "bytequiz start --track docker" }],
    [{ c: "t-ok", t: "✔ " }, { c: "t-dim", t: "10 questions loaded · 20s each" }],
    [{ t: "" }],
    [{ c: "t-q", t: "? " }, { t: "Which storage survives 'compose down'?" }],
    [{ c: "t-dim", t: "  a) container layer" }],
    [{ c: "t-sel", t: "› b) named volume" }],
    [{ c: "t-dim", t: "  c) tmpfs mount" }],
    [{ t: "" }],
    [{ c: "t-ok", t: "✔ Correct " }, { c: "t-pts", t: "+147 pts " }, { c: "t-dim", t: "· streak x3" }],
    [{ c: "t-prompt", t: "$ " }, { t: "bytequiz leaderboard --top 1" }],
    [{ c: "t-pts", t: "#1 " }, { t: "you · 1,310 pts" }],
  ];
  function typeTerminal(el) {
    if (!el) return;
    if (reduceMotion) {
      el.innerHTML = SCRIPT.map((line) => line.map((s) => `<span class="${s.c || ""}">${escapeHtml(s.t)}</span>`).join("")).join("\n");
      return;
    }
    let html = "";
    let line = 0, seg = 0, ch = 0;
    function tick() {
      if (line >= SCRIPT.length) {
        el.innerHTML = html + '<span class="cursor"></span>';
        setTimeout(() => { html = ""; line = seg = ch = 0; tick(); }, 3500);
        return;
      }
      const segs = SCRIPT[line];
      const s = segs[seg];
      const isCommand = segs[0].t === "$ ";
      if (ch === 0) html += `<span class="${s.c || ""}">`;
      if (ch < s.t.length) {
        html += escapeHtml(s.t[ch]);
        ch++;
        el.innerHTML = html + "</span>" + '<span class="cursor"></span>';
        setTimeout(tick, isCommand ? 38 + Math.random() * 40 : 8);
        return;
      }
      html += "</span>";
      seg++; ch = 0;
      if (seg >= segs.length) { html += "\n"; line++; seg = 0; setTimeout(tick, isCommand ? 420 : 140); }
      else tick();
    }
    tick();
  }

  /* ---------- Confetti ---------- */
  function confetti(canvas, duration = 3500) {
    if (reduceMotion || !canvas) return;
    const ctx = canvas.getContext("2d");
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = innerWidth * dpr;
    canvas.height = innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = ["#a78bfa", "#22d3ee", "#a3e635", "#fb7185", "#fbbf24"];
    const parts = Array.from({ length: 180 }, () => ({
      x: innerWidth / 2 + (Math.random() - 0.5) * 200,
      y: innerHeight * 0.35,
      vx: (Math.random() - 0.5) * 16,
      vy: Math.random() * -14 - 4,
      w: 6 + Math.random() * 6,
      h: 8 + Math.random() * 10,
      r: Math.random() * Math.PI,
      vr: (Math.random() - 0.5) * 0.3,
      c: colors[(Math.random() * colors.length) | 0],
    }));
    const start = performance.now();
    (function frame(now) {
      const elapsed = now - start;
      ctx.clearRect(0, 0, innerWidth, innerHeight);
      for (const p of parts) {
        p.vy += 0.35; p.vx *= 0.99;
        p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - elapsed / duration);
        ctx.translate(p.x, p.y); ctx.rotate(p.r);
        ctx.fillStyle = p.c;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r * 2)));
        ctx.restore();
      }
      if (elapsed < duration) requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, innerWidth, innerHeight);
    })(start);
  }

  /* ---------- Floating "+points" text ---------- */
  function pointsPop(anchor, text) {
    if (reduceMotion || !anchor) return;
    const r = anchor.getBoundingClientRect();
    const el = document.createElement("div");
    el.className = "points-pop";
    el.textContent = text;
    el.style.left = `${r.left + r.width / 2}px`;
    el.style.top = `${r.top}px`;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 1300);
  }

  /* ---------- Safe localStorage ---------- */
  const store = {
    get(key) { try { return localStorage.getItem(key); } catch (e) { return null; } },
    set(key, val) { try { localStorage.setItem(key, val); } catch (e) { /* ignore */ } },
  };

  window.UI = { $, $$, escapeHtml, icon, avatar, toast, countUp, transition, observeReveals, tilt, typeTerminal, confetti, pointsPop, store, reduceMotion };
})();
