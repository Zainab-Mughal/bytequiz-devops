# ByteQuiz — Live Tech Quiz Arena

**ByteQuiz** is a full-stack, 3-tier web application where players take **timed quizzes** on
**Docker, AWS, Linux, Git, Networking and DevOps**, earn points for speed and answer streaks,
and compete on a **live leaderboard**. All answers are checked and scored **on the server** and stored in **PostgreSQL**.

Semester project for **DevOps for Cloud Computing (CSC418)**.

---

## 1. Features

| Feature | Description |
|---|---|
| 6 tracks + Mixed Mode | 60 questions (10 per track) with explanations; Mixed Mode picks 10 random questions from all tracks |
| Timed questions | 20-second countdown ring per question (green → amber → red); timeout = wrong answer |
| Server-side scoring | 100 points per correct answer, **+50 speed bonus**, **+50 streak bonus**. Correct answers are never sent to the browser |
| Live feedback | Correct and wrong highlighting, "+points" animation, streak badge, explanation after every question |
| Results | Score count-up, accuracy ring, grade (Intern → Principal Engineer), global rank, confetti for ≥70% |
| Answer review | After finishing, review every question, your answer, the correct answer and the explanation |
| Leaderboard | Podium for the top 3 and a ranked list, filterable by track |
| Question bank (admin) | Add new questions from the UI, protected by `ADMIN_KEY` from `.env` |
| Live status | "api · db online" pill + "served by …" footer, which is useful to prove the **Load Balancer** switches instances |
| Modern UI | Animated terminal hero, 3D tilt, cursor spotlight cards, animated conic-gradient borders, perspective grid, marquee, View Transitions API, `<dialog>`, `:has()`, container queries, `@property`, keyboard shortcuts (1–4, Enter), responsive and reduced-motion support |

---

## 2. Architecture (3 tiers, 3 containers)

```
                    ┌──────────────────────────── Docker host (EC2) ─────────────────────────────┐
                    │                                                                             │
  Browser ──:80──►  │  frontend (Nginx)  ──/api/──►  backend (Node.js + Express)  ──SQL──►  db (PostgreSQL)
                    │  bytequiz-frontend             bytequiz-backend :5000                 bytequiz-db :5432
                    │        │                              │      │                              │
                    │        └──────── frontend_net ────────┘      └──────── backend_net ─────────┘
                    │                                                                  volume: bytequiz_db_data
                    └─────────────────────────────────────────────────────────────────────────────┘
```

* **frontend (Tier 1, presentation)**: Nginx serves the HTML/CSS/JS and acts as a **reverse proxy**,
  forwarding every `/api/...` request to the backend. It is the **only** container with a published port (80).
* **backend (Tier 2, application logic)**: Node.js + Express REST API. It starts quizzes, checks answers,
  calculates points and streaks, ranks players and validates admin requests.
* **db (Tier 3, data)**: PostgreSQL 16. Data is stored in the **named volume** `bytequiz_db_data`, so it survives
  container removal. `db/init.sql` creates the tables and inserts the 60 questions on first start.
* **Networks**: the frontend can reach the backend, and the backend can reach the database, but the **frontend cannot reach the database**.
* **Health checks**: `db` (`pg_isready`) → `backend` (`/api/health`) → `frontend` (`/healthz`).
  `depends_on: condition: service_healthy` starts the containers in the correct order.

### What happens when you answer a question
1. The browser sends `POST /api/attempts/<id>/answers` with `{ questionId, choice, timeMs }`.
2. Nginx forwards it to `backend:5000` (Docker DNS resolves the name `backend`).
3. The backend, inside a **database transaction**, loads the correct answer, calculates the streak and points,
   updates `attempt_questions` and `attempts`, then commits.
4. The response `{ correct, correctIndex, points, streak, score, explanation }` is shown with animations.

### Database schema (4 tables)

| Table | Purpose |
|---|---|
| `topics` | The 6 tracks (slug, name, colour, icon) |
| `questions` | Question bank: prompt, 4 options (`TEXT[]`), `correct_index`, explanation, difficulty |
| `attempts` | One row per game: player, track, score, correct count, best streak, start/finish time (UUID id) |
| `attempt_questions` | The 10 questions of each game and the player's answers, time and points |

### Tech stack

| Layer | Technology |
|---|---|
| Frontend | HTML5, modern CSS3, vanilla JavaScript (no build step) |
| Web server / reverse proxy | Nginx 1.27 (Alpine) |
| Backend | Node.js 22, Express 4, `pg` driver |
| Database | PostgreSQL 16 (Alpine) |
| Containers | Docker, Docker Compose |
| Testing | Python 3 + Selenium WebDriver 4 (8 end-to-end tests) |

---

## 3. Folder structure

