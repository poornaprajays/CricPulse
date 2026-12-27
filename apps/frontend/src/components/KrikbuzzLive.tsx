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
    const derivedWs =
      configuredWs || cleanApi.replace(/^http/i, "ws");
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

function getBallBadge(ball: KrikbuzzBall): { label: string; className: string } {
  if (ball.isWicket) {
    return { label: "W", className: "bg-rose-600 text-white border-rose-400" };
  }
  if (ball.extraType === "WIDE") {
    return { label: "WD", className: "bg-amber-600/80 text-white border-amber-400" };
  }
  if (ball.extraType === "NO_BALL") {
    return { label: "NB", className: "bg-orange-600/80 text-white border-orange-400" };
  }
  if (ball.runsBatter === 6) {
    return { label: "6", className: "bg-purple-600 text-white border-purple-400" };
  }
  if (ball.runsBatter === 4) {
    return { label: "4", className: "bg-emerald-600 text-white border-emerald-400" };
  }
  if (ball.totalRunsOnBall === 0) {
    return { label: "•", className: "bg-slate-800 text-slate-300 border-slate-600" };
  }
  return {
    label: String(ball.totalRunsOnBall),
    className: "bg-cyan-700/80 text-white border-cyan-500/60",
  };
}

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

  // Persist offline snapshot whenever match/balls update
  useEffect(() => {
    if (!match) return;
    safeLocalStorageSet(
      SNAPSHOT_KEY,
      JSON.stringify({ match, balls: balls.slice(-30), savedAt: new Date().toISOString() }),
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
      const startedOver = legalBalls === 0 ? 0 : Math.floor((legalBalls - 1) / 6) + 1;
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
        fetch(`${apiBase}/api/matches/${encodeURIComponent(matchId)}/balls?since=0`),
        fetch(`${apiBase}/api/matches/${encodeURIComponent(matchId)}/leaderboard`),
        fetch(`${apiBase}/api/matches/${encodeURIComponent(matchId)}/chat?limit=40`),
      ]);
      if (!mRes.ok) {
        throw new Error(`Match load failed (${mRes.status})`);
      }
      const mJson = await mRes.json();
      const loadedMatch: KrikbuzzMatch = mJson.match;
      setMatch(loadedMatch);

      const loadedSummaries: KrikbuzzInningsSummary[] = [];
      if (loadedMatch.innings1?.summary) loadedSummaries.push(loadedMatch.innings1.summary);
      if (loadedMatch.innings2?.summary) loadedSummaries.push(loadedMatch.innings2.summary);
      setSummaries(loadedSummaries);

      if (bRes.ok) {
        const bJson = await bRes.json();
        const ballList: KrikbuzzBall[] = Array.isArray(bJson.balls) ? bJson.balls : [];
        setBalls(ballList.slice(-80));
        const maxSeq = ballList.reduce((acc, b) => Math.max(acc, b.seq), 0);
        lastSeqRef.current = maxSeq;
        setLastSeq(maxSeq);
      }
      if (lRes.ok) {
        const lJson = await lRes.json();
        setLeaderboard(Array.isArray(lJson.leaderboard) ? lJson.leaderboard : []);
      }
      if (cRes.ok) {
        const cJson = await cRes.json();
        setChatMessages(Array.isArray(cJson.messages) ? cJson.messages : []);
      }
      setIsOffline(false);
    } catch (err) {
      // Bonus: fallback to cached offline scorecard snapshot if available.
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

  // Fetch user's predictions when signed in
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
        setMyPredictions(Array.isArray(json.predictions) ? json.predictions : []);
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
          } else if (msg.type === "leaderboard" && Array.isArray(msg.leaderboard)) {
            setLeaderboard(msg.leaderboard);
            fetchMyPredictions();
          } else if (msg.type === "innings_summary" && Array.isArray(msg.highlights)) {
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
      const endpoint = authMode === "signup" ? "/api/auth/signup" : "/api/auth/login";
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
  const nextOverPrediction = match
    ? myPredictions.find(
        (p) => p.innings === match.currentInnings && p.over === match.nextUnlockableOver,
      )
    : undefined;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto bg-slate-950 text-slate-100 p-3 sm:p-4">
      <div className="max-w-4xl mx-auto space-y-3 pb-10">
        {/* Top bar: status + auth + wicket alerts */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/80 border border-white/10 rounded-2xl px-3 py-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                wsConnected ? "bg-emerald-400 animate-pulse" : "bg-amber-400"
              }`}
              aria-hidden="true"
            />
            <span className="text-xs font-black uppercase tracking-wider truncate">
              Krikbuzz Live
            </span>
            <span className="text-[10px] font-mono text-slate-400">
              seq #{lastSeq}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={handleToggleWicketAlerts}
              aria-pressed={alertsEnabled}
              aria-label="Toggle wicket push notifications"
              className={`px-2.5 py-1 rounded-lg text-[10px] font-bold border transition-colors ${
                alertsEnabled
                  ? "bg-rose-500/20 text-rose-300 border-rose-500/40"
                  : "bg-slate-800 text-slate-300 border-white/10 hover:bg-slate-700"
              }`}
            >
              {alertsEnabled ? "🔔 Alerts ON" : "🔕 Wicket Alerts"}
            </button>

            {user?.role === "admin" && (
              <button
                type="button"
                onClick={handleSimulateBall}
                className="px-2.5 py-1 rounded-lg text-[10px] font-black uppercase bg-indigo-600 hover:bg-indigo-500 text-white"
              >
                + Sim Ball
              </button>
            )}

            {user ? (
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] font-bold text-slate-300">
                  {user.name} ({user.role})
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="px-2 py-1 rounded-lg text-[10px] font-bold bg-slate-800 hover:bg-slate-700 text-slate-300"
                >
                  Log out
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setAuthMode("login");
                  }}
                  className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-slate-800 hover:bg-slate-700 text-white"
                >
                  Log in
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setAuthMode("signup");
                  }}
                  className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  Sign up
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Offline / Wicket Alert banners */}
        {isOffline && (
          <div
            role="status"
            className="bg-amber-950/60 border border-amber-500/40 text-amber-200 text-xs font-semibold rounded-xl px-3 py-2"
          >
            Offline mode — showing last cached scorecard snapshot.
          </div>
        )}
        {alertBanner && (
          <div
            role="alert"
            className="bg-rose-950/80 border border-rose-500/50 text-rose-100 text-xs font-bold rounded-xl px-3 py-2"
          >
            {alertBanner}
          </div>
        )}

        {/* Loading / Error states */}
        {loading && (
          <div
            role="status"
            className="bg-slate-900 border border-white/10 rounded-2xl p-6 text-center text-sm text-slate-400 animate-pulse"
          >
            Loading live match centre...
          </div>
        )}

        {!loading && loadError && (
          <div
            role="alert"
            className="bg-rose-950/40 border border-rose-500/40 rounded-2xl p-4 text-center space-y-2"
          >
            <p className="text-sm font-semibold text-rose-200">{loadError}</p>
            <p className="text-xs text-slate-400">
              Start the backend with <code>npm --prefix apps/krikbuzz-server start</code>.
            </p>
            <button
              type="button"
              onClick={fetchInitialData}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white"
            >
              Retry
            </button>
          </div>
        )}

        {/* Scoreboard */}
        {!loading && match && (
          <>
            <section
              aria-label="Live scoreboard"
              aria-live="polite"
              className="bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950/50 border border-white/10 rounded-2xl p-4 shadow-xl"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-widest text-cyan-400">
                    {match.status} · Innings {match.currentInnings}
                  </p>
                  <h2 className="text-lg sm:text-xl font-black text-white leading-tight">
                    {match.battingTeam}
                  </h2>
                  <p className="text-xs text-slate-400">vs {match.bowlingTeam}</p>
                </div>
                <div className="text-right tabular-nums">
                  <div className="text-3xl sm:text-4xl font-black text-white leading-none">
                    {match.runs}/{match.wickets}
                  </div>
                  <div className="text-xs font-bold text-slate-300 mt-1">
                    {match.overs} ov · RR {match.runRate.toFixed(2)}
                  </div>
                  {match.target && (
                    <div className="text-[11px] font-bold text-amber-300 mt-0.5">
                      Target {match.target}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-3 pt-3 border-t border-white/10 flex flex-wrap justify-between gap-2 text-xs text-slate-300">
                <span>
                  Batters:{" "}
                  <strong className="text-white">
                    {match.striker || "—"}*
                  </strong>
                  {match.nonStriker ? `, ${match.nonStriker}` : ""}
                </span>
                <span>
                  Bowler:{" "}
                  <strong className="text-white">{match.bowler || "—"}</strong>
                </span>
              </div>
            </section>

            {/* G2: Innings AI Summaries (3 highlights each) */}
            {summaries.length > 0 && (
              <div className="space-y-2">
                {summaries.map((sum) => (
                  <section
                    key={sum.innings}
                    aria-label={`Innings ${sum.innings} AI summary`}
                    className="bg-indigo-950/30 border border-indigo-500/30 rounded-2xl p-3"
                  >
                    <h3 className="text-xs font-black uppercase tracking-wider text-indigo-300 mb-1.5">
                      Innings {sum.innings} AI Highlights · {sum.team} ({sum.totalRuns}/
                      {sum.totalWickets}, {sum.overs})
                    </h3>
                    <ul className="space-y-1 text-xs text-slate-200 list-disc pl-4">
                      {sum.highlights.map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}

            {/* Navigation tabs */}
            <nav
              aria-label="Match centre sections"
              className="flex gap-1 bg-slate-900 border border-white/10 rounded-xl p-1 overflow-x-auto"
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
                  className={`flex-1 min-w-[78px] px-2 py-2 rounded-lg text-xs font-black whitespace-nowrap transition-colors ${
                    tab === id
                      ? "bg-indigo-600 text-white"
                      : "text-slate-400 hover:text-white hover:bg-white/5"
                  }`}
                >
                  {label}
                </button>
              ))}
            </nav>

            {/* Tab: Ball-by-Ball Feed */}
            {tab === "feed" && (
              <section
                aria-label="Ball by ball feed"
                className="bg-slate-900 border border-white/10 rounded-2xl p-3 space-y-2"
              >
                {recentBalls.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-6">
                    Waiting for the first delivery...
                  </p>
                ) : (
                  recentBalls.map((ball) => {
                    const badge = getBallBadge(ball);
                    return (
                      <article
                        key={ball.seq}
                        className="flex items-start gap-2.5 border-b border-white/5 pb-2 last:border-b-0 last:pb-0"
                      >
                        <div
                          className={`w-8 h-8 rounded-full border flex items-center justify-center text-xs font-black shrink-0 ${badge.className}`}
                        >
                          {badge.label}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                            <span className="font-mono">
                              Ov {ball.over - 1}.{ball.ballInOver} · seq #{ball.seq}
                            </span>
                            <span className="tabular-nums font-bold text-slate-200">
                              {ball.totalRuns}/{ball.totalWickets}
                            </span>
                          </div>
                          <p className="text-xs text-slate-100 mt-0.5 leading-snug">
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
                  })
                )}
              </section>
            )}

            {/* Tab: Over Predictions */}
            {tab === "predict" && (
              <section
                aria-label="Over run predictions"
                className="bg-slate-900 border border-white/10 rounded-2xl p-4 space-y-3"
              >
                <div>
                  <h3 className="text-sm font-black text-white">
                    Predict Innings {match.currentInnings}, Over{" "}
                    {match.nextUnlockableOver}
                  </h3>
                  <p className="text-xs text-slate-400">
                    Locks the moment the over begins. Exact bucket ={" "}
                    <strong className="text-emerald-400">10 pts</strong>, adjacent
                    = <strong className="text-amber-300">3 pts</strong>.
                  </p>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {(["0-5", "6-10", "11+"] as const).map((bucket) => {
                    const selected = nextOverPrediction?.bucket === bucket;
                    return (
                      <button
                        key={bucket}
                        type="button"
                        disabled={predBusy || Boolean(nextOverPrediction)}
                        onClick={() => handlePredict(bucket)}
                        className={`py-3 rounded-xl font-black text-sm border transition-all ${
                          selected
                            ? "bg-emerald-600/30 border-emerald-400 text-emerald-200"
                            : "bg-slate-800 hover:bg-indigo-600 border-white/10 text-white disabled:opacity-50"
                        }`}
                      >
                        {bucket} runs
                      </button>
                    );
                  })}
                </div>

                {predFeedback && (
                  <p role="status" className="text-xs text-emerald-400 font-semibold">
                    {predFeedback}
                  </p>
                )}
                {predError && (
                  <p role="alert" className="text-xs text-rose-400 font-semibold">
                    {predError}
                  </p>
                )}

                {myPredictions.length > 0 && (
                  <div className="pt-2 border-t border-white/10 space-y-1">
                    <h4 className="text-[11px] font-black uppercase text-slate-400">
                      Your Predictions
                    </h4>
                    {myPredictions.slice(0, 6).map((p) => (
                      <div
                        key={p.id}
                        className="flex justify-between text-xs text-slate-200"
                      >
                        <span>
                          Inn {p.innings} Ov {p.over}: <strong>{p.bucket}</strong>
                        </span>
                        <span className="font-bold">
                          {p.scored
                            ? `${p.actualRuns} runs · +${p.points} pts`
                            : "Pending"}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            )}

            {/* Tab: Leaderboard */}
            {tab === "board" && (
              <section
                aria-label="Prediction leaderboard"
                className="bg-slate-900 border border-white/10 rounded-2xl p-4"
              >
                {leaderboard.length === 0 ? (
                  <p className="text-xs text-slate-400 text-center py-6">
                    No predictions scored yet. Place the first prediction!
                  </p>
                ) : (
                  <ol className="space-y-2">
                    {leaderboard.map((row) => (
                      <li
                        key={row.userId}
                        className="flex items-center justify-between bg-slate-800/60 border border-white/5 rounded-xl px-3 py-2 text-xs"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="font-black text-amber-400 w-6">
                            #{row.rank}
                          </span>
                          <span className="font-bold text-white truncate">
                            {row.name}
                          </span>
                        </div>
                        <div className="text-right tabular-nums">
                          <span className="font-black text-emerald-400">
                            {row.points} pts
                          </span>
                          <span className="text-[10px] text-slate-400 ml-2">
                            {row.exactHits} exact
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
                className="bg-slate-900 border border-white/10 rounded-2xl p-3 space-y-3"
              >
                <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                  {chatMessages.length === 0 ? (
                    <p className="text-xs text-slate-400 text-center py-6">
                      No messages yet. Cheer for your team!
                    </p>
                  ) : (
                    chatMessages.map((msg) => (
                      <div
                        key={msg.id}
                        className="bg-slate-800/70 rounded-xl px-3 py-2 text-xs"
                      >
                        <span className="font-black text-cyan-300">
                          {msg.userName}:{" "}
                        </span>
                        <span className="text-slate-100">{msg.text}</span>
                      </div>
                    ))
                  )}
                </div>

                {chatError && (
                  <p role="alert" className="text-xs text-rose-400 font-semibold">
                    {chatError}
                  </p>
                )}

                <form onSubmit={handleSendChat} className="flex gap-2">
                  <input
                    type="text"
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder={
                      user ? "Say something (5 msgs / 10s, moderated)..." : "Log in to chat..."
                    }
                    aria-label="Fan chat message"
                    className="flex-1 bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-400"
                  />
                  <button
                    type="submit"
                    disabled={chatBusy}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-black text-white disabled:opacity-50"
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
                className="bg-slate-900 border border-white/10 rounded-2xl p-4 space-y-3"
              >
                <div className="flex flex-wrap gap-1.5">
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
                      className="px-2.5 py-1 rounded-full bg-slate-800 hover:bg-slate-700 border border-white/10 text-[11px] font-semibold text-slate-200"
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
                    className="flex-1 bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-indigo-400"
                  />
                  {speechSupported && (
                    <button
                      type="button"
                      onClick={handleToggleVoice}
                      aria-label={listening ? "Stop voice input" : "Ask with voice"}
                      aria-pressed={listening}
                      className={`px-3 py-2 rounded-xl text-xs font-bold border ${
                        listening
                          ? "bg-rose-600 text-white border-rose-400 animate-pulse"
                          : "bg-slate-800 text-slate-200 border-white/10 hover:bg-slate-700"
                      }`}
                    >
                      {listening ? "⏹" : "🎤"}
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={askBusy}
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-xs font-black text-white disabled:opacity-50"
                  >
                    Ask
                  </button>
                </form>

                {askBusy && (
                  <p role="status" className="text-xs text-slate-400 animate-pulse">
                    Checking stored match data...
                  </p>
                )}
                {askError && (
                  <p role="alert" className="text-xs text-rose-400 font-semibold">
                    {askError}
                  </p>
                )}
                {askAnswer && (
                  <div
                    role="status"
                    className="bg-slate-950 border border-amber-500/30 rounded-xl p-3 text-xs text-slate-100 leading-relaxed"
                  >
                    {askAnswer}
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>

      {/* Auth Modal */}
      {authMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={authMode === "signup" ? "Sign up" : "Log in"}
          className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[600] flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleAuthSubmit}
            className="w-full max-w-sm bg-slate-900 border border-white/10 rounded-2xl p-5 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-white">
                {authMode === "signup" ? "Create Fan Account" : "Log in"}
              </h3>
              <button
                type="button"
                onClick={() => setAuthMode(null)}
                aria-label="Close auth dialog"
                className="text-slate-400 hover:text-white text-sm font-bold"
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
                className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
              />
            )}
            <input
              type="email"
              required
              value={authEmail}
              onChange={(e) => setAuthEmail(e.target.value)}
              placeholder="Email"
              aria-label="Email"
              className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
            />
            <input
              type="password"
              required
              minLength={6}
              value={authPassword}
              onChange={(e) => setAuthPassword(e.target.value)}
              placeholder="Password (min 6 chars)"
              aria-label="Password"
              className="w-full bg-slate-950 border border-white/15 rounded-xl px-3 py-2 text-xs text-white"
            />
            {authError && (
              <p role="alert" className="text-xs text-rose-400 font-semibold">
                {authError}
              </p>
            )}
            <button
              type="submit"
              disabled={authBusy}
              className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-xs font-black text-white disabled:opacity-50"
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
