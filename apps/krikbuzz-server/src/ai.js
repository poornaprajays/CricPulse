const { formatOvers } = require("./cricket");

function getDefaultModel(baseUrl = "") {
  const lower = String(baseUrl).toLowerCase();
  if (lower.includes("generativelanguage.googleapis.com")) return "gemini-3.5-flash-lite";
  if (lower.includes("groq.com")) return "llama-3.3-70b-versatile";
  return "gpt-4o-mini";
}

async function callLlm(messages, config = {}, { maxTokens = 200, json = false, timeoutMs = 4500 } = {}) {
  if (!config.llmApiKey) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const body = {
      model: config.llmModel || getDefaultModel(config.llmBaseUrl),
      messages,
      temperature: 0.1,
      max_tokens: maxTokens,
    };
    if (json) body.response_format = { type: "json_object" };

    const res = await fetch(`${config.llmBaseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.llmApiKey}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.choices?.[0]?.message?.content?.trim() || null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function deterministicBallCommentary(ball) {
  const ov = `${ball.over_num - 1}.${ball.ball_in_over}`;
  const matchup = `${ball.bowler} to ${ball.batter}`;
  if (ball.is_wicket) {
    const how =
      ball.wicket_type === "CAUGHT" && ball.fielder
        ? `caught by ${ball.fielder}`
        : ball.wicket_type === "RUN_OUT" && ball.fielder
          ? `run out (${ball.fielder})`
          : ball.wicket_type === "STUMPED" && ball.fielder
            ? `stumped (${ball.fielder})`
            : (ball.wicket_type || "OUT").toLowerCase();
    return `${ov}: ${matchup}, WICKET! Dismissed ${how} — score moves to ${ball.total_runs}/${ball.total_wickets}.`;
  }
  if (ball.extra_type === "WIDE") {
    return `${ov}: ${matchup}, WIDE (+${ball.runs_extra || 1}) — ${ball.total_runs}/${ball.total_wickets}.`;
  }
  if (ball.extra_type === "NO_BALL") {
    return `${ov}: ${matchup}, NO BALL (+${ball.runs_extra || 1}) — free hit alert, ${ball.total_runs}/${ball.total_wickets}.`;
  }
  if (ball.extra_type === "LEG_BYE" || ball.extra_type === "BYE") {
    return `${ov}: ${matchup}, ${ball.runs_extra} ${ball.extra_type.replace("_", " ").toLowerCase()} — ${ball.total_runs}/${ball.total_wickets}.`;
  }
  if (ball.runs_batter === 6) {
    return `${ov}: ${matchup}, SIX! Massive strike adds 6 — ${ball.total_runs}/${ball.total_wickets}.`;
  }
  if (ball.runs_batter === 4) {
    return `${ov}: ${matchup}, FOUR! Crisp boundary — ${ball.total_runs}/${ball.total_wickets}.`;
  }
  if (ball.runs_batter === 0) {
    return `${ov}: ${matchup}, dot ball — tight bowling keeps it at ${ball.total_runs}/${ball.total_wickets}.`;
  }
  return `${ov}: ${matchup}, ${ball.runs_batter} run${ball.runs_batter === 1 ? "" : "s"} — ${ball.total_runs}/${ball.total_wickets}.`;
}

function extractNumbers(text) {
  const matches = String(text || "").match(/\d+(?:\.\d+)?/g);
  return matches ? matches.map((m) => m.replace(/\.0+$/, "")) : [];
}

const IGNORED_GROUNDING_KEYS = new Set([
  "id",
  "matchId",
  "match_id",
  "userId",
  "user_id",
  "createdAt",
  "created_at",
  "updatedAt",
  "updated_at",
  "generatedAt",
  "timestamp",
]);

function stripMetadataForGrounding(value) {
  if (Array.isArray(value)) {
    return value.map(stripMetadataForGrounding);
  }
  if (value && typeof value === "object") {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (IGNORED_GROUNDING_KEYS.has(k)) continue;
      out[k] = stripMetadataForGrounding(v);
    }
    return out;
  }
  return value;
}

function isGroundedText(text, allowedData) {
  const sanitized = stripMetadataForGrounding(allowedData);
  const allowedNums = new Set(extractNumbers(JSON.stringify(sanitized)));
  const textNums = extractNumbers(text);
  for (const n of textNums) {
    if (!allowedNums.has(n)) {
      return false;
    }
  }
  return true;
}

/**
 * Generates exactly ONE line of grounded commentary solely from the ball data JSON.
 * Never invents shots, speeds, crowd reactions, or stats not present in `ball`.
 */
async function generateBallCommentary(ball, config = {}) {
  const ballFacts = {
    over: `${ball.over_num - 1}.${ball.ball_in_over}`,
    bowler: ball.bowler,
    batter: ball.batter,
    runsBatter: ball.runs_batter,
    runsExtra: ball.runs_extra,
    extraType: ball.extra_type,
    isWicket: ball.is_wicket,
    wicketType: ball.wicket_type,
    fielder: ball.fielder,
    totalRuns: ball.total_runs,
    totalWickets: ball.total_wickets,
  };

  if (config.llmApiKey) {
    const raw = await callLlm(
      [
        {
          role: "system",
          content:
            "Write EXACTLY ONE energetic cricket commentary line (max 22 words) using ONLY the provided JSON ball data. Do NOT invent bowling speeds, shot names, pitch details, or any numbers not in the JSON.",
        },
        { role: "user", content: JSON.stringify(ballFacts) },
      ],
      config,
      { maxTokens: 60, timeoutMs: 3500 },
    );

    if (raw) {
      const singleLine = raw.split(/\r?\n/)[0].trim();
      if (singleLine && isGroundedText(singleLine, ballFacts)) {
        return singleLine;
      }
    }
  }

  return deterministicBallCommentary(ball);
}

/**
 * G2: Generates a grounded AI innings summary with EXACTLY 3 highlights.
 */
async function generateInningsHighlights(match, inningsNum, stats, config = {}) {
  const facts = {
    innings: inningsNum,
    team: inningsNum === 1 ? match.team_a : match.team_b,
    totalRuns: stats.totalRuns,
    totalWickets: stats.totalWickets,
    overs: stats.overs,
    runRate: stats.runRate,
    fours: stats.fours,
    sixes: stats.sixes,
    extras: stats.extras,
    topScorer: stats.topScorer,
    topBowler: stats.topBowler,
    bestOver: stats.bestOver,
  };

  const fallbackHighlights = [
    `${facts.team} posted ${stats.totalRuns}/${stats.totalWickets} in ${stats.overs} overs at a run rate of ${stats.runRate}.`,
    stats.topScorer
      ? `Top batter: ${stats.topScorer.name} scored ${stats.topScorer.runs} off ${stats.topScorer.balls} balls (${stats.topScorer.fours}x4, ${stats.topScorer.sixes}x6).`
      : `Boundary tally: ${stats.fours} fours and ${stats.sixes} sixes recorded with ${stats.extras} extras.`,
    stats.topBowler
      ? `Top bowler: ${stats.topBowler.name} finished with ${stats.topBowler.wickets}/${stats.topBowler.runsConceded} in ${stats.topBowler.overs} overs.`
      : stats.bestOver
        ? `Biggest over: Over ${stats.bestOver.over} produced ${stats.bestOver.runs} runs.`
        : `Total deliveries bowled: ${stats.totalDeliveries}.`,
  ];

  if (config.llmApiKey) {
    const raw = await callLlm(
      [
        {
          role: "system",
          content:
            'Summarize the completed cricket innings using ONLY the exact numbers in the JSON. Return ONLY JSON: {"highlights": ["line 1", "line 2", "line 3"]} with EXACTLY 3 concise strings. Never invent stats.',
        },
        { role: "user", content: JSON.stringify(facts) },
      ],
      config,
      { maxTokens: 220, json: true, timeoutMs: 4500 },
    );

    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (
          Array.isArray(parsed.highlights) &&
          parsed.highlights.length === 3 &&
          parsed.highlights.every((h) => typeof h === "string" && h.trim()) &&
          isGroundedText(parsed.highlights.join(" "), facts)
        ) {
          return {
            innings: inningsNum,
            team: facts.team,
            totalRuns: stats.totalRuns,
            totalWickets: stats.totalWickets,
            overs: stats.overs,
            highlights: parsed.highlights.map((h) => h.trim()),
            generatedAt: new Date().toISOString(),
          };
        }
      } catch {
        // Fallback below
      }
    }
  }

  return {
    innings: inningsNum,
    team: facts.team,
    totalRuns: stats.totalRuns,
    totalWickets: stats.totalWickets,
    overs: stats.overs,
    highlights: fallbackHighlights,
    generatedAt: new Date().toISOString(),
  };
}

const UNANSWERABLE_PATTERNS = [
  /\b(weather|rain|temperature|humidity|forecast|wind)\b/i,
  /\b(salary|net\s*worth|wife|girlfriend|married|age|height|birthday|hometown|career|ipl\s*20\d\d|world\s*cup|who\s*won\s+last\s+year)\b/i,
  /\b(ticket|stadium\s+capacity|pitch\s+report|toss\s+coin|umpire\s+name|crowd\s+size|tv\s+channel|streaming)\b/i,
  /\b(predict\s+who\s+will\s+win|who\s+will\s+win\s+the\s+match|guaranteed\s+winner|betting\s+odds)\b/i,
];

const REFUSAL_MESSAGE =
  "I can't answer that from the stored match data. I can only answer questions about recorded scores, batters, bowlers, overs, boundaries, extras, and run rates for this match.";

function deterministicAnswer(question, match, stats, balls) {
  const q = String(question || "").toLowerCase();

  if (UNANSWERABLE_PATTERNS.some((re) => re.test(q))) {
    return REFUSAL_MESSAGE;
  }

  if (!balls || balls.length === 0) {
    return "No deliveries have been recorded for this match yet, so there are no player or score stats to report.";
  }

  if (/\b(top\s+scorer|highest\s+scorer|leading\s+run|most\s+runs|best\s+batter|best\s+batsman)\b/.test(q)) {
    if (!stats.topScorer) {
      return "No batter runs have been recorded in the stored match data yet.";
    }
    const s = stats.topScorer;
    return `${s.name} is the top scorer with ${s.runs} runs off ${s.balls} balls (${s.fours} fours, ${s.sixes} sixes, strike rate ${s.strikeRate}).`;
  }

  if (/\b(top\s+bowler|most\s+wickets|leading\s+wicket|best\s+bowler|wicket\s*taker)\b/.test(q)) {
    if (!stats.topBowler) {
      return "No bowling figures are stored for this match yet.";
    }
    const b = stats.topBowler;
    return `${b.name} leads the bowling with ${b.wickets} wicket${b.wickets === 1 ? "" : "s"} for ${b.runsConceded} runs in ${b.overs} overs (economy ${b.economy}).`;
  }

  if (/\b(score|total|wickets?|current\s+score|standing)\b/.test(q)) {
    const ov = formatOvers(match.legal_balls || 0);
    const rr = match.legal_balls > 0 ? ((match.runs / match.legal_balls) * 6).toFixed(2) : "0.00";
    const targetNote =
      match.current_innings === 2 && match.target
        ? ` Target is ${match.target}.`
        : "";
    return `${match.batting_team} are ${match.runs}/${match.wickets} in ${ov} overs (run rate ${rr}).${targetNote}`;
  }

  if (/\b(run\s*rate|crr|rpo)\b/.test(q)) {
    const rr = match.legal_balls > 0 ? ((match.runs / match.legal_balls) * 6).toFixed(2) : "0.00";
    return `The current run rate is ${rr} (${match.runs} runs in ${formatOvers(match.legal_balls || 0)} overs).`;
  }

  if (/\b(six|sixes|four|fours|boundar)/.test(q)) {
    return `There have been ${stats.fours} fours and ${stats.sixes} sixes so far in this match (${stats.extras} extras total: ${stats.wides} wides, ${stats.noBalls} no-balls).`;
  }

  if (/\b(extra|wide|no\s*ball|bye)/.test(q)) {
    return `Stored extras total ${stats.extras} runs (${stats.wides} wides, ${stats.noBalls} no-balls).`;
  }

  if (/\b(best\s+over|biggest\s+over|most\s+runs\s+in\s+an\s+over|highest\s+over)\b/.test(q)) {
    if (!stats.bestOver) {
      return "No completed or active overs are recorded yet.";
    }
    return `The highest-scoring over so far is Innings ${stats.bestOver.innings}, Over ${stats.bestOver.over} with ${stats.bestOver.runs} runs (bucket ${stats.bestOver.bucket}).`;
  }

  if (/\b(last\s+ball|latest\s+ball|recent\s+ball)\b/.test(q)) {
    const last = balls[balls.length - 1];
    return `Latest recorded ball (seq ${last.seq}): ${last.bowler} to ${last.batter}, ${
      last.is_wicket
        ? `WICKET (${last.wicket_type})`
        : last.extra_type
          ? `${last.extra_type} (+${last.runs_extra})`
          : `${last.runs_batter} run(s)`
    }. Score: ${last.total_runs}/${last.total_wickets} in ${last.overs} overs.`;
  }

  // Check if the question asks about a specific player present in stored stats
  const batterHit = stats.batters.find((b) => q.includes(b.name.toLowerCase()));
  if (batterHit) {
    return `${batterHit.name} has scored ${batterHit.runs} runs off ${batterHit.balls} balls (${batterHit.fours} fours, ${batterHit.sixes} sixes, strike rate ${batterHit.strikeRate}).`;
  }
  const bowlerHit = stats.bowlers.find((b) => q.includes(b.name.toLowerCase()));
  if (bowlerHit) {
    return `${bowlerHit.name} has taken ${bowlerHit.wickets} wicket${bowlerHit.wickets === 1 ? "" : "s"} for ${bowlerHit.runsConceded} runs in ${bowlerHit.overs} overs (economy ${bowlerHit.economy}).`;
  }

  // Unrecognized / potentially out-of-scope question: check if it mentions cricket match terms
  if (/\b(match|summary|overview|stats?|batter|bowler|over|ball|innings|dot)\b/.test(q)) {
    const topBat = stats.topScorer
      ? ` Top scorer: ${stats.topScorer.name} (${stats.topScorer.runs} off ${stats.topScorer.balls}).`
      : "";
    const topBowl = stats.topBowler
      ? ` Top bowler: ${stats.topBowler.name} (${stats.topBowler.wickets}/${stats.topBowler.runsConceded}).`
      : "";
    return `${match.batting_team}: ${match.runs}/${match.wickets} in ${formatOvers(match.legal_balls || 0)} overs (run rate ${stats.runRate}).${topBat}${topBowl}`;
  }

  return REFUSAL_MESSAGE;
}

/**
 * Strictly grounded "Ask the match" Q&A.
 * Refuses unanswerable questions and post-validates every number in LLM output
 * against the stored DB facts so invented statistics can never slip through.
 */
async function answerMatchQuestion(question, match, stats, balls, config = {}) {
  const cleanedQ = String(question || "").trim();
  if (!cleanedQ) {
    return REFUSAL_MESSAGE;
  }

  if (UNANSWERABLE_PATTERNS.some((re) => re.test(cleanedQ))) {
    return REFUSAL_MESSAGE;
  }

  if (!balls || balls.length === 0) {
    return "No deliveries have been recorded for this match yet, so I cannot answer match statistics yet.";
  }

  const facts = {
    matchId: match.id,
    teamA: match.team_a,
    teamB: match.team_b,
    currentInnings: match.current_innings,
    battingTeam: match.batting_team,
    bowlingTeam: match.bowling_team,
    runs: match.runs,
    wickets: match.wickets,
    overs: formatOvers(match.legal_balls || 0),
    runRate: match.legal_balls > 0 ? Number(((match.runs / match.legal_balls) * 6).toFixed(2)) : 0,
    target: match.target,
    fours: stats.fours,
    sixes: stats.sixes,
    extras: stats.extras,
    wides: stats.wides,
    noBalls: stats.noBalls,
    dots: stats.dots,
    topScorer: stats.topScorer,
    topBowler: stats.topBowler,
    batters: stats.batters.slice(0, 8),
    bowlers: stats.bowlers.slice(0, 8),
    bestOver: stats.bestOver,
    latestBall: balls[balls.length - 1],
  };

  if (config.llmApiKey) {
    const raw = await callLlm(
      [
        {
          role: "system",
          content: `You are Krikbuzz Live's strictly factual match analyst.
RULES:
1. Answer using ONLY the JSON match facts below.
2. NEVER invent, estimate, or round any number that is not explicitly in the JSON.
3. If the JSON does not contain enough data to answer the question (e.g., weather, salaries, biographies, predictions, external trivia), respond with: "${REFUSAL_MESSAGE}"
4. Keep the answer concise (1–3 sentences).`,
        },
        {
          role: "user",
          content: `FACTS:\n${JSON.stringify(facts)}\n\nQUESTION: ${cleanedQ}`,
        },
      ],
      config,
      { maxTokens: 160, timeoutMs: 4500 },
    );

    if (raw) {
      if (isGroundedText(raw, facts)) {
        return raw;
      }
      console.warn("AI answer rejected by numeric grounding guard — using deterministic DB answer.");
    }
  }

  return deterministicAnswer(cleanedQ, match, stats, balls);
}

module.exports = {
  generateBallCommentary,
  generateInningsHighlights,
  answerMatchQuestion,
  deterministicBallCommentary,
  deterministicAnswer,
  isGroundedText,
  REFUSAL_MESSAGE,
};
