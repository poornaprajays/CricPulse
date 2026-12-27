const BUCKETS = ["0-5", "6-10", "11+"];

const TEAM_A_NAME = "Mumbai Mavericks";
const TEAM_B_NAME = "Bengaluru Royals";

const TEAM_A_SQUAD = [
  "Rohit Sharma",
  "Ishan Kishan",
  "Suryakumar Yadav",
  "Tilak Varma",
  "Hardik Pandya",
  "Tim David",
  "Krunal Pandya",
  "Jasprit Bumrah",
  "Piyush Chawla",
  "Trent Boult",
  "Gerald Coetzee",
];

const TEAM_B_SQUAD = [
  "Virat Kohli",
  "Faf du Plessis",
  "Rajat Patidar",
  "Glenn Maxwell",
  "Dinesh Karthik",
  "Cameron Green",
  "Mahipal Lomror",
  "Mohammed Siraj",
  "Yuzvendra Chahal",
  "Josh Hazlewood",
  "Lockie Ferguson",
];

const FIELDERS_BY_TEAM = {
  [TEAM_A_NAME]: TEAM_A_SQUAD,
  [TEAM_B_NAME]: TEAM_B_SQUAD,
};

function formatOvers(legalBalls) {
  const safe = Math.max(0, Math.floor(Number(legalBalls) || 0));
  return `${Math.floor(safe / 6)}.${safe % 6}`;
}

function computeRunRate(runs, legalBalls) {
  const safeRuns = Math.max(0, Number(runs) || 0);
  const safeBalls = Math.max(0, Number(legalBalls) || 0);
  if (safeBalls === 0) return 0;
  return Number(((safeRuns / safeBalls) * 6).toFixed(2));
}

function getBucketForRuns(runs) {
  const r = Number(runs) || 0;
  if (r <= 5) return "0-5";
  if (r <= 10) return "6-10";
  return "11+";
}

function isValidBucket(bucket) {
  return BUCKETS.includes(bucket);
}

function scorePrediction(predictedBucket, actualRuns) {
  const actualBucket = getBucketForRuns(actualRuns);
  if (predictedBucket === actualBucket) return 10;
  const predIdx = BUCKETS.indexOf(predictedBucket);
  const actualIdx = BUCKETS.indexOf(actualBucket);
  if (predIdx === -1 || actualIdx === -1) return 0;
  return Math.abs(predIdx - actualIdx) === 1 ? 3 : 0;
}

/**
 * Over numbering is 1-based for predictions (Over 1 = legalBalls 0..5,
 * Over 2 = legalBalls 6..11, etc.). Once the first delivery of an over has
 * been bowled (match.legal_balls >= (over - 1) * 6 + 1 OR currentOver >= over),
 * predictions for that over are locked.
 */
function getCurrentInningsOver(match) {
  const legalBalls = Math.max(0, Number(match?.legal_balls ?? match?.legalBalls ?? 0));
  // Before any ball is bowled, over 0 is completed and over 1 has NOT started yet.
  // After 1st legal ball (legalBalls=1), over 1 HAS started (startedOver=1).
  // After 6th legal ball (legalBalls=6), over 1 is finished and over 2 has NOT started yet.
  const startedOver = legalBalls === 0 ? 0 : Math.floor((legalBalls - 1) / 6) + 1;
  const completedOvers = Math.floor(legalBalls / 6);
  const nextUnlockableOver = completedOvers + 1;
  return {
    startedOver,
    completedOvers,
    nextUnlockableOver,
  };
}

function isOverLocked(match, innings, over, hasBallInTargetOver = false) {
  const currentInnings = Number(match.current_innings ?? match.currentInnings ?? 1);
  const targetInnings = Number(innings);
  const targetOver = Number(over);
  const totalOvers = Number(match.total_overs ?? match.totalOvers ?? 20);

  if (match.status === "COMPLETED") return true;
  if (targetOver < 1 || targetOver > totalOvers) return true;
  if (targetInnings < currentInnings) return true;
  if (targetInnings > currentInnings) return false;
  if (hasBallInTargetOver) return true;

  const { startedOver, completedOvers } = getCurrentInningsOver(match);
  // Lock if the over has already started or already completed.
  return targetOver <= Math.max(startedOver, completedOvers);
}

