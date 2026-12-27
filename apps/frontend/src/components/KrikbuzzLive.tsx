import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  Award,
  BarChart3,
  Bell,
  BellOff,
  Bot,
  CheckCircle2,
  Code2,
  Filter,
  Flame,
  Gauge,
  Globe,
  LogIn,
  LogOut,
  MessageSquare,
  Mic,
  MicOff,
  PlayCircle,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Server,
  ShieldCheck,
  Sparkles,
  Star,
  Target,
  TrendingUp,
  Trophy,
  UserPlus,
  Users,
  WifiOff,
  X,
  XCircle,
  Zap,
} from "lucide-react";
import { getEnv } from "../utils/runtimeConfig";
import {
  safeLocalStorageGet,
  safeLocalStorageSet,
  safeLocalStorageRemove,
} from "../utils/storageSafety";

export interface KrikbuzzUser {
  id: string;
  email: string;
  name: string;
  role: "fan" | "admin";
}

export interface KrikbuzzInningsSummary {
  innings: number;
  team: string;
  totalRuns: number;
  totalWickets: number;
  overs: string;
  highlights: string[];
  generatedAt?: string;
}

export interface KrikbuzzMatch {
  id: string;
  title: string;
  teamA: string;
  teamB: string;
  totalOvers: number;
  status: "LIVE" | "COMPLETED";
  currentInnings: number;
  battingTeam: string;
  bowlingTeam: string;
  target: number | null;
  runs: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  lastSeq: number;
  startedOver: number;
  completedOvers: number;
  nextUnlockableOver: number;
  striker: string | null;
  nonStriker: string | null;
  bowler: string | null;
  innings1?: {
    runs: number;
    wickets: number;
    overs: string;
    summary?: KrikbuzzInningsSummary | null;
  };
  innings2?: {
    summary?: KrikbuzzInningsSummary | null;
  };
}

export interface KrikbuzzBall {
  type: "ball";
  matchId: string;
  seq: number;
  innings: number;
  over: number;
  ballInOver: number;
  batter: string;
  nonStriker: string;
  bowler: string;
  runsBatter: number;
  runsExtra: number;
  totalRunsOnBall: number;
  extraType: string | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  fielder: string | null;
  commentary: string | null;
  totalRuns: number;
  totalWickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  createdAt?: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  name: string;
  points: number;
  exactHits: number;
  adjacentHits: number;
  totalPredictions: number;
}

export interface FanChatMessage {
  id: string;
  userId: string;
  userName: string;
  text: string;
  createdAt: string;
}

interface UserPrediction {
  id: string;
  innings: number;
  over: number;
  bucket: "0-5" | "6-10" | "11+";
  scored: boolean;
  points: number;
  actualRuns: number | null;
}

const TOKEN_KEY = "kb_auth_token";
const USER_KEY = "kb_auth_user";
const SNAPSHOT_KEY = "kb_offline_snapshot_demo";

type PanelTab = "feed" | "predict" | "board" | "chat" | "ask";
type FeedFilter = "all" | "boundaries" | "wickets" | "extras";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

