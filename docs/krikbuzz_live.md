# Krikbuzz Live — Architecture, Contract & Walkthrough Guide

Krikbuzz Live adds a contract-exact real-time match centre inside **CricPulse** (`apps/krikbuzz-server` + `apps/frontend` `LIVE` tab + `docker-compose.yml`) while keeping the existing CricScore AWS Lambda / Cognito / Terraform stack intact with zero extra paid AWS resources.

## Quick Start

### Single-Node (Zero External Services)

```bash
cd apps/krikbuzz-server
npm install
npm start
# Runs on http://localhost:4000 with always-live `demo` match (2.5s/ball)
```

Start the frontend (`apps/frontend`):

```bash
npm --prefix apps/frontend run dev
# Click the "LIVE 🔥" tab in the top header
```

### Scaled 2-Instance Hub with PostgreSQL + Redis Pub/Sub (G1)

```bash
docker compose up --build
# hub-1: http://localhost:4001 (runs simulator)
# hub-2: http://localhost:4002 (fans out every ball via Redis Pub/Sub)
```

### Tests & 50-Client Benchmark

```bash
# Unit + contract + 50-client WS latency & reconnect replay tests
npm --prefix apps/krikbuzz-server test

# Benchmark against a live running server
BASE_URL=http://127.0.0.1:4000 node apps/krikbuzz-server/tests/load-50-clients.mjs

# Frontend component tests
npm --prefix apps/frontend test -- --run
```

## Required Contract

| Method / Route | Auth | Response / Behavior |
| :--- | :--- | :--- |
| `GET /api/health` | Public | `200 { "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `201 { token, user }` (always assigns `role: "fan"`) |
| `POST /api/auth/login` | Public | `200 { token, user }` |
| `GET /api/matches` | Public | `{ matches: [...] }` including always-live `demo` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | `{ balls: [...] }` strictly after `seq`, ascending |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays missed balls in order before live `{ type: "ball", seq }` |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket: "0-5" \| "6-10" \| "11+" }`, locked once over starts, unique per fan/over (`409` on duplicate/locked) |
| `GET /api/matches/:id/leaderboard` | Public | `{ leaderboard: [...] }` (10 exact, 3 adjacent) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }`, 5 msgs / 10s rate limit (`429`), abuse moderation (`422`) |
| `POST /api/matches/:id/ask` | Public | `{ answer }` strictly grounded in stored DB stats |
| `POST /api/matches/:id/simulate` | Admin only | `401` unauth, `403` fan, `200` simulates ball(s) |

## Feature Coverage

- **M1 Auth & Roles**: `scrypt` password hashes + `timingSafeEqual`, HS256 JWT, `fan`/`admin` enforced from persisted DB record on every request.
- **M2 Live Feed & Data Model**: Append-only `kb_balls` with strictly increasing `seq` (`PRIMARY KEY (match_id, seq)`), legal-ball overs (`WIDE`/`NO_BALL` do not advance overs), accurate run rate.
- **M3 Realtime & Replay**: Per-match `Map<matchId, Set<WebSocket>>` room fan-out (<1s across 50 clients, zero DB scan on broadcast) + per-socket queue-and-drain replay via `since=<seq>`.
- **M4 Predictions & Leaderboard**: Pre-over bucket lock enforced server-side, `UNIQUE (match_id, user_id, innings, over_num)`, automatic scoring (`10`/`3`/`0`) when 6th legal ball completes, live WS leaderboard broadcast.
- **M5 Fan Chat**: Realtime match room broadcast, sliding-window 5 msgs / 10s limiter (Redis sorted set when `REDIS_URL` is configured), deterministic + optional LLM moderation returning HTTP `422`.
- **M6 AI Features**:
  - (a) Non-blocking async 1-line commentary generated strictly from ball JSON data after the live ball frame is already broadcast.
  - (b) Grounded "Ask the match" refusing unanswerable questions and validating numbers in LLM output against DB facts.
- **M7 Product Quality**: Responsive mobile-first UI, loading/empty/error states, `aria-live="polite"` scoreboard, keyboard-accessible tabs and dialogs.
- **G1**: Redis Pub/Sub across 2 hub instances (`docker-compose.yml`).
- **G2**: Async AI innings summary with exactly 3 grounded highlights when an innings ends.
- **Bonus**: PWA (`manifest.json`, `icon-192.svg`, `sw.js` offline scorecard caching), Web Push / browser Notification wicket alerts, Voice "Ask the match" (`SpeechRecognition`).

## Walkthrough Answers

### 1. How does a reconnecting fan get every missed ball without gaps or duplicates?
Every delivery gets a strictly increasing integer `seq` committed inside a transaction (`SELECT ... FOR UPDATE` on `kb_matches` in Postgres). When a client reconnects to `/ws?matchId=demo&since=42`:
1. The socket joins the match room immediately with `_kbReplaying = true` so incoming live frames are buffered in `_kbBuffer` instead of jumping ahead.
2. The server queries `kb_balls WHERE match_id = $1 AND seq > 42 ORDER BY seq ASC`.
3. Every missed ball is flushed in ascending order while recording each `seq` in `_kbSentSeqs`.
4. `_kbBuffer` is drained (skipping any `seq` already sent), then `_kbReplaying` flips to `false` for direct live fan-out.

### 2. How do we stop the AI from inventing stats?
- All stats (`topScorer`, `topBowler`, `overs`, `runRate`, `fours`, `sixes`, `extras`, `bestOver`) are computed directly from stored `kb_balls`.
- Unanswerable categories (weather, player salary, personal bio, future winner predictions, etc.) are explicitly refused with a standard message.
- Every LLM response (ball commentary, innings highlights, and Q&A) passes `isGroundedText(output, facts)`, which extracts all numbers from the generated text and rejects any number not present in the stored JSON facts—falling back cleanly to deterministic factual output.

### 3. What breaks first at 100,000 concurrent fans?
- **In CricScore's legacy AWS path**: `broadcaster/index.js` performs a global DynamoDB `Scan` of all connections and unbounded `Promise.all` `PostToConnection` calls; API Gateway default throttle is `50 rps`; `pg.Pool` is `max: 1` per Lambda.
- **In Krikbuzz Live single-node**: OS file descriptors / WebSocket memory per process, synchronous reconnect storms (`GET /balls?since=`), and per-ball LLM API rate limits.
- **Mitigations**: Shard WS hubs horizontally behind a load balancer using Redis Pub/Sub / Kafka fan-out (already implemented via `REDIS_URL`), serve `balls?since=` range reads from read replicas + CDN edge cache, add jittered exponential backoff on client reconnect, and keep AI commentary/summaries strictly off the hot broadcast path via async workers/queues.
