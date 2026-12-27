import WebSocket from "ws";

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:4000";
const WS_BASE_URL = BASE_URL.replace(/^http/, "ws");
const MATCH_ID = process.env.MATCH_ID || "demo";
const CLIENT_COUNT = Number(process.env.CLIENT_COUNT || 50);

async function openClient(idx) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${WS_BASE_URL}/ws?matchId=${MATCH_ID}`);
    ws.once("open", () => resolve({ idx, ws, receivedAt: null, seq: null }));
    ws.once("error", reject);
  });
}

async function main() {
  console.log(`Connecting ${CLIENT_COUNT} WebSocket clients to ${WS_BASE_URL}/ws?matchId=${MATCH_ID}...`);
  const clients = await Promise.all(Array.from({ length: CLIENT_COUNT }, (_, i) => openClient(i)));
  console.log("All clients connected. Waiting for next live ball event...");

  const firstReceived = new Map();
  let t0 = null;
  let targetSeq = null;

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error("Timed out waiting for all clients to receive ball")), 15000);
    for (const c of clients) {
      c.ws.on("message", (raw) => {
        const msg = JSON.parse(raw.toString());
        if (msg.type !== "ball") return;
        const now = performance.now();
        if (targetSeq === null) {
          targetSeq = msg.seq;
          t0 = now;
        }
        if (msg.seq === targetSeq && !firstReceived.has(c.idx)) {
          firstReceived.set(c.idx, now - t0);
          if (firstReceived.size === CLIENT_COUNT) {
            clearTimeout(timeout);
            resolve();
          }
        }
      });
    }
  });

  const latencies = Array.from(firstReceived.values()).sort((a, b) => a - b);
  const maxMs = latencies[latencies.length - 1];
  const p95Ms = latencies[Math.floor(latencies.length * 0.95)];

  console.log(`seq=${targetSeq} delivered to ${firstReceived.size}/${CLIENT_COUNT} clients`);
  console.log(`Spread p95=${p95Ms.toFixed(2)}ms max=${maxMs.toFixed(2)}ms (target: <1000ms)`);

  for (const c of clients) c.ws.close();
  if (maxMs >= 1000) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("Load test failed:", err.message);
  process.exit(1);
});
