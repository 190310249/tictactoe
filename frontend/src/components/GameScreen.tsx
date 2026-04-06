import { useEffect, useState, useRef } from "react";
import { GameState, GameStatus } from "../hooks/useNakama";

interface Props {
  status: GameStatus;
  gameState: GameState | null;
  myUserId: string;
  onMove: (cell: number) => void;
  onLeave: () => void;
  error: string | null;
  onClearError: () => void;
}

export function GameScreen({ status, gameState, myUserId, onMove, onLeave, error, onClearError }: Props) {
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Countdown timer synced to server deadline
  useEffect(() => {
    if (timerRef.current) clearInterval(timerRef.current);

    if (gameState?.turnDeadline) {
      const update = () => {
        const left = Math.max(0, Math.ceil((gameState.turnDeadline! - Date.now()) / 1000));
        setTimeLeft(left);
        if (left === 0 && timerRef.current) clearInterval(timerRef.current);
      };
      update();
      timerRef.current = setInterval(update, 250);
    } else {
      setTimeLeft(null);
    }

    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [gameState?.turnDeadline, gameState?.currentTurn]);

  if (status === "matchmaking" || status === "waiting") {
    return (
      <div className="screen center-screen">
        <div className="spinner-ring" />
        <p className="waiting-text">
          {status === "matchmaking" ? "Finding opponent…" : "Waiting for opponent…"}
        </p>
        <button className="btn-ghost mt" onClick={onLeave}>Cancel</button>
      </div>
    );
  }

  if (!gameState) return null;

  const gs = gameState;
  const mySymbol = gs.playerSymbols?.[myUserId];
  const isMyTurn = gs.currentTurn === myUserId && gs.status === "playing";
  const opponent = Object.values(gs.players).find(p => p.userId !== myUserId);

  const getResultMessage = () => {
    if (gs.status !== "finished") return null;
    if (gs.winner === "draw") return "It's a Draw!";
    if (gs.winner === myUserId) return "You Win! 🎉";
    return "You Lose";
  };

  const resultMsg = getResultMessage();

  return (
    <div className="screen game-screen">
      {/* Header */}
      <div className="game-header">
        <button className="btn-ghost small" onClick={onLeave}>← Leave</button>
        {gs.timerSeconds > 0 && timeLeft !== null && gs.status === "playing" && (
          <div className={`timer-badge ${timeLeft <= 5 ? "urgent" : ""}`}>
            {timeLeft}s
          </div>
        )}
        <div className="turn-indicator">
          {gs.status === "playing" ? (isMyTurn ? "Your turn" : "Their turn") : ""}
        </div>
      </div>

      {/* Players */}
      <div className="players-row">
        <PlayerCard
          name={`${gs.players[myUserId]?.username ?? "You"} (You)`}
          symbol={mySymbol ?? "X"}
          active={isMyTurn}
          left
        />
        <span className="vs-badge">VS</span>
        <PlayerCard
          name={opponent?.username ?? "…"}
          symbol={mySymbol === "X" ? "O" : "X"}
          active={!isMyTurn && gs.status === "playing"}
        />
      </div>

      {/* Board */}
      <div className={`board ${gs.status === "finished" ? "board-done" : ""}`}>
        {gs.board.map((cell, i) => {
          const isWinCell = gs.winningLine?.includes(i);
          const canClick = isMyTurn && !cell && gs.status === "playing";
          return (
            <button
              key={i}
              className={`cell ${cell ? `cell-${cell.toLowerCase()}` : ""} ${isWinCell ? "cell-win" : ""} ${canClick ? "cell-hover" : ""}`}
              onClick={() => canClick && onMove(i)}
              disabled={!canClick}
            >
              <span className="cell-symbol">{cell}</span>
            </button>
          );
        })}
      </div>

      {/* Result overlay */}
      {resultMsg && (
        <div className="result-overlay">
          <div className="result-card">
            <span className={`result-emoji ${gs.winner === myUserId ? "win" : gs.winner === "draw" ? "draw" : "loss"}`}>
              {gs.winner === myUserId ? "🏆" : gs.winner === "draw" ? "🤝" : "💀"}
            </span>
            <h2 className="result-text">{resultMsg}</h2>
            <button className="btn-primary mt" onClick={onLeave}>Back to Lobby</button>
          </div>
        </div>
      )}

      {/* Error toast */}
      {error && (
        <div className="error-toast" onClick={onClearError}>{error}</div>
      )}
    </div>
  );
}

function PlayerCard({ name, symbol, active, left }: { name: string; symbol: string; active: boolean; left?: boolean }) {
  return (
    <div className={`player-card ${active ? "player-active" : ""} ${left ? "player-left" : "player-right"}`}>
      <span className={`player-symbol ${symbol === "X" ? "sym-x" : "sym-o"}`}>{symbol}</span>
      <span className="player-card-name">{name}</span>
      {active && <span className="active-dot" />}
    </div>
  );
}
