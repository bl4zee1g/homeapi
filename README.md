# homeapi

Homelab API for bl4zee.dev. Currently runs the Steam presence bot and snapshot API for the website's Steam profile card.

## Endpoints

- `GET /api/steam` — latest Steam profile/presence snapshot (`503` when unavailable)
- `GET /api/steam/events` — SSE stream of Steam snapshots
- `GET /healthz` — process health

## Setup

```sh
cp .env.example .env
# fill in bot credentials and API key; chmod 600 .env
bun install
bun run src/index.ts
```
