# LILA Multiplayer Tic-Tac-Toe

A production-ready, server-authoritative multiplayer Tic-Tac-Toe game built with **Nakama** (backend) and **React + TypeScript** (frontend).

---

## Table of Contents

1. [Architecture Overview](#architecture-overview)
2. [Project Structure](#project-structure)
3. [Local Development Setup](#local-development-setup)
4. [Nakama Backend Deep Dive](#nakama-backend-deep-dive)
5. [Frontend Deep Dive](#frontend-deep-dive)
6. [Deployment Guide](#deployment-guide)
7. [Testing Multiplayer](#testing-multiplayer)
8. [Bonus Features](#bonus-features)
9. [Design Decisions](#design-decisions)

---

## Architecture Overview

```
┌──────────────────────────────────────────────────────────────────┐
│                        CLIENT (React)                            │
│                                                                  │
│  LoginScreen → LobbyScreen → GameScreen → LeaderboardScreen     │
│       │              │            │                              │
│    useNakama hook (nakama-js SDK)                                │
│       │              │            │                              │
│  Auth (Device)  RPC calls   WebSocket (realtime)                │
└───────────────────────┬──────────────────────────────────────────┘
                        │  HTTP/7350  WS/7350
┌───────────────────────▼──────────────────────────────────────────┐
│                    NAKAMA SERVER                                  │
│                                                                  │
│  ┌─────────────────────────────────────────────────────────┐    │
│  │              tictactoe.ts (JS Runtime Module)            │    │
│  │                                                          │    │
│  │  matchInit  → initialise match state                     │    │
│  │  matchJoin  → start game when 2 players present          │    │
│  │  matchLoop  → process moves, enforce timer, broadcast    │    │
│  │  matchLeave → handle disconnections gracefully           │    │
│  │                                                          │    │
│  │  RPC: find_match     → matchmaking / room creation       │    │
│  │  RPC: get_stats      → personal win/loss/streak data     │    │
│  │  RPC: get_leaderboard → global top-20 ranking            │    │
│  └─────────────────────────────────────────────────────────┘    │
│                                                                  │
│  Storage: player_stats (NoSQL collection)                        │
│  Leaderboard: global_wins                                        │
└───────────────────────┬──────────────────────────────────────────┘
                        │
┌───────────────────────▼──────────────────────────────────────────┐
│                    PostgreSQL 14                                  │
│  All Nakama state: accounts, sessions, storage, leaderboards     │
└──────────────────────────────────────────────────────────────────┘
```

### Server-Authoritative Flow

```
Player A                   Nakama Server                  Player B
   │                            │                             │
   │── find_match RPC ─────────►│                             │
   │◄── matchId ───────────────│                             │
   │                            │◄──── find_match RPC ────────│
   │── joinMatch ──────────────►│                             │
   │                            │◄──── joinMatch ─────────────│
   │                            │                             │
   │◄── game_start broadcast ──►│────── game_start broadcast ►│
   │                            │                             │
   │── opCode 2 (move) ────────►│                             │
   │                            │ validate move server-side   │
   │◄── move_made broadcast ───►│────── move_made broadcast ──►│
   │                            │                             │
   │◄── game_end broadcast ────►│────── game_end broadcast ───►│
   │                            │                             │
   │                            │ persist stats + leaderboard │
```

### Message Protocol

| Op Code | Direction | Purpose |
|---------|-----------|---------|
| `1` | Server → Clients | State broadcast (game_start, move_made, game_end, etc.) |
| `2` | Client → Server | Player move `{ cell: 0-8 }` |
| `3` | Server → Client | Error message (bad move, wrong turn, etc.) |

---

## Project Structure

```
tictactoe/
├── nakama/
│   ├── modules/
│   │   └── tictactoe.ts          # All server-side game logic
│   ├── docker-compose.yml        # Local dev: Nakama + PostgreSQL
│   ├── Dockerfile.build          # Build TS modules to JS
│   ├── tsconfig.json
│   └── package.json
│
├── frontend/
│   ├── src/
│   │   ├── hooks/
│   │   │   └── useNakama.ts      # All Nakama SDK calls & state
│   │   ├── components/
│   │   │   ├── LoginScreen.tsx
│   │   │   ├── LobbyScreen.tsx
│   │   │   ├── GameScreen.tsx    # Board, timer, result overlay
│   │   │   └── LeaderboardScreen.tsx
│   │   ├── App.tsx               # Screen router driven by game status
│   │   ├── main.tsx
│   │   └── index.css             # Dark command-center aesthetic
│   ├── index.html
│   ├── .env.example
│   ├── vite.config.ts
│   ├── tsconfig.json
│   └── package.json
│
└── README.md
```

---

## Local Development Setup

### Prerequisites

- Docker & Docker Compose
- Node.js 18+
- npm 9+

### Step 1 — Build the Nakama Module

```bash
cd nakama
npm install
npm run build
# Output: modules/dist/index.js
```

### Step 2 — Start Nakama + PostgreSQL

```bash
cd nakama
docker-compose up -d
```

Wait ~15 seconds for Nakama to finish DB migrations. Check health:

```bash
curl http://localhost:7350/
# Should return: {}
```

Nakama Console (admin UI): http://localhost:7351  
Default credentials: `admin` / `adminpassword`

### Step 3 — Start the Frontend

```bash
cd frontend
cp .env.example .env.local
# Edit .env.local if needed (defaults work for local Docker)
npm install
npm run dev
# App at http://localhost:3000
```

### Hot-reload Nakama Module (Development)

After editing `tictactoe.ts`:

```bash
cd nakama
npm run build
docker-compose restart nakama
```

---

## Nakama Backend Deep Dive

### Match Lifecycle

| Handler | Trigger | What it does |
|---------|---------|--------------|
| `matchInit` | Match created | Sets tick rate (2/s), initial label with `open:true` |
| `matchJoinAttempt` | Player tries to join | Rejects if room full or game finished |
| `matchJoin` | Player confirmed joined | Starts game when 2nd player arrives; syncs state to rejoiners |
| `matchLoop` | Every tick (500ms) | Processes moves, checks timer expiry, cleans empty rooms |
| `matchLeave` | Player disconnects | Awards win to remaining player, persists stats |
| `matchTerminate` | Server shutdown | Notifies clients with grace period |

### Move Validation (Server-Side)

Every move is validated before being applied:

1. **Turn check** — sender must be the current player
2. **Bounds check** — cell index must be 0–8
3. **Occupancy check** — cell must be empty
4. **Status check** — game must be `playing`

Invalid moves return an error to the sender only (op code 3).

### Matchmaking Strategy

`find_match` RPC uses `matchList` to find an existing open match with the same timer mode. If none exists, it creates one. This gives O(1) matchmaking for up to 2 players per room, with natural isolation — each match is its own process in Nakama's runtime.

### Storage Schema

**Collection:** `player_stats`  
**Key:** `stats`  
**Permission:** Read = 2 (public), Write = 0 (server-only)

```json
{
  "wins": 12,
  "losses": 4,
  "draws": 2,
  "streak": 3,
  "bestStreak": 7,
  "totalGames": 18
}
```

### Leaderboard

- ID: `global_wins`
- Sort: `desc` by wins
- Reset: `alltime` (no reset)
- Score = total wins; metadata carries losses, draws, totalGames, bestStreak

---

## Frontend Deep Dive

### State Machine

Game status flows through `useNakama` hook:

```
idle → matchmaking → waiting → playing → finished → idle
                                          ↑
                               (disconnect during game)
```

Screen routing in `App.tsx` is entirely driven by `status` and `isConnected` — no manual navigation.

### `useNakama` Hook Responsibilities

- **Authentication** — Device ID persisted in `localStorage` for stable identity across page refreshes
- **Socket lifecycle** — Opens WebSocket after auth; reconnect handled by SDK
- **Match data handler** — Parses all incoming op codes and updates React state
- **RPC calls** — find_match, get_stats, get_leaderboard
- **Timer** — Client-side countdown synced to `turnDeadline` from server; corrects drift on every state update

### Real-Time Timer Design

The server stamps `turnDeadline` (epoch ms) on every state broadcast. The client counts down from `Date.now()` to that deadline at 250ms intervals. This means:

- Client can never extend its own timer
- Re-syncs on every server state update (e.g. if player rejoins)
- Server is authoritative — it enforces the forfeit via `matchLoop` regardless of client countdown

---

## Deployment Guide

### Option A — DigitalOcean Droplet (Recommended for simplicity)

#### 1. Provision

Create a $12/mo Droplet: Ubuntu 22.04, 2GB RAM.

```bash
ssh root@YOUR_DROPLET_IP
apt update && apt install -y docker.io docker-compose-v2 git
```

#### 2. Clone & Configure

```bash
git clone https://github.com/YOUR_USERNAME/lila-tictactoe.git
cd lila-tictactoe/nakama

# Set production secrets
export POSTGRES_PASSWORD=CHANGE_THIS_STRONG_PASSWORD
export SERVER_KEY=CHANGE_THIS_SERVER_KEY
export CONSOLE_USERNAME=admin
export CONSOLE_PASSWORD=CHANGE_THIS_CONSOLE_PASSWORD
```

#### 3. Build Module & Start Nakama

```bash
# Build the TypeScript module (requires Node on host, or use Docker)
npm install && npm run build

# Start services
docker compose up -d

# Watch logs
docker compose logs -f nakama
```

#### 4. Configure Firewall

```bash
ufw allow 22      # SSH
ufw allow 7350    # Nakama API
ufw allow 7351    # Nakama console (restrict to your IP in production)
ufw enable
```

#### 5. Deploy Frontend

```bash
cd ../frontend
# Set production env
cat > .env.production << EOF
VITE_NAKAMA_HOST=YOUR_DROPLET_IP
VITE_NAKAMA_PORT=7350
VITE_SERVER_KEY=CHANGE_THIS_SERVER_KEY
VITE_USE_SSL=false
EOF

npm install && npm run build
```

Deploy `dist/` to any static host:

**Netlify (easiest):**
```bash
npm install -g netlify-cli
netlify deploy --prod --dir=dist
```

**Vercel:**
```bash
npm install -g vercel
vercel --prod
```

---

### Option B — AWS EC2 + S3/CloudFront

#### Nakama on EC2

```bash
# t3.small or larger
# Same docker-compose setup as above
# Add to Security Group inbound: TCP 7350, 7351
```

#### Frontend on S3 + CloudFront

```bash
# Build
cd frontend && npm run build

# Upload to S3
aws s3 sync dist/ s3://YOUR_BUCKET_NAME --delete

# Invalidate CloudFront cache
aws cloudfront create-invalidation \
  --distribution-id YOUR_DIST_ID \
  --paths "/*"
```

---

### Option C — Docker Compose on any VPS

Add a `docker-compose.prod.yml` override:

```yaml
version: "3.8"
services:
  nakama:
    environment:
      - NAKAMA_SOCKET_SERVER_KEY=${SERVER_KEY}
    restart: always
  postgres:
    restart: always
```

Run with:
```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

---

### HTTPS / TLS (Production)

For production, add a reverse proxy (Nginx + Certbot):

```nginx
server {
    listen 443 ssl;
    server_name your-domain.com;

    ssl_certificate     /etc/letsencrypt/live/your-domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/your-domain.com/privkey.pem;

    location / {
        proxy_pass http://localhost:7350;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
    }
}
```

Then set `VITE_USE_SSL=true` and `VITE_NAKAMA_HOST=your-domain.com` in the frontend.

---

## Testing Multiplayer

### Method 1 — Two Browser Windows (Easiest)

1. Open `http://localhost:3000` in **Window A** (Chrome)
2. Open `http://localhost:3000` in **Window B** (Firefox or Incognito)
   - Different browsers = different `localStorage` device IDs = different players
3. Enter different usernames in each window
4. Click **Classic Mode** in both windows
5. They will be matched together automatically
6. Make moves alternately — state updates in real-time in both windows

### Method 2 — Two Devices on Same Network

1. Find your local IP: `ipconfig` / `ifconfig`
2. Set `VITE_NAKAMA_HOST=192.168.x.x` in `.env.local`
3. Restart `npm run dev` with `--host` flag:
   ```bash
   npx vite --host 0.0.0.0
   ```
4. Open `http://192.168.x.x:3000` on both devices

### Method 3 — Automated (curl)

```bash
# Authenticate and get session token
TOKEN=$(curl -s -X POST http://localhost:7350/v2/account/authenticate/device \
  -H "Authorization: Basic $(echo -n 'defaultkey:' | base64)" \
  -H "Content-Type: application/json" \
  -d '{"id":"test-device-001","create":true,"username":"TestBot"}' \
  | jq -r '.token')

# Call find_match RPC
curl -s -X POST http://localhost:7350/v2/rpc/find_match \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"timer":0}'

# Get leaderboard
curl -s -X POST http://localhost:7350/v2/rpc/get_leaderboard \
  -H "Authorization: Bearer $TOKEN" \
  -d '{}'
```

### Verifying Server Authority

Open Chrome DevTools → Network → WS tab. You'll see:
- **Client sends** op code `2` with just `{ cell: N }` — no symbol, no validation logic
- **Server responds** with full validated state broadcast
- If you try to move out of turn (edit JS in devtools and send op 2), server returns op 3 error without updating state

---

## Bonus Features

### ✅ Concurrent Game Support

Each `matchCreate` call creates an isolated match with its own state. Nakama runs these as separate goroutines. Hundreds of concurrent games are supported with no shared mutable state between matches.

### ✅ Leaderboard System

- Global rankings by wins (`global_wins` leaderboard)
- Per-player: wins, losses, draws, current streak, best streak
- Stats persist across sessions (PostgreSQL-backed Nakama storage)
- Visible in-app via the 🏆 Ranks button in the lobby

### ✅ Timer-Based Game Mode

- 30-second per-turn timer with server-authoritative enforcement
- Client countdown synced to server `turnDeadline` epoch timestamp
- Visual urgency (red pulsing timer when ≤ 5 seconds)
- Auto-forfeit: server detects expiry in `matchLoop`, awards win to opponent, persists stats

### ✅ Graceful Disconnection Handling

- `matchLeave` immediately awards win to remaining player
- Stats written to persistent storage on disconnect
- Rejoining mid-game gets full state sync via `state_sync` broadcast

---

## Design Decisions

### Why Nakama?

Nakama provides matchmaking, persistent storage, leaderboards, and real-time sockets out of the box. For a multiplayer game, writing this infrastructure from scratch would dwarf the game logic. Nakama's JS runtime means our game logic is portable TypeScript compiled with esbuild.

### Why Device Authentication?

Device auth (UUID stored in `localStorage`) gives each browser a stable identity without requiring sign-up friction. For production, this could be upgraded to email/social auth while keeping the same game code.

### Why `matchList` for Matchmaking?

Simple and stateless — no separate matchmaking queue service needed. The label field (`{"open":true,"timer":0}`) allows filtering by game mode. For scale beyond ~10k concurrent players, a dedicated matchmaking RPC with a Redis-backed queue would be appropriate.

### Why esbuild over tsc?

Nakama's JS runtime requires a single bundled file. esbuild bundles all TypeScript, resolves imports, and compiles to ES5 in milliseconds. The `--footer` flag injects the `InitModule` call that Nakama requires.

### Turn Timer — Client vs Server

The timer is rendered client-side (countdown from deadline) but **enforced server-side** (matchLoop checks `Date.now() > turnDeadline`). This means:
- Smooth UX (no jank from server round-trips)  
- No cheating possible (client cannot extend deadline)
- Natural resilience to client clock drift (deadline is absolute epoch time)
