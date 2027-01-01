import { mkdirSync } from "node:fs";
import SteamUser from "steam-user";
import { config, persistRefreshToken, STATE_DIR } from "./config.ts";
import {
  fetchProfileBase,
  fetchRecentPlays,
  type ProfileBase,
} from "./profile.ts";
import {
  buildKoitoData,
  fetchKoitoCore,
  fetchKoitoExtras,
  type KoitoExtras,
  type KoitoSnapshot,
} from "./koito.ts";

type OnlineState = "online" | "in-game" | "offline";

type Presence = {
  onlineState: OnlineState;
  currentGame: string | null;
};

type Snapshot = {
  updated: string;
  profile: ProfileBase["profile"] & {
    onlineState: OnlineState;
    currentGame: string | null;
  };
  level: ProfileBase["level"];
  levelBadge: ProfileBase["levelBadge"];
  featuredBadge: ProfileBase["featuredBadge"];
  favoriteGroup: ProfileBase["favoriteGroup"];
  stats: ProfileBase["stats"];
  comments: ProfileBase["comments"];
  commentCount: ProfileBase["commentCount"];
  recentPlays: ProfileBase["recentPlays"];
};

type SteamUserLike = {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  logOn(details: Record<string, unknown>): void;
  logOff(): void;
  setPersona(state: number, name?: string): void;
  _send?: (msg: number, body: Record<string, unknown>) => void;
  getPersonas?: (
    steamids: unknown,
    callback?: (err: Error | null, result: { personas: Record<string, unknown> }) => void,
  ) => Promise<{ personas: Record<string, unknown> }>;
  steamID?: { getSteamID64(): string };
  myFriends?: Record<string, number>;
};

type SseController = ReadableStreamDefaultController<Uint8Array>;

type SteamIdLike = { getSteamID64(): string };

const targetSteamId = config.targetSteamId64;
// ClientRequestFriendData flags minus the two flags broken by node-steam-user
// PR #544: requesting Status can return bad persona state and RichPresence can
// clear a friend's rich presence. Normal ClientPersonaState updates still carry
// the correct state and game for online friends.
const FRIEND_DATA_FLAGS =
  (2 | 4 | 8 | 16 | 32 | 64 | 128 | 256 | 512 | 1024 | 2048 | 8192 | 16384) >>> 0;
const encoder = new TextEncoder();
const steamSseClients = new Set<SseController>();
const koitoSseClients = new Set<SseController>();

let snapshot: Snapshot | null = null;
let presence: Presence = { onlineState: "offline", currentGame: null };
let botConnected = false;
let friendOk = false;
let botError: string | null = null;
let profileError: string | null = null;
let refreshInFlight: Promise<void> | null = null;
let recentRetryTimer: NodeJS.Timeout | null = null;

let koitoSnapshot: KoitoSnapshot | null = null;
let koitoExtras: KoitoExtras | null = null;
let koitoRecentKey = "";
let koitoExtrasAt = 0;
let koitoKey = "";
let koitoError: string | null = null;
let koitoRefreshInFlight: Promise<void> | null = null;

const nowIso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isSteamIdLike(value: unknown): value is SteamIdLike {
  return (
    typeof value === "object" &&
    value !== null &&
    "getSteamID64" in value &&
    typeof value.getSteamID64 === "function"
  );
}

function currentError(): string | null {
  if (botError) return botError;
  if (!botConnected) return "Steam bot is offline — reconnecting.";
  if (!friendOk) return "Steam bot is not friends with the Steam account.";
  if (!snapshot) return profileError ? "Steam profile data is unavailable." : "Steam profile data is loading.";
  return null;
}

function currentKoitoError(): string | null {
  if (koitoError) return koitoError;
  if (!koitoSnapshot) return "Listening stats are loading.";
  return null;
}

function writeSse(controller: SseController, event: string, payload: unknown) {
  controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
}

function writeCurrentState(controller: SseController) {
  const error = currentError();
  if (!error && snapshot) {
    writeSse(controller, "snapshot", snapshot);
  } else {
    writeSse(controller, "unavailable", { error: error || "Steam data is unavailable." });
  }
}

function writeCurrentKoitoState(controller: SseController) {
  const error = currentKoitoError();
  if (!error && koitoSnapshot) {
    writeSse(controller, "snapshot", koitoSnapshot);
  } else {
    writeSse(controller, "unavailable", { error: error || "Listening stats are unavailable." });
  }
}

