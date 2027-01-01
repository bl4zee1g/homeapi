# homeapi

Homelab API for bl4zee.dev. The Steam connection lives here as a module; the HTTP process also serves Koito listening data and SSE updates to the static site.

## Endpoints

- `GET /api/steam` — latest Steam profile/presence snapshot (`503` when unavailable)
- `GET /api/steam/events` — SSE stream of Steam snapshots
- `GET /api/koito` — latest listening/Koito snapshot (`503` when unavailable)
- `GET /api/koito/events` — SSE stream of listening snapshots
- `GET /healthz` — process and dependency health

## Setup

```sh
cp .env.example .env
# fill in bot credentials, Steam API key, and Koito URL; chmod 600 .env
bun install
bun run src/index.ts
```

Koito is read from `KOITO_API_URL` (default `http://127.0.0.1:4110/apis/web/v1`). The API polls now-playing every `KOITO_POLL_MS` (default 2s), refreshes stats/activity/top artists on new listens or every `KOITO_EXTRAS_REFRESH_MS` (default 60s), and pushes SSE snapshots to connected clients.
