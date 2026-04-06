import { useState, useEffect, useCallback } from "react";
import { useNakama } from "./hooks/useNakama";
import { LoginScreen } from "./components/LoginScreen";
import { LobbyScreen } from "./components/LobbyScreen";
import { GameScreen } from "./components/GameScreen";
import { LeaderboardScreen } from "./components/LeaderboardScreen";

export type Screen = "login" | "lobby" | "game" | "leaderboard";

export default function App() {
  const nakama = useNakama();
  const [screen, setScreen] = useState<Screen>("login");

  // Drive screen from game status
  useEffect(() => {
    if (!nakama.isConnected) {
      setScreen("login");
    } else if (nakama.status === "idle") {
      setScreen("lobby");
    } else if (nakama.status === "matchmaking" || nakama.status === "waiting" || nakama.status === "playing" || nakama.status === "finished") {
      setScreen("game");
    }
  }, [nakama.isConnected, nakama.status]);

  const handleLeaderboard = useCallback(() => {
    nakama.fetchLeaderboard();
    setScreen("leaderboard");
  }, [nakama.fetchLeaderboard]);

  return (
    <div className="app-root">
      {screen === "login" && (
        <LoginScreen onAuth={nakama.authenticate} error={nakama.error} />
      )}
      {screen === "lobby" && (
        <LobbyScreen
          username={nakama.username}
          stats={nakama.stats}
          onFindMatch={nakama.findMatch}
          onLeaderboard={handleLeaderboard}
        />
      )}
      {screen === "game" && (
        <GameScreen
          status={nakama.status}
          gameState={nakama.gameState}
          myUserId={nakama.myUserId}
          onMove={nakama.makeMove}
          onLeave={nakama.leaveMatch}
          error={nakama.error}
          onClearError={() => nakama.setError(null)}
        />
      )}
      {screen === "leaderboard" && (
        <LeaderboardScreen
          records={nakama.leaderboard}
          myUserId={nakama.myUserId}
          onBack={() => setScreen("lobby")}
        />
      )}
    </div>
  );
}