function broadcast() {
  for (const controller of steamSseClients) {
    try {
      writeCurrentState(controller);
    } catch {
      steamSseClients.delete(controller);
    }
  }
}

function broadcastKoito() {
  for (const controller of koitoSseClients) {
    try {
      writeCurrentKoitoState(controller);
    } catch {
      koitoSseClients.delete(controller);
    }
  }
}

function refreshKoito() {
  if (koitoRefreshInFlight) return koitoRefreshInFlight;
  koitoRefreshInFlight = (async () => {
    try {
      const core = await fetchKoitoCore();
      const recentKey = core.recent
        .map((listen) => `${listen.time}|${listen.track.id}`)
        .join(",");
      const extrasDue =
        !koitoExtras ||
        recentKey !== koitoRecentKey ||
        Date.now() - koitoExtrasAt >= config.koitoExtrasRefreshMs;
      let extras = koitoExtras;
      if (extrasDue || !extras) {
        extras = await fetchKoitoExtras();
        koitoExtras = extras;
        koitoRecentKey = recentKey;
        koitoExtrasAt = Date.now();
      }
      const data = buildKoitoData(core, extras);
      const nextKey = JSON.stringify(data);
      if (koitoError || !koitoSnapshot || nextKey !== koitoKey) {
        koitoKey = nextKey;
        koitoSnapshot = { ...data, updated: nowIso() };
        koitoError = null;
        broadcastKoito();
      }
    } catch (error) {
      const message = "Listening stats are unavailable.";
      if (koitoError !== message) {
        console.error(`[homeapi] Koito refresh failed: ${messageOf(error)}`);
      }
      koitoSnapshot = null;
      koitoExtras = null;
      koitoRecentKey = "";
      koitoExtrasAt = 0;
      koitoKey = "";
      if (koitoError !== message) {
        koitoError = message;
        broadcastKoito();
      }
    } finally {
      koitoRefreshInFlight = null;
    }
  })();
  return koitoRefreshInFlight;
}

function rebuildSnapshot(base: ProfileBase) {
  snapshot = {
    updated: nowIso(),
    profile: {
      ...base.profile,
      onlineState: presence.onlineState,
      currentGame: presence.currentGame,
    },
    level: base.level,
    levelBadge: base.levelBadge,
    featuredBadge: base.featuredBadge,
    favoriteGroup: base.favoriteGroup,
    stats: base.stats,
    comments: base.comments,
    commentCount: base.commentCount,
    recentPlays: base.recentPlays,
  };
}

function applyPresence(next: Presence) {
  const changed =
    presence.onlineState !== next.onlineState ||
    presence.currentGame !== next.currentGame;
  const previous = presence;
  presence = { ...next };
  if (snapshot) {
    snapshot.profile.onlineState = next.onlineState;
    snapshot.profile.currentGame = next.currentGame;
    if (changed) snapshot.updated = nowIso();
  }
  if (changed) {
    const suffix = next.currentGame ? ` (${next.currentGame})` : "";
    console.log(`[steambot] presence: ${next.onlineState}${suffix}`);
    if (previous.onlineState === "in-game" && next.onlineState !== "in-game") {
      scheduleRecentPlaysRefresh(5000);
      scheduleRecentPlaysRefresh(30000);
    }
    broadcast();
  }
}

function updateIdentity(persona: string | null, avatar: string | null): boolean {
  if (!snapshot) return false;
  let changed = false;
  if (persona && snapshot.profile.persona !== persona) {
    snapshot.profile.persona = persona;
    changed = true;
  }
  if (avatar && snapshot.profile.avatar !== avatar) {
    snapshot.profile.avatar = avatar;
    changed = true;
  }
  if (changed) {
    snapshot.updated = nowIso();
    broadcast();
  }
  return changed;
}

async function refreshRecentPlays() {
  try {
    const plays = await fetchRecentPlays(targetSteamId);
    if (snapshot) {
      snapshot.recentPlays = plays;
      snapshot.updated = nowIso();
      broadcast();
    }
  } catch (error) {
    console.error(`[steambot] recent plays refresh failed: ${messageOf(error)}`);
  }
}

function scheduleRecentPlaysRefresh(delayMs: number) {
  if (recentRetryTimer) return;
  recentRetryTimer = setTimeout(() => {
    recentRetryTimer = null;
    void refreshRecentPlays();
  }, delayMs);
}

