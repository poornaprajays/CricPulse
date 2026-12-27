import {
  render,
  screen,
  act,
} from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import App, {
  isGuestEmail,
  buildGuestCredentials,
  decodeJwtPayload,
} from "../App";

describe("App Component & Auth Utilities", () => {
  describe("isGuestEmail", () => {
    it("returns true for valid guest shadow account emails", () => {
      expect(isGuestEmail("guest-1729584000000@cricscore.local")).toBe(true);
      expect(isGuestEmail("GUEST-123@CRICSCORE.LOCAL")).toBe(true);
    });

    it("returns false for regular user emails or missing values", () => {
      expect(isGuestEmail("user@example.com")).toBe(false);
      expect(isGuestEmail("guest@gmail.com")).toBe(false);
      expect(isGuestEmail("")).toBe(false);
      expect(isGuestEmail(null)).toBe(false);
      expect(isGuestEmail(undefined)).toBe(false);
    });
  });

  describe("buildGuestCredentials", () => {
    it("generates credentials with expected email format and complex password", () => {
      const fixedTime = 1729584000000;
      const creds = buildGuestCredentials(fixedTime);

      expect(creds.email).toBe("guest-1729584000000@cricscore.local");
      expect(creds.password.startsWith("Gs!")).toBe(true);
      expect(creds.password.endsWith("Aa1")).toBe(true);
      expect(creds.password.length).toBeGreaterThanOrEqual(16);
    });
  });

  describe("decodeJwtPayload", () => {
    it("returns null for null, undefined, or empty token", () => {
      expect(decodeJwtPayload(null)).toBeNull();
      expect(decodeJwtPayload(undefined)).toBeNull();
      expect(decodeJwtPayload("")).toBeNull();
    });

    it("decodes valid JWT payload into a JSON object", () => {
      const payloadObj = {
        email: "test@cricscore.com",
        "cognito:groups": ["Admin"],
      };
      const base64UrlPayload = btoa(JSON.stringify(payloadObj))
        .replace(/\+/g, "-")
        .replace(/\//g, "_")
        .replace(/=+$/, "");
      const fakeJwt = `header.${base64UrlPayload}.signature`;

      const decoded = decodeJwtPayload(fakeJwt);
      expect(decoded).toEqual(payloadObj);
    });

    it("returns null for corrupted JWT string", () => {
      expect(decodeJwtPayload("not-a-valid-jwt")).toBeNull();
    });
  });

  describe("Unified Krikbuzz Live Shell", () => {
    const originalWs = globalThis.WebSocket;
    const originalFetch = globalThis.fetch;

    beforeEach(() => {
      window.localStorage.clear();
      globalThis.WebSocket = class {
        onopen: (() => void) | null = null;
        onmessage: ((e: { data: string }) => void) | null = null;
        onclose: (() => void) | null = null;
        onerror: (() => void) | null = null;
        close() {}
        constructor() {
          setTimeout(() => this.onopen?.(), 0);
        }
      } as unknown as typeof WebSocket;

      globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/matches/demo")) {
          return new Response(
            JSON.stringify({
              match: {
                id: "demo",
                title: "Mumbai Mavericks vs Bengaluru Royals",
                teamA: "Mumbai Mavericks",
                teamB: "Bengaluru Royals",
                totalOvers: 20,
                status: "LIVE",
                currentInnings: 1,
                battingTeam: "Mumbai Mavericks",
                bowlingTeam: "Bengaluru Royals",
                target: null,
                runs: 0,
                wickets: 0,
                legalBalls: 0,
                overs: "0.0",
                runRate: 0,
                lastSeq: 0,
                startedOver: 0,
                completedOvers: 0,
                nextUnlockableOver: 1,
                striker: "Rohit Sharma",
                nonStriker: "Ishan Kishan",
                bowler: "Mohammed Siraj",
              },
            }),
            { status: 200 },
          );
        }
        if (url.includes("/balls")) {
          return new Response(JSON.stringify({ balls: [] }), { status: 200 });
        }
        if (url.includes("/leaderboard")) {
          return new Response(JSON.stringify({ leaderboard: [] }), { status: 200 });
        }
        if (url.includes("/chat")) {
          return new Response(JSON.stringify({ messages: [] }), { status: 200 });
        }
        return new Response(JSON.stringify({}), { status: 200 });
      }) as typeof fetch;
    });

    afterEach(() => {
      globalThis.WebSocket = originalWs;
      globalThis.fetch = originalFetch;
      vi.restoreAllMocks();
    });

    it("opens directly into Krikbuzz Live without legacy VIEWER / SCORER / CHAT BOT tabs", async () => {
      await act(async () => {
        render(<App />);
      });

      expect(screen.getAllByText(/Krikbuzz Live/i).length).toBeGreaterThan(0);
      expect(screen.getByRole("button", { name: /Sign up/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Log in/i })).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Toggle wicket push notifications/i }),
      ).toBeInTheDocument();

      // Legacy outer tabs are gone
      expect(screen.queryByRole("button", { name: /VIEWER 🌍/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /SCORER 🎮/i })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: /CHAT BOT ✨/i })).not.toBeInTheDocument();
    });
  });
});
