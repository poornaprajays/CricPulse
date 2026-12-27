const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const {
  createDemoMatch,
  scorePrediction,
  isOverLocked,
  simulateNextDelivery,
} = require("../cricket");

function createMemoryStore({ dataFile = "" } = {}) {
  let state = {
    users: [],
    matches: {},
    balls: {}, // matchId -> Ball[]
    predictions: [],
    chat: {}, // matchId -> ChatMessage[]
    pushSubscriptions: [],
  };

  function persist() {
    if (!dataFile) return;
    try {
      const dir = path.dirname(dataFile);
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${dataFile}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state), "utf8");
      fs.renameSync(tmp, dataFile);
    } catch (err) {
      console.warn("MemoryStore persist warning:", err.message);
    }
  }

  function load() {
    if (!dataFile || !fs.existsSync(dataFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(dataFile, "utf8"));
      if (raw && typeof raw === "object") {
        state = {
          users: Array.isArray(raw.users) ? raw.users : [],
          matches: raw.matches || {},
          balls: raw.balls || {},
          predictions: Array.isArray(raw.predictions) ? raw.predictions : [],
          chat: raw.chat || {},
          pushSubscriptions: Array.isArray(raw.pushSubscriptions)
            ? raw.pushSubscriptions
            : [],
        };
      }
    } catch (err) {
      console.warn("MemoryStore load warning:", err.message);
    }
  }

  return {
    mode: dataFile ? "file-json" : "memory",

    async init() {
      load();
      if (!state.matches.demo) {
        state.matches.demo = createDemoMatch(1);
        state.balls.demo = [];
        state.chat.demo = [];
        persist();
      }
    },

    async close() {
      persist();
    },

    // --- Users ---
    async getUserByEmail(email) {
      const target = String(email || "").trim().toLowerCase();
      return state.users.find((u) => u.email === target) || null;
    },

    async getUserById(id) {
      return state.users.find((u) => u.id === id) || null;
    },

    async createUser({ email, passwordHash, name, role = "fan" }) {
      const cleanEmail = String(email || "").trim().toLowerCase();
      if (state.users.some((u) => u.email === cleanEmail)) {
        const err = new Error("Email already registered");
        err.code = "23505";
        throw err;
      }
      const user = {
        id: crypto.randomUUID(),
        email: cleanEmail,
        password_hash: passwordHash,
        name: String(name || "").trim(),
        role: role === "admin" ? "admin" : "fan",
        created_at: new Date().toISOString(),
      };
      state.users.push(user);
      persist();
      return user;
    },

    // --- Matches ---
    async listMatches() {
      return Object.values(state.matches).sort((a, b) =>
        a.id === "demo" ? -1 : b.id === "demo" ? 1 : a.id.localeCompare(b.id),
      );
    },

    async getMatch(matchId) {
      return state.matches[matchId] ? { ...state.matches[matchId] } : null;
    },

    async ensureMatch(match) {
      if (!state.matches[match.id]) {
        state.matches[match.id] = { ...match };
        state.balls[match.id] = state.balls[match.id] || [];
        state.chat[match.id] = state.chat[match.id] || [];
        persist();
      }
      return { ...state.matches[match.id] };
    },

    async saveInningsSummary(matchId, inningsNum, summary) {
      const m = state.matches[matchId];
      if (!m) return null;
      if (Number(inningsNum) === 1) {
        m.innings_1_summary = summary;
      } else {
        m.innings_2_summary = summary;
      }
      m.updated_at = new Date().toISOString();
      persist();
      return { ...m };
    },

    // --- Balls (append-only, monotonic seq) ---
    async getBallsSince(matchId, sinceSeq = 0) {
      const seqNum = Math.max(0, Number(sinceSeq) || 0);
      const list = state.balls[matchId] || [];
      return list
        .filter((b) => Number(b.seq) > seqNum)
        .sort((a, b) => Number(a.seq) - Number(b.seq))
        .map((b) => ({ ...b }));
    },

    async getAllBalls(matchId) {
      return (state.balls[matchId] || []).map((b) => ({ ...b }));
    },

    async getBallsForOver(matchId, innings, overNum) {
      return (state.balls[matchId] || [])
        .filter(
          (b) =>
            Number(b.innings) === Number(innings) &&
            Number(b.over_num) === Number(overNum),
        )
        .map((b) => ({ ...b }));
    },

    async updateBallCommentary(matchId, seq, commentary) {
      const list = state.balls[matchId] || [];
      const found = list.find((b) => Number(b.seq) === Number(seq));
      if (!found) return null;
      found.commentary = commentary;
      persist();
      return { ...found };
    },

    async recordSimulatedDelivery(matchId, rng = Math.random) {
      const match = state.matches[matchId];
      if (!match) return null;
      const result = simulateNextDelivery(match, rng);
      state.matches[matchId] = result.nextMatch;
      if (!state.balls[matchId]) state.balls[matchId] = [];
      state.balls[matchId].push(result.ball);

      // Score predictions synchronously when an over finishes (scoped to current cycle)
      let scoredPredictions = [];
      const currentCycle = Number(result.ball.cycle) || Number(result.nextMatch.cycle) || 1;
      if (result.overCompleted) {
        const overBalls = state.balls[matchId].filter(
          (b) =>
            (Number(b.cycle) || 1) === currentCycle &&
            Number(b.innings) === Number(result.completedOverInnings) &&
            Number(b.over_num) === Number(result.completedOverNum),
        );
        const actualRuns = overBalls.reduce(
          (sum, b) => sum + (Number(b.runs_batter) || 0) + (Number(b.runs_extra) || 0),
          0,
        );
        for (const p of state.predictions) {
          if (
            p.match_id === matchId &&
            (Number(p.cycle) || 1) === currentCycle &&
            Number(p.innings) === Number(result.completedOverInnings) &&
            Number(p.over_num) === Number(result.completedOverNum) &&
            !p.scored
          ) {
            p.actual_runs = actualRuns;
            p.points = scorePrediction(p.bucket, actualRuns);
            p.scored = true;
            scoredPredictions.push({ ...p });
          }
        }
      }

      persist();
      return { ...result, scoredPredictions };
    },

    // --- Predictions ---
    async createPrediction({ matchId, user, innings, over, bucket }) {
      const match = state.matches[matchId];
      if (!match) {
        const err = new Error("Match not found");
        err.statusCode = 404;
        throw err;
      }
      const cycle = Number(match.cycle) || 1;
      const hasBallInTargetOver = (state.balls[matchId] || []).some(
        (b) =>
          (Number(b.cycle) || 1) === cycle &&
          Number(b.innings) === Number(innings) &&
          Number(b.over_num) === Number(over),
      );
      if (isOverLocked(match, innings, over, hasBallInTargetOver)) {
        const err = new Error(`Predictions are locked for innings ${innings}, over ${over}`);
        err.statusCode = 409;
        throw err;
      }
      const duplicate = state.predictions.find(
        (p) =>
          p.match_id === matchId &&
          p.user_id === user.id &&
          (Number(p.cycle) || 1) === cycle &&
          Number(p.innings) === Number(innings) &&
          Number(p.over_num) === Number(over),
      );
      if (duplicate) {
        const err = new Error("You have already submitted a prediction for this over");
        err.statusCode = 409;
        throw err;
      }
      const prediction = {
        id: crypto.randomUUID(),
        match_id: matchId,
        user_id: user.id,
        user_name: user.name,
        cycle,
        innings: Number(innings),
        over_num: Number(over),
        bucket,
        actual_runs: null,
        points: 0,
        scored: false,
        created_at: new Date().toISOString(),
      };
      state.predictions.push(prediction);
      persist();
      return { ...prediction };
    },

    async getPredictionsForUser(matchId, userId) {
      return state.predictions
        .filter((p) => p.match_id === matchId && p.user_id === userId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
        .map((p) => ({ ...p }));
    },

    async getLeaderboard(matchId) {
      const byUser = new Map();
      for (const p of state.predictions) {
        if (p.match_id !== matchId) continue;
        if (!byUser.has(p.user_id)) {
          byUser.set(p.user_id, {
            userId: p.user_id,
            name: p.user_name,
            points: 0,
            exactHits: 0,
            adjacentHits: 0,
            totalPredictions: 0,
            scoredPredictions: 0,
          });
        }
        const entry = byUser.get(p.user_id);
        entry.totalPredictions += 1;
        if (p.scored) {
          entry.scoredPredictions += 1;
          entry.points += Number(p.points) || 0;
          if (p.points === 10) entry.exactHits += 1;
          if (p.points === 3) entry.adjacentHits += 1;
        }
      }

      return Array.from(byUser.values())
        .sort(
          (a, b) =>
            b.points - a.points ||
            b.exactHits - a.exactHits ||
            a.name.localeCompare(b.name),
        )
        .map((row, idx) => ({ ...row, rank: idx + 1 }));
    },

    // --- Chat ---
    async addChatMessage({ matchId, user, text }) {
      if (!state.chat[matchId]) state.chat[matchId] = [];
      const msg = {
        id: crypto.randomUUID(),
        match_id: matchId,
        user_id: user.id,
        user_name: user.name,
        text: String(text).trim(),
        created_at: new Date().toISOString(),
      };
      state.chat[matchId].push(msg);
      if (state.chat[matchId].length > 500) {
        state.chat[matchId] = state.chat[matchId].slice(-500);
      }
      persist();
      return { ...msg };
    },

    async getChatMessages(matchId, limit = 50) {
      const list = state.chat[matchId] || [];
      return list.slice(-Math.min(200, Math.max(1, Number(limit) || 50))).map((m) => ({ ...m }));
    },

    // --- Push subscriptions ---
    async savePushSubscription({ userId, matchId, endpoint, keys }) {
      const idx = state.pushSubscriptions.findIndex((s) => s.endpoint === endpoint);
      const record = {
        id: idx >= 0 ? state.pushSubscriptions[idx].id : crypto.randomUUID(),
        user_id: userId || null,
        match_id: matchId,
        endpoint,
        keys_json: keys,
        created_at: new Date().toISOString(),
      };
      if (idx >= 0) {
        state.pushSubscriptions[idx] = record;
      } else {
        state.pushSubscriptions.push(record);
      }
      persist();
      return record;
    },

    async getPushSubscriptions(matchId) {
      return state.pushSubscriptions.filter((s) => s.match_id === matchId);
    },

    async deletePushSubscription(endpoint) {
      state.pushSubscriptions = state.pushSubscriptions.filter(
        (s) => s.endpoint !== endpoint,
      );
      persist();
    },
  };
}

module.exports = { createMemoryStore };