function scheduleProfileRetry() {
  setTimeout(() => {
    if (!snapshot) void refreshProfileBase();
  }, 15000);
}

async function refreshProfileBase() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = (async () => {
    try {
      const base = await fetchProfileBase();
      rebuildSnapshot(base);
      profileError = null;
      broadcast();
    } catch (error) {
      const message = messageOf(error);
      console.error(`[steambot] profile refresh failed: ${message}`);
      if (!snapshot) {
        profileError = message;
        broadcast();
        scheduleProfileRetry();
      }
    } finally {
      refreshInFlight = null;
    }
  })();
  return refreshInFlight;
}

function handleBotPersona(rawPersona: unknown) {
  if (typeof rawPersona !== "object" || rawPersona === null || Array.isArray(rawPersona)) {
    return;
  }
  const persona = rawPersona as Record<string, unknown>;
  const personaName = typeof persona.player_name === "string" ? persona.player_name : null;
  const avatar = typeof persona.avatar_url_full === "string" ? persona.avatar_url_full : null;
  updateIdentity(personaName, avatar);

  const hasState = typeof persona.persona_state === "number";
  const rawGameId =
    typeof persona.game_played_app_id === "number"
      ? persona.game_played_app_id
      : typeof persona.game_played_app_id === "string" && /^\d+$/.test(persona.game_played_app_id)
        ? Number(persona.game_played_app_id)
        : typeof persona.gameid === "number"
          ? persona.gameid
          : typeof persona.gameid === "string" && /^\d+$/.test(persona.gameid)
            ? Number(persona.gameid)
            : null;
  const gameId = rawGameId && rawGameId > 0 ? rawGameId : null;
  const gameName =
    typeof persona.game_name === "string" && persona.game_name.trim()
      ? persona.game_name.trim()
      : null;
  if (!hasState && !gameId && !gameName) return;

  const inGame = Boolean(gameId || gameName);
  const onlineState: OnlineState = inGame
    ? "in-game"
    : hasState
      ? persona.persona_state
        ? "online"
        : "offline"
      : presence.onlineState;
  const currentGame = inGame ? (gameName ?? null) : null;
  applyPresence({ onlineState, currentGame });
}

