# Krikbuzz Live (CricPulse)

A real-time, mobile-first **T20 cricket match centre with AI**, built in an **IPL Broadcast Royal Blue Neo-Brutalist** UI (`#eaf1ff`, `#0b1938`, `#2563eb`, `#f43f5e`).

- **Live WebSocket fan-out:** per-match room broadcasts verified at **`p95 = 3.98ms` / `max = 4.06ms`** across 50 concurrent clients (`<1s` target).
- **Gap-free reconnect replay:** strictly increasing integer `seq` per match, append-only deliveries, queue-and-drain replay via `?matchId=demo&since=<seq>`.
- **Always-live `demo` simulator:** drives T20 deliveries every `2.5s` (configurable via `SIM_INTERVAL_MS`), looping forever with `cycle` isolation.
- **Predictions & live leaderboard:** pre-over buckets (`0-5`, `6-10`, `11+`), locked on the very first ball (even a wide/no-ball), no duplicates (`409`), scored live (`+10` exact / `+3` adjacent).
- **Moderated fan chat:** realtime broadcast, `5 msgs / 10s` sliding-window rate limit (`429` + `Retry-After`), deterministic + AI abuse moderation (`422`).
- **Grounded AI (`gemini-3.5-flash-lite` or any OpenAI-compatible LLM):** non-blocking 1-line ball commentary, **G2** 3-highlight innings summaries, and DB-grounded **"Ask the match"** with numeric verification and refusal guardrails.
- **Bonus features:** Offline PWA scorecard (`manifest.json` + `sw.js`), Wicket Push Notifications (Web Push + browser `Notification` API), and Voice **"Ask the match"** (`SpeechRecognition`).

See [ARCHITECTURE.md](./ARCHITECTURE.md) for system diagrams, data model, replay protocol, AI guardrails, and 100k-fan scaling analysis.

---

## Project Structure

```text
CricPulse/
├── apps/
│   ├── frontend/                        # React 19 + Vite + Tailwind + lucide-react PWA
│   │   ├── public/                      # manifest.json, icon-192.svg, sw.js
│   │   └── src/
│   │       ├── App.tsx                  # Unified Krikbuzz Live viewport root
│   │       ├── index.css                # IPL Broadcast Royal Blue Neo-Brutalist tokens
│   │       ├── components/KrikbuzzLive.tsx
│   │       └── test/                    # App.test.tsx, KrikbuzzLive.test.tsx, scorerAccess.test.ts
│   └── krikbuzz-server/                 # Express 5 + ws + pg + ioredis + web-push
│       ├── Dockerfile
│       ├── src/
│       │   ├── index.js                 # Process entrypoint & graceful shutdown
│       │   ├── server.js                # REST routes, simulator loop, async AI hooks
│       │   ├── wsHub.js                 # Per-match WS rooms & queue-and-drain replay
│       │   ├── pubsub.js                # Redis Pub/Sub (G1) with in-memory fallback
│       │   ├── auth.js                  # scrypt hashing + HS256 JWT + DB role check
│       │   ├── cricket.js               # Legal-ball overs, RR, prediction scoring, simulator
│       │   ├── moderation.js            # 5/10s limiter + deterministic & LLM moderation
│       │   ├── ai.js                    # Commentary, 3-highlight summary, grounded Q&A
│       │   ├── push.js                  # Optional VAPID web-push sender
│       │   └── store/                   # postgresStore.js + JSON/memory fallback
│       └── tests/
│           ├── domain.test.js           # Unit tests
│           ├── contract-and-ws.test.js  # Contract + 50-client WS + replay tests
│           └── load-50-clients.mjs      # Standalone live latency benchmark
├── infra/database/migrations/
│   └── add_krikbuzz_live.sql            # Idempotent PostgreSQL schema
├── docker-compose.yml                   # Postgres + Redis + 2 WS hub instances (G1)
├── ARCHITECTURE.md                      # Detailed architecture & walkthrough guide
└── README.md
```

---

## Quick Start

### 1. Local Single-Node (Zero External Services)

Create `apps/krikbuzz-server/.env` (gitignored — never commit secrets):

```env
LLM_API_KEY=YOUR_KEY_HERE
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_MODEL=gemini-3.5-flash-lite
SEED_ADMIN_EMAIL=admin@krikbuzz.local
SEED_ADMIN_PASSWORD=AdminPassword123!
```

*Also works out of the box with Groq (`https://api.groq.com/openai/v1` / `llama-3.3-70b-versatile`), OpenRouter, or OpenAI. Without `LLM_API_KEY`, all AI features fall back deterministically without crashing.*

**Terminal 1 — Backend (`http://localhost:4000`):**

```powershell
cd apps/krikbuzz-server
npm install
node --env-file=.env src/index.js
```