```
bytequiz/
├── docker-compose.yml          # 3 services, 2 networks, 1 named volume, health checks
├── .env.example                # copy to .env (DB password, admin key, port)
├── README.md                   # this guide
├── frontend/                   # ===== TIER 1 =====
│   ├── Dockerfile              # nginx:1.27-alpine + website
│   ├── nginx.conf              # serves files + reverse proxy /api -> backend:5000
│   └── public/
│       ├── index.html          # all screens: home, quiz, result, dialogs
│       ├── favicon.svg
│       ├── css/styles.css      # design system, animations, responsive layout
│       └── js/
│           ├── ui.js           # helpers: icons, toast, counters, confetti, terminal typing, tilt
│           └── app.js          # API calls, quiz engine, timer, results, leaderboard, admin form
├── backend/                    # ===== TIER 2 =====
│   ├── Dockerfile              # node:22-alpine, npm ci, non-root user, HEALTHCHECK
│   ├── package.json / package-lock.json
│   └── src/
│       ├── server.js           # Express app, request logging, graceful shutdown
│       ├── routes.js           # REST API + scoring logic
│       └── db.js               # PostgreSQL connection pool + retry on start-up
├── db/                         # ===== TIER 3 =====
│   └── init.sql                # schema + 60 questions + demo leaderboard
├── tests/selenium/
│   ├── test_bytequiz.py        # 8 Selenium tests
│   └── requirements.txt
└── scripts/
    └── ec2-setup.sh            # installs Docker + Compose on Ubuntu
```

---

## 4. Run on AWS EC2 (Ubuntu) — main method

### 4.1 Launch the instance
* AMI **Ubuntu Server 24.04 LTS**, type **t3.small** or **t3.medium**, 20 GiB storage, key pair (e.g. `LA2.pem`).
* Security group inbound rules:

| Type | Port | Source |
|---|---|---|
| SSH | 22 | My IP |
| HTTP | 80 | Anywhere-IPv4 (0.0.0.0/0) |

### 4.2 Copy the project to the server (Windows PowerShell)
```powershell
cd $HOME\Downloads
scp -i LA2.pem bytequiz.zip ubuntu@YOUR_EC2_IP:~
ssh -i LA2.pem ubuntu@YOUR_EC2_IP
```

### 4.3 Unzip and install Docker
```bash
sudo apt-get update && sudo apt-get install -y unzip
unzip bytequiz.zip
cd bytequiz
bash scripts/ec2-setup.sh
exit
```
Reconnect with SSH (so the `docker` group applies), then:
```bash
cd ~/bytequiz
docker --version
docker compose version
```

### 4.4 Configure and start
```bash
cp .env.example .env
nano .env                      # change DB_PASSWORD and ADMIN_KEY (Ctrl+O, Enter, Ctrl+X)
chmod 600 .env                 # only the owner can read the secrets

docker compose up -d --build   # builds 2 custom images + pulls postgres:16-alpine
docker compose ps              # wait until all 3 are "(healthy)"
```

### 4.5 Open it
Browse to **`http://YOUR_EC2_IP`**. The top-right pill should say **"api · db online"**.

Optional, for the Load Balancer demo: show the EC2 instance ID in the footer.
```bash
TOKEN=$(curl -s -X PUT "http://169.254.169.254/latest/api/token" -H "X-aws-ec2-metadata-token-ttl-seconds: 60")
ID=$(curl -s -H "X-aws-ec2-metadata-token: $TOKEN" http://169.254.169.254/latest/meta-data/instance-id)
sed -i "s/^SERVER_NAME=.*/SERVER_NAME=$ID/" .env
docker compose up -d
```

---

## 5. Run on your laptop (optional)

Install **Docker Desktop**, unzip the project, and in PowerShell inside the `bytequiz` folder run:
```powershell
copy .env.example .env
docker compose up -d --build
docker compose ps
```
Open **http://localhost**. If port 80 is busy, set `APP_PORT=8080` in `.env`, run `docker compose up -d`, and open http://localhost:8080.

---

## 6. Check each tier

### Tier 3: Database
```bash
docker compose exec db pg_isready -U bytequiz
docker compose exec db psql -U bytequiz -d bytequiz -c "\dt"
docker compose exec db psql -U bytequiz -d bytequiz -c "SELECT topic_slug, COUNT(*) FROM questions GROUP BY topic_slug;"
docker compose exec db psql -U bytequiz -d bytequiz -c "SELECT player_name, topic_slug, score FROM attempts WHERE finished_at IS NOT NULL ORDER BY score DESC LIMIT 5;"
docker volume ls | grep bytequiz
```

### Tier 2: Backend API
```bash
docker compose logs backend                    # "[db] connected" + "listening on port 5000"
curl http://localhost/api/health               # {"status":"ok","database":"connected",...}
curl http://localhost/api/stats
curl http://localhost/api/topics
curl "http://localhost/api/leaderboard?topic=docker&limit=3"
```
Start a quiz using only the API:
```bash
curl -X POST http://localhost/api/attempts -H "Content-Type: application/json" -d '{"player":"api_test","topic":"linux"}'
```
The response contains an `attemptId` and 10 questions, **without** the correct answers.

Add a question as admin (use your `ADMIN_KEY`):
```bash
curl -X POST http://localhost/api/questions -H "Content-Type: application/json" -H "x-admin-key: admin-2026" \
  -d '{"topic":"git","prompt":"Which command shows remote URLs?","options":["git remote -v","git log","git tag","git blame"],"correctIndex":0,"explanation":"-v lists fetch and push URLs."}'
```

