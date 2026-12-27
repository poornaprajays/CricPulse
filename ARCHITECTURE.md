# Krikbuzz Live — Architecture & Technical Design

This document describes the **current** implemented architecture of **Krikbuzz Live** (`apps/krikbuzz-server` + `apps/frontend` + `infra/database/migrations/add_krikbuzz_live.sql` + `docker-compose.yml`).

---

## 1. High-Level System Architecture

```mermaid
flowchart TD
    subgraph Client ["Web Client (apps/frontend — React 19 + Vite PWA)"]
        UI["KrikbuzzLive.tsx (IPL Royal Blue UI)"]
        SW["sw.js (Offline Cache + Web Push)"]
        Voice["SpeechRecognition (Voice Ask)"]
        LS["localStorage Snapshot (Offline Fallback)"]
    end

    subgraph Hub ["Krikbuzz Live Backend (apps/krikbuzz-server)"]
        API["Express 5 REST API (/api/*)"]
        WSHub1["WS Hub Instance 1 (/ws, port 4001)"]
        WSHub2["WS Hub Instance 2 (/ws, port 4002)"]
        Sim["Demo Ball Simulator (2.5s loop, id=demo)"]
        AsyncAI["Non-Blocking Async AI Worker Lane"]
    end

    subgraph Messaging ["Pub/Sub & Rate Limiting (G1)"]
        Redis[("Redis 7 (Pub/Sub + Sliding Window)")]
    end

    subgraph Storage ["Persistence Layer"]
        PG[("PostgreSQL 16 (add_krikbuzz_live.sql)")]
        JSONFallback["memoryStore.js (JSON file fallback)"]
    end

    subgraph External ["External Providers"]
        LLM["OpenAI-Compatible LLM (Gemini 3.5 Flash-Lite / Groq / OpenRouter)"]
        Push["Web Push (VAPID)"]
    end

    UI <-->|"REST + Bearer JWT"| API
    UI <-->|"wss:// /ws?matchId=demo&since=seq"| WSHub1 & WSHub2
    UI --- SW & Voice & LS

    Sim --> API
    API --> PG
    API -.->|"No DATABASE_URL"| JSONFallback
    API -->|"publish(matchId, event)"| Redis
    Redis -->|"pmessage kb:match:*"| WSHub1 & WSHub2

    API -.->|"Fire-and-forget"| AsyncAI
    AsyncAI --> LLM
    AsyncAI -->|"commentary / innings_summary"| PG
    AsyncAI -->|"publish"| Redis
    AsyncAI -.->|"wicket_alert"| Push
```

### Runtime Modes (Zero-Config Flexibility)

| Concern | Production / Docker Compose | Local Standalone Default |
| :--- | :--- | :--- |
| **Storage** (`src/store/index.js`) | `postgresStore.js` (`DATABASE_URL` set) | `memoryStore.js` (`data/krikbuzz-store.json`) |
| **Pub/Sub & Rate Limit** (`src/pubsub.js`) | Redis 7 (`REDIS_URL` set) | In-process `EventEmitter` + `Map` |
| **AI Provider** (`src/ai.js`, `src/moderation.js`) | Gemini 3.5 Flash-Lite / Groq / OpenRouter / OpenAI (`LLM_API_KEY` set) | Deterministic strictly grounded fallbacks |
| **Push Notifications** (`src/push.js`) | VAPID `web-push` (`VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY`) | Foreground browser `Notification` API |

---

## 2. Data Model (`infra/database/migrations/add_krikbuzz_live.sql`)