function startBot() {
  const hasRefreshToken = Boolean(config.refreshToken);
  const hasWebToken = Boolean(config.webLogonToken && config.accountName && config.steamId);
  if (!hasRefreshToken && !hasWebToken) {
    botError = "Steam bot login is not configured.";
    console.error(`[steambot] ${botError}`);
    broadcast();
    return;
  }
  if (!hasRefreshToken) {
    console.warn(
      "[steambot] no STEAM_REFRESH_TOKEN configured; using temporary web logon token (will expire)",
    );
  }

  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const user = new SteamUser({
    autoRelogin: true,
    renewRefreshTokens: true,
    dataDirectory: STATE_DIR,
  }) as unknown as SteamUserLike;

  // Friends-list loading calls getPersonas() for the whole list. Request only
  // the target friend, without the broken Status/RichPresence flags; otherwise
  // the bot never subscribes to the target's ClientPersonaState updates.
  user.getPersonas = (_steamids, callback) => {
    try {
      user._send?.(815, {
        friends: [targetSteamId],
        persona_state_requested: FRIEND_DATA_FLAGS,
      });
    } catch (error) {
      console.error(`[steambot] friend persona request failed: ${messageOf(error)}`);
    }
    const result = { personas: {} };
    if (typeof callback === "function") callback(null, result);
    return Promise.resolve(result);
  };

  user.on("refreshToken", (token: unknown) => {
    if (typeof token === "string" && token) {
      persistRefreshToken(token);
      console.log("[steambot] persisted renewed Steam refresh token");
    }
  });

  user.on("loggedOn", () => {
    botConnected = true;
    botError = null;
    friendOk = true;
    console.log(`[steambot] logged on as ${user.steamID?.getSteamID64() || "unknown"}`);
    try {
      user.setPersona(1);
    } catch (error) {
      console.error(`[steambot] setPersona failed: ${messageOf(error)}`);
    }
    broadcast();
  });

  user.on("friendsList", () => {
    const relationship = user.myFriends?.[targetSteamId];
    friendOk = relationship === 3;
    if (!friendOk) {
      console.error(
        `[steambot] target ${targetSteamId} is not a friend (relationship=${relationship ?? "missing"})`,
      );
    }
    broadcast();
  });

  user.on("friendRelationship", (sid: unknown, relationship: unknown) => {
    if (!isSteamIdLike(sid) || sid.getSteamID64() !== targetSteamId) return;
    friendOk = relationship === 3;
    if (!friendOk) {
      console.error(`[steambot] friendship with ${targetSteamId} changed to ${String(relationship)}`);
    }
    broadcast();
  });

  user.on("user", (sid: unknown, persona: unknown) => {
    if (!isSteamIdLike(sid) || sid.getSteamID64() !== targetSteamId) return;
    handleBotPersona(persona);
  });

  user.on("disconnected", (eresult: unknown, message: unknown) => {
    botConnected = false;
    friendOk = false;
    botError = "Steam bot disconnected — reconnecting.";
    console.warn(`[steambot] disconnected (${String(eresult)}): ${String(message ?? "")}`);
    broadcast();
  });

  user.on("error", (error: unknown) => {
    botConnected = false;
    friendOk = false;
    botError = "Steam bot login failed — check homelab logs.";
    console.error(`[steambot] Steam error: ${messageOf(error)}`);
    broadcast();
  });

  if (hasRefreshToken) {
    user.logOn({
      refreshToken: config.refreshToken,
      machineName: "bl4zee.dev steambot",
      ...(config.steamId ? { steamID: config.steamId } : {}),
    });
  } else {
    user.logOn({
      accountName: config.accountName,
      webLogonToken: config.webLogonToken,
      steamID: config.steamId,
    });
  }

  const shutdown = () => {
    try {
      user.logOff();
    } catch {
      // ignore shutdown errors
    }
    setTimeout(() => process.exit(0), 300);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function createSseResponse(
  request: Request,
  clients: Set<SseController>,
  writeCurrent: (controller: SseController) => void,
) {
  let clientController: SseController | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      clientController = controller;
      clients.add(controller);
      writeCurrent(controller);
      request.signal.addEventListener("abort", () => {
        clients.delete(controller);
        try {
          controller.close();
        } catch {
          // already closed
        }
      });
    },
    cancel() {
      if (clientController) clients.delete(clientController);
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

const server = Bun.serve({
  hostname: config.host,
  port: config.port,
  idleTimeout: 120,
  fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/api/steam" || url.pathname === "/api/steam/") {
      const error = currentError();
      if (error || !snapshot) return jsonResponse({ error: error || "Steam data is unavailable." }, 503);
      return jsonResponse(snapshot);
    }
    if (url.pathname === "/api/steam/events") {
      return createSseResponse(request, steamSseClients, writeCurrentState);
    }
    if (url.pathname === "/api/koito" || url.pathname === "/api/koito/") {
      const error = currentKoitoError();
      if (error || !koitoSnapshot) {
        return jsonResponse({ error: error || "Listening stats are unavailable." }, 503);
      }
      return jsonResponse(koitoSnapshot);
    }
    if (url.pathname === "/api/koito/events") {
      return createSseResponse(request, koitoSseClients, writeCurrentKoitoState);
    }
    if (url.pathname === "/healthz") {
      const steamError = currentError();
      const listeningError = currentKoitoError();
      return jsonResponse(
        {
          ok: !steamError && !listeningError,
          botConnected,
          friendOk,
          snapshot: Boolean(snapshot),
          steamError,
          koito: {
            snapshot: Boolean(koitoSnapshot),
            error: listeningError,
          },
          error: steamError || listeningError,
        },
        steamError || listeningError ? 503 : 200,
      );
    }
    return new Response("Not found", { status: 404 });
  },
});

console.log(`[homeapi] API listening on http://${config.host}:${server.port}`);

startBot();
void refreshProfileBase();
void refreshKoito();

setInterval(() => {
  if (!currentError()) void refreshRecentPlays();
}, config.recentPlaysRefreshMs);

setInterval(() => {
  void refreshProfileBase();
}, config.profileRefreshMs);

setInterval(() => {
  void refreshKoito();
}, config.koitoPollMs);

setInterval(() => {
  for (const clients of [steamSseClients, koitoSseClients]) {
    for (const controller of clients) {
      try {
        controller.enqueue(encoder.encode(": keepalive\n\n"));
      } catch {
        clients.delete(controller);
      }
    }
  }
}, 15000);
