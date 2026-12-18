# Hosted rebuild setup

The hosted game uses three services:

- **Vercel** serves the React/Vite website.
- **Render** runs the Node.js and Socket.IO game server.
- **MongoDB Atlas** stores guest sessions, games, and private game chat.

GitHub Pages is not used for this multiplayer release: it cannot run the realtime server or connect to MongoDB as a trusted server.

## What you need

1. A MongoDB Atlas database and a database user with read/write access to the `clausewitzian_chess` database.
2. A Render service connected to this repository.
3. A Vercel project connected to this repository.
4. The deployed Vercel origin and Render server URL to configure the two services.

Do not share database connection strings, database passwords, or guest tokens in chat or commit them to the repository.

## Deploy the backend to Render

1. Create an Atlas database user with a strong password and read/write access only to `clausewitzian_chess`.
2. In Atlas Network Access, allow connections from the Render service. Prefer a supported static outbound IP range. If your Render plan has dynamic egress addresses, follow Render's current networking guidance; avoid opening Atlas access to all IPs unless you knowingly accept that exposure.
3. In Render, create a Blueprint from this repository and use the included [`render.yaml`](./render.yaml).
4. Set the Blueprint's `MONGODB_URI` to the Atlas SRV connection string in Render's private environment settings. Ensure its username, password, and database name are correct; URL-encode special characters in credentials.
5. After deployment, verify `https://<your-render-service>.onrender.com/healthz` returns `{"status":"ok"}`. Record the Render origin for the frontend configuration.

Render supplies `PORT`. The service listens on it, requires `MONGODB_URI`, and refuses production startup if `FRONTEND_ORIGINS` is unset.

## Deploy the frontend to Vercel

1. Import the repository into Vercel with the repository root as the project root. The root [`vercel.json`](./vercel.json) configures the npm workspace build and Vite output.
2. Add the build-time environment variable `VITE_SOCKET_URL` with the full Render origin, for example `https://clausewitzian-chess-server.onrender.com` (no trailing slash).
3. Deploy the site and note its exact origin, for example `https://clausewitzianchesspirebuilds-public.vercel.app`.
4. In Render, set `FRONTEND_ORIGINS` to that Vercel origin. Comma-separate any additional trusted origins; do not include URL paths or trailing slashes.
5. Redeploy the Render service after changing its environment. Then open the Vercel site in two separate browsers or devices and test guest login, invitations, setup, moves, chat, reconnect, spectating, and replay.

Vercel preview deployments use different origins. Add only preview origins you intend to trust to `FRONTEND_ORIGINS`, or use the production deployment for play.

## Local development

1. Install Node.js 22 or newer and start MongoDB locally.
2. Copy the root `.env.example` to `.env`. Keep `.env` private and untracked.
3. Copy `apps/web/.env.example` to `apps/web/.env.local`.
4. Run `npm ci`, then run `npm run dev:server` and `npm run dev:web` in separate terminals.
5. Open the Vite URL (normally `http://localhost:5173`).

## Current release boundaries

- The game is guest-first; there are no registered accounts or email/password recovery.
- The initial online release uses the guide-oriented default per-piece capabilities; admin tuning and presets are deferred.
- Guest tokens are stored in the browser and hashed in MongoDB. Clearing browser storage loses access to that guest identity and its games.
- Game rules are enforced by the server; live player views receive only their own vision and private objective. Spectators receive the combined current vision. Full-board replay becomes available after a game ends.
- Active games and chat survive server restarts through MongoDB persistence. A disconnected player is not automatically resigned.
- The legacy prototype files remain in the repository for reference and are not served by the new app.