```mermaid
erDiagram
    kb_users ||--o{ kb_predictions : places
    kb_users ||--o{ kb_chat_messages : posts
    kb_matches ||--o{ kb_balls : records
    kb_matches ||--o{ kb_predictions : tracks
    kb_matches ||--o{ kb_chat_messages : hosts
    kb_matches ||--o{ kb_push_subscriptions : notifies

    kb_users {
        text id PK
        varchar email UK
        text password_hash
        varchar name
        varchar role "fan | admin"
    }

    kb_matches {
        text id PK "includes 'demo'"
        varchar status "LIVE | COMPLETED"
        int current_innings
        int runs
        int wickets
        int legal_balls
        int last_seq "monotonic per match"
        int cycle "increments on demo reset"
        jsonb innings_1_summary "G2: 3 highlights"
        jsonb innings_2_summary "G2: 3 highlights"
        jsonb sim_state
    }

    kb_balls {
        text match_id PK,FK
        int seq PK "strictly increasing"
        int cycle
        int innings
        int over_num
        int ball_in_over
        boolean is_legal
        boolean is_wicket
        text commentary "updated async"
    }

    kb_predictions {
        text id PK
        text match_id FK
        text user_id FK
        int cycle
        int innings
        int over_num
        varchar bucket "0-5 | 6-10 | 11+"
        int actual_runs
        int points "10 | 3 | 0"
        boolean scored
    }

    kb_chat_messages {
        text id PK
        text match_id FK
        text user_id FK
        varchar user_name
        text text
    }

    kb_push_subscriptions {
        text id PK
        text match_id FK
        text endpoint UK
        jsonb keys_json
    }
```

### Key Data-Integrity Guarantees

- **Strict Monotonic Sequencing:** `kb_matches` row is locked inside a PostgreSQL transaction (`SELECT ... FROM kb_matches WHERE id = $1 FOR UPDATE`), guaranteeing collision-free `last_seq + 1` even under concurrent `POST /simulate` calls.
- **Append-Only Delivery Log:** `kb_balls` never overwrites or deletes historical rows. Replay reads `WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC`.
- **Cycle Isolation on Looping Demo Match:** When `demo` finishes 2 innings and loops into Cycle `N+1`, `seq` continues incrementing monotonically for WS clients while `cycle` isolates `kb_predictions` (`UNIQUE(match_id, user_id, cycle, innings, over_num)`) and active-cycle stats used by `POST /api/matches/:id/ask` and **G2** innings summaries.
- **Legal-Ball Overs & Run Rate:** `WIDE` and `NO_BALL` deliveries set `is_legal = false`, leaving `legal_balls` and `overs` (`Math.floor(legalBalls / 6) + "." + (legalBalls % 6)`) exact to the ball. Run rate is `(runs / legalBalls) * 6` rounded to 2 decimals.
- **Prediction Locking & Scoring:** Over `k` locks the moment **any** ball (legal **or** illegal `WIDE`/`NO_BALL`) exists in `(match_id, cycle, innings, k)`. Predictions are scored transactionally upon completion of the 6th legal ball: `10` exact bucket, `3` adjacent bucket (`0-5`↔`6-10` or `6-10`↔`11+`), `0` otherwise.

---

## 3. Realtime Fan-Out & Reconnect Replay (M3 & G1)

```mermaid
sequenceDiagram
    participant C as Fan Client (KrikbuzzLive.tsx)
    participant WS as WS Hub (wsHub.js)
    participant DB as Store (Postgres / Memory)
    participant R as Redis Pub/Sub (G1)

    Note over C: Drops network after seq #42
    C->>WS: Connect /ws?matchId=demo&since=42
    WS->>WS: Join room("demo"), set _kbReplaying=true, _kbBuffer=[]
    par Live Ball Arrives During Handshake
        R-->>WS: { type: "ball", seq: 45 }
        WS->>WS: Push seq 45 into _kbBuffer (hold)
    and Replay Query
        WS->>DB: SELECT * FROM kb_balls WHERE match_id='demo' AND seq > 42 ORDER BY seq ASC
        DB-->>WS: [seq 43, seq 44, seq 45]
    end
    WS-->>C: { type: "ball", seq: 43 } (record in _kbSentSeqs)
    WS-->>C: { type: "ball", seq: 44 } (record in _kbSentSeqs)
    WS-->>C: { type: "ball", seq: 45 } (record in _kbSentSeqs)
    WS->>WS: Set _kbReplaying=false & drain _kbBuffer
    Note over WS: Buffered seq 45 skipped (already in _kbSentSeqs)
    R-->>WS: { type: "ball", seq: 46 }
    WS-->>C: { type: "ball", seq: 46 } (direct live fan-out)
```

