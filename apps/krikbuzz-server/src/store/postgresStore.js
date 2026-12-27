const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { Pool } = require("pg");
const {
  createDemoMatch,
  scorePrediction,
  isOverLocked,
  simulateNextDelivery,
} = require("../cricket");

function createPostgresStore(databaseUrl) {
  const pool = new Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  async function initSchema() {
    const migrationPath = path.join(
      __dirname,
      "..",
      "..",
      "..",
      "..",
      "infra",
      "database",
      "migrations",
      "add_krikbuzz_live.sql",
    );
    const sql = fs.readFileSync(migrationPath, "utf8");
    await pool.query(sql);
  }

  return {
    mode: "postgres",

    async init() {
      await initSchema();
      const existing = await pool.query("SELECT id FROM kb_matches WHERE id = $1", ["demo"]);
      if (existing.rows.length === 0) {
        const demo = createDemoMatch(1);
        await pool.query(
          `INSERT INTO kb_matches
           (id, title, team_a, team_b, total_overs, status, current_innings, batting_team, bowling_team, target, runs, wickets, legal_balls, last_seq, innings_1_runs, innings_1_wickets, innings_1_legal_balls, sim_state, cycle)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)
           ON CONFLICT (id) DO NOTHING`,
          [
            demo.id,
            demo.title,
            demo.team_a,
            demo.team_b,
            demo.total_overs,
            demo.status,
            demo.current_innings,
            demo.batting_team,
            demo.bowling_team,
            demo.target,
            demo.runs,
            demo.wickets,
            demo.legal_balls,
            demo.last_seq,
            demo.innings_1_runs,
            demo.innings_1_wickets,
            demo.innings_1_legal_balls,
            JSON.stringify(demo.sim_state),
            demo.cycle,
          ],
        );
      }
    },

    async close() {
      await pool.end();
    },

    async getUserByEmail(email) {
      const res = await pool.query("SELECT * FROM kb_users WHERE email = $1", [
        String(email || "").trim().toLowerCase(),
      ]);
      return res.rows[0] || null;
    },

    async getUserById(id) {
      const res = await pool.query("SELECT * FROM kb_users WHERE id = $1", [id]);
      return res.rows[0] || null;
    },

    async createUser({ email, passwordHash, name, role = "fan" }) {
      const res = await pool.query(
        `INSERT INTO kb_users (id, email, password_hash, name, role)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [
          crypto.randomUUID(),
          String(email || "").trim().toLowerCase(),
          passwordHash,
          String(name || "").trim(),
          role === "admin" ? "admin" : "fan",
        ],
      );
      return res.rows[0];
    },

    async listMatches() {
      const res = await pool.query(
        "SELECT * FROM kb_matches ORDER BY (id = 'demo') DESC, id ASC",
      );
      return res.rows;
    },

    async getMatch(matchId) {
      const res = await pool.query("SELECT * FROM kb_matches WHERE id = $1", [matchId]);
      return res.rows[0] || null;
    },

    async saveInningsSummary(matchId, inningsNum, summary) {
      const col = Number(inningsNum) === 1 ? "innings_1_summary" : "innings_2_summary";
      const res = await pool.query(
        `UPDATE kb_matches SET ${col} = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING *`,
        [JSON.stringify(summary), matchId],
      );
      return res.rows[0] || null;
    },

    async getBallsSince(matchId, sinceSeq = 0) {
      const res = await pool.query(
        "SELECT * FROM kb_balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC",
        [matchId, Math.max(0, Number(sinceSeq) || 0)],
      );
      return res.rows;
    },

    async getAllBalls(matchId) {
      const res = await pool.query(
        "SELECT * FROM kb_balls WHERE match_id = $1 ORDER BY seq ASC",
        [matchId],
      );
      return res.rows;
    },

    async getBallsForOver(matchId, innings, overNum) {
      const res = await pool.query(
        "SELECT * FROM kb_balls WHERE match_id = $1 AND innings = $2 AND over_num = $3 ORDER BY seq ASC",
        [matchId, Number(innings), Number(overNum)],
      );
      return res.rows;
    },

    async updateBallCommentary(matchId, seq, commentary) {
      const res = await pool.query(
        "UPDATE kb_balls SET commentary = $1 WHERE match_id = $2 AND seq = $3 RETURNING *",
        [commentary, matchId, Number(seq)],
      );
      return res.rows[0] || null;
    },

    async recordSimulatedDelivery(matchId, rng = Math.random) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const mRes = await client.query(
          "SELECT * FROM kb_matches WHERE id = $1 FOR UPDATE",
          [matchId],
        );
        if (mRes.rows.length === 0) {
          await client.query("ROLLBACK");
          return null;
        }
        const match = mRes.rows[0];
        const result = simulateNextDelivery(match, rng);
        const nm = result.nextMatch;
        const b = result.ball;

        await client.query(
          `UPDATE kb_matches
           SET title=$1, status=$2, current_innings=$3, batting_team=$4, bowling_team=$5,
               target=$6, runs=$7, wickets=$8, legal_balls=$9, last_seq=$10,
               innings_1_runs=$11, innings_1_wickets=$12, innings_1_legal_balls=$13,
               innings_1_summary=$14, innings_2_summary=$15,
               sim_state=$16, cycle=$17, updated_at=CURRENT_TIMESTAMP
           WHERE id=$18`,
          [
            nm.title,
            nm.status,
            nm.current_innings,
            nm.batting_team,
            nm.bowling_team,
            nm.target,
            nm.runs,
            nm.wickets,
            nm.legal_balls,
            nm.last_seq,
            nm.innings_1_runs,
            nm.innings_1_wickets,
            nm.innings_1_legal_balls,
            nm.innings_1_summary ? JSON.stringify(nm.innings_1_summary) : null,
            nm.innings_2_summary ? JSON.stringify(nm.innings_2_summary) : null,
            JSON.stringify(nm.sim_state),
            nm.cycle,
            matchId,
          ],
        );

        await client.query(
          `INSERT INTO kb_balls
           (match_id, seq, cycle, innings, over_num, ball_in_over, batter, non_striker, bowler,
            runs_batter, runs_extra, extra_type, is_legal, is_wicket, wicket_type, fielder,
            commentary, total_runs, total_wickets, legal_balls, overs, run_rate)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)`,
          [
            b.match_id,
            b.seq,
            Number(b.cycle) || 1,
            b.innings,
            b.over_num,
            b.ball_in_over,
            b.batter,
            b.non_striker,
            b.bowler,
            b.runs_batter,
            b.runs_extra,
            b.extra_type,
            b.is_legal,
            b.is_wicket,
            b.wicket_type,
            b.fielder,
            b.commentary,
            b.total_runs,
            b.total_wickets,
            b.legal_balls,
            b.overs,
            b.run_rate,
          ],
        );

        let scoredPredictions = [];
        const currentCycle = Number(b.cycle) || 1;
        if (result.overCompleted) {
          const sumRes = await client.query(
            `SELECT COALESCE(SUM(runs_batter + runs_extra), 0) AS actual_runs
             FROM kb_balls
             WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4`,
            [matchId, currentCycle, result.completedOverInnings, result.completedOverNum],
          );
          const actualRuns = Number(sumRes.rows[0]?.actual_runs || 0);
          const predRes = await client.query(
            `SELECT * FROM kb_predictions
             WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 AND scored = FALSE`,
            [matchId, currentCycle, result.completedOverInnings, result.completedOverNum],
          );
          for (const p of predRes.rows) {
            const pts = scorePrediction(p.bucket, actualRuns);
            const upd = await client.query(
              `UPDATE kb_predictions
               SET actual_runs = $1, points = $2, scored = TRUE
               WHERE id = $3 RETURNING *`,
              [actualRuns, pts, p.id],
            );
            scoredPredictions.push(upd.rows[0]);
          }
        }

        await client.query("COMMIT");
        return { ...result, scoredPredictions };
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    },

    async createPrediction({ matchId, user, innings, over, bucket }) {
      const mRes = await pool.query("SELECT * FROM kb_matches WHERE id = $1", [matchId]);
      if (mRes.rows.length === 0) {
        const err = new Error("Match not found");
        err.statusCode = 404;
        throw err;
      }
      const match = mRes.rows[0];
      const cycle = Number(match.cycle) || 1;
      const ballCheck = await pool.query(
        "SELECT 1 FROM kb_balls WHERE match_id = $1 AND cycle = $2 AND innings = $3 AND over_num = $4 LIMIT 1",
        [matchId, cycle, Number(innings), Number(over)],
      );
      if (isOverLocked(match, innings, over, ballCheck.rows.length > 0)) {
        const err = new Error(`Predictions are locked for innings ${innings}, over ${over}`);
        err.statusCode = 409;
        throw err;
      }
      try {
        const res = await pool.query(
          `INSERT INTO kb_predictions (id, match_id, user_id, user_name, cycle, innings, over_num, bucket)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           RETURNING *`,
          [crypto.randomUUID(), matchId, user.id, user.name, cycle, Number(innings), Number(over), bucket],
        );
        return res.rows[0];
      } catch (err) {
        if (err.code === "23505") {
          const dup = new Error("You have already submitted a prediction for this over");
          dup.statusCode = 409;
          throw dup;
        }
        throw err;
      }
    },

    async getPredictionsForUser(matchId, userId) {
      const res = await pool.query(
        `SELECT * FROM kb_predictions WHERE match_id = $1 AND user_id = $2 ORDER BY created_at DESC`,
        [matchId, userId],
      );
      return res.rows;
    },

    async getLeaderboard(matchId) {
      const res = await pool.query(
        `SELECT
           user_id AS "userId",
           MAX(user_name) AS name,
           COALESCE(SUM(points), 0)::int AS points,
           COUNT(*) FILTER (WHERE scored AND points = 10)::int AS "exactHits",
           COUNT(*) FILTER (WHERE scored AND points = 3)::int AS "adjacentHits",
           COUNT(*)::int AS "totalPredictions",
           COUNT(*) FILTER (WHERE scored)::int AS "scoredPredictions"
         FROM kb_predictions
         WHERE match_id = $1
         GROUP BY user_id
         ORDER BY points DESC, "exactHits" DESC, name ASC`,
        [matchId],
      );
      return res.rows.map((row, idx) => ({ ...row, rank: idx + 1 }));
    },

    async addChatMessage({ matchId, user, text }) {
      const res = await pool.query(
        `INSERT INTO kb_chat_messages (id, match_id, user_id, user_name, text)
         VALUES ($1,$2,$3,$4,$5)
         RETURNING *`,
        [crypto.randomUUID(), matchId, user.id, user.name, String(text).trim()],
      );
      return res.rows[0];
    },

    async getChatMessages(matchId, limit = 50) {
      const lim = Math.min(200, Math.max(1, Number(limit) || 50));
      const res = await pool.query(
        `SELECT * FROM (
           SELECT * FROM kb_chat_messages WHERE match_id = $1 ORDER BY created_at DESC LIMIT $2
         ) sub ORDER BY created_at ASC`,
        [matchId, lim],
      );
      return res.rows;
    },

    async savePushSubscription({ userId, matchId, endpoint, keys }) {
      const res = await pool.query(
        `INSERT INTO kb_push_subscriptions (id, user_id, match_id, endpoint, keys_json)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (endpoint) DO UPDATE SET match_id = EXCLUDED.match_id, keys_json = EXCLUDED.keys_json, user_id = EXCLUDED.user_id
         RETURNING *`,
        [crypto.randomUUID(), userId || null, matchId, endpoint, JSON.stringify(keys)],
      );
      return res.rows[0];
    },

    async getPushSubscriptions(matchId) {
      const res = await pool.query(
        "SELECT * FROM kb_push_subscriptions WHERE match_id = $1",
        [matchId],
      );
      return res.rows;
    },

    async deletePushSubscription(endpoint) {
      await pool.query("DELETE FROM kb_push_subscriptions WHERE endpoint = $1", [endpoint]);
    },
  };
}

module.exports = { createPostgresStore };
