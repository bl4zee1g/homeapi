import { config } from "./config.ts";
import { isRecord } from "./guards.ts";

const TIMEOUT_MS = 10000;

export type KoitoImage = {
  xs?: string;
  small?: string;
  medium?: string;
  large?: string;
  xl?: string;
};

export type KoitoArtist = {
  id: number;
  name: string;
};

export type KoitoTrack = {
  id: number;
  title: string;
  artists: KoitoArtist[];
  duration: number;
  image: KoitoImage | null;
};

export type KoitoListen = {
  time: string;
  track: KoitoTrack;
};

export type KoitoNowPlaying = {
  track: KoitoTrack;
  startedPlayingAt: string | null;
};

export type KoitoExtras = {
  scrobbles: number | null;
  minutes: number | null;
  daysActive: number | null;
  tracks: number | null;
  last30: {
    activeDays: number;
    busiest: { startTime: string; listens: number } | null;
  } | null;
  currentStreak: number | null;
  avgDailyPlays: number | null;
  tracksPerArtist: number | null;
  albumsPerArtist: number | null;
  topArtists: Array<{
    id: number;
    name: string;
    plays: number;
    image: KoitoImage | null;
  }> | null;
};

export type KoitoData = KoitoExtras & {
  nowPlaying: KoitoNowPlaying | null;
  recent: KoitoListen[];
};

export type KoitoSnapshot = KoitoData & {
  updated: string;
};

function numberField(record: Record<string, unknown> | null, key: string): number | null {
  if (!record) return null;
  const value = record[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function timestampToIso(value: unknown): string | null {
  let ms: number | null = null;
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    ms = value < 1e12 ? value * 1000 : value;
  } else if (typeof value === "string") {
    const trimmed = value.trim();
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      return timestampToIso(Number(trimmed));
    }
    if (trimmed) {
      const parsed = Date.parse(trimmed);
      if (Number.isFinite(parsed)) ms = parsed;
    }
  }
  if (ms === null) return null;
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString().replace(/\.\d{3}Z$/, "Z");
}

// Koito currently exposes started_at; this also picks up startedPlayingAt if
// a Koito build (e.g. an API PR) provides it in the now-playing response.
function startedPlayingAtFrom(raw: Record<string, unknown>): string | null {
  const sources = [raw, isRecord(raw.track) ? raw.track : null];
  for (const source of sources) {
    if (!source) continue;
    for (const key of [
      "startedPlayingAt",
      "startedplayingat",
      "started_playing_at",
      "startedAt",
      "started_at",
    ]) {
      const iso = timestampToIso(source[key]);
      if (iso) return iso;
    }
  }
  return null;
}

function imageFrom(value: unknown): KoitoImage | null {
  if (!isRecord(value)) return null;
  const image: KoitoImage = {};
  for (const key of ["xs", "small", "medium", "large", "xl"] as const) {
    if (typeof value[key] === "string" && value[key]) image[key] = value[key];
  }
  return Object.keys(image).length > 0 ? image : null;
}

function artistsFrom(value: unknown): KoitoArtist[] {
  if (!Array.isArray(value)) return [];
  const artists: KoitoArtist[] = [];
  for (const raw of value) {
    if (!isRecord(raw) || typeof raw.id !== "number" || typeof raw.name !== "string") continue;
    artists.push({ id: raw.id, name: raw.name });
  }
  return artists;
}

function trackFrom(value: unknown): KoitoTrack | null {
  if (!isRecord(value) || typeof value.id !== "number" || typeof value.title !== "string") {
    return null;
  }
  return {
    id: value.id,
    title: value.title,
    artists: artistsFrom(value.artists),
    duration: typeof value.duration === "number" ? value.duration : 0,
    image: imageFrom(value.image),
  };
}

function listenFrom(value: unknown): KoitoListen | null {
  if (!isRecord(value) || typeof value.time !== "string") return null;
  const track = trackFrom(value.track);
  return track ? { time: value.time, track } : null;
}

async function fetchKoitoJson(path: string): Promise<unknown> {
  const res = await fetch(`${config.koitoApiUrl}${path}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Koito HTTP ${res.status} for ${path}`);
  return await res.json();
}

