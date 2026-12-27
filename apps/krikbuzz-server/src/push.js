const webPush = require("web-push");

function createPushService(config, store) {
  const enabled = Boolean(config.vapidPublicKey && config.vapidPrivateKey);
  if (enabled) {
    webPush.setVapidDetails(
      config.vapidSubject,
      config.vapidPublicKey,
      config.vapidPrivateKey,
    );
  }

  return {
    enabled,
    publicKey: config.vapidPublicKey || "",
    async notifyWicket(matchId, payload) {
      if (!enabled) return { sent: 0 };
      const subs = await store.getPushSubscriptions(matchId);
      let sent = 0;
      const body = JSON.stringify(payload);
      await Promise.all(
        subs.map(async (sub) => {
          try {
            const keys =
              typeof sub.keys_json === "string"
                ? JSON.parse(sub.keys_json)
                : sub.keys_json;
            await webPush.sendNotification(
              { endpoint: sub.endpoint, keys },
              body,
            );
            sent += 1;
          } catch (err) {
            if (err?.statusCode === 404 || err?.statusCode === 410) {
              await store.deletePushSubscription(sub.endpoint);
            }
          }
        }),
      );
      return { sent };
    },
  };
}

module.exports = { createPushService };