### WebSocket Event Types

| `type` | Trigger | Notes |
| :--- | :--- | :--- |
| `ball` | Immediately after DB commit | Strictly increasing integer `seq`; never waits on AI |
| `commentary` | Async after `ball` | Updates `kb_balls.commentary` and patches the ball in UI |
| `leaderboard` | On over completion | Pushes freshly scored rankings after 6th legal ball |
| `chat` | After `POST /api/matches/:id/chat` passes moderation | Broadcast to match room |
| `innings_summary` | Async on innings end (**G2**) | Contains exactly 3 grounded highlights |
| `wicket_alert` | When `is_wicket === true` | Triggers UI banner + foreground `Notification` + Web Push |

### Frontend Reconnect Stability

- `KrikbuzzLive.tsx` tracks `lastSeqRef` across incoming balls and reconnects automatically after `2s` using `?matchId=<id>&since=${lastSeqRef.current}`.
- `alertsEnabledRef` and `fetchMyPredictionsRef` prevent toggling Wicket Alerts or logging in/out from tearing down the live WebSocket.

---

## 4. Request Processing Order (`POST /api/matches/:id/chat` — M5)

1. Verify Bearer JWT + persisted user record (`requireAuth`).
2. **`deterministicModerate(text)`** — zero-cost regex/length/spam filter. Obvious abuse immediately returns **`HTTP 422`** without consuming LLM tokens or valid-chat quota.
3. **`rateLimiter.check(matchId:userId)`** — sliding-window **5 messages per 10 seconds** (Redis sorted set `ZREMRANGEBYSCORE` / `ZCARD` / `ZADD` when `REDIS_URL` is configured, in-memory `Map` fallback otherwise). Excess traffic returns **`HTTP 429`** with `Retry-After`.
4. **`llmModerate(text, config)`** — optional LLM moderation for nuanced harassment/abuse (returns **`HTTP 422`** if rejected).
5. Persist message to `kb_chat_messages`, publish `{ type: "chat", ... }` to match room, return `201`.

---

## 5. AI Grounding & Moderation Pipeline (M5, M6, G2)

All AI calls use the OpenAI-compatible `/chat/completions` contract (`src/ai.js`, `src/moderation.js`), currently verified live with **`gemini-3.5-flash-lite`** via `https://generativelanguage.googleapis.com/v1beta/openai`:

- **Non-blocking Ball Commentary (M6a):** Fired via `runAsync()` *after* the live `ball` event is already published to Redis/WebSockets. Prompt receives only that ball's JSON facts (bowler, batter, runs, extra, wicket, fielder, total score). Output is truncated to 1 line and validated with `isGroundedText()`.
- **Grounded "Ask the Match" (M6b):**
  1. Unanswerable categories (weather, salaries, biographies, future match winner predictions, betting odds, stadium trivia) are refused upfront with a deterministic refusal message.
  2. Match aggregates (`topScorer`, `topBowler`, `overs`, `runRate`, `fours`, `sixes`, `extras`, `bestOver`, `latestBall`) are computed strictly from active-cycle `kb_balls`.
  3. **`stripMetadataForGrounding()`** removes `id`, `matchId`, `userId`, `created_at`/`createdAt`, `updated_at`/`updatedAt`, `generatedAt`, and `timestamp` before `isGroundedText()` extracts allowed numbers from facts.
  4. Any LLM answer containing a number absent from the sanitized facts is rejected and replaced by `deterministicAnswer()` computed directly from stored DB rows.
- **Innings Summary (G2):** When Innings 1 or 2 concludes, `generateInningsHighlights()` asynchronously produces **exactly 3 grounded highlights**, persists them in `kb_matches.innings_1_summary` / `innings_2_summary`, and broadcasts `{ type: "innings_summary", innings, highlights }`.