async function optionalKoitoJson(path: string): Promise<unknown | null> {
  try {
    return await fetchKoitoJson(path);
  } catch (error) {
    console.error(
      `[homeapi] Koito ${path} failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}

export async function fetchKoitoCore(): Promise<{
  nowPlaying: KoitoNowPlaying | null;
  recent: KoitoListen[];
}> {
  const [nowPlayingRaw, recentRaw] = await Promise.all([
    fetchKoitoJson("/now-playing"),
    fetchKoitoJson("/listens?period=all_time&limit=6"),
  ]);

  let nowPlaying: KoitoNowPlaying | null = null;
  if (isRecord(nowPlayingRaw) && nowPlayingRaw.currently_playing === true) {
    const track = trackFrom(nowPlayingRaw.track);
    if (track) {
      nowPlaying = {
        track,
        startedPlayingAt: startedPlayingAtFrom(nowPlayingRaw),
      };
    }
  }

  const recentItems = isRecord(recentRaw) && Array.isArray(recentRaw.items) ? recentRaw.items : [];
  const recent: KoitoListen[] = [];
  for (const item of recentItems) {
    const listen = listenFrom(item);
    if (listen) recent.push(listen);
  }

  return { nowPlaying, recent };
}

export async function fetchKoitoExtras(): Promise<KoitoExtras> {
  const [statsRaw, activityRaw, topRaw] = await Promise.all([
    optionalKoitoJson("/stats?period=all_time"),
    optionalKoitoJson("/listen-activity?range=30&step=day"),
    optionalKoitoJson("/top/artists?period=week&limit=10"),
  ]);

  const stats = isRecord(statsRaw) ? statsRaw : null;
  const avgDailyPlaysRaw = numberField(stats, "avg_daily_plays");

  let last30: KoitoExtras["last30"] = null;
  let currentStreak: number | null = null;
  if (isRecord(activityRaw)) {
    const rawDays = Array.isArray(activityRaw.activity) ? activityRaw.activity : [];
    let activeDays = 0;
    let busiest: { startTime: string; listens: number } | null = null;
    for (const day of rawDays) {
      if (!isRecord(day) || typeof day.listens !== "number" || day.listens <= 0) continue;
      activeDays += 1;
      if (!busiest || day.listens > busiest.listens) {
        busiest = {
          startTime: typeof day.start_time === "string" ? day.start_time : "",
          listens: day.listens,
        };
      }
    }
    last30 = { activeDays, busiest };
    currentStreak = numberField(activityRaw, "streak");
  }

  let topArtists: KoitoExtras["topArtists"] = null;
  if (isRecord(topRaw) && Array.isArray(topRaw.items)) {
    topArtists = [];
    for (const rawEntry of topRaw.items) {
      if (!isRecord(rawEntry) || !isRecord(rawEntry.item)) continue;
      const item = rawEntry.item;
      if (
        typeof item.id !== "number" ||
        typeof item.name !== "string" ||
        typeof item.listen_count !== "number"
      ) {
        continue;
      }
      topArtists.push({
        id: item.id,
        name: item.name,
        plays: item.listen_count,
        image: imageFrom(item.image),
      });
    }
  }

  return {
    scrobbles: numberField(stats, "listen_count"),
    minutes: numberField(stats, "minutes_listened"),
    daysActive: numberField(stats, "days_active"),
    tracks: numberField(stats, "track_count"),
    last30,
    currentStreak,
    avgDailyPlays: avgDailyPlaysRaw === null ? null : Math.round(avgDailyPlaysRaw),
    tracksPerArtist: numberField(stats, "tracks_per_artist"),
    albumsPerArtist: numberField(stats, "albums_per_artist"),
    topArtists,
  };
}

export function buildKoitoData(
  core: { nowPlaying: KoitoNowPlaying | null; recent: KoitoListen[] },
  extras: KoitoExtras,
): KoitoData {
  return {
    ...extras,
    nowPlaying: core.nowPlaying,
    recent: core.recent,
  };
}
