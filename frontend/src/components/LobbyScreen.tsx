import { StatsData } from "../hooks/useNakama";

interface Props {
  username: string;
  stats: StatsData | null;
  onFindMatch: (timer: number) => void;
  onLeaderboard: () => void;
}

export function LobbyScreen({ username, stats, onFindMatch, onLeaderboard }: Props) {
  return (
    <div className="screen lobby-screen">
      <header className="lobby-header">
        <div className="player-badge">
          <span className="player-avatar">{username[0]?.toUpperCase()}</span>
          <span className="player-name">{username}</span>
        </div>
        <button className="btn-ghost" onClick={onLeaderboard}>🏆 Ranks</button>
      </header>

      {stats && (
        <div className="stats-bar">
          <div className="stat"><span className="stat-val">{stats.wins}</span><span className="stat-label">Wins</span></div>
          <div className="stat"><span className="stat-val">{stats.losses}</span><span className="stat-label">Losses</span></div>
          <div className="stat"><span className="stat-val">{stats.draws}</span><span className="stat-label">Draws</span></div>
          <div className="stat"><span className="stat-val">{stats.streak}</span><span className="stat-label">Streak</span></div>
        </div>
      )}

      <div className="lobby-center">
        <div className="board-preview">
          {["✕","","○","","✕","","○","","✕"].map((c, i) => (
            <div key={i} className={`preview-cell ${c ? "filled" : ""}`}>{c}</div>
          ))}
        </div>
        <h2 className="lobby-title">Ready to Play?</h2>
        <p className="lobby-sub">Challenge a player worldwide</p>
      </div>

      <div className="mode-buttons">
        <button className="btn-mode" onClick={() => onFindMatch(0)}>
          <span className="mode-icon">♟️</span>
          <span className="mode-name">Classic Mode</span>
          <span className="mode-desc">No time limit</span>
        </button>
        <button className="btn-mode btn-mode-timed" onClick={() => onFindMatch(30)}>
          <span className="mode-icon">⏱</span>
          <span className="mode-name">Timed Mode</span>
          <span className="mode-desc">30s per turn</span>
        </button>
      </div>
    </div>
  );
}
