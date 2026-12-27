import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import KrikbuzzLive from "../components/KrikbuzzLive";

const mockMatch = {
  id: "demo",
  title: "Mumbai Mavericks vs Bengaluru Royals · Live Demo #1",
  teamA: "Mumbai Mavericks",
  teamB: "Bengaluru Royals",
  totalOvers: 20,
  status: "LIVE",
  currentInnings: 1,
  battingTeam: "Mumbai Mavericks",
  bowlingTeam: "Bengaluru Royals",
  target: null,
  runs: 18,
  wickets: 1,
  legalBalls: 12,
  overs: "2.0",
  runRate: 9.0,
  lastSeq: 2,
  startedOver: 2,
  completedOvers: 2,
  nextUnlockableOver: 3,
  striker: "Rohit Sharma",
  nonStriker: "Ishan Kishan",
  bowler: "Mohammed Siraj",
  innings1: {
    runs: 0,
    wickets: 0,
    overs: "0.0",
    summary: {
      innings: 1,
      team: "Mumbai Mavericks",
      totalRuns: 18,
      totalWickets: 1,
      overs: "2.0",
      highlights: ["Highlight 1", "Highlight 2", "Highlight 3"],
    },
  },
};

const mockBalls = [
  {
    type: "ball",
    matchId: "demo",
    seq: 1,
    innings: 1,
    over: 1,
    ballInOver: 1,
    batter: "Rohit Sharma",
    nonStriker: "Ishan Kishan",
    bowler: "Mohammed Siraj",
    runsBatter: 6,
    runsExtra: 0,
    totalRunsOnBall: 6,
    extraType: null,
    isLegal: true,
    isWicket: false,
    wicketType: null,
    fielder: null,
    commentary: "0.1: Mohammed Siraj to Rohit Sharma, SIX!",
    totalRuns: 6,
    totalWickets: 0,
    legalBalls: 1,
    overs: "0.1",
    runRate: 36,
  },
];

describe("KrikbuzzLive component", () => {
  const originalWs = globalThis.WebSocket;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    window.localStorage.clear();
    // Minimal WS mock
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
        return new Response(JSON.stringify({ match: mockMatch }), { status: 200 });
      }
      if (url.includes("/balls")) {
        return new Response(JSON.stringify({ balls: mockBalls }), { status: 200 });
      }
      if (url.includes("/leaderboard")) {
        return new Response(
          JSON.stringify({
            leaderboard: [
              {
                rank: 1,
                userId: "u1",
                name: "Priya",
                points: 10,
                exactHits: 1,
                adjacentHits: 0,
                totalPredictions: 1,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes("/chat")) {
        return new Response(JSON.stringify({ messages: [] }), { status: 200 });
      }
      if (url.endsWith("/ask")) {
        return new Response(
          JSON.stringify({ answer: "Rohit Sharma is the top scorer with 6 runs." }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({}), { status: 200 });
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.WebSocket = originalWs;
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it("renders scoreboard, commentary, G2 innings highlights, leaderboard, and Ask the Match", async () => {
    render(<KrikbuzzLive apiUrlOverride="http://localhost:4000" wsUrlOverride="ws://localhost:4000" />);

    await waitFor(() => {
      expect(screen.getByText("18/1")).toBeInTheDocument();
    });
    expect(screen.getByText("0.1: Mohammed Siraj to Rohit Sharma, SIX!")).toBeInTheDocument();
    expect(screen.getByText("Highlight 1")).toBeInTheDocument();
    expect(screen.getByText("Highlight 3")).toBeInTheDocument();

    const tabsNav = within(
      screen.getByRole("navigation", { name: "Match centre sections" }),
    );
    fireEvent.click(tabsNav.getByRole("button", { name: "Leaderboard" }));
    expect(await screen.findByText("Priya")).toBeInTheDocument();
    expect(screen.getByText("10 pts")).toBeInTheDocument();

    fireEvent.click(tabsNav.getByRole("button", { name: "Ask Match" }));
    fireEvent.click(screen.getByRole("button", { name: "Who is the top scorer?" }));
    expect(
      await screen.findByText("Rohit Sharma is the top scorer with 6 runs."),
    ).toBeInTheDocument();
  });

  it("falls back to cached offline scorecard snapshot when network fails", async () => {
    window.localStorage.setItem(
      "kb_offline_snapshot_demo",
      JSON.stringify({ match: mockMatch, balls: mockBalls }),
    );
    globalThis.fetch = vi.fn().mockRejectedValue(new Error("Network down")) as typeof fetch;

    render(<KrikbuzzLive apiUrlOverride="http://localhost:4000" wsUrlOverride="ws://localhost:4000" />);

    await waitFor(() => {
      expect(screen.getByText(/Offline mode/i)).toBeInTheDocument();
    });
    expect(screen.getByText("18/1")).toBeInTheDocument();
  });

  it("refuses insecure ws:// connections on HTTPS pages without crashing", async () => {
    const wsSpy = vi.fn();
    globalThis.WebSocket = wsSpy as unknown as typeof WebSocket;

    const origLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...origLocation, protocol: "https:", hostname: "kricbuzzlive.netlify.app" },
    });
    try {
      render(<KrikbuzzLive />);
      await waitFor(() => {
        expect(screen.getByText(/VITE_KRIKBUZZ_API_URL/i)).toBeInTheDocument();
      });
      expect(wsSpy).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: origLocation,
      });
    }
  });
});
