import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { STATE_DIR } from "./config.ts";

const FILE = path.join(STATE_DIR, "last-played.json");
let loaded = false;
const lastPlayed = new Map<number, number>();

function loadLastPlayed(): Map<number, number> {
  if (loaded) return lastPlayed;
  loaded = true;
  try {
    if (!existsSync(FILE)) return lastPlayed;
    const raw = JSON.parse(readFileSync(FILE, "utf8")) as unknown;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return lastPlayed;
    for (const [key, value] of Object.entries(raw)) {
      const appId = Number(key);
      if (!Number.isInteger(appId) || appId <= 0) continue;
      if (typeof value === "number" && Number.isFinite(value) && value > 0) {
        lastPlayed.set(appId, Math.floor(value));
      }
    }
  } catch (error) {
    console.error(
      `[homeapi] failed to read last-played state: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return lastPlayed;
}

export function getRecordedLastPlayed(appId: number): number | undefined {
  return loadLastPlayed().get(appId);
}

export function recordLastPlayed(appId: number, unix = Math.floor(Date.now() / 1000)) {
  if (!Number.isInteger(appId) || appId <= 0) return;
  const map = loadLastPlayed();
  if (map.get(appId) === unix) return;
  map.set(appId, unix);
  try {
    mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
    const data: Record<string, number> = {};
    for (const [id, value] of map) data[id] = value;
    const tmp = `${FILE}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    renameSync(tmp, FILE);
  } catch (error) {
    console.error(
      `[homeapi] failed to persist last-played state: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