**Terminal 2 — Frontend (`http://localhost:3000`):**

```powershell
npm run dev
```

Verify health: `http://localhost:4000/api/health` → `{ "status": "ok", "llmEnabled": true, ... }`.

### 2. Scaled 2-Instance Hub with PostgreSQL + Redis Pub/Sub (G1)

Create a root `.env` next to `docker-compose.yml` with your `LLM_*` variables (optional), then run:

```bash
docker compose up --build
```

- `krikbuzz-1` → `http://localhost:4001` (runs the always-live `demo` simulator)
- `krikbuzz-2` → `http://localhost:4002` (fans out every delivery via Redis Pub/Sub)

---

## Required API & WebSocket Contract

| Method / Route | Auth | Behavior / Response |
| :--- | :--- | :--- |
| `GET /api/health` | Public | `200 { "status": "ok", instanceId, storage, pubsub, pushEnabled, llmEnabled }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (always assigns `role: "fan"`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` (`401` on invalid credentials) |
| `GET /api/matches` | Public | `200 { matches: [...] }` including always-live `demo` |
| `GET /api/matches/:id` | Public | `200 { match, stats }` snapshot for initial load & offline caching |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `200 { balls: [...] }` strictly after `seq`, ordered ascending |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays missed balls in order before streaming live `{ "type": "ball", "seq": <int>, ... }` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket: "0-5" \| "6-10" \| "11+" }` (`409` if locked or duplicate) |
| `GET /api/matches/:id/predictions/me` | Bearer | Authenticated user's predictions and scored points |
| `GET /api/matches/:id/leaderboard` | Public | `200 { leaderboard: [...] }` (`+10` exact, `+3` adjacent) |
| `GET /api/matches/:id/chat?limit=40` | Public | Recent fan chat history |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` — rate limit `5/10s` (`429`), abuse moderation (`422`) |
| `POST /api/matches/:id/ask` | Public | `{ question }` → `200 { "answer": "..." }` grounded strictly in active-cycle data |
| `POST /api/matches/:id/simulate` | Admin only | `401` unauth, `403` fan, `200` simulates 1–12 deliveries |
| `GET /api/push/public-key` | Public | VAPID public key status for Web Push |
| `POST /api/matches/:id/push-subscribe` | Public | Persists Web Push subscription for wicket alerts |

---

## Verification & Benchmarks

```bash
# Backend unit, contract, and 50-client WS + reconnect replay tests
npm --prefix apps/krikbuzz-server test

# Standalone 50-client latency benchmark against a live server
BASE_URL=http://127.0.0.1:4000 node apps/krikbuzz-server/tests/load-50-clients.mjs

# Frontend typecheck, Vitest suite, and production build
npm --prefix apps/frontend run lint
npm --prefix apps/frontend test -- --run
npm --prefix apps/frontend run build
```

**Latest verified results:**
- Backend (`apps/krikbuzz-server`): **15/15 tests passed** (`domain.test.js` + `contract-and-ws.test.js`)
- 50-client live WS benchmark: **`seq=2` delivered to 50/50 clients — `p95 = 3.98ms`, `max = 4.06ms`**
- Frontend (`apps/frontend`): **`tsc --noEmit` 0 errors**, **18/18 affected tests passed**, **`vite build` in `1.61s`**
- Live Gemini (`gemini-3.5-flash-lite`) smoke test: verified commentary, grounded `ask`, off-topic refusal, and AI chat moderation (`allow` & `block`)
- *Not executed on this machine:* `docker compose up --build` (Docker Desktop daemon was not running locally)

---

## Walkthrough Checklist

- **How does a reconnecting fan get missed balls?** Queue-and-drain replay over `/ws?matchId=<id>&since=<seq>` backed by append-only `kb_balls` — detailed sequence diagram in [ARCHITECTURE.md](./ARCHITECTURE.md#3-realtime-fan-out--reconnect-replay-m3--g1).
- **How do we stop the AI from inventing stats?** DB-computed stats, upfront refusal patterns, metadata-stripped `isGroundedText()` numeric verification, and deterministic fallback — detailed in [ARCHITECTURE.md](./ARCHITECTURE.md#5-ai-grounding--moderation-pipeline-m5-m6-g2).
- **What breaks first at 100,000 fans?** Single-node WS file descriptors/memory, reconnect `balls?since=` DB storms, and LLM API rate limits — mitigations detailed in [ARCHITECTURE.md](./ARCHITECTURE.md#6-scaling-to-100000-concurrent-fans).

---

## Security Notes

- Never commit `.env` or API keys (`.env` and `.env.local` are gitignored).
- Public signup always enforces `role: "fan"` server-side; admin privileges are verified from the persisted user record on every request.
- Passwords use `crypto.scrypt` with random 16-byte salts and `crypto.timingSafeEqual`.
