const { WebSocketServer, WebSocket } = require("ws");
const { serializeBall } = require("./cricket");

/**
 * WebSocket Hub mounted at `/ws?matchId=<id>&since=<seq>`.
 *
 * Replay guarantee (M3):
 * 1. Register socket in the match room immediately with `replaying = true` and a live buffer.
 * 2. Fetch all persisted balls with `seq > since` ordered `seq ASC`.
 * 3. Send every missed ball first while tracking `sentSeqs` to prevent duplicates.
 * 4. Drain buffered live frames (skipping any ball `seq` already sent).
 * 5. Flip `replaying = false` so subsequent live messages stream directly with <5ms overhead.
 */
function attachWsHub({ server, store, pubsub }) {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map(); // matchId -> Set<WebSocket>

  function addToRoom(matchId, ws) {
    if (!rooms.has(matchId)) {
      rooms.set(matchId, new Set());
    }
    rooms.get(matchId).add(ws);
  }

  function removeFromRoom(matchId, ws) {
    const room = rooms.get(matchId);
    if (!room) return;
    room.delete(ws);
    if (room.size === 0) {
      rooms.delete(matchId);
    }
  }

  function deliver(ws, payloadStr, payloadObj) {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (ws._kbReplaying) {
      ws._kbBuffer.push({ raw: payloadStr, obj: payloadObj });
      return;
    }
    if (payloadObj?.type === "ball" && ws._kbSentSeqs.has(Number(payloadObj.seq))) {
      return;
    }
    if (payloadObj?.type === "ball") {
      ws._kbSentSeqs.add(Number(payloadObj.seq));
    }
    ws.send(payloadStr);
  }

  function broadcastLocal(matchId, payloadObj) {
    const room = rooms.get(matchId);
    if (!room || room.size === 0) return;
    const raw = JSON.stringify(payloadObj);
    for (const client of room) {
      deliver(client, raw, payloadObj);
    }
  }

  // Subscribe to Redis / in-memory pubsub so ALL instances fan out identically (G1).
  pubsub.subscribe((matchId, payload) => {
    broadcastLocal(matchId, payload);
  });

  server.on("upgrade", (req, socket, head) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      if (url.pathname !== "/ws") {
        socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit("connection", ws, req, url);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on("connection", async (ws, _req, url) => {
    const matchId = (url.searchParams.get("matchId") || "demo").trim() || "demo";
    const sinceParam = url.searchParams.get("since");
    const hasSince = sinceParam !== null && sinceParam !== "";
    const sinceSeq = hasSince ? Math.max(0, Number.parseInt(sinceParam, 10) || 0) : null;

    ws._kbMatchId = matchId;
    ws._kbReplaying = hasSince;
    ws._kbBuffer = [];
    ws._kbSentSeqs = new Set();

    addToRoom(matchId, ws);

    ws.on("close", () => removeFromRoom(matchId, ws));
    ws.on("error", () => removeFromRoom(matchId, ws));

    if (hasSince) {
      try {
        const missed = await store.getBallsSince(matchId, sinceSeq);
        for (const ball of missed) {
          if (ws.readyState !== WebSocket.OPEN) break;
          const serialized = serializeBall(ball);
          if (!ws._kbSentSeqs.has(serialized.seq)) {
            ws._kbSentSeqs.add(serialized.seq);
            ws.send(JSON.stringify(serialized));
          }
        }
      } catch (err) {
        console.error(`Replay error for ${matchId} since=${sinceSeq}:`, err.message);
      } finally {
        ws._kbReplaying = false;
        const pending = ws._kbBuffer;
        ws._kbBuffer = [];
        for (const item of pending) {
          deliver(ws, item.raw, item.obj);
        }
      }
    }
  });

  function getStats() {
    let totalClients = 0;
    const byMatch = {};
    for (const [mId, set] of rooms.entries()) {
      totalClients += set.size;
      byMatch[mId] = set.size;
    }
    return { totalClients, byMatch };
  }

  return {
    wss,
    getStats,
    async close() {
      for (const room of rooms.values()) {
        for (const ws of room) {
          ws.close();
        }
      }
      rooms.clear();
      await new Promise((resolve) => wss.close(resolve));
    },
  };
}

module.exports = { attachWsHub };
