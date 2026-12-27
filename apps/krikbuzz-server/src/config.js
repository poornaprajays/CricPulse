const crypto = require("crypto");
const path = require("path");

function createConfig(overrides = {}) {
  const isProd = (overrides.nodeEnv || process.env.NODE_ENV) === "production";
  const envJwtSecret = overrides.jwtSecret || process.env.JWT_SECRET;

  if (!envJwtSecret && isProd) {
    throw new Error("JWT_SECRET environment variable must be set in production.");
  }

  const jwtSecret =
    envJwtSecret || crypto.randomBytes(32).toString("hex");

  const simIntervalRaw = Number(
    overrides.simIntervalMs ?? process.env.SIM_INTERVAL_MS ?? 2500,
  );
  const simIntervalMs =
    Number.isFinite(simIntervalRaw) && simIntervalRaw >= 100
      ? simIntervalRaw
      : 2500;

  return {
    nodeEnv: overrides.nodeEnv || process.env.NODE_ENV || "development",
    port: Number(overrides.port ?? process.env.PORT ?? 4000),
    instanceId:
      overrides.instanceId ||
      process.env.INSTANCE_ID ||
      `kb-${crypto.randomBytes(3).toString("hex")}`,
    jwtSecret,
    jwtExpiresInSec: Number(
      overrides.jwtExpiresInSec ?? process.env.JWT_EXPIRES_IN_SEC ?? 86400,
    ),
    databaseUrl:
      overrides.databaseUrl !== undefined
        ? overrides.databaseUrl
        : process.env.DATABASE_URL || "",
    dataFile:
      overrides.dataFile !== undefined
        ? overrides.dataFile
        : process.env.DATA_FILE ||
          path.join(__dirname, "..", "data", "krikbuzz-store.json"),
    redisUrl:
      overrides.redisUrl !== undefined
        ? overrides.redisUrl
        : process.env.REDIS_URL || "",
    corsOrigin: overrides.corsOrigin || process.env.CORS_ORIGIN || "*",
    simIntervalMs,
    autoStartSimulator:
      overrides.autoStartSimulator !== undefined
        ? Boolean(overrides.autoStartSimulator)
        : process.env.AUTO_START_SIMULATOR !== "false",
    seedAdminEmail: (
      overrides.seedAdminEmail ??
      process.env.SEED_ADMIN_EMAIL ??
      ""
    )
      .trim()
      .toLowerCase(),
    seedAdminPassword:
      overrides.seedAdminPassword ?? process.env.SEED_ADMIN_PASSWORD ?? "",
    seedAdminName:
      overrides.seedAdminName ?? process.env.SEED_ADMIN_NAME ?? "Match Admin",
    llmApiKey:
      overrides.llmApiKey !== undefined
        ? overrides.llmApiKey
        : process.env.LLM_API_KEY || process.env.OPENAI_API_KEY || "",
    llmBaseUrl: (
      overrides.llmBaseUrl ??
      process.env.LLM_BASE_URL ??
      "https://api.openai.com/v1"
    ).replace(/\/$/, ""),
    llmModel:
      overrides.llmModel || process.env.LLM_MODEL || "",
    vapidPublicKey:
      overrides.vapidPublicKey ?? process.env.VAPID_PUBLIC_KEY ?? "",
    vapidPrivateKey:
      overrides.vapidPrivateKey ?? process.env.VAPID_PRIVATE_KEY ?? "",
    vapidSubject:
      overrides.vapidSubject ||
      process.env.VAPID_SUBJECT ||
      "mailto:admin@krikbuzz.local",
    chatRateLimitMax: Number(
      overrides.chatRateLimitMax ?? process.env.CHAT_RATE_LIMIT_MAX ?? 5,
    ),
    chatRateLimitWindowMs: Number(
      overrides.chatRateLimitWindowMs ??
        process.env.CHAT_RATE_LIMIT_WINDOW_MS ??
        10_000,
    ),
    usingGeneratedJwtSecret: !envJwtSecret,
  };
}

module.exports = { createConfig };
