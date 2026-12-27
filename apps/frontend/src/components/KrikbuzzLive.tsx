import React, { useState, useEffect, useCallback, useRef } from "react";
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

function getDefaultEndpoints(): { apiBase: string; wsBase: string } {
  const configuredApi = getEnv("VITE_KRIKBUZZ_API_URL");
  const configuredWs = getEnv("VITE_KRIKBUZZ_WS_URL");
  if (configuredApi) {
    const cleanApi = configuredApi.replace(/\/$/, "");
    const derivedWs = configuredWs || cleanApi.replace(/^http/i, "ws");
    return { apiBase: cleanApi, wsBase: derivedWs.replace(/\/$/, "") };
  }
  const defaultHost =
    typeof window !== "undefined" && window.location.hostname
      ? window.location.hostname
      : "localhost";
  const apiBase = `http://${defaultHost}:4000`;
  const wsBase = configuredWs || `ws://${defaultHost}:4000`;
  return { apiBase, wsBase };
}

function getBallBadge(ball: KrikbuzzBall): {
  label: string;
  style: React.CSSProperties;
} {
  if (ball.isWicket) {
    return {
      label: "W",
      style: { backgroundColor: "#171e19", color: "#ffe17c" },
    };
  }
  if (ball.extraType === "WIDE") {
    return {
      label: "WD",
      style: { backgroundColor: "#ffbc2e", color: "#000000" },
    };
  }
  if (ball.extraType === "NO_BALL") {
    return {
      label: "NB",
      style: { backgroundColor: "#ffbc2e", color: "#000000" },
    };
  }
  if (ball.runsBatter === 6) {
    return {
      label: "6",
      style: { backgroundColor: "#ffe17c", color: "#000000" },
    };
  }
  if (ball.runsBatter === 4) {
    return {
      label: "4",
      style: { backgroundColor: "#b7c6c2", color: "#000000" },
    };
  }
  if (ball.totalRunsOnBall === 0) {
    return {
      label: "•",
      style: { backgroundColor: "#f4f4f5", color: "#000000" },
    };
  }
  return {
    label: String(ball.totalRunsOnBall),
    style: { backgroundColor: "#ffffff", color: "#000000" },
  };
}

const MARQUEE_ITEMS = [
  "SUB-SECOND FAN-OUT",
  "SEQUENCE REPLAY",
  "OVER PREDICTIONS",
  "AI COMMENTARY",
  "MODERATED CHAT",
  "GROUNDED Q&A",
  "REDIS PUB/SUB",
  "OFFLINE PWA",
];

