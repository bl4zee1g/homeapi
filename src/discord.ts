import { config } from "./config.ts";

const RECENT_ACTIVITY_REFRESH_MS = 60 * 1000;
const RECENT_ACTIVITY_LIMIT = 10;

type DiscordActivity = {
  type?: number;
  name?: string;
  application_id?: string | null;
  details?: string | null;
  state?: string | null;
  assets?: Record<string, unknown> | null;
  created_at?: number;
  [key: string]: unknown;
};

type DiscordRecentActivity = DiscordActivity & {
  id: string;
  startedAt: number;
  lastSeenAt: number;
  endedAt: number;
  active: boolean;
  durationSeconds: number | null;
  traits: unknown[];
};

type DiscordSpotify = {
  song?: string;
  artist?: string;
  album?: string;
  album_art_url?: string;
  timestamps?: { start?: number; end?: number };
  [key: string]: unknown;
};

type DiscordData = Record<string, unknown> & {
  discord_user?: Record<string, unknown>;
  activities?: DiscordActivity[];
  listening_to_spotify?: boolean;
  spotify?: DiscordSpotify | null;
};

type DiscordOutboxEntry = {
  id?: unknown;
  content_type?: unknown;
  traits?: unknown;
  extra?: unknown;
  started_at?: unknown;
  ended_at?: unknown;
};

export type DiscordSnapshot = DiscordData & {
  updated: string;
  recentActivities: DiscordRecentActivity[];
  recentActivitiesError: string | null;
};

type UpdateListener = () => void;

let currentData: DiscordData | null = null;
let connected = false;
let discordError: string | null = "Discord presence is starting.";
let recentActivities: DiscordRecentActivity[] = [];
let recentActivitiesError: string | null = "Discord recent activity is loading.";
let socket: WebSocket | null = null;
let heartbeat: NodeJS.Timeout | undefined;
let reconnectTimer: NodeJS.Timeout | undefined;
let recentActivityTimer: NodeJS.Timeout | undefined;
let recentRefreshTimer: NodeJS.Timeout | undefined;
let updateListener: UpdateListener | null = null;
let stopping = false;
const appIconCache = new Map<string, string | null>();
const appIconRequestCache = new Map<string, Promise<string | null>>();

function stringField(value: unknown, key: string): string | null {
  if (typeof value !== "object" || value === null || !(key in value)) return null;
  const record: Record<string, unknown> = value as Record<string, unknown>;
  const field = record[key];
  return typeof field === "string" && field.length > 0 ? field : null;
}

