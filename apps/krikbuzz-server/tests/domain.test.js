import { describe, it, expect } from "vitest";
import {
  formatOvers,
  computeRunRate,
  getBucketForRuns,
  scorePrediction,
  isOverLocked,
  createDemoMatch,
  simulateNextDelivery,
  computeMatchStats,
} from "../src/cricket.js";
import { createRateLimiter, deterministicModerate } from "../src/moderation.js";
import {
  deterministicBallCommentary,
  answerMatchQuestion,
  isGroundedText,
  REFUSAL_MESSAGE,
} from "../src/ai.js";
import { hashPassword, verifyPassword, signJwt, verifyJwt } from "../src/auth.js";

describe("Krikbuzz Live domain logic", () => {
  it("formats legal-ball overs and run rate accurately", () => {
    expect(formatOvers(0)).toBe("0.0");
    expect(formatOvers(5)).toBe("0.5");
    expect(formatOvers(6)).toBe("1.0");
    expect(formatOvers(15)).toBe("2.3");
    expect(computeRunRate(0, 0)).toBe(0);
    expect(computeRunRate(12, 6)).toBe(12);
    expect(computeRunRate(15, 9)).toBe(10);
  });

  it("buckets runs and scores predictions (10 exact, 3 adjacent, 0 miss)", () => {
    expect(getBucketForRuns(0)).toBe("0-5");
    expect(getBucketForRuns(5)).toBe("0-5");
    expect(getBucketForRuns(6)).toBe("6-10");
    expect(getBucketForRuns(10)).toBe("6-10");
    expect(getBucketForRuns(11)).toBe("11+");
    expect(getBucketForRuns(24)).toBe("11+");

    expect(scorePrediction("0-5", 4)).toBe(10);
    expect(scorePrediction("0-5", 7)).toBe(3);
    expect(scorePrediction("0-5", 14)).toBe(0);
    expect(scorePrediction("6-10", 2)).toBe(3);
    expect(scorePrediction("6-10", 15)).toBe(3);
    expect(scorePrediction("11+", 8)).toBe(3);
    expect(scorePrediction("11+", 3)).toBe(0);
    expect(scorePrediction("11+", 18)).toBe(10);
  });

  it("locks over predictions as soon as the over starts", () => {
    const m0 = createDemoMatch();
    expect(isOverLocked(m0, 1, 1)).toBe(false);
    expect(isOverLocked(m0, 1, 2)).toBe(false);

    // 1st legal ball bowled -> Over 1 has started (locked), Over 2 still open
    const m1 = { ...m0, legal_balls: 1 };
    expect(isOverLocked(m1, 1, 1)).toBe(true);
    expect(isOverLocked(m1, 1, 2)).toBe(false);

    // Over 1 completed (6 legal balls) -> Over 1 locked, Over 2 still open
    const m6 = { ...m0, legal_balls: 6 };
    expect(isOverLocked(m6, 1, 1)).toBe(true);
    expect(isOverLocked(m6, 1, 2)).toBe(false);

    // Over 2 started (7 legal balls) -> Over 2 locked, Over 3 open
    const m7 = { ...m0, legal_balls: 7 };
    expect(isOverLocked(m7, 1, 2)).toBe(true);
    expect(isOverLocked(m7, 1, 3)).toBe(false);

    // Innings 2 active -> all Innings 1 overs locked
    const mInn2 = { ...m0, current_innings: 2, legal_balls: 0 };
    expect(isOverLocked(mInn2, 1, 5)).toBe(true);
    expect(isOverLocked(mInn2, 2, 1)).toBe(false);
  });

  it("does not increment legal balls on WIDE / NO_BALL and increments seq monotonically", () => {
    let match = createDemoMatch();
    const balls = [];
    // Use fixed rng sequences that hit WIDE (around 0.90) then legal dot (0.05)
    const rWide = simulateNextDelivery(match, () => 0.89);
    expect(rWide.ball.extra_type).toBe("WIDE");
    expect(rWide.ball.is_legal).toBe(false);
    expect(rWide.ball.legal_balls).toBe(0);
    expect(rWide.ball.overs).toBe("0.0");
    expect(rWide.ball.seq).toBe(1);
    balls.push(rWide.ball);
    match = rWide.nextMatch;

    const rDot = simulateNextDelivery(match, () => 0.05);
    expect(rDot.ball.is_legal).toBe(true);
    expect(rDot.ball.legal_balls).toBe(1);
    expect(rDot.ball.overs).toBe("0.1");
    expect(rDot.ball.seq).toBe(2);
    balls.push(rDot.ball);
  });

  it("hashes/verifies passwords with scrypt and signs/verifies HS256 JWTs", () => {
    const hash = hashPassword("Secret123!");
    expect(verifyPassword("Secret123!", hash)).toBe(true);
    expect(verifyPassword("WrongPass!", hash)).toBe(false);

    const token = signJwt({ sub: "u1", role: "fan" }, "test-secret", 60);
    const claims = verifyJwt(token, "test-secret");
    expect(claims?.sub).toBe("u1");
    expect(claims?.role).toBe("fan");
    expect(verifyJwt(token, "wrong-secret")).toBeNull();
  });

  it("enforces sliding-window 5 messages per 10 seconds rate limit", async () => {
    const rl = createRateLimiter({ max: 5, windowMs: 10_000 });
    for (let i = 0; i < 5; i += 1) {
      expect((await rl.check("user-1")).allowed).toBe(true);
    }
    const blocked = await rl.check("user-1");
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSec).toBeGreaterThan(0);
    // Different user is unaffected
    expect((await rl.check("user-2")).allowed).toBe(true);
  });

  it("blocks abusive chat messages and allows friendly cricket banter", () => {
    expect(deterministicModerate("What a six!! Boom!").allowed).toBe(true);
    expect(deterministicModerate("You are such an idiot").allowed).toBe(false);
    expect(deterministicModerate("kill yourself").allowed).toBe(false);
    expect(deterministicModerate("a".repeat(25)).allowed).toBe(false);
  });

  it("produces grounded commentary and refuses unanswerable AI questions", async () => {
    let match = createDemoMatch();
    const r = simulateNextDelivery(match, () => 0.85); // SIX
    const ball = r.ball;
    match = r.nextMatch;

    const line = deterministicBallCommentary(ball);
    expect(line).toContain(ball.batter);
    expect(line).toContain(ball.bowler);
    expect(line).not.toContain("\n");

    const stats = computeMatchStats(match, [ball], null);
    const topAns = await answerMatchQuestion("who is the top scorer?", match, stats, [ball]);
    expect(topAns).toContain(ball.batter);

    const weatherAns = await answerMatchQuestion("what is the weather tomorrow?", match, stats, [ball]);
    expect(weatherAns).toBe(REFUSAL_MESSAGE);

    const salaryAns = await answerMatchQuestion("what is Virat Kohli's salary?", match, stats, [ball]);
    expect(salaryAns).toBe(REFUSAL_MESSAGE);

    expect(isGroundedText("Scored 42 runs", { runs: 42 })).toBe(true);
    expect(isGroundedText("Scored 99 runs", { runs: 42 })).toBe(false);
    // Metadata timestamps/IDs must NOT whitelist hallucinated numbers
    expect(
      isGroundedText("Scored 2026 runs", {
        runs: 42,
        created_at: "2026-12-27T10:15:00.000Z",
        id: "abc-999",
      }),
    ).toBe(false);
    expect(
      isGroundedText("Scored 12 runs", {
        runs: 42,
        createdAt: "2026-12-27T10:15:00.000Z",
      }),
    ).toBe(false);

    // Illegal 1st ball (legal_balls still 0, but hasBallInTargetOver=true) locks Over 1
    const fresh = createDemoMatch();
    expect(isOverLocked(fresh, 1, 1, false)).toBe(false);
    expect(isOverLocked(fresh, 1, 1, true)).toBe(true);
  });
});
