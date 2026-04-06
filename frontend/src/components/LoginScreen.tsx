import { useState, FormEvent } from "react";

interface Props {
  onAuth: (username: string) => void;
  error: string | null;
}

export function LoginScreen({ onAuth, error }: Props) {
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setLoading(true);
    await onAuth(name.trim());
    setLoading(false);
  }

  return (
    <div className="screen login-screen">
      <div className="login-card">
        <div className="logo-block">
          <span className="logo-x">✕</span>
          <span className="logo-o">○</span>
        </div>
        <h1 className="title">LILA<br/><span className="subtitle">Multiplayer</span></h1>
        <p className="tagline">Server-Authoritative Tic-Tac-Toe</p>

        <form onSubmit={handleSubmit} className="login-form">
          <input
            className="name-input"
            type="text"
            placeholder="Enter your callsign"
            value={name}
            onChange={e => setName(e.target.value)}
            maxLength={20}
            disabled={loading}
            autoFocus
          />
          <button className="btn-primary" type="submit" disabled={loading || !name.trim()}>
            {loading ? "Connecting…" : "Enter Arena"}
          </button>
        </form>

        {error && <p className="error-msg">{error}</p>}
      </div>
    </div>
  );
}