### Tier 1: Frontend
```bash
curl http://localhost/healthz                  # ok
curl -s http://localhost | head -5
docker compose logs frontend
```
In the browser: choose a track, enter a name, answer 10 questions, see the result and find yourself on the leaderboard.

### Multi-container communication
```bash
docker compose exec frontend wget -qO- http://backend:5000/api/health   # frontend -> backend by service name
docker network ls | grep bytequiz                                        # bytequiz_frontend_net, bytequiz_backend_net
```

### Data persistence with the volume
```bash
docker compose down        # removes containers + networks, KEEPS the volume
docker compose up -d
```
Refresh the site, and your scores are still on the leaderboard.
> ⚠️ `docker compose down -v` also deletes the volume, so all games and added questions are lost.

---

## 7. Selenium tests

| # | Test | What it verifies |
|---|---|---|
| 1 | `test_01_page_title` | Page opens; title contains "ByteQuiz" |
| 2 | `test_02_hero_heading_visible` | `#hero-title` element is visible with the right text |
| 3 | `test_03_backend_and_database_online` | Status pill shows "db online" (frontend → backend → DB) |
| 4 | `test_04_tracks_loaded_from_database` | 7 track cards loaded from PostgreSQL |
| 5 | `test_05_leaderboard_podium` | Leaderboard podium is rendered |
| 6 | `test_06_name_validation` | Starting without a name shows a validation error |
| 7 | `test_07_play_full_quiz` | Plays all 10 questions, checks the result screen, then finds the player on the leaderboard |
| 8 | `test_08_review_answers` | After a game, the answer review shows all 10 questions |

### Run from your Windows laptop (needs Google Chrome + Python 3)
```powershell
cd bytequiz\tests\selenium
python -m pip install -r requirements.txt
$env:BYTEQUIZ_URL="http://YOUR_EC2_IP"     # or the Load Balancer DNS name
$env:HEADLESS="0"                          # optional: watch the browser
python test_bytequiz.py
```
Expected result:
```
test_01_page_title ... ok
...
test_08_review_answers ... ok
----------------------------------------------------------------------
Ran 8 tests in ~50s

OK
```
Screenshots are saved in `tests/selenium/screenshots/`.

### Run on the EC2 server (using a Selenium container)
```bash
sudo apt-get install -y python3-venv
docker run -d --name selenium --network host --shm-size=2g selenium/standalone-chrome:latest
sleep 10
cd ~/bytequiz/tests/selenium
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
SELENIUM_REMOTE_URL=http://localhost:4444/wd/hub BYTEQUIZ_URL=http://localhost python test_bytequiz.py
deactivate && docker rm -f selenium
```

---

## 8. REST API

| Method | Endpoint | Description |
|---|---|---|
| GET | `/api/health` | API + database health, server name |
| GET | `/api/stats` | Questions, games, players, average accuracy |
| GET | `/api/topics` | Tracks with question count, plays and top score |
| POST | `/api/attempts` | Start a quiz `{ player, topic }` (topic = slug or `mixed`) |
| POST | `/api/attempts/:id/answers` | Submit an answer `{ questionId, choice (0-3 or null), timeMs }` |
| POST | `/api/attempts/:id/finish` | Finish the quiz and get the score, accuracy and rank |
| GET | `/api/attempts/:id` | Review answers (only after finishing) |
| GET | `/api/leaderboard?topic=all&limit=10` | Top scores |
| POST | `/api/questions` | Add a question (header `x-admin-key`) |

---

## 9. Everyday commands

| Command | Purpose |
|---|---|
| `docker compose up -d --build` | Build and start everything |
| `docker compose ps` | Status and health of the containers |
| `docker compose logs -f backend` | Live backend logs (Ctrl+C to exit) |
| `docker compose restart backend` | Restart one service |
| `docker compose stop` / `start` | Pause and resume |
| `docker compose down` | Remove containers (keeps data) |
| `docker compose down -v` | Remove everything **including data** |
| `docker compose config` | Validate the YAML file |
| `docker compose exec db psql -U bytequiz -d bytequiz` | SQL shell |

---

## 10. Troubleshooting

| Problem | Fix |
|---|---|
| `Set DB_PASSWORD in the .env file` | Run `cp .env.example .env` |
| Site does not open on EC2 | Allow **port 80** in the security group and use `http://`, not https |
| Pill says "api offline" | Run `docker compose ps` and `docker compose logs backend`; the DB may still be starting, so wait 20 s |
| `port is already allocated` | Set `APP_PORT=8080` in `.env` |
| `permission denied ... docker.sock` | Log out and SSH in again after `ec2-setup.sh` |
| Changed `init.sql` but nothing changed | It only runs on an empty volume, so run `docker compose down -v` then `up -d` |
| "Invalid admin key" | Use the `ADMIN_KEY` value from `.env`, then restart with `docker compose up -d` after changing it |
| Selenium `SessionNotCreatedException` | Update Google Chrome; Selenium downloads the matching driver automatically |

Pipeline runs automatically on every push/commit to main.