function getSquadForTeam(teamName) {
  if (teamName === TEAM_A_NAME) return TEAM_A_SQUAD;
  if (teamName === TEAM_B_NAME) return TEAM_B_SQUAD;
  return [
    `${teamName} Batter 1`,
    `${teamName} Batter 2`,
    `${teamName} Batter 3`,
    `${teamName} Batter 4`,
    `${teamName} Batter 5`,
    `${teamName} All-Rounder`,
    `${teamName} Keeper`,
    `${teamName} Bowler 1`,
    `${teamName} Bowler 2`,
    `${teamName} Bowler 3`,
    `${teamName} Bowler 4`,
  ];
}

function createInitialSimState(battingTeam, bowlingTeam) {
  const batSquad = getSquadForTeam(battingTeam);
  const bowlSquad = getSquadForTeam(bowlingTeam);
  return {
    striker: batSquad[0],
    nonStriker: batSquad[1],
    nextBatterIdx: 2,
    bowlerIdx: bowlSquad.length - 4,
    bowler: bowlSquad[bowlSquad.length - 4],
    battingTeam,
    bowlingTeam,
  };
}

function createDemoMatch(cycle = 1) {
  return {
    id: "demo",
    title: `${TEAM_A_NAME} vs ${TEAM_B_NAME} · Live Demo #${cycle}`,
    team_a: TEAM_A_NAME,
    team_b: TEAM_B_NAME,
    total_overs: 20,
    status: "LIVE",
    current_innings: 1,
    batting_team: TEAM_A_NAME,
    bowling_team: TEAM_B_NAME,
    target: null,
    runs: 0,
    wickets: 0,
    legal_balls: 0,
    last_seq: 0,
    innings_1_runs: 0,
    innings_1_wickets: 0,
    innings_1_legal_balls: 0,
    innings_1_summary: null,
    innings_2_summary: null,
    sim_state: createInitialSimState(TEAM_A_NAME, TEAM_B_NAME),
    cycle,
    updated_at: new Date().toISOString(),
  };
}

const WEIGHTED_OUTCOMES = [
  { weight: 28, runsBatter: 0, runsExtra: 0, extraType: null, isLegal: true, isWicket: false },
  { weight: 29, runsBatter: 1, runsExtra: 0, extraType: null, isLegal: true, isWicket: false },
  { weight: 10, runsBatter: 2, runsExtra: 0, extraType: null, isLegal: true, isWicket: false },
  { weight: 2, runsBatter: 3, runsExtra: 0, extraType: null, isLegal: true, isWicket: false },
  { weight: 12, runsBatter: 4, runsExtra: 0, extraType: null, isLegal: true, isWicket: false },
  { weight: 6, runsBatter: 6, runsExtra: 0, extraType: null, isLegal: true, isWicket: false },
  { weight: 4, runsBatter: 0, runsExtra: 1, extraType: "WIDE", isLegal: false, isWicket: false },
  { weight: 2, runsBatter: 0, runsExtra: 1, extraType: "NO_BALL", isLegal: false, isWicket: false },
  { weight: 2, runsBatter: 0, runsExtra: 1, extraType: "LEG_BYE", isLegal: true, isWicket: false },
  { weight: 5, runsBatter: 0, runsExtra: 0, extraType: null, isLegal: true, isWicket: true },
];

const WICKET_TYPES = ["BOWLED", "CAUGHT", "LBW", "CAUGHT", "RUN_OUT", "STUMPED"];

function pickOutcome(rng = Math.random) {
  const total = WEIGHTED_OUTCOMES.reduce((s, o) => s + o.weight, 0);
  let r = rng() * total;
  for (const item of WEIGHTED_OUTCOMES) {
    r -= item.weight;
    if (r <= 0) return item;
  }
  return WEIGHTED_OUTCOMES[0];
}

/**
 * Generates the next delivery deterministically given an optional rng function.
 * Returns { ball, nextMatch, overCompleted, completedOverNum, completedOverInnings, inningsEnded, endedInningsNum, matchEnded, cycleReset }.
 */
