import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { config, STATE_DIR } from "./config.ts";

const HISTORY_FILE = path.join(STATE_DIR, "discord-activity.json");
const RECENT_ACTIVITY_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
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

type StoredSession = DiscordActivity & {
  startedAt: number;
  lastSeenAt: number;
  endedAt: number | null;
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

export type DiscordSnapshot = DiscordData & {
  updated: string;
  recentActivities: StoredSession[];
};

type UpdateListener = () => void;

let currentData: DiscordData | null = null;
let connected = false;
let discordError: string | null = "Discord presence is starting.";
let history: StoredSession[] = [];
let historyLoaded = false;
let activeSessions = new Map<string, StoredSession>();
let socket: WebSocket | null = null;
let heartbeat: NodeJS.Timeout | null = null;
let reconnectTimer: NodeJS.Timeout | null = null;
let saveTimer: NodeJS.Timeout | null = null;
let updateListener: UpdateListener | null = null;
let stopping = false;

function loadHistory() {
  if (historyLoaded) return;
  historyLoaded = true;
  try {
    if (!existsSync(HISTORY_FILE)) return;
    const raw = JSON.parse(readFileSync(HISTORY_FILE, "utf8")) as unknown;
    const entries = Array.isArray(raw)
      ? raw
      : typeof raw === "object" &&
          raw !== null &&
          "history" in raw &&
          Array.isArray(raw.history)
        ? raw.history
        : [];
    const cutoff = Date.now() - RECENT_ACTIVITY_MAX_AGE_MS;
    for (const entry of entries) {
      if (typeof entry !== "object" || entry === null) continue;
      const session = entry as Partial<StoredSession>;
      const lastSeenAt = typeof session.lastSeenAt === "number" ? session.lastSeenAt : 0;
      const startedAt = typeof session.startedAt === "number" ? session.startedAt : lastSeenAt;
      if (!lastSeenAt || lastSeenAt < cutoff) continue;
      history.push({
        ...(session as DiscordActivity),
        startedAt,
        lastSeenAt,
        endedAt: typeof session.endedAt === "number" ? session.endedAt : null,
      });
    }
  } catch (error) {
    console.error(
      `[homeapi] failed to read Discord activity state: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function saveHistoryNow() {
  saveTimer = null;
  try {
    mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
    const tmp = `${HISTORY_FILE}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify({ history }), { mode: 0o600 });
    renameSync(tmp, HISTORY_FILE);
  } catch (error) {
    console.error(
      `[homeapi] failed to persist Discord activity state: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

function saveHistorySoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(saveHistoryNow, 1000);
}

function pruneHistory() {
  const cutoff = Date.now() - RECENT_ACTIVITY_MAX_AGE_MS;
  const before = history.length;
  history = history.filter((session) => (session.endedAt ?? session.lastSeenAt) >= cutoff);
  if (history.length !== before) saveHistorySoon();
}

function activityKey(activity: DiscordActivity): string | null {
  const type = typeof activity.type === "number" ? activity.type : 0;
  if (type === 4) return null;
  if (type === 2) {
    return `2:${String(activity.details ?? activity.name ?? "")}|${String(activity.state ?? "")}`;
  }
  const app = activity.application_id ?? activity.name ?? "unknown";
  return `${type}:${String(app)}`;
}

function currentDiscordActivities(data: DiscordData): DiscordActivity[] {
  const result: DiscordActivity[] = [];
  for (const activity of data.activities ?? []) {
    if (activity.type === 4 || activity.name === "Spotify") continue;
    result.push(activity);
  }
  if (data.listening_to_spotify && data.spotify) {
    const spotify = data.spotify;
    result.push({
      type: 2,
      name: "Spotify",
      details: spotify.song || "Unknown track",
      state: spotify.artist || null,
      application_id: null,
      assets: {
        large_image: spotify.album_art_url || null,
        large_text: spotify.album || null,
      },
      spotify: true,
    });
  }
  return result;
}

function updateActivityHistory(data: DiscordData) {
  const now = Date.now();
  const currentByKey = new Map<string, DiscordActivity>();
  for (const activity of currentDiscordActivities(data)) {
    const key = activityKey(activity);
    if (key) currentByKey.set(key, activity);
  }

  let changed = false;
  for (const [key, activity] of currentByKey) {
    const existing = activeSessions.get(key);
    if (existing) {
      existing.lastSeenAt = now;
      for (const [field, value] of Object.entries(activity)) {
        if (field === "created_at" || field === "startedAt" || field === "lastSeenAt" || field === "endedAt") continue;
        existing[field] = value;
      }
      continue;
    }
    const createdAt = typeof activity.created_at === "number" && activity.created_at > 0 ? activity.created_at : now;
    activeSessions.set(key, {
      ...activity,
      startedAt: createdAt,
      lastSeenAt: now,
      endedAt: null,
    });
    changed = true;
  }

  for (const [key, session] of activeSessions) {
    if (currentByKey.has(key)) continue;
    session.lastSeenAt = now;
    session.endedAt = now;
    history.push(session);
    activeSessions.delete(key);
    changed = true;
  }

  pruneHistory();
  if (changed) saveHistorySoon();
}

function buildRecentActivities(): StoredSession[] {
  const cutoff = Date.now() - RECENT_ACTIVITY_MAX_AGE_MS;
  const all = [...history, ...activeSessions.values()]
    .filter((session) => (session.endedAt ?? session.lastSeenAt) >= cutoff)
    .sort((a, b) => (b.endedAt ?? b.lastSeenAt) - (a.endedAt ?? a.lastSeenAt));
  const seen = new Set<string>();
  const result: StoredSession[] = [];
  for (const session of all) {
    const key = activityKey(session) ?? String(session.name ?? session.type ?? "unknown");
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({
      ...session,
      active: session.endedAt == null,
    });
    if (result.length >= RECENT_ACTIVITY_LIMIT) break;
  }
  return result;
}

function buildSnapshot(): DiscordSnapshot | null {
  if (!currentData) return null;
  return {
    ...currentData,
    updated: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    recentActivities: buildRecentActivities(),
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
  loadHistory();
  updateListener = listener;
  connect();
}

function clearHeartbeat() {
  if (heartbeat) clearInterval(heartbeat);
  heartbeat = null;
}

function scheduleReconnect() {
  if (stopping || reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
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
      currentData = message.d as DiscordData;
      connected = true;
      discordError = null;
      updateActivityHistory(currentData);
      notify();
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
  if (reconnectTimer) clearTimeout(reconnectTimer);
  reconnectTimer = null;
  try {
    socket?.close();
  } catch {
    // ignore
  }
  socket = null;
  if (saveTimer) saveHistoryNow();
}