---

## 6. Scaling to 100,000 Concurrent Fans

### What Breaks First

1. **Single-node WebSocket limits:** OS file descriptors, TCP socket buffers, and single-threaded JS event loop fan-out latency once a single process crosses tens of thousands of sockets.
2. **Reconnect stampedes:** After a brief network blip, 100k clients hitting `GET /api/matches/:id/balls?since=<seq>` or reconnecting on `/ws` simultaneously spike database read load.
3. **LLM API rate limits:** Calling an LLM per ball inside request paths would fail quickly under traffic spikes.

### Mitigations (Implemented & Production Path)

- **Implemented now:** Per-match in-memory `Set<WebSocket>` rooms (zero DB scan on broadcast), Redis Pub/Sub cross-instance fan-out (**G1**, `docker-compose.yml`), async non-blocking AI lane off the hot ball path, sliding-window chat rate limits, deterministic grounded fallbacks when LLM throttles/errors.
- **Next steps at 100k+:**
  - Horizontally autoscale WS hub pods behind an L7 load balancer (e.g., 10–20 pods × 5k–10k sockets) using sharded Redis Pub/Sub or Kafka/NATS.
  - Serve `GET /api/matches/:id/balls?since=<seq>` via Postgres read replicas + short-TTL CDN/edge cache for identical `since` ranges.
  - Add jittered exponential backoff on client reconnects so reconnect storms spread across seconds.
  - Move commentary/summary generation to a dedicated worker queue (one generation per `seq`, never per viewer).

---

## 7. Frontend Architecture (`apps/frontend`)

- **Design System:** IPL Broadcast Royal Blue Neo-Brutalist theme (`#eaf1ff` surface, `#0b1938` navy ink/borders/hard shadows, `#2563eb` Broadcast Blue accent, `#f43f5e` Powerplay Coral for LIVE/wickets, `#c7d9ff` Stadium Sky panels, `#f59e0b` amber extras/stars). Zero gradients, zero blurred shadows, `2px` solid borders, `Cabinet Grotesk` + `Satoshi`, `lucide-react` dynamic icons + custom cricket ball SVG mark.
- **Broadcast Scoreboard:** Team crest badges (`MM` / `BR`), live innings progress bar with projected score / RRR chase equation, crease matchup cards, animated `Last 6` delivery bubbles (`.nb-ball-pop`), and 12-ball `Flow` momentum chart.
- **Live Match Workbench:** 2-column responsive layout (stacked on mobile) with `Ball Feed` (+ `All`/`4s/6s`/`Wickets`/`Extras` filter chips), `Predictions`, `Leaderboard`, `Fan Chat`, `Ask Match` (+ Voice `SpeechRecognition`), plus persistent `Quick Predict` / `Top Predictors` side rail.
- **Offline PWA & Push (`public/manifest.json`, `public/sw.js`):** Network-first caching for `/api/matches*` with `localStorage` fallback snapshot and offline banner; background Web Push subscription via `/api/push/public-key` + `pushManager.subscribe()` with foreground `Notification` fallback.
- **Accessibility:** `aria-live="polite"` live scoreboard, `role="status"` / `role="alert"` banners, `role="dialog"` `aria-modal` auth dialog, keyboard-navigable buttons, and labeled inputs.

---

## 8. Security Posture

- **Passwords:** `crypto.scryptSync` with per-user 16-byte random salt, verified via `crypto.timingSafeEqual`.
- **Tokens & Roles:** HS256 JWTs signed with `JWT_SECRET` (required in production; random ephemeral secret in local dev with warning), verified via `timingSafeEqual` + `exp` check. Public signup forces `role: "fan"`. Every authenticated route re-reads the user's role from the database.
- **SQL Safety:** 100% parameterized queries (`$1, $2, ...`) in `postgresStore.js`.
- **Secret Hygiene:** `.env` and `.env.local` are gitignored; API keys and DB URLs never enter client bundles or responses.
- **Error Hygiene:** Global error handler returns sanitized JSON without stack traces.
