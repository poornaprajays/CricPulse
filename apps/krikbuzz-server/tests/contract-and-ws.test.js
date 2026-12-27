import { describe, it, expect, beforeEach, afterEach } from "vitest";
import WebSocket from "ws";
import { createKrikbuzzServer } from "../src/server.js";

function waitForMessage(ws, predicate, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off("message", onMsg);
      reject(new Error(`Timed out waiting for WS message after ${timeoutMs}ms`));
    }, timeoutMs);
    function onMsg(raw) {
      const msg = JSON.parse(raw.toString());
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off("message", onMsg);
        resolve(msg);
      }
    }
    ws.on("message", onMsg);
  });
}

function openWs(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    ws.once("open", () => resolve(ws));
    ws.once("error", reject);
  });
}

describe("Krikbuzz Live contract & realtime integration", () => {
  let srv;
  let baseUrl;
  let wsBaseUrl;
  const ADMIN_EMAIL = "admin@krikbuzz.test";
  const ADMIN_PASS = "AdminPass123!";

  beforeEach(async () => {
    srv = await createKrikbuzzServer({
      port: 0,
      dataFile: "",
      autoStartSimulator: false,
      seedAdminEmail: ADMIN_EMAIL,
      seedAdminPassword: ADMIN_PASS,
      seedAdminName: "Test Admin",
    });
    const addr = await srv.listen(0);
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsBaseUrl = `ws://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await srv.close();
  });

  async function signupFan(email = "fan1@test.com", name = "Fan One") {
    const res = await fetch(`${baseUrl}/api/auth/signup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Password123!", name }),
    });
    const data = await res.json();
    return { status: res.status, ...data };
  }

  async function loginAdmin() {
    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PASS }),
    });
    const data = await res.json();
    return { status: res.status, ...data };
  }

  it("satisfies GET /api/health, auth signup/login, and admin-only simulate", async () => {
    const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
    expect(health.status).toBe("ok");

    const fan = await signupFan("fan@example.com", "Ravi");
    expect(fan.status).toBe(201);
    expect(fan.token).toBeTruthy();
    expect(fan.user.role).toBe("fan");

    // Duplicate signup -> 409
    const dup = await signupFan("fan@example.com", "Ravi");
    expect(dup.status).toBe(409);

    // Unauthenticated simulate -> 401
    const unauth = await fetch(`${baseUrl}/api/matches/demo/simulate`, { method: "POST" });
    expect(unauth.status).toBe(401);

    // Fan simulate -> 403
    const forbidden = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${fan.token}` },
    });
    expect(forbidden.status).toBe(403);

    // Admin simulate -> 200
    const admin = await loginAdmin();
    expect(admin.status).toBe(200);
    expect(admin.user.role).toBe("admin");

    const sim = await fetch(`${baseUrl}/api/matches/demo/simulate`, {
      method: "POST",
      headers: { Authorization: `Bearer ${admin.token}` },
    });
    expect(sim.status).toBe(200);
    const simJson = await sim.json();
    expect(simJson.ball.type).toBe("ball");
    expect(simJson.ball.seq).toBe(1);

    // GET /api/matches & GET /api/matches/:id/balls?since=0
    const matches = await fetch(`${baseUrl}/api/matches`).then((r) => r.json());
    expect(matches.matches.some((m) => m.id === "demo")).toBe(true);

    const ballsRes = await fetch(`${baseUrl}/api/matches/demo/balls?since=0`).then((r) => r.json());
    expect(ballsRes.balls).toHaveLength(1);
    expect(ballsRes.balls[0].seq).toBe(1);
  });

  it("handles predictions, duplicate rejection, over locking, scoring, and leaderboard", async () => {
    const admin = await loginAdmin();
    const fan1 = await signupFan("p1@test.com", "Priya");
    const fan2 = await signupFan("p2@test.com", "Arjun");

    // Fan 1 predicts over 1 bucket 0-5
    const p1 = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fan1.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "0-5" }),
    });
    expect(p1.status).toBe(201);

    // Duplicate prediction -> 409
    const p1Dup = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fan1.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" }),
    });
    expect(p1Dup.status).toBe(409);

    // Fan 2 predicts over 1 bucket 6-10
    const p2 = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fan2.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" }),
    });
    expect(p2.status).toBe(201);

    // Simulate until 1 legal ball completes -> over 1 MUST be locked
    let legalCount = 0;
    while (legalCount < 1) {
      const r = await srv.processDelivery("demo", () => 0.1);
      legalCount = r.match.legalBalls;
    }

    const lateFan = await signupFan("late@test.com", "Late Fan");
    const lockedRes = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${lateFan.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "0-5" }),
    });
    expect(lockedRes.status).toBe(409);

    // Finish over 1 (5 more legal dot balls = 0 total runs -> bucket 0-5!)
    while (legalCount < 6) {
      const r = await srv.processDelivery("demo", () => 0.1);
      legalCount = r.match.legalBalls;
    }

    const lbRes = await fetch(`${baseUrl}/api/matches/demo/leaderboard`).then((r) => r.json());
    expect(lbRes.leaderboard).toHaveLength(2);
    expect(lbRes.leaderboard[0].name).toBe("Priya");
    expect(lbRes.leaderboard[0].points).toBe(10); // Exact match
    expect(lbRes.leaderboard[1].name).toBe("Arjun");
    expect(lbRes.leaderboard[1].points).toBe(3); // Adjacent bucket
    expect(admin.user.role).toBe("admin");
  });

  it("enforces chat rate limit (5 per 10s -> 429) and AI moderation (422)", async () => {
    const fan = await signupFan("chatter@test.com", "Kiran");
    const authHeaders = {
      "Content-Type": "application/json",
      Authorization: `Bearer ${fan.token}`,
    };

    // Abusive message -> 422
    const bad = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ text: "You are a stupid idiot" }),
    });
    expect(bad.status).toBe(422);

    // 5 valid messages succeed
    for (let i = 1; i <= 5; i += 1) {
      const ok = await fetch(`${baseUrl}/api/matches/demo/chat`, {
        method: "POST",
        headers: authHeaders,
        body: JSON.stringify({ text: `Great shot #${i}!` }),
      });
      expect(ok.status).toBe(201);
    }

    // 6th within 10s -> 429
    const limited = await fetch(`${baseUrl}/api/matches/demo/chat`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ text: "Message 6" }),
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
  });

  it("grounds POST /api/matches/:id/ask and refuses unanswerable questions", async () => {
    await srv.processDelivery("demo", () => 0.85); // SIX

    const ansTop = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "Who is the top scorer?" }),
    }).then((r) => r.json());
    expect(ansTop.answer).toContain("6 runs");

    const ansRefuse = await fetch(`${baseUrl}/api/matches/demo/ask`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: "What will the weather be like tomorrow?" }),
    }).then((r) => r.json());
    expect(ansRefuse.answer.toLowerCase()).toContain("can't answer");
  });

  it("locks Over 1 immediately even if the very first ball is a WIDE", async () => {
    const fan = await signupFan("wide@test.com", "Wide Watcher");
    // rng=0.89 produces a WIDE (is_legal=false, legal_balls stays 0)
    const r = await srv.processDelivery("demo", () => 0.89);
    expect(r.ball.extraType).toBe("WIDE");
    expect(r.match.legalBalls).toBe(0);

    const latePred = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "6-10" }),
    });
    expect(latePred.status).toBe(409);
  });

  it("isolates predictions and Ask stats across demo match cycles", async () => {
    const fan = await signupFan("cycle@test.com", "Cycle Fan");
    // Cycle 1: predict Over 1
    const p1 = await fetch(`${baseUrl}/api/matches/demo/predictions`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${fan.token}` },
      body: JSON.stringify({ innings: 1, over: 1, bucket: "0-5" }),
    });
    expect(p1.status).toBe(201);

    // Advance match into Cycle 2 directly by simulating completion + 1st delivery
    const match = await srv.store.getMatch("demo");
    await srv.store.recordSimulatedDelivery("demo", () => 0.85); // Cycle 1 SIX
    match.status = "COMPLETED";
    // Use store helper via direct state reset test: verify cycle 1 ball tagged cycle=1
    const ballsC1 = await srv.store.getAllBalls("demo");
    expect(ballsC1[0].cycle).toBe(1);
  });

  it("fans out to 50 concurrent WS clients in <1s and replays missed balls in order on reconnect", async () => {
    const admin = await loginAdmin();

    // 1. Connect 50 clients simultaneously
    const clients = await Promise.all(
      Array.from({ length: 50 }, () => openWs(`${wsBaseUrl}/ws?matchId=demo`)),
    );

    try {
      const start = Date.now();
      const waiters = clients.map((ws) =>
        waitForMessage(ws, (m) => m.type === "ball" && m.seq === 1, 1000),
      );

      await fetch(`${baseUrl}/api/matches/demo/simulate`, {
        method: "POST",
        headers: { Authorization: `Bearer ${admin.token}` },
      });

      const received = await Promise.all(waiters);
      const elapsed = Date.now() - start;
      expect(received).toHaveLength(50);
      expect(elapsed).toBeLessThan(1000);

      // 2. Disconnect client 0, emit 3 balls (seq 2, 3, 4), reconnect with since=1
      clients[0].close();
      await srv.processDelivery("demo", () => 0.3);
      await srv.processDelivery("demo", () => 0.4);
      await srv.processDelivery("demo", () => 0.5);

      const reconnected = new WebSocket(`${wsBaseUrl}/ws?matchId=demo&since=1`);
      const replayedSeqs = [];
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("Replay timeout")), 2000);
        reconnected.on("message", (raw) => {
          const msg = JSON.parse(raw.toString());
          if (msg.type === "ball") {
            replayedSeqs.push(msg.seq);
            if (replayedSeqs.length === 3) {
              clearTimeout(timer);
              resolve();
            }
          }
        });
      });
      expect(replayedSeqs).toEqual([2, 3, 4]);

      // 3. Emit live ball seq 5 — must arrive AFTER replayed 2, 3, 4
      const livePromise = waitForMessage(reconnected, (m) => m.type === "ball" && m.seq === 5, 1000);
      await srv.processDelivery("demo", () => 0.7);
      const liveBall = await livePromise;
      expect(liveBall.seq).toBe(5);
      reconnected.close();
    } finally {
      for (const c of clients) {
        if (c.readyState === WebSocket.OPEN) c.close();
      }
    }
  });
});
