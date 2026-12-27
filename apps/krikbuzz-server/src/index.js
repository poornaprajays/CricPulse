const { createKrikbuzzServer } = require("./server");

async function main() {
  const instance = await createKrikbuzzServer();
  const addr = await instance.listen();
  const port = typeof addr === "object" && addr ? addr.port : instance.config.port;

  console.log(
    `🏏 Krikbuzz Live server [${instance.config.instanceId}] listening on http://localhost:${port}`,
  );
  console.log(
    `   storage=${instance.store.mode} pubsub=${instance.pubsub.mode} sim=${
      instance.config.autoStartSimulator ? `${instance.config.simIntervalMs}ms` : "off"
    } llm=${instance.config.llmApiKey ? "enabled" : "deterministic-fallback"}`,
  );
  if (instance.config.usingGeneratedJwtSecret) {
    console.warn("   JWT_SECRET not set — using ephemeral secret for this session.");
  }

  const shutdown = async () => {
    console.log("\nShutting down Krikbuzz Live server...");
    await instance.close();
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("Failed to start Krikbuzz Live server:", err);
  process.exit(1);
});