const FEATURE_CARDS = [
  {
    icon: "⚡",
    title: "Sub-Second Fan-Out",
    body: "Per-match WebSocket rooms deliver every ball to 50+ fans in ~4ms with zero DB scans on broadcast.",
  },
  {
    icon: "↺",
    title: "Zero Missed Balls",
    body: "Drop your signal in the metro? Reconnect with your last seq and replay every missed delivery in order.",
  },
  {
    icon: "🎯",
    title: "Pre-Over Predictions",
    body: "Pick 0-5, 6-10, or 11+ before the over begins. Auto-locked at ball one and scored live at over end.",
  },
  {
    icon: "💬",
    title: "Moderated Fan Chat",
    body: "Real-time chatter with a 5 messages / 10s sliding-window cap and HTTP 422 abuse blocking.",
  },
  {
    icon: "🤖",
    title: "Grounded Match AI",
    body: "Answers strictly from stored deliveries. Unanswerable trivia is refused—never invented stats.",
  },
  {
    icon: "🏆",
    title: "Live Innings Recaps",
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
    role: "League Regular",
  },
  {
    quote:
      "Ask Match gave me the exact top scorer and refused to guess the weather. Zero fluff, pure facts.",
    name: "Rohan S.",
    role: "Stats Nerd",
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

  const jumpToTab = (nextTab: PanelTab) => {
    setTab(nextTab);
    workbenchRef.current?.scrollIntoView?.({
      behavior: "smooth",
      block: "start",
    });
  };

  // Persist offline snapshot whenever match/balls update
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

  // Network online/offline listeners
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
    if (!token) {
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
    fetchMyPredictions();
  }, [fetchMyPredictions]);

  // WebSocket live connection with automatic reconnect + since=<lastSeq> replay (M3)
  useEffect(() => {
    if (typeof WebSocket === "undefined") return;
    let active = true;
    let socket: WebSocket | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const connect = () => {
      if (!active) return;
      const since = lastSeqRef.current;
      const url = `${wsBase}/ws?matchId=${encodeURIComponent(matchId)}&since=${since}`;
      socket = new WebSocket(url);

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
            fetchMyPredictions();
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
              alertsEnabled &&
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
  }, [wsBase, matchId, mergeBall, alertsEnabled, fetchMyPredictions]);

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
      setPredFeedback(`Locked in ${bucket} runs for Over ${targetOver}!`);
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
    if (perm === "granted") {
      setAlertsEnabled(true);
      setAlertBanner("Wicket alerts enabled!");
      setTimeout(() => setAlertBanner(null), 3000);
    } else {
      setAlertBanner("Notification permission denied.");
    }
  };

  const recentBalls = [...balls].reverse();
  const stripBalls = balls.slice(-6);
  const nextOverPrediction = match
    ? myPredictions.find(
        (p) =>
          p.innings === match.currentInnings &&
          p.over === match.nextUnlockableOver,
      )
    : undefined;

  return (
    <div className="nb-root nb-scrollbar flex-1 min-h-0 overflow-y-auto w-full">
      {/* Sub-Navigation Bar (Fixed/Sticky inside scroll area) */}
      <header className="sticky top-0 z-40 h-20 bg-[#ffe17c] border-b-2 border-black">
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
          {/* Left: 10x10 black square bolt logo + brand */}
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-10 h-10 bg-black border-2 border-black rounded-lg flex items-center justify-center shrink-0"
              aria-hidden="true"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="#ffe17c"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path d="M13 2L4 14h7l-1 8 10-12h-7l0-8z" />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="nb-heading text-lg sm:text-xl font-extrabold uppercase text-black leading-none truncate">
                Krikbuzz Live
              </div>
              <div className="flex items-center gap-1.5 mt-0.5 text-[11px] font-bold text-black">
                <span
                  className={`inline-block w-2 h-2 rounded-full border border-black ${
                    wsConnected ? "bg-[#171e19]" : "bg-white"
                  }`}
                  aria-hidden="true"
                />
                <span>{wsConnected ? "LIVE STREAM" : "RECONNECTING"}</span>
                <span className="font-mono opacity-80">· seq #{lastSeq}</span>
              </div>
            </div>
          </div>

          {/* Center: Bold Satoshi desktop links */}
          <nav
            aria-label="Quick section jump"
            className="hidden md:flex items-center gap-5 text-sm font-bold text-black"
          >
            {(
              [
                ["feed", "Feed"],
                ["predict", "Predict"],
                ["board", "Leaderboard"],
                ["chat", "Chat"],
                ["ask", "Ask AI"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => jumpToTab(id)}
                className={`py-1 transition-all cursor-pointer border-b-2 ${
                  tab === id
                    ? "border-black font-black"
                    : "border-transparent hover:border-black"
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Right: Action controls */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleToggleWicketAlerts}
              aria-pressed={alertsEnabled}
              aria-label="Toggle wicket push notifications"
              className={`nb-btn px-2.5 sm:px-3 py-1.5 text-[11px] font-bold cursor-pointer whitespace-nowrap ${
                alertsEnabled
                  ? "bg-[#171e19] text-[#ffe17c]"
                  : "bg-white text-black"
              }`}
            >
              {alertsEnabled ? "🔔 ON" : "🔕 Alerts"}
            </button>

            {user?.role === "admin" && (
              <button
                type="button"
                onClick={handleSimulateBall}
                className="nb-btn px-2.5 sm:px-3 py-1.5 bg-[#b7c6c2] text-black text-[11px] font-extrabold uppercase cursor-pointer whitespace-nowrap"
              >
                + Sim Ball
              </button>
            )}

            {user ? (
              <div className="flex items-center gap-2">
                <span className="hidden sm:inline-block px-2.5 py-1 bg-white border-2 border-black rounded-lg text-[11px] font-bold text-black">
                  {user.name} · {user.role}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="nb-btn px-3 py-1.5 bg-black text-white text-[11px] font-bold cursor-pointer whitespace-nowrap"
                >
                  Log out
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
                  className="hidden sm:inline-flex nb-btn px-3 py-1.5 bg-white text-black text-xs font-bold cursor-pointer"
                >
                  Log in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setAuthMode("signup");
                  }}
                  className="nb-btn px-3 sm:px-4 py-1.5 bg-black text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  Sign up
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Banners: Offline & Wicket Alerts */}
      {(isOffline || alertBanner) && (
        <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-4 space-y-2">
          {isOffline && (
            <div
              role="status"
              className="nb-card bg-white text-black rounded-xl px-4 py-2.5 text-xs font-bold flex items-center gap-2"
            >
              <span className="px-2 py-0.5 bg-[#ffe17c] border-2 border-black rounded-lg text-[10px] uppercase font-black">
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
              className="nb-card bg-[#171e19] text-[#ffe17c] rounded-xl px-4 py-2.5 text-xs font-extrabold flex items-center gap-2"
            >
              <span>🚨</span>
              <span>{alertBanner}</span>
            </div>
          )}
        </div>
      )}

      {/* Hero Section with Radial Dot Pattern + Browser Mockup Live Scoreboard */}
      <section className="nb-dots border-b-2 border-black py-8 sm:py-12 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          {/* Left Column */}
          <div className="lg:col-span-6 space-y-5">
            <span className="inline-flex items-center gap-2 px-3.5 py-1.5 bg-white border-2 border-black rounded-full text-xs font-bold text-black nb-shadow-4">
              <span className="w-2 h-2 rounded-full bg-[#171e19]" />
              <span>NEW: LIVE BALL REPLAY + GROUNDED AI</span>
            </span>

            <h1 className="nb-heading text-5xl sm:text-6xl xl:text-7xl font-extrabold text-black leading-[0.95] uppercase">
              Every Ball.
              <br />
              <span className="nb-stroke-text">Instant</span> Live.
            </h1>

            <p className="text-sm sm:text-base font-medium text-black max-w-lg leading-relaxed">
              Built for millions of fans on mobile. Sub-second WebSocket fan-out,
              gap-free reconnect replay, pre-over run predictions, moderated fan
              chat, and strictly grounded AI commentary.
            </p>

            <div className="flex flex-wrap items-center gap-4 pt-1">
              <button
                type="button"
                onClick={() => jumpToTab("feed")}
                className="nb-btn-lg bg-black text-white px-7 py-3.5 text-sm font-bold cursor-pointer"
              >
                Open Live Feed →
              </button>
              <button
                type="button"
                onClick={() => jumpToTab("predict")}
                className="nb-btn bg-white text-black px-6 py-3.5 text-sm font-bold cursor-pointer"
              >
                Predict Next Over
              </button>
            </div>
          </div>

          {/* Right Column: Browser Mockup Dashboard (Live Scoreboard) */}
          <div className="lg:col-span-6">
            <div className="bg-white border-2 border-black rounded-2xl nb-shadow-12 overflow-hidden">
              {/* Browser Chrome Header */}
              <div className="bg-black px-4 py-2.5 flex items-center justify-between gap-2 border-b-2 border-black">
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
                <span className="text-[11px] font-mono text-[#b7c6c2] truncate">
                  krikbuzz.live/ws?matchId={matchId}&amp;since={lastSeq}
                </span>
                <span className="px-2 py-0.5 bg-[#ffe17c] text-black text-[10px] font-extrabold rounded border border-black uppercase shrink-0">
                  {wsConnected ? "LIVE" : "SYNC"}
                </span>
              </div>

              {/* Dashboard Body */}
              <div className="p-4 sm:p-5 space-y-4">
                {loading && (
                  <div
                    role="status"
                    className="bg-[#f4f4f5] border-2 border-black rounded-xl p-8 text-center text-sm font-bold text-black animate-pulse"
                  >
                    Loading live match centre...
                  </div>
                )}

                {!loading && loadError && (
                  <div
                    role="alert"
                    className="bg-[#f4f4f5] border-2 border-black rounded-xl p-5 text-center space-y-3"
                  >
                    <p className="text-sm font-extrabold text-black">
                      {loadError}
                    </p>
                    <p className="text-xs font-medium text-[#272727]">
                      Start backend:{" "}
                      <code className="bg-white border border-black px-1.5 py-0.5 rounded">
                        npm --prefix apps/krikbuzz-server start
                      </code>
                    </p>
                    <button
                      type="button"
                      onClick={fetchInitialData}
                      className="nb-btn px-4 py-2 bg-black text-white text-xs font-bold cursor-pointer"
                    >
                      Retry Connection
                    </button>
                  </div>
                )}

                {!loading && match && (
                  <section aria-label="Live scoreboard" aria-live="polite" className="space-y-3">
                    {/* Primary Charcoal Score Panel */}
                    <div className="bg-[#171e19] text-white border-2 border-black rounded-xl p-4 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <div className="inline-block px-2 py-0.5 bg-[#ffe17c] text-black text-[10px] font-extrabold rounded uppercase mb-1.5">
                          {match.status} · INNINGS {match.currentInnings}
                        </div>
                        <h2 className="nb-heading text-xl sm:text-2xl font-extrabold uppercase leading-tight truncate">
                          {match.battingTeam}
                        </h2>
                        <p className="text-xs text-[#b7c6c2] font-medium mt-0.5 truncate">
                          vs {match.bowlingTeam}
                        </p>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <div className="nb-heading text-4xl sm:text-5xl font-extrabold text-[#ffe17c] leading-none">
                          {match.runs}/{match.wickets}
                        </div>
                        <div className="text-xs font-bold text-white mt-1.5">
                          {match.overs} ov · RR {match.runRate.toFixed(2)}
                        </div>
                        {match.target && (
                          <div className="text-[11px] font-extrabold text-[#b7c6c2] mt-0.5">
                            Target {match.target}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Sage Crease Matchup Panels */}
                    <div className="grid grid-cols-2 gap-3">
                      <div className="bg-[#b7c6c2] border-2 border-black rounded-xl p-3">
                        <div className="text-[10px] font-extrabold uppercase text-[#171e19]">
                          At the Crease
                        </div>
                        <div className="text-sm font-black text-black truncate mt-0.5">
                          {match.striker || "—"}*
                        </div>
                        <div className="text-xs font-bold text-[#171e19] truncate">
                          {match.nonStriker || "—"}
                        </div>
                      </div>
                      <div className="bg-[#b7c6c2] border-2 border-black rounded-xl p-3">
                        <div className="text-[10px] font-extrabold uppercase text-[#171e19]">
                          Bowling Attack
                        </div>
                        <div className="text-sm font-black text-black truncate mt-0.5">
                          {match.bowler || "—"}
                        </div>
                        <div className="text-xs font-bold text-[#171e19]">
                          Over #{match.nextUnlockableOver} open next
                        </div>
                      </div>
                    </div>

                    {/* Recent Deliveries Strip */}
                    <div className="bg-white border-2 border-black rounded-xl px-3 py-2.5 flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold uppercase text-black shrink-0">
                        Recent Balls
                      </span>
                      <div className="flex items-center gap-1.5 overflow-x-auto">
                        {stripBalls.length === 0 ? (
                          <span className="text-xs font-medium text-[#272727]">
                            Awaiting first ball...
                          </span>
                        ) : (
                          stripBalls.map((b) => {
                            const badge = getBallBadge(b);
                            return (
                              <span
                                key={b.seq}
                                title={`seq #${b.seq}`}
                                style={badge.style}
                                className="w-7 h-7 rounded-full border-2 border-black flex items-center justify-center text-[11px] font-black shrink-0"
                              >
                                {badge.label}
                              </span>
                            );
                          })
                        )}
                      </div>
                    </div>
                  </section>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Infinite Charcoal Social Proof / Capabilities Marquee */}
      <div className="bg-[#171e19] border-b-2 border-black py-3.5 overflow-hidden select-none">
        <div className="nb-marquee-track">
          {[...MARQUEE_ITEMS, ...MARQUEE_ITEMS].map((item, idx) => (
            <span
              key={`${item}-${idx}`}
              className="nb-heading text-lg sm:text-xl font-extrabold uppercase text-[#b7c6c2] opacity-50 mx-8 whitespace-nowrap"
            >
              {item} <span className="text-[#ffe17c] ml-6">●</span>
            </span>
          ))}
        </div>
      </div>

      {/* Main Live Match Workbench */}
      {!loading && match && (
        <section
          ref={workbenchRef}
          aria-label="Interactive match centre"
          className="bg-white border-b-2 border-black py-8 sm:py-10 px-4 sm:px-6"
        >
          <div className="max-w-6xl mx-auto space-y-5">
            {/* G2: Innings AI Highlights Cards */}
            {summaries.length > 0 && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {summaries.map((sum) => (
                  <section
                    key={sum.innings}
                    aria-label={`Innings ${sum.innings} AI summary`}
                    className={`nb-card-lg rounded-2xl p-4 sm:p-5 ${
                      sum.innings === 1 ? "bg-[#ffe17c]" : "bg-[#b7c6c2]"
                    }`}
                  >
                    <div className="inline-block px-2.5 py-0.5 bg-white border-2 border-black rounded-full text-[10px] font-extrabold uppercase mb-2">
                      AI Innings {sum.innings} Summary
                    </div>
                    <h3 className="nb-heading text-xl font-extrabold text-black mb-2">
                      {sum.team} · {sum.totalRuns}/{sum.totalWickets} ({sum.overs})
                    </h3>
                    <ul className="space-y-1.5 text-xs sm:text-sm font-bold text-black list-disc pl-5">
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
                <h2 className="nb-heading text-2xl sm:text-3xl font-extrabold uppercase text-black">
                  Live Match Workbench
                </h2>
                <p className="text-xs sm:text-sm font-medium text-[#272727]">
                  Switch tabs to follow commentary, predict overs, chat with fans, or ask the match AI.
                </p>
              </div>
              <nav
                aria-label="Match centre sections"
                className="flex flex-wrap gap-2"
              >
                {(
                  [
                    ["feed", "Ball Feed"],
                    ["predict", "Predictions"],
                    ["board", "Leaderboard"],
                    ["chat", "Fan Chat"],
                    ["ask", "Ask Match"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setTab(id)}
                    aria-current={tab === id ? "page" : undefined}
                    className={`nb-btn px-3.5 py-2 text-xs font-extrabold whitespace-nowrap cursor-pointer ${
                      tab === id
                        ? "bg-black text-[#ffe17c]"
                        : "bg-white text-black hover:bg-[#ffe17c]"
                    }`}
                  >
                    {label}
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
                    <div className="flex items-center justify-between border-b-2 border-black pb-2.5">
                      <h3 className="nb-heading text-xl font-extrabold uppercase text-black">
                        Ball-by-Ball Feed
                      </h3>
                      <span className="px-2.5 py-0.5 bg-[#ffe17c] border-2 border-black rounded-lg text-[11px] font-extrabold text-black">
                        {balls.length} Balls Synced
                      </span>
                    </div>

                    {recentBalls.length === 0 ? (
                      <div className="bg-[#f4f4f5] border-2 border-dashed border-[#272727] rounded-xl p-10 text-center text-sm font-bold text-black">
                        Waiting for the first delivery...
                      </div>
                    ) : (
                      <div className="space-y-2.5 max-h-[460px] overflow-y-auto pr-1">
                        {recentBalls.map((ball) => {
                          const badge = getBallBadge(ball);
                          return (
                            <article
                              key={ball.seq}
                              className="flex items-start gap-3 bg-white border-2 border-black rounded-xl p-3"
                            >
                              <div
                                style={badge.style}
                                className="w-10 h-10 rounded-full border-2 border-black flex items-center justify-center text-sm font-black shrink-0"
                              >
                                {badge.label}
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-[#272727]">
                                  <span className="font-mono">
                                    Ov {ball.over - 1}.{ball.ballInOver} · seq #{ball.seq}
                                  </span>
                                  <span className="px-2 py-0.5 bg-[#171e19] text-[#ffe17c] rounded font-extrabold tabular-nums">
                                    {ball.totalRuns}/{ball.totalWickets}
                                  </span>
                                </div>
                                <p className="text-sm font-bold text-black mt-1 leading-snug">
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
                    className="nb-card-lg bg-[#ffe17c] rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-black pb-3">
                      <div>
                        <span className="inline-block px-2 py-0.5 bg-white border-2 border-black rounded-lg text-[10px] font-extrabold uppercase mb-1">
                          Locked on Ball 1
                        </span>
                        <h3 className="nb-heading text-2xl font-extrabold uppercase text-black">
                          Predict Innings {match.currentInnings}, Over{" "}
                          {match.nextUnlockableOver}
                        </h3>
                      </div>
                      <div className="px-3 py-1.5 bg-[#171e19] text-[#ffe17c] border-2 border-black rounded-xl text-xs font-extrabold">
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
                                ? "bg-[#171e19] text-[#ffe17c]"
                                : "bg-white text-black hover:bg-[#b7c6c2]"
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
                        className="nb-card bg-white text-black rounded-xl px-3 py-2 text-xs font-extrabold"
                      >
                        ✅ {predFeedback}
                      </p>
                    )}
                    {predError && (
                      <p
                        role="alert"
                        className="nb-card bg-[#171e19] text-[#ffe17c] rounded-xl px-3 py-2 text-xs font-extrabold"
                      >
                        ⚠️ {predError}
                      </p>
                    )}

                    {myPredictions.length > 0 && (
                      <div className="pt-2 space-y-2">
                        <h4 className="text-xs font-extrabold uppercase text-black">
                          Your Prediction Ledger
                        </h4>
                        <div className="space-y-1.5">
                          {myPredictions.slice(0, 6).map((p) => (
                            <div
                              key={p.id}
                              className="flex justify-between items-center bg-white border-2 border-black rounded-xl px-3 py-2 text-xs font-bold text-black"
                            >
                              <span>
                                Inn {p.innings} · Over {p.over}:{" "}
                                <strong className="font-black">
                                  {p.bucket}
                                </strong>
                              </span>
                              <span className="px-2 py-0.5 rounded bg-[#b7c6c2] border border-black font-extrabold">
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
                    <div className="flex items-center justify-between border-b-2 border-black pb-2.5">
                      <h3 className="nb-heading text-xl font-extrabold uppercase text-black">
                        Live Leaderboard
                      </h3>
                      <span className="px-2.5 py-0.5 bg-[#b7c6c2] border-2 border-black rounded-lg text-[11px] font-extrabold text-black">
                        {leaderboard.length} Fans
                      </span>
                    </div>

                    {leaderboard.length === 0 ? (
                      <div className="bg-[#f4f4f5] border-2 border-dashed border-[#272727] rounded-xl p-8 text-center text-sm font-bold text-black">
                        No predictions scored yet. Place the first prediction!
                      </div>
                    ) : (
                      <ol className="space-y-2.5">
                        {leaderboard.map((row) => (
                          <li
                            key={row.userId}
                            className={`flex items-center justify-between border-2 border-black rounded-xl px-4 py-3 ${
                              row.rank === 1
                                ? "bg-[#ffe17c] nb-shadow-4"
                                : row.rank === 2
                                  ? "bg-[#b7c6c2]"
                                  : "bg-white"
                            }`}
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="w-8 h-8 bg-black text-[#ffe17c] rounded-lg flex items-center justify-center text-xs font-extrabold shrink-0">
                                #{row.rank}
                              </span>
                              <span className="text-sm font-extrabold text-black truncate">
                                {row.name}
                              </span>
                            </div>
                            <div className="text-right tabular-nums shrink-0">
                              <span className="text-sm font-black text-black">
                                {row.points} pts
                              </span>
                              <span className="block text-[10px] font-bold text-[#171e19]">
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
                    <div className="flex items-center justify-between border-b-2 border-black pb-2.5">
                      <h3 className="nb-heading text-xl font-extrabold uppercase text-black">
                        Moderated Fan Chat
                      </h3>
                      <span className="px-2 py-0.5 bg-[#ffe17c] border-2 border-black rounded-lg text-[10px] font-extrabold text-black">
                        5 msgs / 10s
                      </span>
                    </div>

                    <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                      {chatMessages.length === 0 ? (
                        <div className="bg-[#f4f4f5] border-2 border-dashed border-[#272727] rounded-xl p-8 text-center text-xs font-bold text-black">
                          No messages yet. Cheer for your team!
                        </div>
                      ) : (
                        chatMessages.map((msg) => (
                          <div
                            key={msg.id}
                            className="bg-[#b7c6c2] border-2 border-black rounded-xl px-3.5 py-2 text-xs sm:text-sm"
                          >
                            <span className="font-black text-black">
                              {msg.userName}:{" "}
                            </span>
                            <span className="font-medium text-black">
                              {msg.text}
                            </span>
                          </div>
                        ))
                      )}
                    </div>

                    {chatError && (
                      <p
                        role="alert"
                        className="nb-card bg-[#171e19] text-[#ffe17c] rounded-xl px-3 py-2 text-xs font-bold"
                      >
                        {chatError}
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
                        className="flex-1 bg-white border-2 border-black rounded-xl px-3.5 py-2.5 text-sm font-medium text-black focus:outline-none focus:bg-[#ffe17c]"
                      />
                      <button
                        type="submit"
                        disabled={chatBusy}
                        className="nb-btn px-5 py-2.5 bg-black text-white text-xs font-extrabold uppercase cursor-pointer disabled:opacity-50"
                      >
                        Send
                      </button>
                    </form>
                  </section>
                )}

                {/* Tab: Ask the Match + Voice (Bonus) */}
                {tab === "ask" && (
                  <section
                    aria-label="Ask the match AI"
                    className="nb-card-lg bg-[#b7c6c2] rounded-2xl p-5 space-y-4"
                  >
                    <div className="flex items-center justify-between border-b-2 border-black pb-2.5">
                      <h3 className="nb-heading text-xl font-extrabold uppercase text-black">
                        Ask The Match AI
                      </h3>
                      <span className="px-2 py-0.5 bg-white border-2 border-black rounded-lg text-[10px] font-extrabold text-black">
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
                          className="nb-btn px-3 py-1.5 bg-white hover:bg-[#ffe17c] text-black text-xs font-bold cursor-pointer"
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
                        className="flex-1 bg-white border-2 border-black rounded-xl px-3.5 py-2.5 text-sm font-medium text-black focus:outline-none focus:bg-[#ffe17c]"
                      />
                      {speechSupported && (
                        <button
                          type="button"
                          onClick={handleToggleVoice}
                          aria-label={
                            listening ? "Stop voice input" : "Ask with voice"
                          }
                          aria-pressed={listening}
                          className={`nb-btn px-3.5 py-2.5 text-sm font-bold cursor-pointer ${
                            listening
                              ? "bg-[#ffe17c] text-black"
                              : "bg-white text-black"
                          }`}
                        >
                          {listening ? "⏹" : "🎤"}
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={askBusy}
                        className="nb-btn px-5 py-2.5 bg-black text-white text-xs font-extrabold uppercase cursor-pointer disabled:opacity-50"
                      >
                        Ask
                      </button>
                    </form>

                    {askBusy && (
                      <p
                        role="status"
                        className="text-xs font-bold text-black animate-pulse"
                      >
                        Checking stored match data...
                      </p>
                    )}
                    {askError && (
                      <p
                        role="alert"
                        className="nb-card bg-[#171e19] text-[#ffe17c] rounded-xl px-3 py-2 text-xs font-bold"
                      >
                        {askError}
                      </p>
                    )}
                    {askAnswer && (
                      <div
                        role="status"
                        className="nb-card bg-[#171e19] text-white rounded-xl p-4 text-sm font-bold leading-relaxed"
                      >
                        <div className="text-[10px] font-extrabold uppercase text-[#ffe17c] mb-1">
                          Verified Answer
                        </div>
                        {askAnswer}
                      </div>
                    )}
                  </section>
                )}
              </div>

              {/* Right Persistent Side Rail */}
              <aside className="lg:col-span-4 space-y-4">
                <div className="nb-card bg-[#ffe17c] rounded-2xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="nb-heading text-lg font-extrabold uppercase text-black">
                      Quick Predict
                    </h4>
                    <span className="px-2 py-0.5 bg-white border-2 border-black rounded text-[10px] font-extrabold">
                      Ov {match.nextUnlockableOver}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-black">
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
                            ? "bg-black text-[#ffe17c]"
                            : "bg-white text-black"
                        }`}
                      >
                        {bucket}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="nb-card bg-white rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <h4 className="nb-heading text-lg font-extrabold uppercase text-black">
                      Top Predictors
                    </h4>
                    <button
                      type="button"
                      onClick={() => setTab("board")}
                      className="text-xs font-extrabold underline text-black cursor-pointer"
                    >
                      View all
                    </button>
                  </div>
                  {leaderboard.length === 0 ? (
                    <p className="text-xs font-medium text-[#272727]">
                      Scores appear after the first completed over.
                    </p>
                  ) : (
                    <div className="space-y-1.5">
                      {leaderboard.slice(0, 3).map((row) => (
                        <div
                          key={row.userId}
                          className="flex items-center justify-between bg-[#f4f4f5] border-2 border-black rounded-lg px-2.5 py-1.5 text-xs font-bold text-black"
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
      <section className="bg-white border-b-2 border-black py-12 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-[#f4f4f5] border-2 border-dashed border-[#272727] rounded-3xl p-6 sm:p-8 opacity-75">
            <span className="inline-block px-3 py-1 bg-white border-2 border-black rounded-full text-xs font-extrabold uppercase mb-4">
              Legacy Scoreboards
            </span>
            <h3 className="nb-heading text-2xl sm:text-3xl font-extrabold text-black mb-4">
              Lagging feeds break the moment.
            </h3>
            <ul className="space-y-2.5 text-sm font-bold text-[#272727]">
              <li>✕ Blind polling drops wickets on flaky mobile networks</li>
              <li>✕ Global scans stall when thousands open one match</li>
              <li>✕ Chat floods with spam and unmoderated abuse</li>
              <li>✕ AI wrappers hallucinate runs, averages, and trivia</li>
            </ul>
          </div>

          <div className="nb-card-lg bg-[#ffe17c] rounded-3xl p-6 sm:p-8">
            <span className="inline-block px-3 py-1 bg-black text-[#ffe17c] border-2 border-black rounded-full text-xs font-extrabold uppercase mb-4">
              Krikbuzz Live
            </span>
            <h3 className="nb-heading text-2xl sm:text-3xl font-extrabold text-black mb-4">
              Deterministic speed. Real fun.
            </h3>
            <ul className="space-y-2.5 text-sm font-bold text-black">
              <li>✓ Strict seq replay fills every missed ball in order</li>
              <li>✓ Per-match WS rooms + Redis Pub/Sub scale horizontally</li>
              <li>✓ 5/10s rate limit + instant HTTP 422 abuse moderation</li>
              <li>✓ Numeric grounding guard blocks invented AI numbers</li>
            </ul>
          </div>
        </div>
      </section>

      {/* 3-Column Feature Grid */}
      <section className="nb-dots border-b-2 border-black py-12 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto space-y-6">
          <div className="text-center max-w-2xl mx-auto">
            <h2 className="nb-heading text-3xl sm:text-4xl font-extrabold uppercase text-black">
              Engineered for Match-Day Spikes
            </h2>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
            {FEATURE_CARDS.map((card) => (
              <div
                key={card.title}
                className="nb-feature-card nb-card bg-white rounded-2xl p-5 space-y-3"
              >
                <div className="nb-icon-box w-14 h-14 bg-[#b7c6c2] border-2 border-black rounded-xl flex items-center justify-center text-2xl transition-colors">
                  {card.icon}
                </div>
                <h3 className="nb-heading text-2xl font-extrabold text-black">
                  {card.title}
                </h3>
                <p className="text-sm font-medium text-[#272727] leading-relaxed">
                  {card.body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Dark Mode: How Reconnect Replay Works */}
      <section className="bg-[#171e19] text-white border-b-2 border-black py-12 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto space-y-8">
          <div className="text-center">
            <h2 className="nb-heading text-3xl sm:text-4xl font-extrabold uppercase text-white">
              How Reconnect Replay Works
            </h2>
          </div>
          <div className="relative grid grid-cols-1 md:grid-cols-3 gap-8">
            <div
              aria-hidden="true"
              className="hidden md:block absolute top-12 left-[16%] right-[16%] h-1 bg-[#272727]"
            />
            {[
              {
                num: "01",
                title: "Queue Live Frames",
                desc: "Socket joins room immediately and buffers any live balls arriving during handshake.",
                borderColor: "#b7c6c2",
              },
              {
                num: "02",
                title: "Replay Missed Seq",
                desc: "Postgres returns every ball with seq > since in strict ascending order.",
                borderColor: "#ffe17c",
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
                  className="w-24 h-24 rounded-full bg-[#171e19] border-4 flex items-center justify-center nb-heading text-3xl font-extrabold text-white z-10"
                >
                  {step.num}
                </div>
                <h3 className="nb-heading text-xl font-extrabold text-[#ffe17c]">
                  {step.title}
                </h3>
                <p className="text-sm text-[#b7c6c2] max-w-xs font-medium">
                  {step.desc}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3-Column Use Case Personas Bento */}
      <section className="bg-white border-b-2 border-black py-12 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-5">
          <div className="nb-card bg-[#b7c6c2] rounded-2xl p-6 space-y-3">
            <span className="inline-block px-3 py-1 bg-white border-2 border-black rounded-full text-xs font-extrabold uppercase text-black">
              Fans
            </span>
            <h3 className="nb-heading text-2xl font-extrabold text-black">
              Never Miss a Wicket
            </h3>
            <p className="text-sm font-medium text-black">
              Live mobile scoreboard, wicket push alerts, offline PWA cache, and
              friendly over predictions.
            </p>
          </div>
          <div className="nb-card-lg bg-[#ffe17c] rounded-2xl p-6 space-y-3">
            <span className="inline-block px-3 py-1 bg-white border-2 border-black rounded-full text-xs font-extrabold uppercase text-black">
              Admins
            </span>
            <h3 className="nb-heading text-2xl font-extrabold text-black">
              Control Live Demos
            </h3>
            <p className="text-sm font-medium text-black">
              Server-enforced admin role unlocks ball simulation, safe fan-chat
              moderation, and repeatable benchmarks.
            </p>
          </div>
          <div className="nb-card bg-[#272727] text-white rounded-2xl p-6 space-y-3">
            <span className="inline-block px-3 py-1 bg-white border-2 border-black rounded-full text-xs font-extrabold uppercase text-black">
              Engineers
            </span>
            <h3 className="nb-heading text-2xl font-extrabold text-white">
              Scale Without Sweat
            </h3>
            <p className="text-sm font-medium text-[#b7c6c2]">
              Docker Compose runs 2 hub instances backed by Redis Pub/Sub and
              PostgreSQL transactional sequencing.
            </p>
          </div>
        </div>
      </section>

      {/* Testimonials Strip (Asymmetric Corners) */}
      <section className="bg-[#b7c6c2] border-b-2 border-black py-12 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-3 gap-5">
          {TESTIMONIALS.map((t) => (
            <blockquote
              key={t.name}
              className="nb-card bg-white rounded-tr-3xl rounded-bl-3xl rounded-tl-[2px] rounded-br-[2px] p-6 space-y-3"
            >
              <div
                aria-label="5 out of 5 stars"
                className="text-lg tracking-widest"
                style={{ color: "#ffbc2e" }}
              >
                ★★★★★
              </div>
              <p className="text-sm font-bold text-black leading-relaxed">
                &ldquo;{t.quote}&rdquo;
              </p>
              <footer className="text-xs font-extrabold text-[#171e19] uppercase">
                {t.name} · {t.role}
              </footer>
            </blockquote>
          ))}
        </div>
      </section>

      {/* Final CTA */}
      <section className="nb-dots border-b-2 border-black py-12 px-4 sm:px-6 text-center">
        <div className="max-w-3xl mx-auto space-y-5">
          <h2 className="nb-heading text-4xl sm:text-5xl font-extrabold uppercase text-black leading-tight">
            Ready for the Next Over?
          </h2>
          <p className="text-sm sm:text-base font-bold text-black">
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
              className="nb-btn-lg bg-black text-white px-8 py-4 text-sm font-extrabold uppercase cursor-pointer"
            >
              {user ? "Make a Prediction" : "Create Free Fan Account"}
            </button>
          </div>
        </div>
      </section>

      {/* 4-Column Charcoal Footer */}
      <footer className="bg-[#171e19] text-white py-10 px-4 sm:px-6">
        <div className="max-w-6xl mx-auto grid grid-cols-2 md:grid-cols-4 gap-8 text-xs">
          <div className="space-y-2 col-span-2 md:col-span-1">
            <div className="nb-heading text-xl font-extrabold text-[#ffe17c] uppercase">
              Krikbuzz Live
            </div>
            <p className="text-[#b7c6c2] font-medium leading-relaxed">
              Part of CricPulse — real-time cricket scoring, replay, and grounded
              AI commentary.
            </p>
          </div>
          <div className="space-y-1.5">
            <h4 className="font-extrabold uppercase text-[#ffe17c] mb-2">
              Match Centre
            </h4>
            <button
              type="button"
              onClick={() => jumpToTab("feed")}
              className="block text-[#b7c6c2] hover:text-white cursor-pointer"
            >
              Ball-by-Ball Feed
            </button>
            <button
              type="button"
              onClick={() => jumpToTab("predict")}
              className="block text-[#b7c6c2] hover:text-white cursor-pointer"
            >
              Over Predictions
            </button>
            <button
              type="button"
              onClick={() => jumpToTab("board")}
              className="block text-[#b7c6c2] hover:text-white cursor-pointer"
            >
              Leaderboard
            </button>
          </div>
          <div className="space-y-1.5">
            <h4 className="font-extrabold uppercase text-[#ffe17c] mb-2">
              Platform
            </h4>
            <div className="text-[#b7c6c2]">WebSocket Replay</div>
            <div className="text-[#b7c6c2]">Redis Pub/Sub (G1)</div>
            <div className="text-[#b7c6c2]">Offline PWA Mode</div>
          </div>
          <div className="space-y-2">
            <h4 className="font-extrabold uppercase text-[#ffe17c]">Connect</h4>
            <div className="flex gap-2">
              {["X", "GH", "YT"].map((label) => (
                <span
                  key={label}
                  className="w-10 h-10 bg-[#272727] border-2 border-[#b7c6c2] rounded-lg flex items-center justify-center font-extrabold text-white hover:bg-[#ffe17c] hover:text-black hover:border-black transition-colors cursor-default"
                >
                  {label}
                </span>
              ))}
            </div>
          </div>
        </div>
      </footer>

      {/* Auth Modal (Neo-Brutalist) */}
      {authMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={authMode === "signup" ? "Sign up" : "Log in"}
          className="fixed inset-0 bg-black/70 z-[600] flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleAuthSubmit}
            className="nb-card-lg w-full max-w-sm bg-white rounded-2xl p-6 space-y-4 text-black"
          >
            <div className="flex items-center justify-between border-b-2 border-black pb-2">
              <h3 className="nb-heading text-2xl font-extrabold uppercase text-black">
                {authMode === "signup" ? "Create Fan Account" : "Log in"}
              </h3>
              <button
                type="button"
                onClick={() => setAuthMode(null)}
                aria-label="Close auth dialog"
                className="w-8 h-8 bg-[#ffe17c] border-2 border-black rounded-lg font-black text-black cursor-pointer"
              >
                ✕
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
                className="w-full bg-white border-2 border-black rounded-xl px-3.5 py-2.5 text-sm font-medium text-black focus:outline-none focus:bg-[#ffe17c]"
              />
            )}
            <input
              type="email"
              required
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              placeholder="Email"
              aria-label="Email"
              className="w-full bg-white border-2 border-black rounded-xl px-3.5 py-2.5 text-sm font-medium text-black focus:outline-none focus:bg-[#ffe17c]"
            />
            <input
              type="password"
              required
              minLength={6}
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              placeholder="Password (min 6 chars)"
              aria-label="Password"
              className="w-full bg-white border-2 border-black rounded-xl px-3.5 py-2.5 text-sm font-medium text-black focus:outline-none focus:bg-[#ffe17c]"
            />
            {authError && (
              <p
                role="alert"
                className="nb-card bg-[#171e19] text-[#ffe17c] rounded-xl px-3 py-2 text-xs font-bold"
              >
                {authError}
              </p>
            )}
            <button
              type="submit"
              disabled={authBusy}
              className="nb-btn w-full py-3 bg-black text-white text-sm font-extrabold uppercase cursor-pointer disabled:opacity-50"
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
