import { useEffect, useRef, useState, useCallback } from "react";
import { Client, Session, Socket, Match } from "@heroiclabs/nakama-js";

// ── Config ───────────────────────────────────────────────────────────────────

const NAKAMA_HOST  = import.meta.env.VITE_NAKAMA_HOST  || "localhost";
const NAKAMA_PORT  = import.meta.env.VITE_NAKAMA_PORT  || "7350";
const SERVER_KEY   = import.meta.env.VITE_SERVER_KEY   || "defaultkey";
const USE_SSL      = import.meta.env.VITE_USE_SSL === "true";

// ── Types ────────────────────────────────────────────────────────────────────

export type Symbol = "X" | "O";
export type CellValue = Symbol | null;
export type GameStatus = "idle" | "matchmaking" | "waiting" | "playing" | "finished";

export interface PlayerInfo {
  userId: string;
  username: string;
  symbol: Symbol;
  presence: boolean;
}

export interface GameState {
  board: CellValue[];
  currentTurn: string;
  players: { [userId: string]: { userId: string; username: string; presence: boolean } };
  playerSymbols: { [userId: string]: Symbol };
  status: "waiting" | "playing" | "finished";
  winner: string | null;
  winningLine: number[] | null;
  moveCount: number;
  turnDeadline: number | null;
  timerSeconds: number;
}

export interface StatsData {
  wins: number;
  losses: number;
  draws: number;
  streak: number;
  bestStreak: number;
  totalGames: number;
}

export interface LeaderboardRecord {
  leaderboardId: string;
  ownerId: string;
  username: string;
  score: number;
  metadata: {
    losses?: number;
    draws?: number;
    totalGames?: number;
    bestStreak?: number;
  };
  rank: number;
}

// ── Hook ─────────────────────────────────────────────────────────────────────

export function useNakama() {
  const clientRef  = useRef<Client | null>(null);
  const sessionRef = useRef<Session | null>(null);
  const socketRef  = useRef<Socket | null>(null);
  const matchRef   = useRef<string | null>(null);

  const [status, setStatus]       = useState<GameStatus>("idle");
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [myUserId, setMyUserId]   = useState<string>("");
  const [username, setUsername]   = useState<string>("");
  const [error, setError]         = useState<string | null>(null);
  const [stats, setStats]         = useState<StatsData | null>(null);
  const [leaderboard, setLeaderboard] = useState<LeaderboardRecord[]>([]);
  const [isConnected, setIsConnected] = useState(false);

  // Initialise Nakama client once
  useEffect(() => {
    clientRef.current = new Client(SERVER_KEY, NAKAMA_HOST, NAKAMA_PORT, USE_SSL);
  }, []);

  // ── Auth ────────────────────────────────────────────────────────────────────

  const authenticate = useCallback(async (name: string) => {
    if (!clientRef.current) return;
    setError(null);

    try {
      // Use device ID stored in localStorage for persistent identity
      let deviceId = localStorage.getItem("lila_device_id");
      if (!deviceId) {
        deviceId = crypto.randomUUID();
        localStorage.setItem("lila_device_id", deviceId);
      }

      const session = await clientRef.current.authenticateDevice(deviceId, true, name);
      sessionRef.current = session;
      setMyUserId(session.user_id!);
      setUsername(name);

      // Open socket
      const socket = clientRef.current.createSocket(USE_SSL);
      socketRef.current = socket;

      socket.ondisconnect = () => {
        setIsConnected(false);
        setStatus("idle");
      };

      socket.onmatchdata = (data) => {
        handleMatchData(data);
      };

      await socket.connect(session, true);
      setIsConnected(true);
      setStatus("idle");

      // Fetch initial stats
      fetchStats();
    } catch (e: any) {
      setError(e.message || "Authentication failed");
    }
  }, []);

  // ── Matchmaking ─────────────────────────────────────────────────────────────

  const findMatch = useCallback(async (timerSeconds = 0) => {
    if (!clientRef.current || !sessionRef.current || !socketRef.current) return;
    setStatus("matchmaking");
    setError(null);
    setGameState(null);

    try {
      const response = await clientRef.current.rpc(
        sessionRef.current,
        "find_match",
        { timer: timerSeconds }
      );
      const { matchId } = response.payload as { matchId: string; created: boolean };

      await socketRef.current.joinMatch(matchId);
      matchRef.current = matchId;
      setStatus("waiting");
    } catch (e: any) {
      setError(e.message || "Matchmaking failed");
      setStatus("idle");
    }
  }, []);

  // ── Move ────────────────────────────────────────────────────────────────────

  const makeMove = useCallback(async (cell: number) => {
    if (!socketRef.current || !matchRef.current || !gameState) return;
    if (gameState.currentTurn !== myUserId) return;
    if (gameState.board[cell] !== null) return;
    if (gameState.status !== "playing") return;

    try {
      await socketRef.current.sendMatchState(matchRef.current, 2, JSON.stringify({ cell }));
    } catch (e: any) {
      setError(e.message || "Move failed");
    }
  }, [gameState, myUserId]);

  // ── Leave ───────────────────────────────────────────────────────────────────

  const leaveMatch = useCallback(async () => {
    if (socketRef.current && matchRef.current) {
      try {
        await socketRef.current.leaveMatch(matchRef.current);
      } catch (_) {}
    }
    matchRef.current = null;
    setGameState(null);
    setStatus("idle");
    fetchStats();
  }, []);

  // ── Data handler ─────────────────────────────────────────────────────────────

  function handleMatchData(data: any) {
    const opCode = data.op_code;
    let payload: any;
    try {
      const raw = data.data;
      const text = typeof raw === "string"
        ? raw
        : new TextDecoder().decode(
            raw instanceof Uint8Array ? raw : new Uint8Array(raw)
          );
      payload = JSON.parse(text);
    } catch (_) { return; }

    if (opCode === 1) {
      // State update
      const gs: GameState = payload.state;
      setGameState(gs);

      if (payload.type === "game_start" || payload.type === "state_sync") {
        setStatus(gs.status === "playing" ? "playing" : "waiting");
      } else if (payload.type === "game_end" || payload.type === "timeout_forfeit" || payload.type === "player_disconnected") {
        setStatus("finished");
        setGameState(gs);
        fetchStats();
      } else if (payload.type === "move_made") {
        setStatus("playing");
      }
    } else if (opCode === 3) {
      // Error
      setError(payload.message);
    }
  }

  // ── Stats & Leaderboard ──────────────────────────────────────────────────────

  const fetchStats = useCallback(async () => {
    if (!clientRef.current || !sessionRef.current) return;
    try {
      const r = await clientRef.current.rpc(sessionRef.current, "get_stats", {});
      setStats(r.payload as StatsData);
    } catch (_) {}
  }, []);

  const fetchLeaderboard = useCallback(async () => {
    if (!clientRef.current || !sessionRef.current) return;
    try {
      const r = await clientRef.current.rpc(sessionRef.current, "get_leaderboard", {});
      setLeaderboard((r.payload as LeaderboardRecord[]) || []);
    } catch (_) {}
  }, []);

  return {
    // Auth
    authenticate,
    myUserId,
    username,
    isConnected,
    // Game
    status,
    gameState,
    findMatch,
    makeMove,
    leaveMatch,
    // Stats
    stats,
    leaderboard,
    fetchStats,
    fetchLeaderboard,
    // UI
    error,
    setError,
  };
}
