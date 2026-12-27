import React from "react";
import KrikbuzzLive from "./components/KrikbuzzLive";

export const isGuestEmail = (email?: string | null) =>
  Boolean(
    email &&
    email.trim().toLowerCase().startsWith("guest-") &&
    email.trim().toLowerCase().endsWith("@cricscore.local"),
  );

/** Generates credentials for an auto-confirmed Cognito guest shadow account. */
export const buildGuestCredentials = (now: number = Date.now()) => {
  const cryptoApi = globalThis.crypto;
  let rand: string;

  if (typeof cryptoApi?.randomUUID === "function") {
    rand = cryptoApi.randomUUID();
  } else if (typeof cryptoApi?.getRandomValues === "function") {
    const randomBytes = cryptoApi.getRandomValues(new Uint8Array(24));
    rand = Array.from(randomBytes, (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join("");
  } else {
    throw new Error("Secure randomness is unavailable for guest credentials.");
  }

  return {
    email: `guest-${now}@cricscore.local`,
    password: `Gs!${rand}Aa1`,
  };
};

export const decodeJwtPayload = (token: string | null | undefined) => {
  if (!token) return null;

  try {
    const parts = token.split(".");
    if (parts.length < 2) return null;
    const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = payload.padEnd(
      payload.length + ((4 - (payload.length % 4)) % 4),
      "=",
    );
    const decoded = atob(padded);
    return JSON.parse(
      decodeURIComponent(
        Array.from(decoded)
          .map((char) => `%${char.charCodeAt(0).toString(16).padStart(2, "0")}`)
          .join(""),
      ),
    );
  } catch {
    return null;
  }
};

export const getStoredAuthFromLocalStorage = () => {
  if (typeof window === "undefined") return { token: null, email: null };

  const keys = Object.keys(window.localStorage);
  const lastAuthUserKey = keys.find((key) => key.endsWith(".LastAuthUser"));

  if (lastAuthUserKey) {
    const userId = window.localStorage.getItem(lastAuthUserKey);
    if (userId) {
      const baseKey = lastAuthUserKey.replace(/\.LastAuthUser$/, "");
      const tokenKey = `${baseKey}.${userId}.idToken`;
      const token = window.localStorage.getItem(tokenKey);
      const payload = decodeJwtPayload(token);
      const email =
        payload?.email?.toString() ||
        payload?.["cognito:username"]?.toString() ||
        null;

      return { token: token || null, email: email || null };
    }
  }

  const idTokenKey = keys.find(
    (key) => key.endsWith(".idToken") || key.includes("idToken"),
  );

  if (!idTokenKey) return { token: null, email: null };

  const token = window.localStorage.getItem(idTokenKey);
  const payload = decodeJwtPayload(token);
  const email =
    payload?.email?.toString() ||
    payload?.["cognito:username"]?.toString() ||
    null;

  return { token: token || null, email: email || null };
};

export const canAccessScorer = ({
  shouldBypassAuth,
  isGuestScorer,
  userToken,
  userEmail,
}: {
  shouldBypassAuth: boolean;
  isGuestScorer: boolean;
  userToken?: string | null;
  userEmail?: string | null;
}) =>
  shouldBypassAuth ||
  isGuestScorer ||
  Boolean(userToken) ||
  Boolean(userEmail && userEmail.trim());

/**
 * Unified Krikbuzz Live application root.
 * Legacy VIEWER / SCORER / CHAT BOT outer tabs are removed so the app opens
 * straight into the Neo-Brutalist live cricket match centre with zero double headers.
 */
const App: React.FC = () => (
  <div className="h-[100dvh] max-h-[100dvh] w-full flex flex-col bg-[#eaf1ff] text-[#0b1938] overflow-hidden">
    <KrikbuzzLive />
  </div>
);

export default App;
