// =============================================================================
// LILA Engineering - Multiplayer Tic-Tac-Toe
// Nakama Server-Authoritative Game Logic
// =============================================================================

const MODULE_VERSION = "1.0.0";

// ─── Types ────────────────────────────────────────────────────────────────────

interface GameState {
  board: (string | null)[];       // 9-cell board: null | "X" | "O"
  currentTurn: string;            // userId of current player
  players: { [userId: string]: PlayerInfo };
  playerSymbols: { [userId: string]: "X" | "O" };
  status: "waiting" | "playing" | "finished";
  winner: string | null;          // userId or "draw"
  winningLine: number[] | null;
  moveCount: number;
  turnDeadline: number | null;    // epoch ms for timed mode
  timerSeconds: number;           // 0 = classic, >0 = timed mode
  createdAt: number;
}

interface PlayerInfo {
  userId: string;
  username: string;
  presence: boolean;
}

interface MoveMessage {
  cell: number;   // 0–8
}

interface LeaderboardEntry {
  wins: number;
  losses: number;
  draws: number;
  streak: number;
  bestStreak: number;
  totalGames: number;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const WINNING_LINES = [
  [0, 1, 2], [3, 4, 5], [6, 7, 8], // rows
  [0, 3, 6], [1, 4, 7], [2, 5, 8], // columns
  [0, 4, 8], [2, 4, 6],            // diagonals
];

const COLLECTION_STATS = "player_stats";
const LEADERBOARD_ID  = "global_wins";
const TURN_TIMER_TICK = 1;  // seconds between timer checks

// ─── Helpers ──────────────────────────────────────────────────────────────────

function checkWinner(board: (string | null)[]): { winner: string; line: number[] } | null {
  for (const line of WINNING_LINES) {
    const [a, b, c] = line;
    if (board[a] && board[a] === board[b] && board[a] === board[c]) {
      return { winner: board[a] as string, line };
    }
  }
  return null;
}

function isDraw(board: (string | null)[]): boolean {
  return board.every((cell) => cell !== null);
}

function createEmptyState(
  p1: nkruntime.Presence,
  p2: nkruntime.Presence,
  timerSeconds: number
): GameState {
  const coin = Math.random() < 0.5;
  const xPlayer = coin ? p1.userId : p2.userId;
  const oPlayer = coin ? p2.userId : p1.userId;

  return {
    board: Array(9).fill(null),
    currentTurn: xPlayer,
    players: {
      [p1.userId]: { userId: p1.userId, username: p1.username, presence: true },
      [p2.userId]: { userId: p2.userId, username: p2.username, presence: true },
    },
    playerSymbols: { [xPlayer]: "X", [oPlayer]: "O" },
    status: "playing",
    winner: null,
    winningLine: null,
    moveCount: 0,
    turnDeadline: timerSeconds > 0 ? Date.now() + timerSeconds * 1000 : null,
    timerSeconds,
    createdAt: Date.now(),
  };
}

function getOpponent(state: GameState, userId: string): string {
  return Object.keys(state.players).find((id) => id !== userId)!;
}

// ─── Stats helpers ────────────────────────────────────────────────────────────

function getStats(nk: nkruntime.Nakama, userId: string): LeaderboardEntry {
  try {
    const records = nk.storageRead([{ collection: COLLECTION_STATS, key: "stats", userId }]);
    if (records.length > 0) return JSON.parse(records[0].value) as LeaderboardEntry;
  } catch (_) {}
  return { wins: 0, losses: 0, draws: 0, streak: 0, bestStreak: 0, totalGames: 0 };
}

function saveStats(nk: nkruntime.Nakama, userId: string, stats: LeaderboardEntry): void {
  nk.storageWrite([{
    collection: COLLECTION_STATS,
    key: "stats",
    userId,
    value: JSON.stringify(stats),
    permissionRead: 2,
    permissionWrite: 0,
  }]);
  nk.leaderboardRecordWrite(LEADERBOARD_ID, userId, stats.wins.toString(), stats.wins, 0, {
    losses: stats.losses,
    draws: stats.draws,
    totalGames: stats.totalGames,
    bestStreak: stats.bestStreak,
  });
}

function recordResult(
  nk: nkruntime.Nakama,
  logger: nkruntime.Logger,
  userId: string,
  result: "win" | "loss" | "draw"
): void {
  try {
    const stats = getStats(nk, userId);
    stats.totalGames += 1;
    if (result === "win") {
      stats.wins += 1;
      stats.streak += 1;
      if (stats.streak > stats.bestStreak) stats.bestStreak = stats.streak;
    } else if (result === "loss") {
      stats.losses += 1;
      stats.streak = 0;
    } else {
      stats.draws += 1;
      stats.streak = 0;
    }
    saveStats(nk, userId, stats);
  } catch (e) {
    logger.warn("recordResult failed for %s: %v", userId, e);
  }
}

// ─── Match Handlers ───────────────────────────────────────────────────────────

const matchInit: nkruntime.MatchInitFunction = (
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  params: { [key: string]: string }
): { state: any; tickRate: number; label: string } => {
  const timerSeconds = parseInt(params["timer"] ?? "0", 10);
  const label = JSON.stringify({
    open: true,
    timer: timerSeconds,
    version: MODULE_VERSION,
  });

  return {
    state: {
      presences: {},
      gameState: null as GameState | null,
      timerSeconds,
      tickCount: 0,
    },
    tickRate: 2,
    label,
  };
};

const matchJoinAttempt: nkruntime.MatchJoinAttemptFunction = (
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: any,
  presence: nkruntime.Presence,
  metadata: { [key: string]: any }
): { state: any; accept: boolean; rejectMessage?: string } => {
  const presenceCount = Object.keys(state.presences).length;

  // Room is full
  if (presenceCount >= 2 && !state.presences[presence.userId]) {
    return { state, accept: false, rejectMessage: "Room is full" };
  }

  // Game already finished
  if (state.gameState?.status === "finished") {
    return { state, accept: false, rejectMessage: "Game already ended" };
  }

  return { state, accept: true };
};

const matchJoin: nkruntime.MatchJoinFunction = (
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: any,
  presences: nkruntime.Presence[]
): { state: any } | null => {
  for (const p of presences) {
    state.presences[p.userId] = p;
    logger.info("Player joined: %s (%s)", p.username, p.userId);
  }

  const allPresences = Object.values(state.presences) as nkruntime.Presence[];

  if (allPresences.length === 2 && !state.gameState) {
    // Both players joined — start the game
    state.gameState = createEmptyState(allPresences[0], allPresences[1], state.timerSeconds);
    dispatcher.broadcastMessage(1, JSON.stringify({ type: "game_start", state: state.gameState }), null, null, true);

    // Update label: room no longer open
    dispatcher.matchLabelUpdate(JSON.stringify({ open: false, timer: state.timerSeconds }));
    logger.info("Game started between %s and %s", allPresences[0].username, allPresences[1].username);
  } else {
    // Send current state to the joining player
    for (const p of presences) {
      dispatcher.broadcastMessage(
        1,
        JSON.stringify({ type: "state_sync", state: state.gameState }),
        [p],
        null,
        true
      );
    }
  }

  return { state };
};

const matchLeave: nkruntime.MatchLeaveFunction = (
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: any,
  presences: nkruntime.Presence[]
): { state: any } | null => {
  for (const p of presences) {
    if (state.presences[p.userId]) {
      state.presences[p.userId].presence = false;
    }
    logger.info("Player left: %s", p.userId);
  }

  if (state.gameState && state.gameState.status === "playing") {
    const leavingId = presences[0]?.userId;
    const remainingId = getOpponent(state.gameState, leavingId);

    state.gameState.status = "finished";
    state.gameState.winner = remainingId;

    dispatcher.broadcastMessage(
      1,
      JSON.stringify({ type: "player_disconnected", state: state.gameState, disconnectedId: leavingId }),
      null, null, true
    );

    // Record stats
    recordResult(nk, logger, remainingId, "win");
    recordResult(nk, logger, leavingId, "loss");
  }

  return { state };
};

const matchLoop: nkruntime.MatchLoopFunction = (
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: any,
  messages: nkruntime.MatchMessage[]
): { state: any } | null => {
  state.tickCount += 1;

  // ── Process incoming move messages ──────────────────────────────────────────
  for (const msg of messages) {
    if (msg.opCode !== 2) continue; // opCode 2 = make_move

    const gs: GameState = state.gameState;
    if (!gs || gs.status !== "playing") {
      dispatcher.broadcastMessage(
        3,
        JSON.stringify({ type: "error", message: "Game not in progress" }),
        [state.presences[msg.sender.userId]],
        null, true
      );
      continue;
    }

    // Validate turn
    if (msg.sender.userId !== gs.currentTurn) {
      dispatcher.broadcastMessage(
        3,
        JSON.stringify({ type: "error", message: "Not your turn" }),
        [state.presences[msg.sender.userId]],
        null, true
      );
      continue;
    }

    let move: MoveMessage;
    try {
      move = JSON.parse(nk.binaryToString(msg.data)) as MoveMessage;
    } catch (_) {
      dispatcher.broadcastMessage(
        3,
        JSON.stringify({ type: "error", message: "Invalid message format" }),
        [state.presences[msg.sender.userId]],
        null, true
      );
      continue;
    }

    // Validate cell
    if (
      move.cell === undefined ||
      move.cell < 0 ||
      move.cell > 8 ||
      gs.board[move.cell] !== null
    ) {
      dispatcher.broadcastMessage(
        3,
        JSON.stringify({ type: "error", message: "Invalid move" }),
        [state.presences[msg.sender.userId]],
        null, true
      );
      continue;
    }

    // Apply move
    const symbol = gs.playerSymbols[msg.sender.userId];
    gs.board[move.cell] = symbol;
    gs.moveCount += 1;

    // Check result
    const winResult = checkWinner(gs.board);
    if (winResult) {
      gs.status = "finished";
      gs.winner = msg.sender.userId;
      gs.winningLine = winResult.line;
      gs.turnDeadline = null;

      const opponentId = getOpponent(gs, msg.sender.userId);
      recordResult(nk, logger, msg.sender.userId, "win");
      recordResult(nk, logger, opponentId, "loss");

      dispatcher.broadcastMessage(1, JSON.stringify({ type: "game_end", state: gs }), null, null, true);
    } else if (isDraw(gs.board)) {
      gs.status = "finished";
      gs.winner = "draw";
      gs.turnDeadline = null;

      for (const uid of Object.keys(gs.players)) {
        recordResult(nk, logger, uid, "draw");
      }

      dispatcher.broadcastMessage(1, JSON.stringify({ type: "game_end", state: gs }), null, null, true);
    } else {
      // Next turn
      gs.currentTurn = getOpponent(gs, msg.sender.userId);
      gs.turnDeadline = gs.timerSeconds > 0 ? Date.now() + gs.timerSeconds * 1000 : null;
      dispatcher.broadcastMessage(1, JSON.stringify({ type: "move_made", state: gs }), null, null, true);
    }
  }

  // ── Timer expiry check ───────────────────────────────────────────────────────
  const gs: GameState = state.gameState;
  if (gs && gs.status === "playing" && gs.turnDeadline && Date.now() > gs.turnDeadline) {
    const forfeitedId = gs.currentTurn;
    const winnerId = getOpponent(gs, forfeitedId);

    gs.status = "finished";
    gs.winner = winnerId;
    gs.turnDeadline = null;

    recordResult(nk, logger, winnerId, "win");
    recordResult(nk, logger, forfeitedId, "loss");

    dispatcher.broadcastMessage(
      1,
      JSON.stringify({ type: "timeout_forfeit", forfeitedId, state: gs }),
      null, null, true
    );
  }

  // Terminate empty matches after 60 seconds
  const noPlayers = Object.keys(state.presences).length === 0;
  if (noPlayers && state.tickCount > 120) {
    logger.info("Terminating empty match");
    return null;
  }

  return { state };
};

const matchTerminate: nkruntime.MatchTerminateFunction = (
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: any,
  graceSeconds: number
): { state: any } | null => {
  dispatcher.broadcastMessage(
    1,
    JSON.stringify({ type: "server_shutdown", graceSeconds }),
    null, null, true
  );
  return { state };
};

const matchSignal: nkruntime.MatchSignalFunction = (
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  dispatcher: nkruntime.MatchDispatcher,
  tick: number,
  state: any,
  data: string
): { state: any; data: string } => {
  return { state, data: "" };
};

// ─── RPC: Create or Find Match ────────────────────────────────────────────────

const rpcFindMatch: nkruntime.RpcFunction = (
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string => {
  let timer = 0;
  try {
    const p = JSON.parse(payload);
    timer = parseInt(p.timer ?? "0", 10);
  } catch (_) {}

  // Look for existing open match with same timer mode
  const matches = nk.matchList(10, true, null, 1, 1, `{"open":true,"timer":${timer}}`);
  if (matches.length > 0) {
    return JSON.stringify({ matchId: matches[0].matchId, created: false });
  }

  // Create new match
  const matchId = nk.matchCreate("tictactoe", { timer: timer.toString() });
  return JSON.stringify({ matchId, created: true });
};

// ─── RPC: Get Player Stats ────────────────────────────────────────────────────

const rpcGetStats: nkruntime.RpcFunction = (
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string => {
  const stats = getStats(nk, ctx.userId);
  return JSON.stringify(stats);
};

// ─── RPC: Get Leaderboard ────────────────────────────────────────────────────

const rpcGetLeaderboard: nkruntime.RpcFunction = (
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  payload: string
): string => {
  try {
    const result = nk.leaderboardRecordsList(LEADERBOARD_ID, [], 20, null, 0);
    return JSON.stringify(result.records ?? []);
  } catch (e) {
    logger.warn("leaderboard fetch failed: %v", e);
    return JSON.stringify([]);
  }
};

// ─── Initializer ─────────────────────────────────────────────────────────────

function InitModule(
  ctx: nkruntime.Context,
  logger: nkruntime.Logger,
  nk: nkruntime.Nakama,
  initializer: nkruntime.Initializer
): void {
  logger.info("=== LILA Tic-Tac-Toe module v%s initializing ===", MODULE_VERSION);

  // Ensure leaderboard exists
  try {
    nk.leaderboardCreate(LEADERBOARD_ID, false, "desc", "set", "alltime", {});
  } catch (_) {}

  initializer.registerMatch("tictactoe", {
    matchInit,
    matchJoinAttempt,
    matchJoin,
    matchLeave,
    matchLoop,
    matchTerminate,
    matchSignal,
  });

  initializer.registerRpc("find_match", rpcFindMatch);
  initializer.registerRpc("get_stats", rpcGetStats);
  initializer.registerRpc("get_leaderboard", rpcGetLeaderboard);

  logger.info("=== LILA Tic-Tac-Toe module ready ===");
}
