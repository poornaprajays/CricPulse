// Sliding-window rate limiter + abuse moderation for Krikbuzz Live fan chat.

const ABUSIVE_PATTERNS = [
  /\b(idiot|moron|stupid|dumbass|bastard|asshole|bitch|fuck(?:ing|er)?|shit(?:ty)?|dick|slut|whore|cunt|retard(?:ed)?|loser)\b/i,
  /\b(kill\s+yourself|kys|go\s+die|i\s+will\s+kill\s+you|hate\s+you\s+all|death\s+threat)\b/i,
  /\b(scam(?:mer)?|match\s*fixer|terrorist)\b/i,
];

function createRateLimiter({ max = 5, windowMs = 10_000, redis = null } = {}) {
  const buckets = new Map();

  async function check(key) {
    const now = Date.now();
    const windowStart = now - windowMs;

    if (redis) {
      try {
        const redisKey = `kb:ratelimit:chat:${key}`;
        const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;
        const multi = redis.multi();
        multi.zremrangebyscore(redisKey, 0, windowStart);
        multi.zcard(redisKey);
        const results = await multi.exec();
        const count = Number(results?.[1]?.[1] ?? 0);

        if (count >= max) {
          const oldest = await redis.zrange(redisKey, 0, 0, "WITHSCORES");
          const oldestTs = Number(oldest?.[1] ?? now);
          const retryAfterMs = Math.max(100, windowMs - (now - oldestTs));
          return {
            allowed: false,
            remaining: 0,
            retryAfterSec: Math.ceil(retryAfterMs / 1000),
          };
        }

        await redis
          .multi()
          .zadd(redisKey, now, member)
          .pexpire(redisKey, windowMs + 1000)
          .exec();

        return {
          allowed: true,
          remaining: Math.max(0, max - count - 1),
          retryAfterSec: 0,
        };
      } catch (err) {
        console.warn("Redis rate limiter fallback to memory:", err.message);
      }
    }

    const timestamps = (buckets.get(key) || []).filter((ts) => ts > windowStart);
    if (timestamps.length >= max) {
      const retryAfterMs = Math.max(100, windowMs - (now - timestamps[0]));
      buckets.set(key, timestamps);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSec: Math.ceil(retryAfterMs / 1000),
      };
    }

    timestamps.push(now);
    buckets.set(key, timestamps);
    return {
      allowed: true,
      remaining: Math.max(0, max - timestamps.length),
      retryAfterSec: 0,
    };
  }

  return { check };
}

function deterministicModerate(text) {
  const cleaned = String(text || "").trim();
  if (!cleaned) {
    return { allowed: false, reason: "Message cannot be empty." };
  }
  if (cleaned.length > 500) {
    return { allowed: false, reason: "Message exceeds 500 character limit." };
  }
  for (const pattern of ABUSIVE_PATTERNS) {
    if (pattern.test(cleaned)) {
      return {
        allowed: false,
        reason: "Message blocked by moderation (abusive or harassing language).",
      };
    }
  }
  // Block blatant character-spam shouting (e.g. 20+ repeated same character)
  if (/(.)\1{19,}/.test(cleaned)) {
    return {
      allowed: false,
      reason: "Message blocked by moderation (spam detected).",
    };
  }
  return { allowed: true, reason: null };
}

async function llmModerate(text, config = {}) {
  if (!config.llmApiKey) {
    return { allowed: true, reason: null, source: "deterministic" };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const model = config.llmModel || "gpt-4o-mini";
    const res = await fetch(`${config.llmBaseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.llmApiKey}`,
      },
      body: JSON.stringify({
        model,
        temperature: 0,
        max_tokens: 80,
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              'You are a strict live cricket fan-chat moderator. Block hate speech, slurs, harassment, threats, sexual content, or severe abuse. Friendly banter and cheering ("boom!", "what a six!", "come on team") MUST be allowed. Respond ONLY with JSON: {"allowed": true|false, "reason": "short reason or null"}.',
          },
          { role: "user", content: String(text) },
        ],
      }),
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (!res.ok) {
      return { allowed: true, reason: null, source: "deterministic_fallback" };
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || "";
    const parsed = JSON.parse(content);
    if (parsed.allowed === false) {
      return {
        allowed: false,
        reason: parsed.reason || "Message blocked by AI moderation.",
        source: "llm",
      };
    }
    return { allowed: true, reason: null, source: "llm" };
  } catch {
    return { allowed: true, reason: null, source: "deterministic_fallback" };
  }
}

async function moderateMessage(text, config = {}) {
  const preCheck = deterministicModerate(text);
  if (!preCheck.allowed) {
    return preCheck;
  }
  return llmModerate(text, config);
}

module.exports = {
  createRateLimiter,
  deterministicModerate,
  llmModerate,
  moderateMessage,
};