function simulateNextDelivery(match, rng = Math.random) {
  let working = {
    ...match,
    sim_state: match.sim_state
      ? { ...match.sim_state }
      : createInitialSimState(match.batting_team, match.bowling_team),
  };

  let cycleReset = false;
  if (working.status === "COMPLETED") {
    // Always-live demo loops forever while keeping seq strictly increasing!
    const nextCycle = (Number(working.cycle) || 1) + 1;
    const prevSeq = Number(working.last_seq) || 0;
    working = {
      ...createDemoMatch(nextCycle),
      id: match.id,
      title: match.id === "demo"
        ? `${TEAM_A_NAME} vs ${TEAM_B_NAME} · Live Demo #${nextCycle}`
        : `${match.team_a} vs ${match.team_b} · Cycle #${nextCycle}`,
      team_a: match.team_a,
      team_b: match.team_b,
      total_overs: match.total_overs,
      batting_team: match.team_a,
      bowling_team: match.team_b,
      last_seq: prevSeq,
      sim_state: createInitialSimState(match.team_a, match.team_b),
    };
    cycleReset = true;
  }

  const state = working.sim_state;
  const batSquad = getSquadForTeam(working.batting_team);
  const bowlSquad = getSquadForTeam(working.bowling_team);
  const outcome = pickOutcome(rng);

  const prevLegalBalls = Number(working.legal_balls) || 0;
  const innings = Number(working.current_innings) || 1;
  const overNum = Math.floor(prevLegalBalls / 6) + 1;
  const ballInOver = (prevLegalBalls % 6) + (outcome.isLegal ? 1 : 0);

  let wicketType = null;
  let fielder = null;
  if (outcome.isWicket) {
    wicketType = WICKET_TYPES[Math.floor(rng() * WICKET_TYPES.length)];
    if (wicketType === "CAUGHT" || wicketType === "RUN_OUT" || wicketType === "STUMPED") {
      const fielders = FIELDERS_BY_TEAM[working.bowling_team] || bowlSquad;
      fielder = fielders[Math.floor(rng() * fielders.length)];
    }
  }

  const runsBatter = outcome.runsBatter;
  const runsExtra = outcome.runsExtra;
  const totalBallRuns = runsBatter + runsExtra;
  const newTotalRuns = (Number(working.runs) || 0) + totalBallRuns;
  const newTotalWickets = (Number(working.wickets) || 0) + (outcome.isWicket ? 1 : 0);
  const newLegalBalls = prevLegalBalls + (outcome.isLegal ? 1 : 0);
  const newSeq = (Number(working.last_seq) || 0) + 1;
  const oversStr = formatOvers(newLegalBalls);
  const runRate = computeRunRate(newTotalRuns, newLegalBalls);

  const ball = {
    match_id: working.id,
    seq: newSeq,
    cycle: Number(working.cycle) || 1,
    innings,
    over_num: overNum,
    ball_in_over: ballInOver,
    batter: state.striker,
    non_striker: state.nonStriker,
    bowler: state.bowler,
    runs_batter: runsBatter,
    runs_extra: runsExtra,
    extra_type: outcome.extraType,
    is_legal: outcome.isLegal,
    is_wicket: outcome.isWicket,
    wicket_type: wicketType,
    fielder,
    commentary: null,
    total_runs: newTotalRuns,
    total_wickets: newTotalWickets,
    legal_balls: newLegalBalls,
    overs: oversStr,
    run_rate: runRate,
    created_at: new Date().toISOString(),
  };

  // Update crease state for next ball
  let nextStriker = state.striker;
  let nextNonStriker = state.nonStriker;
  let nextBatterIdx = state.nextBatterIdx;

  if (outcome.isWicket && newTotalWickets < 10) {
    nextStriker = batSquad[nextBatterIdx % batSquad.length];
    nextBatterIdx += 1;
  } else if (runsBatter % 2 === 1 || (outcome.extraType === "LEG_BYE" && runsExtra % 2 === 1)) {
    [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
  }

  const overCompleted = outcome.isLegal && newLegalBalls > 0 && newLegalBalls % 6 === 0;
  let nextBowlerIdx = state.bowlerIdx;
  let nextBowler = state.bowler;
  if (overCompleted) {
    [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];
    nextBowlerIdx = state.bowlerIdx + 1;
    const bowlersStart = Math.max(0, bowlSquad.length - 5);
    nextBowler = bowlSquad[bowlersStart + (nextBowlerIdx % Math.max(1, bowlSquad.length - bowlersStart))];
  }

  const maxLegalBalls = (Number(working.total_overs) || 20) * 6;
  const targetReached =
    innings === 2 &&
    working.target !== null &&
    working.target !== undefined &&
    newTotalRuns >= Number(working.target);
  const inningsAllOut = newTotalWickets >= 10;
  const inningsOversDone = newLegalBalls >= maxLegalBalls;
  const inningsEnded = targetReached || inningsAllOut || inningsOversDone;

  let nextMatch = {
    ...working,
    runs: newTotalRuns,
    wickets: newTotalWickets,
    legal_balls: newLegalBalls,
    last_seq: newSeq,
    updated_at: ball.created_at,
    sim_state: {
      ...state,
      striker: nextStriker,
      nonStriker: nextNonStriker,
      nextBatterIdx,
      bowlerIdx: nextBowlerIdx,
      bowler: nextBowler,
    },
  };

  let endedInningsNum = null;
  let matchEnded = false;

  if (inningsEnded && innings === 1) {
    endedInningsNum = 1;
    nextMatch = {
      ...nextMatch,
      current_innings: 2,
      batting_team: working.bowling_team,
      bowling_team: working.batting_team,
      target: newTotalRuns + 1,
      innings_1_runs: newTotalRuns,
      innings_1_wickets: newTotalWickets,
      innings_1_legal_balls: newLegalBalls,
      runs: 0,
      wickets: 0,
      legal_balls: 0,
      sim_state: createInitialSimState(working.bowling_team, working.batting_team),
    };
  } else if (inningsEnded && innings === 2) {
    endedInningsNum = 2;
    matchEnded = true;
    nextMatch = {
      ...nextMatch,
      status: "COMPLETED",
    };
  }

  return {
    ball,
    nextMatch,
    overCompleted,
    completedOverNum: overCompleted ? overNum : null,
    completedOverInnings: overCompleted ? innings : null,
    inningsEnded,
    endedInningsNum,
    matchEnded,
    cycleReset,
  };
}

function computeMatchStats(match, balls = [], inningsFilter = null) {
  const relevantBalls =
    inningsFilter !== null
      ? balls.filter((b) => Number(b.innings) === Number(inningsFilter))
      : balls;

  const batters = new Map();
  const bowlers = new Map();
  const overRuns = new Map();
  let totalRuns = 0;
  let totalWickets = 0;
  let legalBalls = 0;
  let fours = 0;
  let sixes = 0;
  let extras = 0;
  let wides = 0;
  let noBalls = 0;
  let dots = 0;

  for (const b of relevantBalls) {
    const rb = Number(b.runs_batter) || 0;
    const re = Number(b.runs_extra) || 0;
    const isLegal = Boolean(b.is_legal);
    const isWicket = Boolean(b.is_wicket);
    const extraType = b.extra_type || null;

    totalRuns += rb + re;
    extras += re;
    if (extraType === "WIDE") wides += re || 1;
    if (extraType === "NO_BALL") noBalls += re || 1;
    if (isLegal) legalBalls += 1;
    if (isWicket) totalWickets += 1;
    if (rb === 4) fours += 1;
    if (rb === 6) sixes += 1;
    if (rb === 0 && re === 0 && isLegal && !isWicket) dots += 1;

    const overKey = `${b.innings}:${b.over_num}`;
    overRuns.set(overKey, (overRuns.get(overKey) || 0) + rb + re);

    // Batter stats
    const batKey = `${b.innings}:${b.batter}`;
    if (!batters.has(batKey)) {
      batters.set(batKey, {
        name: b.batter,
        innings: Number(b.innings),
        runs: 0,
        balls: 0,
        fours: 0,
        sixes: 0,
        isOut: false,
        wicketType: null,
      });
    }
    const bat = batters.get(batKey);
    bat.runs += rb;
    if (extraType !== "WIDE") bat.balls += 1;
    if (rb === 4) bat.fours += 1;
    if (rb === 6) bat.sixes += 1;
    if (isWicket) {
      bat.isOut = true;
      bat.wicketType = b.wicket_type || "OUT";
    }

    // Bowler stats
    const bowlKey = `${b.innings}:${b.bowler}`;
    if (!bowlers.has(bowlKey)) {
      bowlers.set(bowlKey, {
        name: b.bowler,
        innings: Number(b.innings),
        runsConceded: 0,
        wickets: 0,
        legalBalls: 0,
        overs: "0.0",
        economy: 0,
      });
    }
    const bowl = bowlers.get(bowlKey);
    if (extraType !== "BYE" && extraType !== "LEG_BYE") {
      bowl.runsConceded += rb + re;
    }
    if (isLegal) bowl.legalBalls += 1;
    if (isWicket && b.wicket_type !== "RUN_OUT") {
      bowl.wickets += 1;
    }
    bowl.overs = formatOvers(bowl.legalBalls);
    bowl.economy = computeRunRate(bowl.runsConceded, bowl.legalBalls);
  }

  const batterList = Array.from(batters.values())
    .map((bat) => ({
      ...bat,
      strikeRate: bat.balls > 0 ? Number(((bat.runs / bat.balls) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.runs - a.runs || a.balls - b.balls);

  const bowlerList = Array.from(bowlers.values()).sort(
    (a, b) => b.wickets - a.wickets || a.runsConceded - b.runsConceded,
  );

  const oversBreakdown = Array.from(overRuns.entries()).map(([key, runs]) => {
    const [inn, over] = key.split(":").map(Number);
    return { innings: inn, over, runs, bucket: getBucketForRuns(runs) };
  });

  const bestOver =
    oversBreakdown.length > 0
      ? [...oversBreakdown].sort((a, b) => b.runs - a.runs)[0]
      : null;

  return {
    matchId: match?.id,
    inningsFilter,
    totalRuns,
    totalWickets,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(totalRuns, legalBalls),
    fours,
    sixes,
    extras,
    wides,
    noBalls,
    dots,
    topScorer: batterList[0] || null,
    topBowler: bowlerList[0] || null,
    batters: batterList,
    bowlers: bowlerList,
    oversBreakdown,
    bestOver,
    totalDeliveries: relevantBalls.length,
  };
}

function serializeMatch(match) {
  if (!match) return null;
  const legalBalls = Number(match.legal_balls) || 0;
  const { startedOver, completedOvers, nextUnlockableOver } = getCurrentInningsOver(match);
  return {
    id: match.id,
    title: match.title,
    teamA: match.team_a,
    teamB: match.team_b,
    totalOvers: Number(match.total_overs) || 20,
    status: match.status,
    currentInnings: Number(match.current_innings) || 1,
    battingTeam: match.batting_team,
    bowlingTeam: match.bowling_team,
    target: match.target === null || match.target === undefined ? null : Number(match.target),
    runs: Number(match.runs) || 0,
    wickets: Number(match.wickets) || 0,
    legalBalls,
    overs: formatOvers(legalBalls),
    runRate: computeRunRate(match.runs, legalBalls),
    lastSeq: Number(match.last_seq) || 0,
    startedOver,
    completedOvers,
    nextUnlockableOver,
    innings1: {
      runs: Number(match.innings_1_runs) || 0,
      wickets: Number(match.innings_1_wickets) || 0,
      legalBalls: Number(match.innings_1_legal_balls) || 0,
      overs: formatOvers(match.innings_1_legal_balls || 0),
      summary: match.innings_1_summary || null,
    },
    innings2: {
      summary: match.innings_2_summary || null,
    },
    striker: match.sim_state?.striker || null,
    nonStriker: match.sim_state?.nonStriker || null,
    bowler: match.sim_state?.bowler || null,
    cycle: Number(match.cycle) || 1,
    updatedAt: match.updated_at,
  };
}

function serializeBall(ball) {
  if (!ball) return null;
  return {
    type: "ball",
    matchId: ball.match_id,
    seq: Number(ball.seq),
    cycle: Number(ball.cycle) || 1,
    innings: Number(ball.innings),
    over: Number(ball.over_num),
    ballInOver: Number(ball.ball_in_over),
    batter: ball.batter,
    nonStriker: ball.non_striker,
    bowler: ball.bowler,
    runsBatter: Number(ball.runs_batter) || 0,
    runsExtra: Number(ball.runs_extra) || 0,
    totalRunsOnBall: (Number(ball.runs_batter) || 0) + (Number(ball.runs_extra) || 0),
    extraType: ball.extra_type || null,
    isLegal: Boolean(ball.is_legal),
    isWicket: Boolean(ball.is_wicket),
    wicketType: ball.wicket_type || null,
    fielder: ball.fielder || null,
    commentary: ball.commentary || null,
    totalRuns: Number(ball.total_runs) || 0,
    totalWickets: Number(ball.total_wickets) || 0,
    legalBalls: Number(ball.legal_balls) || 0,
    overs: ball.overs || formatOvers(ball.legal_balls || 0),
    runRate: Number(ball.run_rate) || computeRunRate(ball.total_runs, ball.legal_balls),
    createdAt: ball.created_at,
  };
}

module.exports = {
  BUCKETS,
  TEAM_A_NAME,
  TEAM_B_NAME,
  formatOvers,
  computeRunRate,
  getBucketForRuns,
  isValidBucket,
  scorePrediction,
  getCurrentInningsOver,
  isOverLocked,
  createDemoMatch,
  simulateNextDelivery,
  computeMatchStats,
  serializeMatch,
  serializeBall,
};
