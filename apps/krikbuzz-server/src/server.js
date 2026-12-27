const http = require("http");
const express = require("express");
const cors = require("cors");
const { createConfig } = require("./config");
const {
  hashPassword,
  verifyPassword,
  signJwt,
  sanitizeUser,
  createAuthMiddleware,
} = require("./auth");
const {
  isValidBucket,
  computeMatchStats,
  serializeMatch,
  serializeBall,
} = require("./cricket");
const { createRateLimiter, deterministicModerate, llmModerate } = require("./moderation");
const {
  generateBallCommentary,
  generateInningsHighlights,
  answerMatchQuestion,
} = require("./ai");
const { createStore } = require("./store");
const { createPubSubHub } = require("./pubsub");
const { attachWsHub } = require("./wsHub");
const { createPushService } = require("./push");

function isValidEmail(email) {
  if (typeof email !== "string" || email.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

async function createKrikbuzzServer(overrides = {}) {
  const config = createConfig(overrides);
  const store = overrides.store || createStore(config);
  await store.init();

  // Optional admin seed from env variables (never hardcoded defaults in source).
  if (config.seedAdminEmail && config.seedAdminPassword) {
    const existingAdmin = await store.getUserByEmail(config.seedAdminEmail);
    if (!existingAdmin) {
      await store.createUser({
        email: config.seedAdminEmail,
        passwordHash: hashPassword(config.seedAdminPassword),
        name: config.seedAdminName,
        role: "admin",
      });
    }
  }

  const pubsub = overrides.pubsub || (await createPubSubHub(config.redisUrl, config.instanceId));
  const rateLimiter = createRateLimiter({
    max: config.chatRateLimitMax,
    windowMs: config.chatRateLimitWindowMs,
    redis: pubsub.redisClient,
  });
  const pushService = createPushService(config, store);
  const { requireAuth, requireAdmin } = createAuthMiddleware(config, store);

  const app = express();
  app.use(cors({ origin: config.corsOrigin }));
  app.use(express.json({ limit: "256kb" }));

  // Background task queue tracking so graceful shutdown stays clean
  const pendingAsync = new Set();
  function runAsync(promiseFactory) {
    const p = Promise.resolve()
      .then(promiseFactory)
      .catch((err) => console.error("Background task error:", err.message))
      .finally(() => pendingAsync.delete(p));
    pendingAsync.add(p);
    return p;
  }

  async function processDelivery(matchId, rng = Math.random) {
    const result = await store.recordSimulatedDelivery(matchId, rng);
    if (!result) return null;

    const ballPayload = serializeBall(result.ball);
    // 1. Immediately publish live ball to WS hub (never blocked by AI commentary!)
    await pubsub.publish(matchId, ballPayload);

    // 2. Broadcast updated leaderboard if an over completed & predictions were scored
    if (result.overCompleted) {
      const leaderboard = await store.getLeaderboard(matchId);
      await pubsub.publish(matchId, {
        type: "leaderboard",
        matchId,
        innings: result.completedOverInnings,
        over: result.completedOverNum,
        leaderboard,
      });
    }

    // 3. Wicket alert (WS + optional Web Push Bonus)
    if (result.ball.is_wicket) {
      const alertPayload = {
        type: "wicket_alert",
        matchId,
        seq: result.ball.seq,
        batter: result.ball.batter,
        bowler: result.ball.bowler,
        wicketType: result.ball.wicket_type,
        fielder: result.ball.fielder,
        totalRuns: result.ball.total_runs,
        totalWickets: result.ball.total_wickets,
        overs: result.ball.overs,
        title: `WICKET! ${result.ball.batter} OUT`,
        body: `${result.ball.total_runs}/${result.ball.total_wickets} (${result.ball.overs}) — ${result.ball.wicket_type || "OUT"}`,
      };
      await pubsub.publish(matchId, alertPayload);
      runAsync(() => pushService.notifyWicket(matchId, alertPayload));
    }

    // 4. Non-blocking async 1-line AI commentary (M6a)
    runAsync(async () => {
      const commentary = await generateBallCommentary(result.ball, config);
      await store.updateBallCommentary(matchId, result.ball.seq, commentary);
      await pubsub.publish(matchId, {
        type: "commentary",
        matchId,
        seq: result.ball.seq,
        commentary,
      });
    });

    // 5. Non-blocking G2 AI innings summary (3 highlights) when an innings ends
    if (result.inningsEnded && result.endedInningsNum) {
      runAsync(async () => {
        const activeCycle = Number(result.nextMatch.cycle) || 1;
        const allBalls = (await store.getAllBalls(matchId)).filter(
          (b) => (Number(b.cycle) || 1) === activeCycle,
        );
        const innStats = computeMatchStats(result.nextMatch, allBalls, result.endedInningsNum);
        const summary = await generateInningsHighlights(
          result.nextMatch,
          result.endedInningsNum,
          innStats,
          config,
        );
        await store.saveInningsSummary(matchId, result.endedInningsNum, summary);
        await pubsub.publish(matchId, {
          type: "innings_summary",
          matchId,
          ...summary,
        });
      });
    }

    return {
      ball: ballPayload,
      match: serializeMatch(result.nextMatch),
      overCompleted: result.overCompleted,
      inningsEnded: result.inningsEnded,
      scoredPredictionsCount: result.scoredPredictions?.length || 0,
    };
  }

  // --- Required Contract Endpoints ---

  // 1. GET /api/health
  app.get("/api/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      instanceId: config.instanceId,
      storage: store.mode,
      pubsub: pubsub.mode,
      pushEnabled: pushService.enabled,
      llmEnabled: Boolean(config.llmApiKey),
    });
  });

  // 2a. POST /api/auth/signup
  app.post("/api/auth/signup", async (req, res, next) => {
    try {
      const { email, password, name } = req.body || {};
      if (!isValidEmail(email)) {
        return res.status(400).json({ error: "A valid email is required" });
      }
      if (typeof password !== "string" || password.length < 6) {
        return res.status(400).json({ error: "Password must be at least 6 characters" });
      }
      if (typeof name !== "string" || name.trim().length < 2) {
        return res.status(400).json({ error: "Name must be at least 2 characters" });
      }

      // Security: always assign 'fan' on public signup; ignore any client-supplied role.
      const user = await store.createUser({
        email: email.trim().toLowerCase(),
        passwordHash: hashPassword(password),
        name: name.trim(),
        role: "fan",
      });
      const token = signJwt(
        { sub: user.id, email: user.email, role: user.role },
        config.jwtSecret,
        config.jwtExpiresInSec,
      );
      return res.status(201).json({ token, user: sanitizeUser(user) });
    } catch (err) {
      if (err.code === "23505") {
        return res.status(409).json({ error: "Email is already registered" });
      }
      return next(err);
    }
  });

  // 2b. POST /api/auth/login
  app.post("/api/auth/login", async (req, res, next) => {
    try {
      const { email, password } = req.body || {};
      if (!isValidEmail(email) || typeof password !== "string" || !password) {
        return res.status(400).json({ error: "Email and password are required" });
      }
      const user = await store.getUserByEmail(email.trim().toLowerCase());
      if (!user || !verifyPassword(password, user.password_hash)) {
        return res.status(401).json({ error: "Invalid email or password" });
      }
      const token = signJwt(
        { sub: user.id, email: user.email, role: user.role },
        config.jwtSecret,
        config.jwtExpiresInSec,
      );
      return res.status(200).json({ token, user: sanitizeUser(user) });
    } catch (err) {
      return next(err);
    }
  });

  // Current authenticated user helper
  app.get("/api/auth/me", requireAuth, (req, res) => {
    res.status(200).json({ user: req.user });
  });

  // 3. GET /api/matches
  app.get("/api/matches", async (_req, res, next) => {
    try {
      const matches = await store.listMatches();
      res.status(200).json({ matches: matches.map(serializeMatch) });
    } catch (err) {
      next(err);
    }
  });

  // Single match snapshot + stats (for UI initial load & offline caching)
  app.get("/api/matches/:id", async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) return res.status(404).json({ error: "Match not found" });
      const allBalls = await store.getAllBalls(req.params.id);
      const activeCycle = Number(match.cycle) || 1;
      const balls = allBalls.filter((b) => (Number(b.cycle) || 1) === activeCycle);
      const stats = computeMatchStats(match, balls, match.current_innings);
      return res.status(200).json({
        match: serializeMatch(match),
        stats,
      });
    } catch (err) {
      return next(err);
    }
  });

  // 4. GET /api/matches/:id/balls?since=<seq>
  app.get("/api/matches/:id/balls", async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) return res.status(404).json({ error: "Match not found" });
      const sinceRaw = req.query.since;
      const sinceSeq = sinceRaw !== undefined ? Math.max(0, Number.parseInt(String(sinceRaw), 10) || 0) : 0;
      const balls = await store.getBallsSince(req.params.id, sinceSeq);
      return res.status(200).json({ balls: balls.map(serializeBall) });
    } catch (err) {
      return next(err);
    }
  });

  // 5. POST /api/matches/:id/predictions
  app.post("/api/matches/:id/predictions", requireAuth, async (req, res, next) => {
    try {
      const { innings, over, bucket } = req.body || {};
      const parsedInnings = Number(innings);
      const parsedOver = Number(over);

      if (!Number.isInteger(parsedInnings) || parsedInnings < 1 || parsedInnings > 2) {
        return res.status(400).json({ error: "innings must be 1 or 2" });
      }
      if (!Number.isInteger(parsedOver) || parsedOver < 1) {
        return res.status(400).json({ error: "over must be a positive integer" });
      }
      if (!isValidBucket(bucket)) {
        return res.status(400).json({ error: "bucket must be one of '0-5', '6-10', '11+'" });
      }

      const prediction = await store.createPrediction({
        matchId: req.params.id,
        user: req.user,
        innings: parsedInnings,
        over: parsedOver,
        bucket,
      });

      return res.status(201).json({
        prediction: {
          id: prediction.id,
          matchId: prediction.match_id,
          innings: Number(prediction.innings),
          over: Number(prediction.over_num),
          bucket: prediction.bucket,
          scored: Boolean(prediction.scored),
          points: Number(prediction.points) || 0,
          actualRuns: prediction.actual_runs,
          createdAt: prediction.created_at,
        },
      });
    } catch (err) {
      if (err.statusCode) {
        return res.status(err.statusCode).json({ error: err.message });
      }
      return next(err);
    }
  });

  // Authenticated user's predictions for a match
  app.get("/api/matches/:id/predictions/me", requireAuth, async (req, res, next) => {
    try {
      const list = await store.getPredictionsForUser(req.params.id, req.user.id);
      return res.status(200).json({
        predictions: list.map((p) => ({
          id: p.id,
          innings: Number(p.innings),
          over: Number(p.over_num),
          bucket: p.bucket,
          scored: Boolean(p.scored),
          points: Number(p.points) || 0,
          actualRuns: p.actual_runs,
          createdAt: p.created_at,
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  // 6. GET /api/matches/:id/leaderboard
  app.get("/api/matches/:id/leaderboard", async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) return res.status(404).json({ error: "Match not found" });
      const leaderboard = await store.getLeaderboard(req.params.id);
      return res.status(200).json({ leaderboard });
    } catch (err) {
      return next(err);
    }
  });

  // Recent fan chat history
  app.get("/api/matches/:id/chat", async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) return res.status(404).json({ error: "Match not found" });
      const messages = await store.getChatMessages(req.params.id, req.query.limit || 50);
      return res.status(200).json({
        messages: messages.map((m) => ({
          id: m.id,
          matchId: m.match_id,
          userId: m.user_id,
          userName: m.user_name,
          text: m.text,
          createdAt: m.created_at,
        })),
      });
    } catch (err) {
      return next(err);
    }
  });

  // 7. POST /api/matches/:id/chat { text }
  app.post("/api/matches/:id/chat", requireAuth, async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) return res.status(404).json({ error: "Match not found" });

      const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
      if (!text) {
        return res.status(400).json({ error: "text is required" });
      }

      // 1. Free deterministic abuse filter first (never wastes LLM tokens or burns quota on obvious abuse)
      const preMod = deterministicModerate(text);
      if (!preMod.allowed) {
        return res.status(422).json({
          error: preMod.reason || "Message blocked by moderation",
        });
      }

      // 2. Sliding-window rate limit: 5 messages per 10 seconds (protects LLM calls from flooding)
      const rl = await rateLimiter.check(`${req.params.id}:${req.user.id}`);
      if (!rl.allowed) {
        res.setHeader("Retry-After", String(rl.retryAfterSec));
        return res.status(429).json({
          error: `Rate limit exceeded. Try again in ${rl.retryAfterSec}s.`,
          retryAfterSec: rl.retryAfterSec,
        });
      }

      // 3. Optional AI moderation for nuanced abuse (HTTP 422)
      const aiMod = await llmModerate(text, config);
      if (!aiMod.allowed) {
        return res.status(422).json({
          error: aiMod.reason || "Message blocked by AI moderation",
        });
      }

      const saved = await store.addChatMessage({
        matchId: req.params.id,
        user: req.user,
        text,
      });

      const chatPayload = {
        type: "chat",
        id: saved.id,
        matchId: saved.match_id,
        userId: saved.user_id,
        userName: saved.user_name,
        text: saved.text,
        createdAt: saved.created_at,
      };
      await pubsub.publish(req.params.id, chatPayload);

      return res.status(201).json({ message: chatPayload });
    } catch (err) {
      return next(err);
    }
  });

  // 8. POST /api/matches/:id/ask { question }
  app.post("/api/matches/:id/ask", async (req, res, next) => {
    try {
      const match = await store.getMatch(req.params.id);
      if (!match) return res.status(404).json({ error: "Match not found" });

      const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
      if (!question) {
        return res.status(400).json({ error: "question is required" });
      }

      const allBalls = await store.getAllBalls(req.params.id);
      const activeCycle = Number(match.cycle) || 1;
      const balls = allBalls.filter((b) => (Number(b.cycle) || 1) === activeCycle);
      const stats = computeMatchStats(match, balls, null);
      const answer = await answerMatchQuestion(question, match, stats, balls, config);
      return res.status(200).json({ answer });
    } catch (err) {
      return next(err);
    }
  });

  // 9. POST /api/matches/:id/simulate (admin only)
  app.post("/api/matches/:id/simulate", requireAuth, requireAdmin, async (req, res, next) => {
    try {
      const countRaw = Number(req.body?.count ?? 1);
      const count = Number.isInteger(countRaw) ? Math.min(12, Math.max(1, countRaw)) : 1;

      const results = [];
      for (let i = 0; i < count; i += 1) {
        const result = await processDelivery(req.params.id);
        if (!result) return res.status(404).json({ error: "Match not found" });
        results.push(result);
      }
      const last = results[results.length - 1];
      return res.status(200).json({
        simulated: results.length,
        ball: last.ball,
        balls: results.map((r) => r.ball),
        match: last.match,
      });
    } catch (err) {
      return next(err);
    }
  });

  // Bonus: Web Push subscription endpoints
  app.get("/api/push/public-key", (_req, res) => {
    res.status(200).json({
      enabled: pushService.enabled,
      publicKey: pushService.publicKey || null,
    });
  });

  app.post("/api/matches/:id/push-subscribe", async (req, res, next) => {
    try {
      const sub = req.body?.subscription;
      if (!sub?.endpoint || !sub?.keys) {
        return res.status(400).json({ error: "Valid push subscription required" });
      }
      await store.savePushSubscription({
        userId: req.body?.userId || null,
        matchId: req.params.id,
        endpoint: sub.endpoint,
        keys: sub.keys,
      });
      return res.status(201).json({ subscribed: true });
    } catch (err) {
      return next(err);
    }
  });

  // Error handler (never leak stack traces)
  app.use((err, _req, res, _next) => {
    console.error("Krikbuzz server error:", err.message);
    res.status(err.statusCode || 500).json({
      error: err.statusCode ? err.message : "Internal server error",
    });
  });

  const server = http.createServer(app);
  const wsHub = attachWsHub({ server, store, pubsub });

  // Always-live demo simulator loop
  let simTimer = null;
  let simInFlight = false;
  function startSimulator() {
    if (simTimer) return;
    simTimer = setInterval(async () => {
      if (simInFlight) return;
      simInFlight = true;
      try {
        await processDelivery("demo");
      } catch (err) {
        console.error("Demo simulator tick error:", err.message);
      } finally {
        simInFlight = false;
      }
    }, config.simIntervalMs);
    if (simTimer.unref) simTimer.unref();
  }

  function stopSimulator() {
    if (simTimer) {
      clearInterval(simTimer);
      simTimer = null;
    }
  }

  async function listen(port = config.port) {
    await new Promise((resolve) => server.listen(port, resolve));
    const addr = server.address();
    if (config.autoStartSimulator) {
      startSimulator();
    }
    return addr;
  }

  async function close() {
    stopSimulator();
    await Promise.allSettled(Array.from(pendingAsync));
    await wsHub.close();
    await new Promise((resolve) => server.close(() => resolve()));
    await pubsub.close();
    await store.close();
  }

  return {
    app,
    server,
    config,
    store,
    pubsub,
    wsHub,
    processDelivery,
    startSimulator,
    stopSimulator,
    listen,
    close,
  };
}

module.exports = { createKrikbuzzServer };
