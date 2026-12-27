# Krikbuzz Live (CricPulse)

A real-time, mobile-first **T20 cricket match centre with AI** built in an **IPL Broadcast Royal Blue Neo-Brutalist** design system (`#eaf1ff`, `#0b1938`, `#2563eb`, `#f43f5e`).

- Sub-second WebSocket fan-out across 50+ concurrent clients (`p95 = 3.98ms`, `max = 4.06ms` measured locally)
- Gap-free reconnect replay (`?matchId=demo&since=<seq>`) with strictly ordered, append-only deliveries
- Pre-over run bucket predictions (`0-5`, `6-10`, `11+`), locked on the very first ball (even a wide/no-ball), scored live (`+10` exact / `+3` adjacent)
- Realtime moderated fan chat (`5 msgs / 10s` sliding window → `429`, abuse moderation → `422`)
- Non-blocking async 1-line AI commentary, **G2** 3-highlight AI innings summaries, and grounded **"Ask the match"** Q&A with numeric verification & refusal guardrails
- **G1**: 2-instance horizontal WebSocket scaling via Redis Pub/Sub (`docker-compose.yml`)
- **Bonus**: Offline PWA scorecard (`manifest.json` + `sw.js`), Wicket Push Notifications (Web Push + Notification API), and Voice **"Ask the match"** (`SpeechRecognition`)

---

## Quick Start

### Option A — Local (Zero External Services)

Terminal 1 — Start the backend (`http://localhost:4000`, always-live `demo` match ticking every 2.5s):

```powershell
cd apps/krikbuzz-server
$env:SEED_ADMIN_EMAIL="admin@krikbuzz.local"
$env:SEED_ADMIN_PASSWORD="AdminPassword123!"
npm start
```

Terminal 2 — Start the frontend (`http://localhost:3000`):

```powershell
npm run dev
```

*(Optional)* Configure any OpenAI-compatible LLM provider (`Gemini`, `Groq`, `OpenRouter`, `OpenAI`) via env vars:

```env
LLM_API_KEY=your-key
LLM_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai
LLM_MODEL=gemini-3.5-flash-lite
```

Without `LLM_API_KEY`, commentary, Q&A, innings summaries, and chat moderation run on deterministic, strictly grounded fallbacks.

### Option B — Scaled 2-Instance Hub (PostgreSQL + Redis Pub/Sub — G1)

```bash
docker compose up --build
# hub-1: http://localhost:4001 (runs simulator)
# hub-2: http://localhost:4002 (fans out every ball via Redis Pub/Sub)
```

---

## Required API & WebSocket Contract

| Endpoint / Socket | Auth | Behavior / Response |
| :--- | :--- | :--- |
| `GET /api/health` | Public | `200 { "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `201 { token, user }` (`role: "fan"` enforced server-side) |
| `POST /api/auth/login` | Public | `{ email, password }` → `200 { token, user }` |
| `GET /api/matches` | Public | `{ matches: [...] }` including always-live `demo` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...] }` strictly after `seq`, ordered ascending |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays missed balls in order before streaming live `{ "type": "ball", "seq": <int>, ... }` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket: "0-5" \| "6-10" \| "11+" }` (`409` if locked or duplicate) |
| `GET /api/matches/:id/leaderboard` | Public | Ranked fan scores (`10` exact, `3` adjacent) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` — rate limit `5/10s` (`429`), abuse moderation (`422`) |
| `POST /api/matches/:id/ask` | Public | `{ question }` → `{ "answer": "..." }` grounded strictly in stored cycle data |
| `POST /api/matches/:id/simulate` | Admin only | `401` unauth, `403` fan, `200` simulates delivery |

---

## Tests & Benchmark

```bash
# Backend unit, contract, and 50-client WS latency + reconnect replay tests
npm --prefix apps/krikbuzz-server test

# Standalone 50-client latency benchmark against a live server
BASE_URL=http://127.0.0.1:4000 node apps/krikbuzz-server/tests/load-50-clients.mjs

# Frontend typecheck, Vitest suite, and production build
npm --prefix apps/frontend run lint
npm --prefix apps/frontend test -- --run
npm --prefix apps/frontend run build
```

---

## Walkthrough Quick Reference

1. **How does a reconnecting fan get missed balls?**
   On `/ws?matchId=<id>&since=<lastSeq>`, the socket joins the match room immediately with `_kbReplaying = true` (buffering any incoming live balls), fetches `seq > lastSeq ORDER BY seq ASC` from storage, flushes missed balls first while deduplicating by `seq`, drains the live buffer, and switches to direct live fan-out.
2. **How do we stop the AI from inventing stats?**
   All stats (`topScorer`, `topBowler`, `overs`, `runRate`, `fours`, `sixes`, `extras`) are computed strictly from stored `kb_balls` for the active cycle. Unanswerable queries (weather, salaries, biographies, predictions) are refused upfront. Every LLM output passes `isGroundedText()` after stripping metadata keys (`created_at`, `id`, `matchId`), falling back to deterministic factual templates if any ungrounded number appears.
3. **What breaks first at 100,000 fans?**
   Single-process WebSocket memory/FD limits, reconnect storms (`GET /balls?since=`), and per-ball LLM rate limits. Mitigations: horizontal WS hubs behind a load balancer using Redis Pub/Sub (implemented in `docker-compose.yml`), CDN/edge caching for `balls?since=` range reads, Postgres read replicas, jittered client reconnect backoff, and async background queues for AI commentary & summaries.

See [docs/krikbuzz_live.md](docs/krikbuzz_live.md) for full architecture notes.
