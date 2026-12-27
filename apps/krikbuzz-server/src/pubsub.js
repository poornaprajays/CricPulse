const EventEmitter = require("events");
const Redis = require("ioredis");

/**
 * Pub/Sub abstraction for G1 horizontal WebSocket hub scaling.
 * - Uses Redis Pub/Sub (two dedicated connections) when REDIS_URL is set.
 * - Falls back cleanly to an in-process EventEmitter for single-node/dev/test runs.
 */
async function createPubSub(redisUrl, instanceId = "local") {
  const pub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
  const sub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
  const CHANNEL_PREFIX = "kb:match:";
  let messageHandler = null;

  await sub.psubscribe(`${CHANNEL_PREFIX}*`);
  sub.on("pmessage", (_pattern, channel, raw) => {
    if (!messageHandler) return;
    const matchId = channel.slice(CHANNEL_PREFIX.length);
    try {
      const payload = JSON.parse(raw);
      messageHandler(matchId, payload);
    } catch (err) {
      console.error("PubSub message parse error:", err.message);
    }
  });

  return {
    mode: "redis",
    redisClient: pub,
    async publish(matchId, payload) {
      const msg = JSON.stringify({ ...payload, _origin: instanceId });
      await pub.publish(`${CHANNEL_PREFIX}${matchId}`, msg);
    },
    async subscribe(handler) {
      messageHandler = handler;
    },
    async close() {
      await Promise.allSettled([sub.punsubscribe(), sub.quit(), pub.quit()]);
    },
  };
}

/**
 * Clean single-node pubsub helper so subscribe receives every publish cleanly.
 */
function createInMemoryPubSub(instanceId = "local") {
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);
  return {
    mode: "in-memory",
    redisClient: null,
    async publish(matchId, payload) {
      emitter.emit("event", matchId, { ...payload, _origin: instanceId });
    },
    async subscribe(handler) {
      emitter.on("event", handler);
    },
    async close() {
      emitter.removeAllListeners();
    },
  };
}

async function createPubSubHub(redisUrl = "", instanceId = "local") {
  if (!redisUrl) {
    return createInMemoryPubSub(instanceId);
  }
  return createPubSub(redisUrl, instanceId);
}

module.exports = { createPubSubHub };