function getDefaultEndpoints(): { apiBase: string; wsBase: string; isHttpsOrigin: boolean } {
  const isHttpsOrigin =
    typeof window !== "undefined" && window.location.protocol === "https:";
  const hostname =
    typeof window !== "undefined" && window.location.hostname
      ? window.location.hostname
      : "localhost";
  const isLocalHost =
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "[::1]" ||
    hostname === "::1";

  const configuredApi = getEnv("VITE_KRIKBUZZ_API_URL").trim();
  const configuredWs = getEnv("VITE_KRIKBUZZ_WS_URL").trim();

  if (configuredApi) {
    let cleanApi = configuredApi.replace(/\/$/, "");
    if (isHttpsOrigin && /^http:\/\//i.test(cleanApi)) {
      cleanApi = cleanApi.replace(/^http:\/\//i, "https://");
    }
    let derivedWs = configuredWs || cleanApi.replace(/^http/i, "ws");
    derivedWs = derivedWs.replace(/\/$/, "");
    if (isHttpsOrigin && /^ws:\/\//i.test(derivedWs)) {
      derivedWs = derivedWs.replace(/^ws:\/\//i, "wss://");
    }
    return { apiBase: cleanApi, wsBase: derivedWs, isHttpsOrigin };
  }

  // On local HTTP dev, automatically connect to the local backend on port 4000.
  if (!isHttpsOrigin && isLocalHost) {
    const apiBase = `http://${hostname}:4000`;
    const wsBase = configuredWs || `ws://${hostname}:4000`;
    return { apiBase, wsBase, isHttpsOrigin };
  }

  // On deployed HTTPS static hosts (e.g. Netlify) without VITE_KRIKBUZZ_API_URL,
  // never fall back to insecure http://host:4000 or ws://host:4000 (which throws SecurityError).
  return { apiBase: "", wsBase: "", isHttpsOrigin };
}

function getTeamCode(name: string): string {
  const words = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length >= 2) {
    return `${words[0][0]}${words[1][0]}`.toUpperCase();
  }
  return String(name || "TM").slice(0, 2).toUpperCase();
}

function getTeamCrestColors(name: string): { bg: string; fg: string } {
  const lower = String(name || "").toLowerCase();
  if (lower.includes("mumbai")) return { bg: "#2563eb", fg: "#ffffff" };
  if (lower.includes("bengaluru")) return { bg: "#f43f5e", fg: "#ffffff" };
  return { bg: "#c7d9ff", fg: "#0b1938" };
}

function getUserInitials(name: string): string {
  const parts = String(name || "F").trim().split(/\s+/);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return parts[0].slice(0, 2).toUpperCase();
}

function getBallBadge(ball: KrikbuzzBall): {
  label: string;
  style: React.CSSProperties;
} {
  if (ball.isWicket) {
    return {
      label: "W",
      style: { backgroundColor: "#f43f5e", color: "#ffffff" },
    };
  }
  if (ball.extraType === "WIDE") {
    return {
      label: "WD",
      style: { backgroundColor: "#f59e0b", color: "#0b1938" },
    };
  }
  if (ball.extraType === "NO_BALL") {
    return {
      label: "NB",
      style: { backgroundColor: "#f59e0b", color: "#0b1938" },
    };
  }
  if (ball.runsBatter === 6) {
    return {
      label: "6",
      style: { backgroundColor: "#2563eb", color: "#ffffff" },
    };
  }
  if (ball.runsBatter === 4) {
    return {
      label: "4",
      style: { backgroundColor: "#c7d9ff", color: "#0b1938" },
    };
  }
  if (ball.totalRunsOnBall === 0) {
    return {
      label: "0",
      style: { backgroundColor: "#f1f5f9", color: "#0b1938" },
    };
  }
  return {
    label: String(ball.totalRunsOnBall),
    style: { backgroundColor: "#ffffff", color: "#0b1938" },
  };
}

/** Custom geometric cricket bat + ball vector icon (zero emoji). */
const CricketBallMark: React.FC<{ size?: number; color?: string }> = ({
  size = 20,
  color = "#93c5fd",
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
  >
    <circle cx="12" cy="12" r="9.5" stroke={color} strokeWidth="2.2" />
    <path
      d="M5 8.5C9.5 11.8 14.5 11.8 19 8.5"
      stroke={color}
      strokeWidth="1.8"
      strokeDasharray="2 1.8"
      strokeLinecap="round"
    />
    <path
      d="M5 15.5C9.5 12.2 14.5 12.2 19 15.5"
      stroke={color}
      strokeWidth="1.8"
      strokeDasharray="2 1.8"
      strokeLinecap="round"
    />
  </svg>
);

const MARQUEE_ITEMS = [
  "T20 LIVE CENTRE",
  "SUB-SECOND FAN-OUT",
  "SEQUENCE REPLAY",
  "OVER PREDICTIONS",
  "IPL-STYLE BROADCAST",
  "MODERATED FAN CHAT",
  "GROUNDED MATCH AI",
  "REDIS PUB/SUB",
  "OFFLINE PWA",
];

const FEATURE_CARDS = [
  {
    Icon: Zap,
    title: "Sub-Second Fan-Out",
    body: "Per-match WebSocket rooms deliver every ball to 50+ fans in ~4ms with zero DB scans on broadcast.",
  },
  {
    Icon: RefreshCw,
    title: "Zero Missed Balls",
    body: "Drop your signal mid-over? Reconnect with your last seq and replay every missed delivery in exact order.",
  },
  {
    Icon: Target,
    title: "Pre-Over Predictions",
    body: "Call 0-5, 6-10, or 11+ before the over starts. Locked on ball one and scored live when the over finishes.",
  },
  {
    Icon: ShieldCheck,
    title: "Moderated Fan Chat",
    body: "Real-time stadium chatter with a 5 messages / 10s rate cap and instant HTTP 422 abuse blocking.",
  },
  {
    Icon: Bot,
    title: "Grounded Match AI",
    body: "Answers strictly from stored deliveries. Unanswerable trivia is refused—never invented stats.",
  },
  {
    Icon: Trophy,
    title: "Broadcast Recaps",
    body: "Async 1-line ball commentary plus 3 grounded highlights the moment an innings wraps up.",
  },
];

const TESTIMONIALS = [
  {
    quote:
      "Even on spotty train wifi, it catches me up ball-by-ball in exact order without refreshing.",
    name: "Aarav M.",
    role: "Commuter Fan",
  },
  {
    quote:
      "The pre-over bucket predictions turn every quiet middle over into a nail-biter with friends.",
    name: "Diya K.",
    role: "T20 League Regular",
  },
  {
    quote:
      "Ask Match gave me the exact top scorer and refused to guess the weather. Pure verified stats.",
    name: "Rohan S.",
    role: "Cricket Analyst",
  },
];

export interface KrikbuzzLiveProps {
  apiUrlOverride?: string;
  wsUrlOverride?: string;
  matchId?: string;
}

export const KrikbuzzLive: React.FC<KrikbuzzLiveProps> = ({
  apiUrlOverride,
  wsUrlOverride,
  matchId = "demo",
}) => {
  const defaults = getDefaultEndpoints();
  const apiBase = (apiUrlOverride || defaults.apiBase).replace(/\/$/, "");
  const wsBase = (wsUrlOverride || defaults.wsBase).replace(/\/$/, "");

  const [tab, setTab] = useState<PanelTab>("feed");
  const [feedFilter, setFeedFilter] = useState<FeedFilter>("all");
  const [match, setMatch] = useState<KrikbuzzMatch | null>(null);
  const [balls, setBalls] = useState<KrikbuzzBall[]>([]);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [chatMessages, setChatMessages] = useState<FanChatMessage[]>([]);
  const [myPredictions, setMyPredictions] = useState<UserPrediction[]>([]);
  const [summaries, setSummaries] = useState<KrikbuzzInningsSummary[]>([]);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== "undefined" ? !navigator.onLine : false,
  );
  const [wsConnected, setWsConnected] = useState(false);
  const [lastSeq, setLastSeq] = useState(0);
  const lastSeqRef = useRef(0);
  const workbenchRef = useRef<HTMLDivElement | null>(null);

  // Auth state
  const [token, setToken] = useState<string | null>(() =>
    safeLocalStorageGet(TOKEN_KEY),
  );
  const [user, setUser] = useState<KrikbuzzUser | null>(() => {
    const raw = safeLocalStorageGet(USER_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as KrikbuzzUser;
    } catch {
      return null;
    }
  });
  const [authMode, setAuthMode] = useState<"login" | "signup" | null>(null);
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authName, setAuthName] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  // Predictions state
  const [predFeedback, setPredFeedback] = useState<string | null>(null);
  const [predError, setPredError] = useState<string | null>(null);
  const [predBusy, setPredBusy] = useState(false);

  // Chat state
  const [chatInput, setChatInput] = useState("");
  const [chatError, setChatError] = useState<string | null>(null);
  const [chatBusy, setChatBusy] = useState(false);

  // Ask the Match + Voice (Bonus) state
  const [askInput, setAskInput] = useState("");
  const [askAnswer, setAskAnswer] = useState<string | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const [askBusy, setAskBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const speechSupported = Boolean(getSpeechRecognitionCtor());

  // Wicket alerts (Bonus)
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [alertBanner, setAlertBanner] = useState<string | null>(null);
  const alertsEnabledRef = useRef(false);
  const fetchMyPredictionsRef = useRef<() => void>(() => {});

  useEffect(() => {
    alertsEnabledRef.current = alertsEnabled;
  }, [alertsEnabled]);

  const jumpToTab = (nextTab: PanelTab) => {
    setTab(nextTab);
    workbenchRef.current?.scrollIntoView?.({
      behavior: "smooth",
      block: "start",
    });
  };

  useEffect(() => {
    if (!match) return;
    safeLocalStorageSet(
      SNAPSHOT_KEY,
      JSON.stringify({
        match,
        balls: balls.slice(-30),
        savedAt: new Date().toISOString(),
      }),
    );
  }, [match, balls]);

  useEffect(() => {
    const onOnline = () => setIsOffline(false);
    const onOffline = () => setIsOffline(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const mergeBall = useCallback((incoming: KrikbuzzBall) => {
    setBalls((prev) => {
      if (prev.some((b) => b.seq === incoming.seq)) return prev;
      return [...prev, incoming].sort((a, b) => a.seq - b.seq).slice(-80);
    });
    if (incoming.seq > lastSeqRef.current) {
      lastSeqRef.current = incoming.seq;
      setLastSeq(incoming.seq);
    }
    setMatch((prev) => {
      if (!prev) return prev;
      const legalBalls = incoming.legalBalls;
      const nextUnlockableOver = Math.floor(legalBalls / 6) + 1;
      const startedOver =
        legalBalls === 0 ? 0 : Math.floor((legalBalls - 1) / 6) + 1;
      return {
        ...prev,
        runs: incoming.totalRuns,
        wickets: incoming.totalWickets,
        legalBalls,
        overs: incoming.overs,
        runRate: incoming.runRate,
        lastSeq: Math.max(prev.lastSeq, incoming.seq),
        currentInnings: incoming.innings,
        startedOver,
        completedOvers: Math.floor(legalBalls / 6),
        nextUnlockableOver,
        striker: incoming.batter,
        nonStriker: incoming.nonStriker,
        bowler: incoming.bowler,
      };
    });
  }, []);

  const fetchInitialData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    if (!apiBase) {
      setLoading(false);
      setLoadError(
        "Backend API URL is not configured for this deployment. Set VITE_KRIKBUZZ_API_URL to your HTTPS backend (e.g. https://krikbuzz-server.onrender.com) in Netlify Environment Variables and redeploy.",
      );
      return;
    }
    try {
      const [mRes, bRes, lRes, cRes] = await Promise.all([
        fetch(`${apiBase}/api/matches/${encodeURIComponent(matchId)}`),
        fetch(
          `${apiBase}/api/matches/${encodeURIComponent(matchId)}/balls?since=0`,
        ),
        fetch(
          `${apiBase}/api/matches/${encodeURIComponent(matchId)}/leaderboard`,
        ),
        fetch(
          `${apiBase}/api/matches/${encodeURIComponent(matchId)}/chat?limit=40`,
        ),
      ]);
      if (!mRes.ok) {
        throw new Error(`Match load failed (${mRes.status})`);
      }
      const mJson = await mRes.json();
      const loadedMatch: KrikbuzzMatch = mJson.match;
      setMatch(loadedMatch);

      const loadedSummaries: KrikbuzzInningsSummary[] = [];
      if (loadedMatch.innings1?.summary) {
        loadedSummaries.push(loadedMatch.innings1.summary);
      }
      if (loadedMatch.innings2?.summary) {
        loadedSummaries.push(loadedMatch.innings2.summary);
      }
      setSummaries(loadedSummaries);

      if (bRes.ok) {
        const bJson = await bRes.json();
        const ballList: KrikbuzzBall[] = Array.isArray(bJson.balls)
          ? bJson.balls
          : [];
        setBalls(ballList.slice(-80));
        const maxSeq = ballList.reduce((acc, b) => Math.max(acc, b.seq), 0);
        lastSeqRef.current = maxSeq;
        setLastSeq(maxSeq);
      }
      if (lRes.ok) {
        const lJson = await lRes.json();
        setLeaderboard(
          Array.isArray(lJson.leaderboard) ? lJson.leaderboard : [],
        );
      }
      if (cRes.ok) {
        const cJson = await cRes.json();
        setChatMessages(Array.isArray(cJson.messages) ? cJson.messages : []);
      }
      setIsOffline(false);
    } catch (err) {
      const cached = safeLocalStorageGet(SNAPSHOT_KEY);
      if (cached) {
        try {
          const parsed = JSON.parse(cached) as {
            match: KrikbuzzMatch;
            balls: KrikbuzzBall[];
          };
          setMatch(parsed.match);
          setBalls(parsed.balls || []);
          setIsOffline(true);
          setLoadError(null);
          return;
        } catch {
          // fall through to error state
        }
      }
      setLoadError(
        err instanceof Error
          ? err.message
          : "Unable to connect to Krikbuzz Live server.",
      );
    } finally {
      setLoading(false);
    }
  }, [apiBase, matchId]);

  useEffect(() => {
    fetchInitialData();
  }, [fetchInitialData]);

  const fetchMyPredictions = useCallback(async () => {
    if (!token || !apiBase) {
      setMyPredictions([]);
      return;
    }
    try {
      const res = await fetch(
        `${apiBase}/api/matches/${encodeURIComponent(matchId)}/predictions/me`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      if (res.ok) {
        const json = await res.json();
        setMyPredictions(
          Array.isArray(json.predictions) ? json.predictions : [],
        );
      }
    } catch {
      // keep existing predictions
    }
  }, [apiBase, matchId, token]);

  useEffect(() => {
    fetchMyPredictionsRef.current = fetchMyPredictions;
    fetchMyPredictions();
  }, [fetchMyPredictions]);

  useEffect(() => {
    if (typeof WebSocket === "undefined" || !wsBase) return;
    const isHttpsPage =
      typeof window !== "undefined" && window.location.protocol === "https:";
    // Never attempt an insecure ws:// connection from an HTTPS page (throws SecurityError).
    if (isHttpsPage && /^ws:\/\//i.test(wsBase)) return;

    let active = true;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      if (!active) return;
      const since = lastSeqRef.current;
      const url = `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
      try {
        socket = new WebSocket(url);
      } catch {
        setWsConnected(false);
        return;
      }

      socket.onopen = () => {
        if (!active) return;
        setWsConnected(true);
        setIsOffline(false);
      };

      socket.onmessage = (event) => {
        if (!active) return;
        try {
          const msg = JSON.parse(String(event.data));
          if (msg.type === "ball") {
            mergeBall(msg as KrikbuzzBall);
          } else if (msg.type === "commentary") {
            setBalls((prev) =>
              prev.map((b) =>
                b.seq === msg.seq ? { ...b, commentary: msg.commentary } : b,
              ),
            );
          } else if (msg.type === "chat") {
            setChatMessages((prev) => {
              if (prev.some((m) => m.id === msg.id)) return prev;
              return [...prev, msg as FanChatMessage].slice(-80);
            });
          } else if (
            msg.type === "leaderboard" &&
            Array.isArray(msg.leaderboard)
          ) {
            setLeaderboard(msg.leaderboard);
            fetchMyPredictionsRef.current();
          } else if (
            msg.type === "innings_summary" &&
            Array.isArray(msg.highlights)
          ) {
            setSummaries((prev) => {
              const filtered = prev.filter((s) => s.innings !== msg.innings);
              return [...filtered, msg as KrikbuzzInningsSummary].sort(
                (a, b) => a.innings - b.innings,
              );
            });
          } else if (msg.type === "wicket_alert") {
            const text = `${msg.title || "WICKET!"} · ${msg.body || ""}`;
            setAlertBanner(text);
            setTimeout(() => setAlertBanner(null), 6000);
            if (
              alertsEnabledRef.current &&
              typeof Notification !== "undefined" &&
              Notification.permission === "granted"
            ) {
              try {
                new Notification(msg.title || "WICKET!", {
                  body: msg.body || "A wicket fell!",
                  icon: "/icon-192.svg",
                });
              } catch {
                // Browser notification blocked
              }
            }
          }
        } catch {
          // Ignore malformed WS payloads
        }
      };

      socket.onclose = () => {
        if (!active) return;
        setWsConnected(false);
        retryTimer = setTimeout(connect, 2000);
      };

      socket.onerror = () => {
        socket?.close();
      };
    };

    connect();
    return () => {
      active = false;
      if (retryTimer) clearTimeout(retryTimer);
      socket?.close();
    };
  }, [wsBase, matchId, mergeBall]);

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!authMode) return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const endpoint =
        authMode === "signup" ? "/api/auth/signup" : "/api/auth/login";
      const payload =
        authMode === "signup"
          ? { email: authEmail, password: authPassword, name: authName }
          : { email: authEmail, password: authPassword };
      const res = await fetch(`${apiBase}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        setAuthError(json.error || "Authentication failed.");
        return;
      }
      setToken(json.token);
      setUser(json.user);
      safeLocalStorageSet(TOKEN_KEY, json.token);
      safeLocalStorageSet(USER_KEY, JSON.stringify(json.user));
      setAuthMode(null);
      setAuthPassword("");
    } catch {
      setAuthError("Network error while authenticating.");
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = () => {
    setToken(null);
    setUser(null);
    setMyPredictions([]);
    safeLocalStorageRemove(TOKEN_KEY);
    safeLocalStorageRemove(USER_KEY);
  };

  const handleSimulateBall = async () => {
    if (!token || user?.role !== "admin") return;
    try {
      const res = await fetch(
        `${apiBase}/api/matches/${encodeURIComponent(matchId)}/simulate`,
        {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        setPredError(json.error || "Simulate failed");
      }
    } catch {
      setPredError("Unable to reach simulate endpoint.");
    }
  };

  const handlePredict = async (bucket: "0-5" | "6-10" | "11+") => {
    if (!match) return;
    if (!token) {
      setAuthMode("login");
      return;
    }
    const targetOver = match.nextUnlockableOver;
    const targetInnings = match.currentInnings;
    setPredBusy(true);
    setPredError(null);
    setPredFeedback(null);
    try {
      const res = await fetch(
        `${apiBase}/api/matches/${encodeURIComponent(matchId)}/predictions`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            innings: targetInnings,
            over: targetOver,
            bucket,
          }),
        },
      );
      const json = await res.json();
      if (!res.ok) {
        setPredError(json.error || "Prediction rejected.");
        return;
      }
      setPredFeedback(`Locked in ${bucket} runs for Over ${targetOver}`);
      fetchMyPredictions();
    } catch {
      setPredError("Network error submitting prediction.");
    } finally {
      setPredBusy(false);
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) {
      setAuthMode("login");
      return;
    }
    const text = chatInput.trim();
    if (!text) return;
    setChatBusy(true);
    setChatError(null);
    try {
      const res = await fetch(
        `${apiBase}/api/matches/${encodeURIComponent(matchId)}/chat`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ text }),
        },
      );
      const json = await res.json();
      if (!res.ok) {
        setChatError(
          res.status === 422
            ? `Blocked by moderation: ${json.error || "Abusive message"}`
            : res.status === 429
              ? json.error || "Rate limit hit (5 messages per 10s)."
              : json.error || "Message failed.",
        );
        return;
      }
      setChatInput("");
      if (json.message) {
        setChatMessages((prev) => {
          if (prev.some((m) => m.id === json.message.id)) return prev;
          return [...prev, json.message].slice(-80);
        });
      }
    } catch {
      setChatError("Network error sending message.");
    } finally {
      setChatBusy(false);
    }
  };

  const submitAskQuestion = async (questionText: string) => {
    const q = questionText.trim();
    if (!q) return;
    setAskBusy(true);
    setAskError(null);
    setAskAnswer(null);
    try {
      const res = await fetch(
        `${apiBase}/api/matches/${encodeURIComponent(matchId)}/ask`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question: q }),
        },
      );
      const json = await res.json();
      if (!res.ok) {
        setAskError(json.error || "Failed to answer question.");
        return;
      }
      setAskAnswer(json.answer || "No answer returned.");
    } catch {
      setAskError("Network error asking match AI.");
    } finally {
      setAskBusy(false);
    }
  };

  const handleToggleVoice = () => {
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    if (listening && recognitionRef.current) {
      recognitionRef.current.stop();
      setListening(false);
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || "";
      if (transcript) {
        setAskInput(transcript);
        submitAskQuestion(transcript);
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const handleToggleWicketAlerts = async () => {
    if (alertsEnabled) {
      setAlertsEnabled(false);
      return;
    }
    if (typeof Notification === "undefined") {
      setAlertBanner("Browser notifications are not supported on this device.");
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm !== "granted") {
      setAlertBanner("Notification permission was denied.");
      return;
    }
    setAlertsEnabled(true);

    // Bonus: upgrade to background Web Push when VAPID keys + Service Worker are available.
    try {
      const keyRes = await fetch(`${apiBase}/api/push/public-key`);
      if (keyRes.ok && "serviceWorker" in navigator) {
        const keyJson = await keyRes.json();
        if (keyJson?.enabled && keyJson?.publicKey) {
          const reg = await navigator.serviceWorker.ready;
          if (reg?.pushManager) {
            const rawKey = atob(
              String(keyJson.publicKey).replace(/-/g, "+").replace(/_/g, "/"),
            );
            const applicationServerKey = new Uint8Array(rawKey.length);
            for (let i = 0; i < rawKey.length; i += 1) {
              applicationServerKey[i] = rawKey.charCodeAt(i);
            }
            const subscription = await reg.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey,
            });
            await fetch(
              `${apiBase}/api/matches/${encodeURIComponent(matchId)}/push-subscribe`,
              {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  userId: user?.id || null,
                  subscription: subscription.toJSON(),
                }),
              },
            );
          }
        }
      }
    } catch {
      // Foreground browser Notification alerts remain active even if Web Push is unavailable.
    }

    setAlertBanner("Wicket push alerts enabled for this match.");
    setTimeout(() => setAlertBanner(null), 3000);
  };

  // Derived broadcast analytics computed strictly from synced balls
  const matchStats = useMemo(() => {
    let fours = 0;
    let sixes = 0;
    let extras = 0;
    let dots = 0;
    for (const b of balls) {
      if (b.runsBatter === 4) fours += 1;
      if (b.runsBatter === 6) sixes += 1;
      extras += b.runsExtra || 0;
      if (b.isLegal && b.totalRunsOnBall === 0 && !b.isWicket) dots += 1;
    }
    return { fours, sixes, extras, dots };
  }, [balls]);

  const filteredBalls = useMemo(() => {
    const rev = [...balls].reverse();
    if (feedFilter === "boundaries") {
      return rev.filter((b) => b.runsBatter === 4 || b.runsBatter === 6);
    }
    if (feedFilter === "wickets") {
      return rev.filter((b) => b.isWicket);
    }
    if (feedFilter === "extras") {
      return rev.filter((b) => Boolean(b.extraType));
    }
    return rev;
  }, [balls, feedFilter]);

  const momentumBalls = balls.slice(-12);
  const stripBalls = balls.slice(-6);

  const inningsTotalLegalBalls = (match?.totalOvers || 20) * 6;
  const progressPct = match
    ? Math.min(100, Math.round((match.legalBalls / inningsTotalLegalBalls) * 100))
    : 0;
  const projectedScore =
    match && match.currentInnings === 1 && match.legalBalls >= 6
      ? Math.round(match.runRate * match.totalOvers)
      : null;
  const ballsRemaining = match
    ? Math.max(0, inningsTotalLegalBalls - match.legalBalls)
    : 0;
  const runsNeeded =
    match && match.target ? Math.max(0, match.target - match.runs) : null;
  const requiredRR =
    runsNeeded !== null && ballsRemaining > 0
      ? ((runsNeeded / ballsRemaining) * 6).toFixed(2)
      : null;

  const nextOverPrediction = match
    ? myPredictions.find(
        (p) =>
          p.innings === match.currentInnings &&
          p.over === match.nextUnlockableOver,
      )
    : undefined;

  const battingCrest = getTeamCrestColors(match?.battingTeam || "Mumbai");
  const bowlingCrest = getTeamCrestColors(match?.bowlingTeam || "Bengaluru");

  const NAV_ITEMS = [
    { id: "feed", label: "Ball Feed", Icon: Activity },
    { id: "predict", label: "Predictions", Icon: Target },
    { id: "board", label: "Leaderboard", Icon: Trophy },
    { id: "chat", label: "Fan Chat", Icon: MessageSquare },
    { id: "ask", label: "Ask Match", Icon: Bot },
  ] as const;

  return (
    <div className="nb-root nb-scrollbar flex-1 min-h-0 overflow-y-auto w-full">
      {/* Broadcast Top Navigation Bar */}
      <header className="sticky top-0 z-40 h-20 bg-[#eaf1ff] border-b-2 border-[#0b1938]">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
          {/* Left: Brand Lockup */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 bg-[#0b1938] border-2 border-[#0b1938] rounded-lg flex items-center justify-center shrink-0 nb-shadow-4">
              <CricketBallMark size={22} color="#93c5fd" />
            </div>
            <div className="min-w-0">
              <div className="nb-heading text-lg sm:text-xl font-extrabold uppercase text-[#0b1938] leading-none truncate">
                Krikbuzz Live
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 text-[11px] font-bold text-[#0b1938]">
                <Radio
                  size={12}
                  strokeWidth={2.8}
                  className={wsConnected ? "nb-live-pulse text-[#0b1938]" : "text-[#1e3a6e]"}
                  aria-hidden="true"
                />
                <span>{wsConnected ? "ON AIR" : "SYNCING"}</span>
                <span className="font-mono opacity-75">· #{lastSeq}</span>
              </div>
            </div>
          </div>

          {/* Center: Desktop Section Links */}
          <nav
            aria-label="Quick section jump"
            className="hidden lg:flex items-center gap-4 text-sm font-bold text-[#0b1938]"
          >
            {NAV_ITEMS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => jumpToTab(id)}
                className={`inline-flex items-center gap-1.5 py-1 transition-all cursor-pointer border-b-2 ${
                  tab === id
                    ? "border-[#0b1938] font-black"
                    : "border-transparent hover:border-[#0b1938]"
                }`}
              >
                <Icon size={15} strokeWidth={2.4} aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </nav>

          {/* Right: Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleWicketAlerts}
              aria-pressed={alertsEnabled}
              aria-label="Toggle wicket push notifications"
              className={`nb-btn inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-[11px] font-extrabold cursor-pointer whitespace-nowrap ${
                alertsEnabled
                  ? "bg-[#2563eb] text-white"
                  : "bg-white text-[#0b1938]"
              }`}
            >
              {alertsEnabled ? (
                <Bell size={14} strokeWidth={2.5} aria-hidden="true" />
              ) : (
                <BellOff size={14} strokeWidth={2.5} aria-hidden="true" />
              )}
              <span className="hidden sm:inline">
                {alertsEnabled ? "Alerts ON" : "Wicket Alerts"}
              </span>
            </button>

            {user?.role === "admin" && (
              <button
                type="button"
                onClick={handleSimulateBall}
                className="nb-btn inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 bg-[#c7d9ff] text-[#0b1938] text-[11px] font-extrabold uppercase cursor-pointer whitespace-nowrap"
              >
                <Plus size={14} strokeWidth={2.8} aria-hidden="true" />
                <span>Sim Ball</span>
              </button>
            )}

            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 bg-white border-2 border-[#0b1938] rounded-lg text-[11px] font-extrabold text-[#0b1938]">
                  <span className="w-5 h-5 rounded bg-[#0b1938] text-[#93c5fd] inline-flex items-center justify-center text-[10px]">
                    {getUserInitials(user.name)}
                  </span>
                  <span>
                    {user.name} ({user.role})
                  </span>
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="nb-btn inline-flex items-center gap-1 px-3 py-1.5 bg-[#0b1938] text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                >
                  <LogOut size={13} strokeWidth={2.5} aria-hidden="true" />
                  <span>Log out</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setAuthMode("login");
                  }}
                  className="hidden sm:inline-flex items-center gap-1.5 nb-btn px-3 py-1.5 bg-white text-[#0b1938] text-xs font-bold cursor-pointer"
                >
                  <LogIn size={14} strokeWidth={2.4} aria-hidden="true" />
                  <span>Log in</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setAuthMode("signup");
                  }}
                  className="nb-btn inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 bg-[#0b1938] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <UserPlus size={14} strokeWidth={2.4} aria-hidden="true" />
                  <span>Sign up</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Alerts / Offline Banners */}
      {(isOffline || alertBanner) && (
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-4 space-y-2">
          {isOffline && (
            <div
              role="status"
              className="nb-card bg-white text-[#0b1938] rounded-xl px-4 py-2.5 text-xs font-bold flex items-center gap-2.5"
            >
              <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#eaf1ff] border-2 border-[#0b1938] rounded-lg text-[10px] uppercase font-black">
                <WifiOff size={12} strokeWidth={2.5} aria-hidden="true" />
                Offline
              </span>
              <span>
                Offline mode — showing last cached scorecard snapshot.
              </span>
            </div>
          )}
          {alertBanner && (
            <div
              role="alert"
              className="nb-card bg-[#0b1938] text-[#93c5fd] rounded-xl px-4 py-2.5 text-xs font-extrabold flex items-center gap-2"
            >
              <Flame size={15} strokeWidth={2.6} aria-hidden="true" />
              <span>{alertBanner}</span>
            </div>
          )}
        </div>
      )}

      {/* Hero Section: IPL Live Broadcast Card */}
      <section className="nb-dots border-b-2 border-[#0b1938] py-7 sm:py-10 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-7 items-center">
          {/* Left Column */}
          <div className="lg:col-span-5 space-y-4">
            <span className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-white border-2 border-[#0b1938] rounded-full text-[11px] font-extrabold uppercase text-[#0b1938] nb-shadow-4">
              <Flame size={13} strokeWidth={2.6} aria-hidden="true" />
              <span>T20 Live Broadcast · Match Centre</span>
            </span>

            <h1 className="nb-heading text-5xl sm:text-6xl font-extrabold text-[#0b1938] leading-[0.94] uppercase">
              Every Ball.
              <br />
              <span className="nb-stroke-text">Stadium</span> Live.
            </h1>

            <p className="text-sm sm:text-base font-medium text-[#0b1938] max-w-md leading-relaxed">
              Sub-second WebSocket scoreboard, gap-free reconnect replay,
              pre-over run predictions, moderated fan chat, and grounded match
              AI—built for T20 match-day traffic.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => jumpToTab("feed")}
                className="nb-btn-lg inline-flex items-center gap-2 bg-[#0b1938] text-white px-6 py-3.5 text-sm font-bold cursor-pointer"
              >
                <span>Open Ball Feed</span>
                <ArrowRight size={16} strokeWidth={2.6} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => jumpToTab("predict")}
                className="nb-btn inline-flex items-center gap-2 bg-white text-[#0b1938] px-5 py-3.5 text-sm font-bold cursor-pointer"
              >
                <Target size={16} strokeWidth={2.4} aria-hidden="true" />
                <span>Predict Over</span>
              </button>
            </div>
          </div>

          {/* Right Column: Browser Mockup IPL Scoreboard Dashboard */}
          <div className="lg:col-span-7">
            <div className="bg-white border-2 border-[#0b1938] rounded-2xl nb-shadow-12 overflow-hidden">
              {/* Broadcast Chrome Bar */}
              <div className="bg-[#0b1938] px-4 py-2.5 flex items-center justify-between gap-2 border-b-2 border-[#0b1938]">
                <div className="flex items-center gap-1.5" aria-hidden="true">
                  <span
                    className="w-3 h-3 rounded-full inline-block"
                    style={{ backgroundColor: "#ff5f57" }}
                  />
                  <span
                    className="w-3 h-3 rounded-full inline-block"
                    style={{ backgroundColor: "#febc2e" }}
                  />
                  <span
                    className="w-3 h-3 rounded-full inline-block"
                    style={{ backgroundColor: "#28c840" }}
                  />
                </div>
                <span className="text-[11px] font-mono text-[#c7d9ff] truncate">
                  T20 LIVE · MATCH #{matchId.toUpperCase()} · SEQ {lastSeq}
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-[#f43f5e] text-white text-[10px] font-extrabold rounded border border-[#0b1938] uppercase shrink-0">
                  <Radio
                    size={10}
                    strokeWidth={3}
                    className={wsConnected ? "nb-live-pulse" : ""}
                    aria-hidden="true"
                  />
                  <span>{wsConnected ? "LIVE" : "SYNC"}</span>
                </span>
              </div>

              {/* Scoreboard Body */}
              <div className="p-4 sm:p-5 space-y-3.5">
                {loading && (
                  <div
                    role="status"
                    className="bg-[#f1f5f9] border-2 border-[#0b1938] rounded-xl p-10 flex flex-col items-center gap-2 text-sm font-bold text-[#0b1938] animate-pulse"
                  >
                    <RefreshCw size={22} className="animate-spin" aria-hidden="true" />
                    <span>Connecting to live broadcast...</span>
                  </div>
                )}

                {!loading && loadError && (
                  <div
                    role="alert"
                    className="bg-[#f1f5f9] border-2 border-[#0b1938] rounded-xl p-5 text-center space-y-3"
                  >
                    <div className="inline-flex items-center justify-center w-10 h-10 bg-[#eaf1ff] border-2 border-[#0b1938] rounded-xl">
                      <AlertTriangle size={20} aria-hidden="true" />
                    </div>
                    <p className="text-sm font-extrabold text-[#0b1938]">
                      {loadError}
                    </p>
                    <p className="text-xs font-medium text-[#1e3a6e]">
                      Start backend:{" "}
                      <code className="bg-white border border-[#0b1938] px-1.5 py-0.5 rounded">
                        npm --prefix apps/krikbuzz-server start
                      </code>
                    </p>
                    <button
                      type="button"
                      onClick={fetchInitialData}
                      className="nb-btn inline-flex items-center gap-1.5 px-4 py-2 bg-[#0b1938] text-white text-xs font-bold cursor-pointer"
                    >
                      <RefreshCw size={13} aria-hidden="true" />
                      <span>Retry Connection</span>
                    </button>
                  </div>
                )}

                {!loading && match && (
                  <section
                    aria-label="Live scoreboard"
                    aria-live="polite"
                    className="space-y-3"
                  >
                    {/* Main Score Ribbon (IPL Broadcast Style) */}
                    <div className="bg-[#0b1938] text-white border-2 border-[#0b1938] rounded-xl p-4 space-y-3">
                      <div className="flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div
                            style={{
                              backgroundColor: battingCrest.bg,
                              color: battingCrest.fg,
                            }}
                            className="w-12 h-12 rounded-xl border-2 border-[#60a5fa] flex items-center justify-center nb-heading text-lg font-extrabold shrink-0"
                          >
                            {getTeamCode(match.battingTeam)}
                          </div>
                          <div className="min-w-0">
                            <div className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-[#f43f5e] text-white text-[10px] font-extrabold rounded uppercase mb-1">
                              <span>
                                {match.status} · INN {match.currentInnings}
                              </span>
                            </div>
                            <h2 className="nb-heading text-xl sm:text-2xl font-extrabold uppercase leading-tight truncate">
                              {match.battingTeam}
                            </h2>
                            <div className="flex items-center gap-1.5 text-xs text-[#c7d9ff] font-medium mt-0.5">
                              <span>vs</span>
                              <span
                                style={{
                                  backgroundColor: bowlingCrest.bg,
                                  color: bowlingCrest.fg,
                                }}
                                className="px-1.5 py-0.2 rounded text-[10px] font-extrabold border border-[#0b1938]"
                              >
                                {getTeamCode(match.bowlingTeam)}
                              </span>
                              <span className="truncate">{match.bowlingTeam}</span>
                            </div>
                          </div>
                        </div>

                        <div className="text-right tabular-nums shrink-0">
                          <div className="nb-heading text-4xl sm:text-5xl font-extrabold text-[#93c5fd] leading-none">
                            {match.runs}/{match.wickets}
                          </div>
                          <div className="text-xs font-bold text-white mt-1.5">
                            {match.overs} / {match.totalOvers} ov · RR{" "}
                            {match.runRate.toFixed(2)}
                          </div>
                          {match.target && (
                            <div className="text-[11px] font-extrabold text-[#c7d9ff] mt-0.5">
                              Target {match.target}
                              {requiredRR ? ` · RRR ${requiredRR}` : ""}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Innings Progress Bar (No gradient, crisp 2px frame) */}
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-bold uppercase text-[#c7d9ff]">
                          <span>
                            {match.legalBalls}/{inningsTotalLegalBalls} legal balls
                          </span>
                          <span>
                            {runsNeeded !== null
                              ? `Need ${runsNeeded} off ${ballsRemaining} balls`
                              : projectedScore !== null
                                ? `Projected ${projectedScore}`
                                : "Innings under way"}
                          </span>
                        </div>
                        <div className="w-full h-2.5 bg-[#1e3a6e] border border-[#c7d9ff] rounded overflow-hidden">
                          <div
                            className="h-full bg-[#2563eb] transition-all duration-300"
                            style={{ width: `${progressPct}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Sage Crease Matchup Grid */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-[#c7d9ff] border-2 border-[#0b1938] rounded-xl p-3">
                        <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase text-[#0b1938]">
                          <TrendingUp size={12} strokeWidth={2.6} aria-hidden="true" />
                          <span>At the Crease</span>
                        </div>
                        <div className="text-sm font-black text-[#0b1938] truncate mt-1">
                          {match.striker || "—"}*
                        </div>
                        <div className="text-xs font-bold text-[#0b1938] truncate">
                          {match.nonStriker || "—"}
                        </div>
                      </div>
                      <div className="bg-[#c7d9ff] border-2 border-[#0b1938] rounded-xl p-3">
                        <div className="flex items-center gap-1 text-[10px] font-extrabold uppercase text-[#0b1938]">
                          <Gauge size={12} strokeWidth={2.6} aria-hidden="true" />
                          <span>Bowling Spell</span>
                        </div>
                        <div className="text-sm font-black text-[#0b1938] truncate mt-1">
                          {match.bowler || "—"}
                        </div>
                        <div className="text-xs font-bold text-[#0b1938]">
                          Over #{match.nextUnlockableOver} open to predict
                        </div>
                      </div>
                    </div>

                    {/* This Over Bubble Strip + Live Momentum Bars */}
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <div className="sm:col-span-7 bg-white border-2 border-[#0b1938] rounded-xl px-3 py-2.5 flex items-center justify-between gap-2">
                        <span className="text-[10px] font-extrabold uppercase text-[#0b1938] shrink-0">
                          Last 6
                        </span>
                        <div className="flex items-center gap-1.5 overflow-x-auto">
                          {stripBalls.length === 0 ? (
                            <span className="text-xs font-medium text-[#1e3a6e]">
                              Awaiting first ball...
                            </span>
                          ) : (
                            stripBalls.map((b) => {
                              const badge = getBallBadge(b);
                              return (
                                <span
                                  key={b.seq}
                                  title={`Ov ${b.over - 1}.${b.ballInOver} · seq #${b.seq}`}
                                  style={badge.style}
                                  className="nb-ball-pop w-7 h-7 rounded-full border-2 border-[#0b1938] flex items-center justify-center text-[11px] font-black shrink-0"
                                >
                                  {badge.label}
                                </span>
                              );
                            })
                          )}
                        </div>
                      </div>

                      {/* Mini Momentum Bar Chart */}
                      <div className="sm:col-span-5 bg-[#0b1938] border-2 border-[#0b1938] rounded-xl px-3 py-2 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase text-[#c7d9ff] shrink-0">
                          <BarChart3 size={12} aria-hidden="true" />
                          <span>Flow</span>
                        </span>
                        <div className="flex items-end gap-1 h-7 flex-1 justify-end">
                          {momentumBalls.length === 0 ? (
                            <span className="text-[10px] text-[#c7d9ff]">—</span>
                          ) : (
                            momentumBalls.map((b) => {
                              const h = b.isWicket
                                ? 100
                                : Math.max(18, Math.min(100, b.totalRunsOnBall * 16));
                              const bg = b.isWicket
                                ? "#f43f5e"
                                : b.runsBatter >= 4
                                  ? "#2563eb"
                                  : "#c7d9ff";
                              return (
                                <span
                                  key={b.seq}
                                  title={`seq #${b.seq}: ${b.isWicket ? "W" : b.totalRunsOnBall}`}
                                  style={{ height: `${h}%`, backgroundColor: bg }}
                                  className="w-2 rounded-t-[2px] inline-block"
                                />
                              );
                            })
                          )}
                        </div>
                      </div>
                    </div>
                  </section>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Infinite Charcoal Broadcast Ticker */}
      <div className="bg-[#0b1938] border-b-2 border-[#0b1938] py-3 overflow-hidden select-none">
        <div className="nb-marquee-track">
          {[...MARQUEE_ITEMS, ...MARQUEE_ITEMS].map((item, idx) => (
            <span
              key={`${item}-${idx}`}
              className="nb-heading text-base sm:text-lg font-extrabold uppercase text-[#c7d9ff] opacity-60 mx-7 whitespace-nowrap inline-flex items-center gap-6"
            >
              <span>{item}</span>
              <Zap size={14} className="text-[#93c5fd]" fill="#60a5fa" aria-hidden="true" />
            </span>
          ))}
        </div>
      </div>

      {/* Main Live Match Workbench */}
      {!loading && match && (
        <section
          ref={workbenchRef}
          aria-label="Interactive match centre"
          className="bg-white border-b-2 border-[#0b1938] py-8 px-4 sm:px-6"
        >
          <div className="max-w-6xl mx-auto space-y-5">
            {/* Compact Match Stats Ribbon */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { label: "Fours", value: matchStats.fours, bg: "#c7d9ff", Icon: Zap },
                { label: "Sixes", value: matchStats.sixes, bg: "#2563eb", Icon: Flame },
                { label: "Extras", value: matchStats.extras, bg: "#ffffff", Icon: AlertTriangle },
                { label: "Dot Balls", value: matchStats.dots, bg: "#f1f5f9", Icon: ShieldCheck },
              ].map(({ label, value, bg, Icon }) => (
                <div
                  key={label}
                  style={{ backgroundColor: bg }}
                  className="nb-card rounded-xl px-4 py-2.5 flex items-center justify-between"
                >
                  <div>
                    <div className={`text-[10px] font-extrabold uppercase ${bg === "#2563eb" ? "text-[#c7d9ff]" : "text-[#0b1938]"}`}>
                      {label}
                    </div>
                    <div className={`nb-heading text-2xl font-extrabold leading-none mt-0.5 tabular-nums ${bg === "#2563eb" ? "text-white" : "text-[#0b1938]"}`}>
                      {value}
                    </div>
                  </div>
                  <Icon size={20} strokeWidth={2.4} className={`opacity-90 ${bg === "#2563eb" ? "text-white" : "text-[#0b1938]"}`} aria-hidden="true" />
                </div>
              ))}
            </div>

            {/* G2: Innings AI Highlights Cards */}
            {summaries.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {summaries.map((sum) => (
                  <section
                    key={sum.innings}
                    aria-label={`Innings ${sum.innings} AI summary`}
                    className={`nb-card-lg rounded-2xl p-4 sm:p-5 ${
                      sum.innings === 1 ? "bg-[#eaf1ff]" : "bg-[#c7d9ff]"
                    }`}
                  >
                    <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-white border-2 border-[#0b1938] rounded-full text-[10px] font-extrabold uppercase mb-2">
                      <Sparkles size={11} strokeWidth={2.6} aria-hidden="true" />
                      <span>AI Innings {sum.innings} Summary</span>
                    </div>
                    <h3 className="nb-heading text-xl font-extrabold text-[#0b1938] mb-2">
                      {sum.team} · {sum.totalRuns}/{sum.totalWickets} ({sum.overs})
                    </h3>
                    <ul className="space-y-1.5 text-xs sm:text-sm font-bold text-[#0b1938] list-disc pl-5">
                      {sum.highlights.map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}

            {/* Workbench Header + Primary Section Tabs */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="nb-heading text-2xl sm:text-3xl font-extrabold uppercase text-[#0b1938]">
                  Live Match Workbench
                </h2>
                <p className="text-xs sm:text-sm font-medium text-[#1e3a6e]">
                  Real-time commentary, over predictions, fan chat, and verified match Q&amp;A.
                </p>
              </div>
              <nav
                aria-label="Match centre sections"
                className="flex flex-wrap gap-2"
              >
                {NAV_ITEMS.map(({ id, label, Icon }) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    aria-current={tab === id ? "page" : undefined}
                    className={`nb-btn inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-extrabold whitespace-nowrap cursor-pointer ${
                      tab === id
                        ? "bg-[#2563eb] text-white"
                        : "bg-white text-[#0b1938] hover:bg-[#c7d9ff]"
                    }`}
                  >
                    <Icon size={14} strokeWidth={2.5} aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                ))}
              </nav>
            </div>

            {/* 2-Column Live App Layout */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Main Active Panel */}
              <div className="lg:col-span-8">
                {/* Tab: Ball-by-Ball Feed */}
                {tab === "feed" && (
                  <section
                    aria-label="Ball by ball feed"
                    className="nb-card-lg bg-white rounded-2xl p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#0b1938] pb-3">
                      <div className="flex items-center gap-2">
                        <Activity size={18} strokeWidth={2.6} aria-hidden="true" />
                        <h3 className="nb-heading text-xl font-extrabold uppercase text-[#0b1938]">
                          Ball-by-Ball Feed
                        </h3>
                      </div>

                      {/* Filter chips */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <Filter size={13} className="text-[#1e3a6e] mr-0.5" aria-hidden="true" />
                        {(
                          [
                            ["all", "All"],
                            ["boundaries", "4s/6s"],
                            ["wickets", "Wickets"],
                            ["extras", "Extras"],
                          ] as const
                        ).map(([fId, fLabel]) => (
                          <button
                            key={fId}
                            type="button"
                            onClick={() => setFeedFilter(fId)}
                            className={`px-2.5 py-1 rounded-lg border-2 border-[#0b1938] text-[11px] font-extrabold cursor-pointer transition-colors ${
                              feedFilter === fId
                                ? "bg-[#2563eb] text-white"
                                : "bg-[#f1f5f9] text-[#0b1938] hover:bg-[#c7d9ff]"
                            }`}
                          >
                            {fLabel}
                          </button>
                        ))}
                      </div>
                    </div>

                    {filteredBalls.length === 0 ? (
                      <div className="bg-[#f1f5f9] border-2 border-dashed border-[#1e3a6e] rounded-xl p-10 text-center text-sm font-bold text-[#0b1938]">
                        {balls.length === 0
                          ? "Waiting for the first delivery..."
                          : `No ${feedFilter} deliveries recorded yet.`}
                      </div>
                    ) : (
                      <div className="space-y-2.5 max-h-[480px] overflow-y-auto pr-1">
                        {filteredBalls.map((ball) => {
                          const badge = getBallBadge(ball);
                          return (
                            <article
                              key={ball.seq}
                              className="nb-ball-pop flex items-start gap-3 bg-white border-2 border-[#0b1938] rounded-xl p-3"
                            >
                              <div
                                style={badge.style}
                                className="w-10 h-10 rounded-full border-2 border-[#0b1938] flex items-center justify-center text-sm font-black shrink-0"
                              >
                                {badge.label}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-[#1e3a6e]">
                                  <span className="font-mono">
                                    Ov {ball.over - 1}.{ball.ballInOver} · seq #{ball.seq}
                                  </span>
                                  <span className="px-2 py-0.5 bg-[#0b1938] text-[#93c5fd] rounded font-extrabold tabular-nums">
                                    {ball.totalRuns}/{ball.totalWickets}
                                  </span>
                                </div>
                                <p className="text-sm font-bold text-[#0b1938] mt-1 leading-snug">
                                  {ball.commentary ||
                                    `${ball.bowler} to ${ball.batter} — ${
                                      ball.isWicket
                                        ? `WICKET (${ball.wicketType || "OUT"})`
                                        : ball.extraType
                                          ? `${ball.extraType} (+${ball.runsExtra})`
                                          : `${ball.runsBatter} run${ball.runsBatter === 1 ? "" : "s"}`
                                    }`}
                                </p>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    )}
                  </section>
                )}

                {/* Tab: Over Predictions */}
                {tab === "predict" && (
                  <section
                    aria-label="Over run predictions"
                    className="nb-card-lg bg-[#eaf1ff] rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[#0b1938] pb-3">
                      <div>
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-white border-2 border-[#0b1938] rounded-lg text-[10px] font-extrabold uppercase mb-1">
                          <ShieldCheck size={11} strokeWidth={2.5} aria-hidden="true" />
                          <span>Locked on Ball 1</span>
                        </span>
                        <h3 className="nb-heading text-2xl font-extrabold uppercase text-[#0b1938]">
                          Predict Innings {match.currentInnings}, Over{" "}
                          {match.nextUnlockableOver}
                        </h3>
                      </div>
                      <div className="px-3 py-1.5 bg-[#0b1938] text-[#93c5fd] border-2 border-[#0b1938] rounded-xl text-xs font-extrabold">
                        Exact +10 · Adjacent +3
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {(["0-5", "6-10", "11+"] as const).map((bucket) => {
                        const selected = nextOverPrediction?.bucket === bucket;
                        return (
                          <button
                            key={bucket}
                            type="button"
                            disabled={predBusy || Boolean(nextOverPrediction)}
                            onClick={() => handlePredict(bucket)}
                            className={`nb-btn py-4 text-base font-extrabold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                              selected
                                ? "bg-[#2563eb] text-white"
                                : "bg-white text-[#0b1938] hover:bg-[#c7d9ff]"
                            }`}
                          >
                            {bucket} runs
                          </button>
                        );
                      })}
                    </div>

                    {predFeedback && (
                      <p
                        role="status"
                        className="nb-card bg-white text-[#0b1938] rounded-xl px-3 py-2 text-xs font-extrabold flex items-center gap-1.5"
                      >
                        <CheckCircle2 size={14} strokeWidth={2.6} aria-hidden="true" />
                        <span>{predFeedback}</span>
                      </p>
                    )}
                    {predError && (
                      <p
                        role="alert"
                        className="nb-card bg-[#0b1938] text-[#93c5fd] rounded-xl px-3 py-2 text-xs font-extrabold flex items-center gap-1.5"
                      >
                        <AlertTriangle size={14} strokeWidth={2.6} aria-hidden="true" />
                        <span>{predError}</span>
                      </p>
                    )}

                    {myPredictions.length > 0 && (
                      <div className="pt-2 space-y-2">
                        <h4 className="text-xs font-extrabold uppercase text-[#0b1938]">
                          Your Prediction Ledger
                        </h4>
                        <div className="space-y-1.5">
                          {myPredictions.slice(0, 6).map((p) => (
                            <div
                              key={p.id}
                              className="flex justify-between items-center bg-white border-2 border-[#0b1938] rounded-xl px-3 py-2 text-xs font-bold text-[#0b1938]"
                            >
                              <span>
                                Inn {p.innings} · Over {p.over}:{" "}
                                <strong className="font-black">
                                  {p.bucket}
                                </strong>
                              </span>
                              <span className="px-2 py-0.5 rounded bg-[#c7d9ff] border border-[#0b1938] font-extrabold">
                                {p.scored
                                  ? `${p.actualRuns} runs · +${p.points} pts`
                                  : "Pending"}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </section>
                )}

                {/* Tab: Leaderboard */}
                {tab === "board" && (
                  <section
                    aria-label="Prediction leaderboard"
                    className="nb-card-lg bg-white rounded-2xl p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between border-b-2 border-[#0b1938] pb-2.5">
                      <div className="flex items-center gap-2">
                        <Trophy size={18} strokeWidth={2.6} aria-hidden="true" />
                        <h3 className="nb-heading text-xl font-extrabold uppercase text-[#0b1938]">
                          Live Leaderboard
                        </h3>
                      </div>
                      <span className="px-2.5 py-0.5 bg-[#c7d9ff] border-2 border-[#0b1938] rounded-lg text-[11px] font-extrabold text-[#0b1938]">
                        {leaderboard.length} Fans
                      </span>
                    </div>

                    {leaderboard.length === 0 ? (
                      <div className="bg-[#f1f5f9] border-2 border-dashed border-[#1e3a6e] rounded-xl p-8 text-center text-sm font-bold text-[#0b1938]">
                        No predictions scored yet. Place the first prediction!
                      </div>
                    ) : (
                      <ol className="space-y-2.5">
                        {leaderboard.map((row) => (
                          <li
                            key={row.userId}
                            className={`flex items-center justify-between border-2 border-[#0b1938] rounded-xl px-4 py-3 ${
                              row.rank === 1
                                ? "bg-[#eaf1ff] nb-shadow-4"
                                : row.rank === 2
                                  ? "bg-[#c7d9ff]"
                                  : "bg-white"
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-8 h-8 bg-[#0b1938] text-[#93c5fd] rounded-lg flex items-center justify-center text-xs font-extrabold shrink-0">
                                {row.rank === 1 ? (
                                  <Award size={16} aria-hidden="true" />
                                ) : (
                                  `#${row.rank}`
                                )}
                              </span>
                              <span className="text-sm font-extrabold text-[#0b1938] truncate">
                                {row.name}
                              </span>
                            </div>
                            <div className="text-right tabular-nums shrink-0">
                              <span className="text-sm font-black text-[#0b1938]">
                                {row.points} pts
                              </span>
                              <span className="block text-[10px] font-bold text-[#0b1938]">
                                {row.exactHits} exact · {row.adjacentHits} close
                              </span>
                            </div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </section>
                )}

                {/* Tab: Fan Chat */}
                {tab === "chat" && (
                  <section
                    aria-label="Live fan chat"
                    className="nb-card-lg bg-white rounded-2xl p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex items-center justify-between border-b-2 border-[#0b1938] pb-2.5">
                      <div className="flex items-center gap-2">
                        <MessageSquare size={18} strokeWidth={2.6} aria-hidden="true" />
                        <h3 className="nb-heading text-xl font-extrabold uppercase text-[#0b1938]">
                          Moderated Fan Chat
                        </h3>
                      </div>
                      <span className="px-2 py-0.5 bg-[#eaf1ff] border-2 border-[#0b1938] rounded-lg text-[10px] font-extrabold text-[#0b1938]">
                        5 msgs / 10s
                      </span>
                    </div>

                    <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                      {chatMessages.length === 0 ? (
                        <div className="bg-[#f1f5f9] border-2 border-dashed border-[#1e3a6e] rounded-xl p-8 text-center text-xs font-bold text-[#0b1938]">
                          No messages yet. Cheer for your team!
                        </div>
                      ) : (
                        chatMessages.map((msg) => (
                          <div
                            key={msg.id}
                            className="flex items-start gap-2.5 bg-[#c7d9ff] border-2 border-[#0b1938] rounded-xl px-3 py-2 text-xs sm:text-sm"
                          >
                            <span className="w-6 h-6 rounded bg-[#0b1938] text-[#93c5fd] text-[10px] font-extrabold flex items-center justify-center shrink-0 mt-0.5">
                              {getUserInitials(msg.userName)}
                            </span>
                            <div className="min-w-0">
                              <span className="font-black text-[#0b1938]">
                                {msg.userName}:{" "}
                              </span>
                              <span className="font-medium text-[#0b1938]">
                                {msg.text}
                              </span>
                            </div>
                          </div>
                        ))
                      )}
                    </div>

                    {chatError && (
                      <p
                        role="alert"
                        className="nb-card bg-[#0b1938] text-[#93c5fd] rounded-xl px-3 py-2 text-xs font-bold flex items-center gap-1.5"
                      >
                        <AlertTriangle size={14} aria-hidden="true" />
                        <span>{chatError}</span>
                      </p>
                    )}

                    <form onSubmit={handleSendChat} className="flex gap-2">
                      <input
                        type="text"
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        placeholder={
                          user
                            ? "Cheer cleanly (AI-moderated)..."
                            : "Log in to chat..."
                        }
                        aria-label="Fan chat message"
                        className="flex-1 bg-white border-2 border-[#0b1938] rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#0b1938] focus:outline-none focus:bg-[#eaf1ff]"
                      />
                      <button
                        type="submit"
                        disabled={chatBusy}
                        className="nb-btn inline-flex items-center gap-1.5 px-5 py-2.5 bg-[#0b1938] text-white text-xs font-extrabold uppercase cursor-pointer disabled:opacity-50"
                      >
                        <Send size={13} strokeWidth={2.5} aria-hidden="true" />
                        <span>Send</span>
                      </button>
                    </form>
                  </section>
                )}

                {/* Tab: Ask the Match + Voice (Bonus) */}
                {tab === "ask" && (
                  <section
                    aria-label="Ask the match AI"
                    className="nb-card-lg bg-[#c7d9ff] rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between border-b-2 border-[#0b1938] pb-2.5">
                      <div className="flex items-center gap-2">
                        <Bot size={18} strokeWidth={2.6} aria-hidden="true" />
                        <h3 className="nb-heading text-xl font-extrabold uppercase text-[#0b1938]">
                          Ask The Match AI
                        </h3>
                      </div>
                      <span className="px-2 py-0.5 bg-white border-2 border-[#0b1938] rounded-lg text-[10px] font-extrabold text-[#0b1938]">
                        DB-Grounded Only
                      </span>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {[
                        "Who is the top scorer?",
                        "Who is the top bowler?",
                        "What is the current run rate?",
                        "How many sixes and fours?",
                      ].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => {
                            setAskInput(preset);
                            submitAskQuestion(preset);
                          }}
                          className="nb-btn px-3 py-1.5 bg-white hover:bg-[#c7d9ff] text-[#0b1938] text-xs font-bold cursor-pointer"
                        >
                          {preset}
                        </button>
                      ))}
                    </div>

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        submitAskQuestion(askInput);
                      }}
                      className="flex gap-2"
                    >
                      <input
                        type="text"
                        value={askInput}
                        onChange={(e) => setAskInput(e.target.value)}
                        placeholder="Ask strictly from stored match data..."
                        aria-label="Ask a question about this match"
                        className="flex-1 bg-white border-2 border-[#0b1938] rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#0b1938] focus:outline-none focus:bg-[#eaf1ff]"
                      />
                      {speechSupported && (
                        <button
                          type="button"
                          onClick={handleToggleVoice}
                          aria-label={
                            listening ? "Stop voice input" : "Ask with voice"
                          }
                          aria-pressed={listening}
                          className={`nb-btn px-3.5 py-2.5 cursor-pointer ${
                            listening
                              ? "bg-[#2563eb] text-white"
                              : "bg-white text-[#0b1938]"
                          }`}
                        >
                          {listening ? (
                            <MicOff size={16} strokeWidth={2.5} aria-hidden="true" />
                          ) : (
                            <Mic size={16} strokeWidth={2.5} aria-hidden="true" />
                          )}
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={askBusy}
                        className="nb-btn inline-flex items-center gap-1.5 px-5 py-2.5 bg-[#0b1938] text-white text-xs font-extrabold uppercase cursor-pointer disabled:opacity-50"
                      >
                        <Sparkles size={13} strokeWidth={2.5} aria-hidden="true" />
                        <span>Ask</span>
                      </button>
                    </form>

                    {askBusy && (
                      <p
                        role="status"
                        className="text-xs font-bold text-[#0b1938] animate-pulse"
                      >
                        Checking stored match data...
                      </p>
                    )}
                    {askError && (
                      <p
                        role="alert"
                        className="nb-card bg-[#0b1938] text-[#93c5fd] rounded-xl px-3 py-2 text-xs font-bold flex items-center gap-1.5"
                      >
                        <AlertTriangle size={14} aria-hidden="true" />
                        <span>{askError}</span>
                      </p>
                    )}
                    {askAnswer && (
                      <div
                        role="status"
                        className="nb-card bg-[#0b1938] text-white rounded-xl p-4 text-sm font-bold leading-relaxed"
                      >
                        <div className="inline-flex items-center gap-1 text-[10px] font-extrabold uppercase text-[#93c5fd] mb-1">
                          <CheckCircle2 size={12} aria-hidden="true" />
                          <span>Verified Answer</span>
                        </div>
                        <p>{askAnswer}</p>
                      </div>
                    )}
                  </section>
                )}
              </div>

              {/* Right Persistent Side Rail */}
              <aside className="lg:col-span-4 space-y-4">
                <div className="nb-card bg-[#eaf1ff] rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="nb-heading text-lg font-extrabold uppercase text-[#0b1938] inline-flex items-center gap-1.5">
                      <Target size={16} strokeWidth={2.6} aria-hidden="true" />
                      <span>Quick Predict</span>
                    </h4>
                    <span className="px-2 py-0.5 bg-white border-2 border-[#0b1938] rounded text-[10px] font-extrabold">
                      Ov {match.nextUnlockableOver}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-[#0b1938]">
                    Runs in next over? +10 exact, +3 adjacent.
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {(["0-5", "6-10", "11+"] as const).map((bucket) => (
                      <button
                        key={bucket}
                        type="button"
                        disabled={predBusy || Boolean(nextOverPrediction)}
                        onClick={() => handlePredict(bucket)}
                        className={`nb-btn py-2 text-xs font-extrabold cursor-pointer disabled:opacity-60 ${
                          nextOverPrediction?.bucket === bucket
                            ? "bg-[#2563eb] text-white"
                            : "bg-white text-[#0b1938]"
                        }`}
                      >
                        {bucket}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="nb-card bg-white rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="nb-heading text-lg font-extrabold uppercase text-[#0b1938] inline-flex items-center gap-1.5">
                      <Trophy size={16} strokeWidth={2.6} aria-hidden="true" />
                      <span>Top Predictors</span>
                    </h4>
                    <button
                      type="button"
                      onClick={() => setTab("board")}
                      className="text-xs font-extrabold underline text-[#0b1938] cursor-pointer"
                    >
                      View all
                    </button>
                  </div>
                  {leaderboard.length === 0 ? (
                    <p className="text-xs font-medium text-[#1e3a6e]">
                      Rankings appear once the first over finishes.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {leaderboard.slice(0, 3).map((row) => (
                        <div
                          key={row.userId}
                          className="flex items-center justify-between bg-[#f1f5f9] border-2 border-[#0b1938] rounded-lg px-2.5 py-1.5 text-xs font-bold text-[#0b1938]"
                        >
                          <span className="truncate">
                            #{row.rank} {row.name}
                          </span>
                          <span className="font-black shrink-0 ml-2">
                            {row.points}p
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </aside>
            </div>
          </div>
        </section>
      )}

      {/* Problem vs Solution Section */}
      <section className="bg-white border-b-2 border-[#0b1938] py-12 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-[#f1f5f9] border-2 border-dashed border-[#1e3a6e] rounded-3xl p-6 sm:p-8 opacity-75">
            <span className="inline-block px-3 py-1 bg-white border-2 border-[#0b1938] rounded-full text-xs font-extrabold uppercase mb-4">
              Legacy Scoreboards
            </span>
            <h3 className="nb-heading text-2xl sm:text-3xl font-extrabold text-[#0b1938] mb-4">
              Lagging feeds break the moment.
            </h3>
            <ul className="space-y-2.5 text-sm font-bold text-[#1e3a6e]">
              {[
                "Blind polling drops wickets on flaky mobile networks",
                "Global scans stall when thousands open one match",
                "Chat floods with spam and unmoderated abuse",
                "AI wrappers hallucinate runs, averages, and trivia",
              ].map((line) => (
                <li key={line} className="flex items-start gap-2">
                  <XCircle size={16} className="shrink-0 mt-0.5 text-[#1e3a6e]" aria-hidden="true" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="nb-card-lg bg-[#eaf1ff] rounded-3xl p-6 sm:p-8">
            <span className="inline-block px-3 py-1 bg-[#0b1938] text-[#93c5fd] border-2 border-[#0b1938] rounded-full text-xs font-extrabold uppercase mb-4">
              Krikbuzz Live
            </span>
            <h3 className="nb-heading text-2xl sm:text-3xl font-extrabold text-[#0b1938] mb-4">
              Deterministic speed. Real fun.
            </h3>
            <ul className="space-y-2.5 text-sm font-bold text-[#0b1938]">
              {[
                "Strict seq replay fills every missed ball in order",
                "Per-match WS rooms + Redis Pub/Sub scale horizontally",
                "5/10s rate limit + instant HTTP 422 abuse moderation",
                "Numeric grounding guard blocks invented AI numbers",
              ].map((line) => (
                <li key={line} className="flex items-start gap-2">
                  <CheckCircle2 size={16} className="shrink-0 mt-0.5 text-[#0b1938]" aria-hidden="true" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* 3-Column Feature Grid */}
      <section className="nb-dots border-b-2 border-[#0b1938] py-12 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="text-center max-w-2xl mx-auto">
            <h2 className="nb-heading text-3xl sm:text-4xl font-extrabold uppercase text-[#0b1938]">
              Engineered for Match-Day Spikes
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {FEATURE_CARDS.map(({ Icon, title, body }) => (
              <div
                key={title}
                className="nb-feature-card nb-card bg-white rounded-2xl p-5 space-y-3"
              >
                <div className="nb-icon-box w-14 h-14 bg-[#c7d9ff] border-2 border-[#0b1938] rounded-xl flex items-center justify-center transition-colors">
                  <Icon size={26} strokeWidth={2.4} className="text-[#0b1938]" aria-hidden="true" />
                </div>
                <h3 className="nb-heading text-2xl font-extrabold text-[#0b1938]">
                  {title}
                </h3>
                <p className="text-sm font-medium text-[#1e3a6e] leading-relaxed">
                  {body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Dark Mode: How Reconnect Replay Works */}
      <section className="bg-[#0b1938] text-white border-b-2 border-[#0b1938] py-12 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto space-y-8">
          <div className="text-center">
            <h2 className="nb-heading text-3xl sm:text-4xl font-extrabold uppercase text-white">
              How Reconnect Replay Works
            </h2>
          </div>
          <div className="relative grid grid-cols-1 md:grid-cols-3 gap-8">
            <div
              aria-hidden="true"
              className="hidden md:block absolute top-12 left-[16%] right-[16%] h-1 bg-[#1e3a6e]"
            />
            {[
              {
                num: "01",
                title: "Queue Live Frames",
                desc: "Socket joins room immediately and buffers any live balls arriving during handshake.",
                borderColor: "#60a5fa",
              },
              {
                num: "02",
                title: "Replay Missed Seq",
                desc: "Postgres returns every ball with seq > since in strict ascending order.",
                borderColor: "#2563eb",
              },
              {
                num: "03",
                title: "Drain & Stream Live",
                desc: "Deduplicate by seq, flush the buffer, and switch seamlessly to live sub-second delivery.",
                borderColor: "#ffffff",
              },
            ].map((step) => (
              <div
                key={step.num}
                className="relative flex flex-col items-center text-center space-y-3"
              >
                <div
                  style={{ borderColor: step.borderColor }}
                  className="w-24 h-24 rounded-full bg-[#0b1938] border-4 flex items-center justify-center nb-heading text-3xl font-extrabold text-white z-10"
                >
                  {step.num}
                </div>
                <h3 className="nb-heading text-xl font-extrabold text-[#93c5fd]">
                  {step.title}
                </h3>
                <p className="text-sm text-[#c7d9ff] max-w-xs font-medium">
                  {step.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3-Column Use Case Personas Bento */}
      <section className="bg-white border-b-2 border-[#0b1938] py-12 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="nb-card bg-[#c7d9ff] rounded-2xl p-6 space-y-3">
            <span className="inline-flex items-center gap-1 px-3 py-1 bg-white border-2 border-[#0b1938] rounded-full text-xs font-extrabold uppercase text-[#0b1938]">
              <Users size={12} strokeWidth={2.6} aria-hidden="true" />
              <span>Fans</span>
            </span>
            <h3 className="nb-heading text-2xl font-extrabold text-[#0b1938]">
              Never Miss a Wicket
            </h3>
            <p className="text-sm font-medium text-[#0b1938]">
              Live mobile scoreboard, wicket push alerts, offline PWA cache, and
              friendly over predictions.
            </p>
          </div>
          <div className="nb-card-lg bg-[#eaf1ff] rounded-2xl p-6 space-y-3">
            <span className="inline-flex items-center gap-1 px-3 py-1 bg-white border-2 border-[#0b1938] rounded-full text-xs font-extrabold uppercase text-[#0b1938]">
              <ShieldCheck size={12} strokeWidth={2.6} aria-hidden="true" />
              <span>Admins</span>
            </span>
            <h3 className="nb-heading text-2xl font-extrabold text-[#0b1938]">
              Control Live Demos
            </h3>
            <p className="text-sm font-medium text-[#0b1938]">
              Server-enforced admin role unlocks ball simulation, safe fan-chat
              moderation, and repeatable benchmarks.
            </p>
          </div>
          <div className="nb-card bg-[#1e3a6e] text-white rounded-2xl p-6 space-y-3">
            <span className="inline-flex items-center gap-1 px-3 py-1 bg-white border-2 border-[#0b1938] rounded-full text-xs font-extrabold uppercase text-[#0b1938]">
              <Server size={12} strokeWidth={2.6} aria-hidden="true" />
              <span>Engineers</span>
            </span>
            <h3 className="nb-heading text-2xl font-extrabold text-white">
              Scale Without Sweat
            </h3>
            <p className="text-sm font-medium text-[#c7d9ff]">
              Docker Compose runs 2 hub instances backed by Redis Pub/Sub and
              PostgreSQL transactional sequencing.
            </p>
          </div>
        </div>
      </section>

      {/* Testimonials Strip (Asymmetric Corners) */}
      <section className="bg-[#c7d9ff] border-b-2 border-[#0b1938] py-12 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-5">
          {TESTIMONIALS.map((t) => (
            <blockquote
              key={t.name}
              className="nb-card bg-white rounded-tr-3xl rounded-bl-3xl rounded-tl-[2px] rounded-br-[2px] p-6 space-y-3"
            >
              <div
                aria-label="5 out of 5 stars"
                className="flex items-center gap-1"
              >
                {Array.from({ length: 5 }).map((_, i) => (
                  <Star
                    key={i}
                    size={16}
                    fill="#f59e0b"
                    color="#0b1938"
                    strokeWidth={1.8}
                    aria-hidden="true"
                  />
                ))}
              </div>
              <p className="text-sm font-bold text-[#0b1938] leading-relaxed">
                &ldquo;{t.quote}&rdquo;
              </p>
              <footer className="text-xs font-extrabold text-[#0b1938] uppercase">
                {t.name} · {t.role}
              </footer>
            </blockquote>
          ))}
        </div>
      </section>

      {/* Final CTA */}
      <section className="nb-dots border-b-2 border-[#0b1938] py-12 px-4 sm:px-6 text-center">
        <div className="max-w-3xl mx-auto space-y-5">
          <h2 className="nb-heading text-4xl sm:text-5xl font-extrabold uppercase text-[#0b1938] leading-tight">
            Ready for the Next Over?
          </h2>
          <p className="text-sm sm:text-base font-bold text-[#0b1938]">
            Jump straight into predictions, fan chat, or Ask Match AI.
          </p>
          <div className="flex flex-wrap justify-center gap-4">
            <button
              type="button"
              onClick={() => {
                if (user) jumpToTab("predict");
                else {
                  setAuthError(null);
                  setAuthMode("signup");
                }
              }}
              className="nb-btn-lg inline-flex items-center gap-2 bg-[#0b1938] text-white px-8 py-4 text-sm font-extrabold uppercase cursor-pointer"
            >
              <span>
                {user ? "Make a Prediction" : "Create Free Fan Account"}
              </span>
              <ArrowRight size={16} strokeWidth={2.6} aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>

      {/* 4-Column Charcoal Footer */}
      <footer className="bg-[#0b1938] text-white py-10 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto grid grid-cols-2 md:grid-cols-4 gap-8 text-xs">
          <div className="space-y-2 col-span-2 md:col-span-1">
            <div className="inline-flex items-center gap-2 nb-heading text-xl font-extrabold text-[#93c5fd] uppercase">
              <CricketBallMark size={20} color="#93c5fd" />
              <span>Krikbuzz Live</span>
            </div>
            <p className="text-[#c7d9ff] font-medium leading-relaxed">
              Part of CricPulse — real-time cricket scoring, replay, and grounded
              AI commentary.
            </p>
          </div>
          <div className="space-y-1.5">
            <h4 className="font-extrabold uppercase text-[#93c5fd] mb-2">
              Match Centre
            </h4>
            <button
              type="button"
              onClick={() => jumpToTab("feed")}
              className="block text-[#c7d9ff] hover:text-white cursor-pointer"
            >
              Ball-by-Ball Feed
            </button>
            <button
              type="button"
              onClick={() => jumpToTab("predict")}
              className="block text-[#c7d9ff] hover:text-white cursor-pointer"
            >
              Over Predictions
            </button>
            <button
              type="button"
              onClick={() => jumpToTab("board")}
              className="block text-[#c7d9ff] hover:text-white cursor-pointer"
            >
              Leaderboard
            </button>
          </div>
          <div className="space-y-1.5">
            <h4 className="font-extrabold uppercase text-[#93c5fd] mb-2">
              Platform
            </h4>
            <div className="text-[#c7d9ff]">WebSocket Replay</div>
            <div className="text-[#c7d9ff]">Redis Pub/Sub (G1)</div>
            <div className="text-[#c7d9ff]">Offline PWA Mode</div>
          </div>
          <div className="space-y-2">
            <h4 className="font-extrabold uppercase text-[#93c5fd]">Connect</h4>
            <div className="flex gap-2">
              {[
                { label: "Web", Icon: Globe },
                { label: "Code", Icon: Code2 },
                { label: "Live", Icon: PlayCircle },
              ].map(({ label, Icon }) => (
                <span
                  key={label}
                  aria-label={label}
                  className="w-10 h-10 bg-[#1e3a6e] border-2 border-[#c7d9ff] rounded-lg flex items-center justify-center text-white hover:bg-[#c7d9ff] hover:text-white hover:border-[#60a5fa] transition-colors cursor-default"
                >
                  <Icon size={18} strokeWidth={2.2} aria-hidden="true" />
                </span>
              ))}
            </div>
          </div>
        </div>
      </footer>

      {/* Auth Modal */}
      {authMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={authMode === "signup" ? "Sign up" : "Log in"}
          className="fixed inset-0 bg-[#0b1938]/70 z-[600] flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleAuthSubmit}
            className="nb-card-lg w-full max-w-sm bg-white rounded-2xl p-6 space-y-4 text-[#0b1938]"
          >
            <div className="flex items-center justify-between border-b-2 border-[#0b1938] pb-2">
              <h3 className="nb-heading text-2xl font-extrabold uppercase text-[#0b1938]">
                {authMode === "signup" ? "Create Fan Account" : "Log in"}
              </h3>
              <button
                type="button"
                onClick={() => setAuthMode(null)}
                aria-label="Close auth dialog"
                className="w-8 h-8 bg-[#eaf1ff] border-2 border-[#0b1938] rounded-lg flex items-center justify-center text-[#0b1938] cursor-pointer"
              >
                <X size={16} strokeWidth={2.8} aria-hidden="true" />
              </button>
            </div>
            {authMode === "signup" && (
              <input
                type="text"
                required
                value={authName}
                onChange={(e) => setAuthName(e.target.value)}
                placeholder="Your name"
                aria-label="Name"
                className="w-full bg-white border-2 border-[#0b1938] rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#0b1938] focus:outline-none focus:bg-[#eaf1ff]"
              />
            )}
            <input
              type="email"
              required
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              placeholder="Email"
              aria-label="Email"
              className="w-full bg-white border-2 border-[#0b1938] rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#0b1938] focus:outline-none focus:bg-[#eaf1ff]"
            />
            <input
              type="password"
              required
              minLength={6}
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              placeholder="Password (min 6 chars)"
              aria-label="Password"
              className="w-full bg-white border-2 border-[#0b1938] rounded-xl px-3.5 py-2.5 text-sm font-medium text-[#0b1938] focus:outline-none focus:bg-[#eaf1ff]"
            />
            {authError && (
              <p
                role="alert"
                className="nb-card bg-[#0b1938] text-[#93c5fd] rounded-xl px-3 py-2 text-xs font-bold flex items-center gap-1.5"
              >
                <AlertTriangle size={14} aria-hidden="true" />
                <span>{authError}</span>
              </p>
            )}
            <button
              type="submit"
              disabled={authBusy}
              className="nb-btn w-full py-3 bg-[#0b1938] text-white text-sm font-extrabold uppercase cursor-pointer disabled:opacity-50"
            >
              {authBusy
                ? "Please wait..."
                : authMode === "signup"
                  ? "Sign up"
                  : "Log in"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
};

export default KrikbuzzLive;
