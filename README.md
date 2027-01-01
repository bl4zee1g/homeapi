# steambot

Persistent Steam presence service for [bl4zee.dev](https://bl4zee.dev).

- Keeps a Steam client connection as a bot account that is friends with the
  public account. Presence and game changes come from Steam's
  `ClientPersonaState` friend events, subscribed with safe
  `ClientRequestFriendData` flags (Status/RichPresence excluded because of
  node-steam-user PR #544).
- Reconciles presence through the official Steam Web API every five minutes as
  a safety net for missed events or a reconnect.
- Serves the Steam stats snapshot, latest profile comments, featured badge,
  favourite group, avatar frame and recent plays through a small Bun HTTP/SSE
  service on `127.0.0.1:1343`.
- `GET /api/steam` returns the current snapshot or `503 { "error": "..." }`.
- `GET /api/steam/events` is an SSE stream (`snapshot` / `unavailable` events).
- `GET /healthz` reports whether the bot and snapshot are ready.

## Setup

```sh
cp .env.example .env
# fill in bot credentials and API key; chmod 600 .env
bun install
./run.sh
```

The service is fronted by nginx at `https://bl4zee.dev/api/steam/` (the
homelab's static site nginx config proxies that path to the local service).
The old static `steam.json` snapshot script is no longer used.

The bot refresh token is renewed and written back to `.env` automatically when
Steam issues a new one. If a temporary `STEAM_WEB_LOGON_TOKEN` is used instead,
it is only good until that web token expires and the service reports an auth
error until a refresh token is configured.
