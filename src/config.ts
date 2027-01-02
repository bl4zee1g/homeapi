import { existsSync, readFileSync, renameSync, writeFileSync, chmodSync } from "node:fs";
import path from "node:path";

const ROOT_DIR = path.resolve(import.meta.dir, "..");
export const ENV_FILE = process.env.HOMEAPI_ENV_FILE || path.join(ROOT_DIR, ".env");
export const STATE_DIR = path.join(ROOT_DIR, "state");

function loadEnvFile(file: string) {
  if (!existsSync(file)) return;
  const text = readFileSync(file, "utf8");
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'")))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

loadEnvFile(ENV_FILE);

const num = (value: string | undefined, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

export const config = {
  rootDir: ROOT_DIR,
  envFile: ENV_FILE,
  host: process.env.HOST || "127.0.0.1",
  port: num(process.env.PORT, 1343),
  steamApiKey: (process.env.STEAM_API_KEY || "").trim(),
  targetSteamId64: (process.env.TARGET_STEAM_ID64 || "76561197963701683").trim(),
  profileUrl: (process.env.PROFILE_URL || "https://steamcommunity.com/id/bl4zee1g").replace(/\/$/, ""),
  refreshToken: (process.env.STEAM_REFRESH_TOKEN || "").trim(),
  webLogonToken: (process.env.STEAM_WEB_LOGON_TOKEN || "").trim(),
  accountName: (process.env.STEAM_ACCOUNT_NAME || "").trim(),
  steamId: (process.env.STEAM_STEAM_ID || "").trim(),
  profileRefreshMs: num(process.env.PROFILE_REFRESH_MS, 5 * 60 * 1000),
  recentPlaysRefreshMs: num(process.env.RECENT_PLAYS_REFRESH_MS, 2 * 60 * 1000),
  discordUserId: (process.env.DISCORD_USER_ID || "502866937617973260").trim(),
  lanyardWsUrl: (process.env.LANYARD_WS_URL || "wss://api.lanyard.rest/socket").trim(),
  discordUserToken: (process.env.DISCORD_USER_TOKEN || "").trim(),
};

export function persistRefreshToken(token: string) {
  process.env.STEAM_REFRESH_TOKEN = token;
  config.refreshToken = token;
  try {
    const existing = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, "utf8") : "";
    const lines = existing ? existing.split(/\r?\n/) : [];
    let replaced = false;
    const next = lines.map((line) => {
      if (/^STEAM_REFRESH_TOKEN=/.test(line)) {
        replaced = true;
        return `STEAM_REFRESH_TOKEN=${token}`;
      }
      return line;
    });
    if (!replaced) next.push(`STEAM_REFRESH_TOKEN=${token}`);
    // Remove trailing empty lines introduced by split, keep one final newline.
    while (next.length > 0 && next[next.length - 1] === "") next.pop();
    const tmp = `${ENV_FILE}.tmp-${process.pid}`;
    writeFileSync(tmp, next.join("\n") + "\n", { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, ENV_FILE);
  } catch (error) {
    console.error(
      "[homeapi] failed to persist renew refresh token:",
      error instanceof Error ? error.message : String(error),
    );
  }
}
