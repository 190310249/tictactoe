import { LeaderboardRecord } from "../hooks/useNakama";

interface Props {
  records: LeaderboardRecord[];
  myUserId: string;
  onBack: () => void;
}

export function LeaderboardScreen({ records, myUserId, onBack }: Props) {
  const medals = ["🥇", "🥈", "🥉"];

  return (
    <div className="screen leaderboard-screen">
      <header className="lb-header">
        <button className="btn-ghost small" onClick={onBack}>← Back</button>
        <h2 className="lb-title">Global Rankings</h2>
        <div style={{ width: 60 }} />
      </header>

      {records.length === 0 ? (
        <div className="lb-empty">No records yet. Be the first!</div>
      ) : (
        <div className="lb-list">
          {records.map((r, i) => (
            <div key={r.ownerId} className={`lb-row ${r.ownerId === myUserId ? "lb-me" : ""}`}>
              <span className="lb-rank">{medals[i] ?? `#${i + 1}`}</span>
              <span className="lb-name">{r.username || "Anonymous"}</span>
              <div className="lb-stats">
                <span className="lb-wins">{r.score}W</span>
                <span className="lb-losses">{r.metadata?.losses ?? 0}L</span>
                <span className="lb-draws">{r.metadata?.draws ?? 0}D</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