function parseTimestamp(value: unknown): number | null {
  if (typeof value !== "string" || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function snowflakeTimestamp(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  try {
    return Number((BigInt(value) >> 22n) + 1420070400000n);
  } catch {
    return null;
  }
}

function activityTypeFor(extra: Record<string, unknown>): number {
  const kind = typeof extra.type === "string" ? extra.type.toLowerCase() : "";
  if (kind.includes("listen") || kind.includes("spotify") || kind.includes("music")) return 2;
  if (kind.includes("watch") || kind.includes("stream")) return 3;
  return 0;
}

function durationSecondsFor(traits: unknown[]): number | null {
  for (const trait of traits) {
    if (typeof trait !== "object" || trait === null) continue;
    if ("duration_seconds" in trait && typeof trait.duration_seconds === "number") {
      return trait.duration_seconds;
    }
  }
  return null;
}

function parseOutboxEntry(entry: unknown): DiscordRecentActivity | null {
  if (typeof entry !== "object" || entry === null) return null;
  const raw = entry as DiscordOutboxEntry;
  const id = typeof raw.id === "string" ? raw.id : null;
  if (!id) return null;
  const traits = Array.isArray(raw.traits) ? raw.traits : [];
  const extra =
    typeof raw.extra === "object" && raw.extra !== null
      ? (raw.extra as Record<string, unknown>)
      : {};
  const name =
    stringField(extra, "game_name") ??
    stringField(extra, "activity_name") ??
    stringField(extra, "name") ??
    "Activity";
  const applicationId = stringField(extra, "application_id");
  const startedAt = parseTimestamp(raw.started_at);
  const endedAt = parseTimestamp(raw.ended_at);
  const snowflakeTime = snowflakeTimestamp(id);
  const durationSeconds = durationSecondsFor(traits);
  const fallbackTime = snowflakeTime ?? startedAt ?? endedAt ?? Date.now();
  const finalEndedAt = endedAt ?? fallbackTime;
  const finalStartedAt =
    startedAt ??
    (durationSeconds != null ? finalEndedAt - durationSeconds * 1000 : fallbackTime);
  const application_id = applicationId;
  const iconUrl = applicationId ? appIconCache.get(applicationId) : null;
  const type = activityTypeFor(extra);
  return {
    id,
    type,
    name,
    application_id,
    details: null,
    state: null,
    assets: iconUrl ? { large_image: iconUrl } : {},
    startedAt: finalStartedAt,
    lastSeenAt: finalEndedAt,
    endedAt: finalEndedAt,
    active: false,
    durationSeconds,
    traits,
  };
}

async function iconForApplication(applicationId: string): Promise<string | null> {
  if (appIconCache.has(applicationId)) return appIconCache.get(applicationId) ?? null;
  const pending = appIconRequestCache.get(applicationId);
  if (pending) return pending;
  const request = (async () => {
    try {
      const res = await fetch(
        `https://discord.com/api/v9/applications/${applicationId}/public`,
        {
          headers: {
            Authorization: config.discordUserToken,
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!res.ok) {
        appIconCache.set(applicationId, null);
        return null;
      }
      const data = (await res.json()) as unknown;
      const icon = stringField(data, "icon");
      const url = icon
        ? `https://cdn.discordapp.com/app-icons/${applicationId}/${icon}.png?size=128`
        : null;
      appIconCache.set(applicationId, url);
      return url;
    } catch {
      return null;
    } finally {
      appIconRequestCache.delete(applicationId);
    }
  })();
  appIconRequestCache.set(applicationId, request);
  return request;
}

async function hydrateAppIcons(entries: unknown[]) {
  const ids = new Set<string>();
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null) continue;
    const raw = entry as DiscordOutboxEntry;
    const extra =
      typeof raw.extra === "object" && raw.extra !== null
        ? (raw.extra as Record<string, unknown>)
        : {};
    const applicationId = stringField(extra, "application_id");
    if (applicationId && !appIconCache.has(applicationId)) ids.add(applicationId);
  }
  await Promise.all([...ids].map((applicationId) => iconForApplication(applicationId)));
}

async function hydrateActivityIcons(activities: DiscordActivity[] | undefined) {
  if (!activities) return false;
  let changed = false;
  await Promise.all(
    activities.map(async (activity) => {
      if (activity.type === 4 || activity.assets?.large_image) return;
      const applicationId =
        typeof activity.application_id === "string" ? activity.application_id : null;
      if (!applicationId) return;
      const icon = await iconForApplication(applicationId);
      if (!icon) return;
      activity.assets = { ...(activity.assets ?? {}), large_image: icon };
      changed = true;
    }),
  );
  return changed;
}

async function refreshRecentActivity() {
  if (!config.discordUserToken) {
    recentActivitiesError = "Discord recent activity is unavailable.";
    console.error("[homeapi] DISCORD_USER_TOKEN is missing; recent activity disabled");
    return;
  }
  try {
    const res = await fetch(
      `https://discord.com/api/v9/content-inventory/users/${encodeURIComponent(config.discordUserId)}/outbox?for_game_profile=false&feature=inbox`,
      {
        headers: {
          Authorization: config.discordUserToken,
          Accept: "application/json",
        },
        signal: AbortSignal.timeout(15000),
      },
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = (await res.json()) as unknown;
    const entries =
      typeof payload === "object" &&
      payload !== null &&
      "entries" in payload &&
      Array.isArray(payload.entries)
        ? payload.entries
        : [];
    await hydrateAppIcons(entries);
    recentActivities = entries
      .map(parseOutboxEntry)
      .filter((entry): entry is DiscordRecentActivity => entry !== null)
      .sort((a, b) => b.endedAt - a.endedAt)
      .slice(0, RECENT_ACTIVITY_LIMIT);
    recentActivitiesError = null;
    notify();
  } catch (error) {
    recentActivitiesError = "Discord recent activity is unavailable.";
    console.error(
      `[homeapi] Discord recent activity refresh failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    notify();
  }
}

function scheduleRecentActivityRefresh() {
  if (recentRefreshTimer || stopping) return;
  recentRefreshTimer = setTimeout(() => {
    recentRefreshTimer = undefined;
    void refreshRecentActivity();
  }, 5000);
}

function buildSnapshot(): DiscordSnapshot | null {
  if (!currentData) return null;
  return {
    ...currentData,
    updated: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    recentActivities,
    recentActivitiesError,
  };
}

function notify() {
  updateListener?.();
}

export function getDiscordSnapshot(): DiscordSnapshot | null {
  return buildSnapshot();
}

export function getDiscordError(): string | null {
  if (!connected) return discordError || "Discord presence tracker is offline — reconnecting.";
  if (!currentData) return "Discord presence data is loading.";
  return null;
}

export function startDiscordTracker(listener: UpdateListener) {
  updateListener = listener;
  connect();
  void refreshRecentActivity();
  recentActivityTimer = setInterval(() => {
    void refreshRecentActivity();
  }, RECENT_ACTIVITY_REFRESH_MS);
}

function clearHeartbeat() {
  clearInterval(heartbeat);
  heartbeat = undefined;
}

function scheduleReconnect() {
  if (stopping || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined;
    connect();
  }, 5000);
}

function connect() {
  if (stopping || (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING))) {
    return;
  }
  try {
    socket = new WebSocket(config.lanyardWsUrl);
  } catch (error) {
    connected = false;
    discordError = "Discord presence connection failed — reconnecting.";
    console.error(`[homeapi] Discord socket error: ${error instanceof Error ? error.message : String(error)}`);
    notify();
    scheduleReconnect();
    return;
  }

  socket.addEventListener("open", () => {
    console.log("[homeapi] Discord presence socket connected");
  });

  socket.addEventListener("message", (event) => {
    let payload: unknown;
    try {
      payload = JSON.parse(typeof event.data === "string" ? event.data : String(event.data));
    } catch {
      return;
    }
    if (typeof payload !== "object" || payload === null) return;
    const message = payload as { op?: number; t?: string; d?: unknown };
    if (message.op === 1) {
      const hello = message.d as { heartbeat_interval?: number } | undefined;
      const interval = Number(hello?.heartbeat_interval) || 30000;
      clearHeartbeat();
      heartbeat = setInterval(() => {
        try {
          socket?.send(JSON.stringify({ op: 3 }));
        } catch {
          // ignore heartbeat errors; close handler will reconnect
        }
      }, interval);
      try {
        socket?.send(JSON.stringify({ op: 2, d: { subscribe_to_id: config.discordUserId } }));
      } catch {
        // ignore subscribe errors; close handler will reconnect
      }
      return;
    }
    if (message.op === 0 && (message.t === "INIT_STATE" || message.t === "PRESENCE_UPDATE")) {
      if (typeof message.d !== "object" || message.d === null) return;
      const previous = currentData;
      currentData = message.d as DiscordData;
      connected = true;
      discordError = null;
      const prevKey = previous ? JSON.stringify(previous.activities ?? []) : "";
      const nextKey = JSON.stringify(currentData.activities ?? []);
      if (prevKey !== nextKey) scheduleRecentActivityRefresh();
      notify();
      void hydrateActivityIcons(currentData.activities).then((changed) => {
        if (changed) notify();
      });
    }
  });

  socket.addEventListener("error", () => {
    connected = false;
    discordError = "Discord presence socket error — reconnecting.";
    console.warn("[homeapi] Discord presence socket error");
    notify();
  });

  socket.addEventListener("close", () => {
    clearHeartbeat();
    socket = null;
    if (connected) console.warn("[homeapi] Discord presence socket closed");
    connected = false;
    discordError = "Discord presence socket disconnected — reconnecting.";
    notify();
    scheduleReconnect();
  });
}

export function stopDiscordTracker() {
  stopping = true;
  clearHeartbeat();
  clearTimeout(reconnectTimer);
  clearInterval(recentActivityTimer);
  clearTimeout(recentRefreshTimer);
  reconnectTimer = undefined;
  recentActivityTimer = undefined;
  recentRefreshTimer = undefined;
  try {
    socket?.close();
  } catch {
    // ignore
  }
  socket = null;
}
