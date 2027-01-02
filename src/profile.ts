import { config } from "./config.ts";
import { getRecordedLastPlayed } from "./lastPlayed.ts";

const TIMEOUT_MS = 15000;
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
export const COMMENTS_SHOWN = 12;
export const RECENT_PLAYS_SHOWN = 5;

export type CommentPart =
  | { type: "text"; text: string }
  | { type: "emoticon"; src: string; alt: string };

export type PlayerSummary = {
  personaname?: string;
  avatarfull?: string;
  avatarmedium?: string;
  primaryclanid?: string;
  personastate?: number;
  gameid?: string;
  gameextrainfo?: string;
};

export type LevelBadge = {
  shape: string;
  color: string | null;
  sprite: string | null;
  offsetY: number;
};

export type SteamAchievements = {
  achieved: number;
  total: number;
};

export type ProfileBase = {
  profile: {
    persona: string;
    avatar: string | null;
    avatarFrame: { static: string | null; animated: string | null } | null;
    background: string | null;
    backgroundVideo: string | null;
    steamId64: string;
    memberSince: string | null;
    location: string | null;
  };
  level: number | null;
  levelBadge: LevelBadge | null;
  featuredBadge: {
    name: string;
    icon: string | null;
    url: string | null;
    xp: number | null;
  } | null;
  favoriteGroup: {
    name: string;
    url: string | null;
    avatar: string | null;
  } | null;
  stats: Record<string, number | null>;
  comments: Array<{
    author: string;
    authorUrl: string | null;
    avatar: string | null;
    time: string | null;
    parts: CommentPart[];
  }>;
  commentCount: number | null;
  recentPlays: Array<{
    appId: number | null;
    game: string | null;
    cover: string | null;
    playtime2Weeks: number | null;
    playtimeForever: number | null;
    lastPlayedAt: string | null;
    achievements: SteamAchievements | null;
  }>;
};

const STEAM_LEVEL_SPRITE_BASE =
  "https://community.akamai.steamstatic.com/public/shared/images/community/";
const LEVEL_CIRCLE_COLORS = [
  "#9b9b9b",
  "#c02942",
  "#d95b43",
  "#fecc23",
  "#467a3c",
  "#4e8ddb",
  "#7652c9",
  "#c252c9",
  "#542437",
  "#997c52",
];
const LEVEL_SHAPES: ReadonlyArray<readonly [shape: string, file: string]> = [
  ["hexagon", "levels_hexagons.png"],
  ["shield", "levels_shields.png"],
  ["books", "levels_books.png"],
  ["chevrons", "levels_chevrons.png"],
  ["circle-2", "levels_circle2.png"],
  ["angle", "levels_angle.png"],
  ["flag", "levels_flag.png"],
  ["wings", "levels_wings.png"],
  ["arrows", "levels_arrows.png"],
  ["crystals", "levels_crystals.png"],
  ["space", "levels_space.png"],
  ["water-element", "levels_waterelement.png"],
  ["fire-element", "levels_fireelement.png"],
  ["earth-element", "levels_earthelement.png"],
  ["air-element-1-2", "levels_airelement_1-2.png"],
  ["air-element-3-4", "levels_airelement_3-4.png"],
  ["air-element-5-6", "levels_airelement_5-6.png"],
  ["air-element-7-8", "levels_airelement_7-8.png"],
  ["air-element-9-10", "levels_airelement_9-10.png"],
  ["geo-1-2", "levels_geo_1-2.png?v=2"],
  ["geo-3-4", "levels_geo_3-4.png?v=2"],
  ["geo-5-6", "levels_geo_5-6.png?v=2"],
  ["geo-7-8", "levels_geo_7-8.png?v=2"],
  ["geo-9-10", "levels_geo_9-10.png?v=2"],
  ["mandala-1-2", "levels_mandala_1-2.png?v=2"],
  ["mandala-3-4", "levels_mandala_3-4.png?v=2"],
  ["mandala-5-6", "levels_mandala_5-6.png?v=2"],
  ["mandala-7-8", "levels_mandala_7-8.png?v=2"],
  ["mandala-9-10", "levels_mandala_9-10.png?v=2"],
  ["spiro-1-2", "levels_spiro_1-2.png?v=2"],
  ["spiro-3-4", "levels_spiro_3-4.png?v=2"],
  ["spiro-5-6", "levels_spiro_5-6.png?v=2"],
  ["spiro-7-8", "levels_spiro_7-8.png?v=2"],
  ["spiro-9-10", "levels_spiro_9-10.png?v=2"],
  ["patterns-1-2", "levels_patterns_1-2.png?v=2"],
  ["patterns-3-4", "levels_patterns_3-4.png?v=2"],
  ["patterns-5-6", "levels_patterns_5-6.png?v=2"],
  ["patterns-7-8", "levels_patterns_7-8.png?v=2"],
  ["patterns-9-10", "levels_patterns_9-10.png?v=2"],
  ["shapes-1", "levels_shapes_1.png?v=2"],
  ["shapes-2", "levels_shapes_2.png?v=2"],
  ["shapes-3", "levels_shapes_3.png?v=2"],
  ["shapes-4", "levels_shapes_4.png?v=2"],
  ["shapes-5", "levels_shapes_5.png?v=2"],
  ["grunge-1", "levels_grunge_1.png?v=2"],
  ["grunge-2", "levels_grunge_2.png?v=2"],
  ["grunge-3", "levels_grunge_3.png?v=2"],
  ["grunge-4", "levels_grunge_4.png?v=2"],
  ["grunge-5", "levels_grunge_5.png?v=2"],
  ["halftone-1", "levels_halftone_1.png?v=2"],
  ["halftone-2", "levels_halftone_2.png?v=2"],
  ["halftone-3", "levels_halftone_3.png?v=2"],
  ["dashes", "levels_5300_dashes.png"],
  ["crosshatch", "levels_5400_crosshatch.png"],
  ["spiral", "levels_5500_spiral.png"],
  ["leaves", "levels_5600_leaves.png"],
  ["mountain", "levels_5700_mountain.png"],
  ["rain", "levels_5800_rain.png"],
  ["tornado", "levels_5900_tornado.png"],
  ["snowflake", "levels_6000_snowflake.png"],
  ["crown", "levels_6100_crown.png"],
];

export function levelBadgeFor(level: number | null): LevelBadge | null {
  if (level == null || !Number.isFinite(level) || level < 0) return null;
  const value = Math.floor(level);
  if (value < 100) {
    const color =
      LEVEL_CIRCLE_COLORS[Math.min(Math.floor(value / 10), LEVEL_CIRCLE_COLORS.length - 1)];
    return { shape: "circle", color, sprite: null, offsetY: 0 };
  }
  const tier = Math.min(Math.floor(value / 100), LEVEL_SHAPES.length);
  const [shape, file] = LEVEL_SHAPES[tier - 1];
  const colorStep = Math.floor(value / 10) % 10;
  return {
    shape,
    color: null,
    sprite: `${STEAM_LEVEL_SPRITE_BASE}${file}`,
    offsetY: colorStep * 32,
  };
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const hex = entity[1]?.toLowerCase() === "x";
      const codePoint = Number.parseInt(hex ? entity.slice(2) : entity.slice(1), hex ? 16 : 10);
      if (Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff) {
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
      return match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

export function plain(markup: string): string {
  return decodeEntities(markup.replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
}

function toInt(value: string | null | undefined): number | null {
  if (!value) return null;
  const cleaned = value.replace(/,/g, "");
  if (!/^\d+$/.test(cleaned)) return null;
  return Number.parseInt(cleaned, 10);
}

function xmlField(xml: string, name: string): string {
  const re = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`);
  const match = xml.match(re);
  if (!match) return "";
  let value = match[1].trim();
  if (value.startsWith("<![CDATA[") && value.endsWith("]]>")) {
    value = value.slice(9, -3);
  }
  return decodeEntities(value).trim();
}

export async function fetchText(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": UA,
        "Accept-Language": "en-US,en;q=0.9",
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchJson(url: string): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      headers: {
        "User-Agent": UA,
        "Accept-Language": "en-US,en;q=0.9",
        Accept: "application/json",
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function normalizeDate(value: string): string {
  const trimmed = value.trim();
  const months: Record<string, number> = {
    january: 1,
    february: 2,
    march: 3,
    april: 4,
    may: 5,
    june: 6,
    july: 7,
    august: 8,
    september: 9,
    october: 10,
    november: 11,
    december: 12,
  };
  const formats = [
    /^(\d{1,2})\s+([A-Za-z]+),?\s+(\d{4})$/,
    /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/,
  ];
  for (const format of formats) {
    const match = trimmed.match(format);
    if (!match) continue;
    let day: number;
    let monthName: string;
    let year: number;
    if (/^\d/.test(match[1])) {
      day = Number.parseInt(match[1], 10);
      monthName = match[2];
      year = Number.parseInt(match[3], 10);
    } else {
      monthName = match[1];
      day = Number.parseInt(match[2], 10);
      year = Number.parseInt(match[3], 10);
    }
    const month = months[monthName.toLowerCase()];
    if (!month || !day || !year) return trimmed;
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  return trimmed;
}

function parseProfileXml(xml: string) {
  const field = (name: string) => xmlField(xml, name);
  if (field("privacyState") !== "public") {
    throw new Error("profile is not public");
  }
  const steamId64 = field("steamID64");
  const persona = field("steamID");
  if (!steamId64 || !persona) {
    throw new Error("profile XML missing identity");
  }
  return {
    persona,
    avatar: field("avatarFull") || field("avatarMedium") || null,
    steamId64,
    memberSince: field("memberSince") ? normalizeDate(field("memberSince")) : null,
    location: field("location") || null,
  };
}

function parseCounts(page: string): Record<string, number | null> {
  const counts: Record<string, number | null> = {};
  const blocks = page.split('class="profile_count_link ellipsis"').slice(1);
  for (const block of blocks) {
    const label = block.match(/class="count_link_label">([^<]+)</);
    const total = block.match(/class="profile_count_link_total">([\s\S]*?)<\/span>/);
    if (!label || !total) continue;
    const num = total[1].match(/\d[\d,]*/);
    counts[decodeEntities(label[1]).trim().toLowerCase()] = num ? toInt(num[0]) : null;
  }
  return counts;
}

function isSteamstatic(url: string): boolean {
  if (!url.startsWith("https://")) return false;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname || "";
    return host === "steamstatic.com" || host.endsWith(".steamstatic.com");
  } catch {
    return false;
  }
}

function parseAvatarFrame(page: string) {
  const block = page.match(
    /<div class="profile_avatar_frame">\s*<picture>([\s\S]*?)<\/picture>/,
  );
  if (!block) return null;
  const body = block[1];
  const staticMatch = body.match(
    /<source\s+media="\(prefers-reduced-motion: reduce\)"\s+srcset="([^"]+)"/,
  );
  const animatedMatch =
    body.match(/<img\s+src="([^"]+)"/) || body.match(/<source\s+srcset="([^"]+)"/);
  const frame = {
    static: staticMatch && isSteamstatic(staticMatch[1]) ? staticMatch[1] : null,
    animated: animatedMatch && isSteamstatic(animatedMatch[1]) ? animatedMatch[1] : null,
  };
  return frame.static || frame.animated ? frame : null;
}

function parseLevel(page: string): number | null {
  const match = page.match(/persona_level_btn[\s\S]*?friendPlayerLevelNum">(\d+)</);
  return match ? Number.parseInt(match[1], 10) : null;
}

function parseProfileBackground(page: string): {
  poster: string | null;
  video: string | null;
} {
  const animated = page.match(
    /<div class="profile_animated_background">([\s\S]*?)<\/div>/,
  );
  if (animated) {
    const body = animated[1];
    const posterMatch = body.match(/<video[^>]*poster="([^"]+)"/);
    const videoMatch =
      body.match(/<source[^>]*src="([^"]+)"/) ||
      body.match(/<video[^>]*src="([^"]+)"/);
    const poster = posterMatch ? decodeEntities(posterMatch[1]) : null;
    const video = videoMatch ? decodeEntities(videoMatch[1]) : null;
    const validPoster = poster && isSteamstatic(poster) ? poster : null;
    const validVideo = video && isSteamstatic(video) ? video : null;
    if (validPoster || validVideo) {
      return { poster: validPoster, video: validVideo };
    }
  }
  const staticMatch = page.match(
    /profile_page has_profile_background[\s\S]{0,400}?style="[^"]*background-image:\s*url\(['"]?([^'")]+)/,
  );
  if (staticMatch) {
    const background = decodeEntities(staticMatch[1]);
    if (isSteamstatic(background)) return { poster: background, video: null };
  }
  return { poster: null, video: null };
}

function parseFeaturedBadge(page: string) {
  const block = page.match(
    /<div class="profile_header_badge">([\s\S]*?)<\/div>\s*<div class="profile_header_actions">/,
  );
  if (!block) return null;
  const badge = block[1];
  const name = badge.match(/class="name ellipsis">([\s\S]*?)<\/div>/);
  if (!name) return null;
  const icon = badge.match(/<img src="([^"]+)"/);
  const url = badge.match(/href="([^"]+)"/);
  const xp = badge.match(/class="xp">([\d,]+)/);
  return {
    name: plain(name[1]),
    icon: icon ? icon[1] : null,
    url: url ? url[1] : null,
    xp: xp ? toInt(xp[1]) : null,
  };
}

function favoriteGroupPayload(name: string, url: string, avatar: string | null) {
  let validUrl: string | null = null;
  if (url.startsWith("https://")) {
    try {
      const host = new URL(url).hostname || "";
      if (host === "steamcommunity.com" || host.endsWith(".steamcommunity.com")) {
        validUrl = url;
      }
    } catch {
      // ignore
    }
  }
  return {
    name: plain(name),
    url: validUrl,
    avatar: avatar && isSteamstatic(avatar) ? avatar : null,
  };
}

function parseFavoriteGroup(page: string) {
  const block = page.match(
    /<div class="profile_group profile_primary_group">\s*<div class="profile_group_avatar">\s*<a href="([^"]+)">\s*<img src="([^"]+)"[^>]*>\s*<\/a>\s*<\/div>\s*<a [^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/,
  );
  if (!block) return null;
  const url = block[3] || block[1];
  let avatar = block[2];
  avatar = avatar.replace(/_(medium|full)\.jpg$/, "_full.jpg");
  return favoriteGroupPayload(block[4], url, avatar);
}

async function fetchFavoriteGroup(summary: PlayerSummary) {
  const clanId = String(summary?.primaryclanid ?? "").trim();
  if (!/^\d+$/.test(clanId)) return null;
  try {
    const xml = await fetchText(`https://steamcommunity.com/gid/${clanId}/memberslistxml/?xml=1`);
    const field = (tag: string) => {
      const match = xml.match(new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>`));
      return match ? decodeEntities(match[1]).trim() : null;
    };
    const name = field("groupName");
    if (!name) return null;
    const slug = field("groupURL");
    let avatar = field("avatarFull") || field("avatarMedium");
    if (avatar) avatar = avatar.replace(/_(medium|full)\.jpg$/, "_full.jpg");
    return favoriteGroupPayload(
      name,
      slug ? `https://steamcommunity.com/groups/${slug}` : "",
      avatar,
    );
  } catch (error) {
    console.error(
      `[homeapi] favorite group fetch failed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return null;
  }
}

function parseAttrs(tag: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(tag))) {
    attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? "");
  }
  return attrs;
}

export function parseCommentParts(markup: string): CommentPart[] {
  const parts: CommentPart[] = [];
  let textBuffer = "";
  const flush = () => {
    const text = textBuffer.replace(/\s+/g, " ").trim();
    if (text) parts.push({ type: "text", text });
    textBuffer = "";
  };
  const tokenRe = /<img\b[^>]*>|<[^>]+>|[^<]+/gi;
  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(markup))) {
    const token = match[0];
    if (/^<img\b/i.test(token)) {
      flush();
      const attrs = parseAttrs(token);
      const src = attrs.src || "";
      const alt = attrs.alt || "";
      if (isSteamstatic(src)) {
        try {
          if (new URL(src).pathname.startsWith("/economy/emoticon/")) {
            parts.push({ type: "emoticon", src, alt });
            continue;
          }
        } catch {
          // fall through to alt text
        }
      }
      if (alt) textBuffer += ` ${alt} `;
    } else if (/^<(\/(p|div|blockquote)|(br|p|div|blockquote))(\s|\/|>)/i.test(token)) {
      textBuffer += " ";
    } else if (token.startsWith("<")) {
      // Other formatting tags carry no text.
    } else {
      textBuffer += decodeEntities(token);
    }
  }
  flush();
  return parts;
}

export function parseCommentBlocks(markup: string) {
  const comments: Array<{
    author: string;
    authorUrl: string | null;
    avatar: string | null;
    time: string | null;
    parts: CommentPart[];
  }> = [];
  const blocks = markup.split(
    /(?=<div[^>]*class="commentthread_comment responsive_body_text)/,
  ).slice(1);
  for (const block of blocks) {
    const author = block.match(
      /class="hoverunderline commentthread_author_link"[^>]*href="([^"]+)"[^>]*>\s*(?:<bdi>)?([\s\S]*?)(?:<\/bdi>)?<\/a>/,
    );
    const avatar = block.match(/<img src="(https:\/\/avatars[^"]+)"/);
    const timestamp = block.match(
      /commentthread_comment_timestamp" title="[^"]*" data-timestamp="(\d+)"/,
    );
    const body = block.match(/class="commentthread_comment_text"[^>]*>([\s\S]*?)<\/div>/);
    if (!author || !body) continue;
    let authorUrl: string | null = null;
    const rawAuthorUrl = author[1];
    if (rawAuthorUrl.startsWith("https://")) {
      try {
        const host = new URL(rawAuthorUrl).hostname || "";
        if (host === "steamcommunity.com" || host.endsWith(".steamcommunity.com")) {
          authorUrl = rawAuthorUrl;
        }
      } catch {
        // leave null
      }
    }
    comments.push({
      author: plain(author[2]),
      authorUrl,
      avatar: avatar ? avatar[1] : null,
      time: timestamp ? new Date(Number(timestamp[1]) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z") : null,
      parts: parseCommentParts(body[1]),
    });
  }
  return comments;
}

function parseComments(page: string) {
  const countMatch = page.match(/"commentthreadid":"\d+","total_count":(\d+)/);
  const total = countMatch ? Number.parseInt(countMatch[1], 10) : null;
  return { comments: parseCommentBlocks(page), total };
}

export function steamApiKey(): string {
  if (!config.steamApiKey) {
    throw new Error("STEAM_API_KEY is missing");
  }
  return config.steamApiKey;
}

export async function fetchPlayerSummary(steamId: string): Promise<PlayerSummary> {
  const query = new URLSearchParams({
    key: steamApiKey(),
    steamids: steamId,
    format: "json",
  });
  const data = await fetchJson(
    `https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?${query}`,
  );
  const response =
    typeof data === "object" && data !== null && "response" in data
      ? data.response
      : undefined;
  const players =
    typeof response === "object" && response !== null && "players" in response
      ? response.players
      : undefined;
  if (!Array.isArray(players) || players.length === 0) {
    throw new Error("Steam player summary missing");
  }
  const raw = players[0];
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error("Steam player summary malformed");
  }
  const player = raw as Record<string, unknown>;
  return {
    personaname: typeof player.personaname === "string" ? player.personaname : undefined,
    avatarfull: typeof player.avatarfull === "string" ? player.avatarfull : undefined,
    avatarmedium: typeof player.avatarmedium === "string" ? player.avatarmedium : undefined,
    primaryclanid:
      typeof player.primaryclanid === "string" || typeof player.primaryclanid === "number"
        ? String(player.primaryclanid)
        : undefined,
    personastate: typeof player.personastate === "number" ? player.personastate : undefined,
    gameid: typeof player.gameid === "string" ? player.gameid : undefined,
    gameextrainfo: typeof player.gameextrainfo === "string" ? player.gameextrainfo : undefined,
  };
}

const ACHIEVEMENT_CACHE_MS = 60_000;
const achievementCache = new Map<
  number,
  { value: SteamAchievements | null; expiresAt: number }
>();

async function fetchAchievements(
  steamId: string,
  appId: number,
): Promise<SteamAchievements | null> {
  const now = Date.now();
  const cached = achievementCache.get(appId);
  if (cached && cached.expiresAt > now) return cached.value;
  let result: SteamAchievements | null = null;
  try {
    const query = new URLSearchParams({
      key: steamApiKey(),
      steamid: steamId,
      appid: String(appId),
      l: "english",
    });
    const data = await fetchJson(
      `https://api.steampowered.com/ISteamUserStats/GetPlayerAchievements/v1/?${query}`,
    );
    const playerstats =
      typeof data === "object" && data !== null && "playerstats" in data
        ? data.playerstats
        : undefined;
    if (
      typeof playerstats === "object" &&
      playerstats !== null &&
      !Array.isArray(playerstats) &&
      playerstats.success === true &&
      "achievements" in playerstats &&
      Array.isArray(playerstats.achievements)
    ) {
      const total = playerstats.achievements.length;
      if (total > 0) {
        const achieved = playerstats.achievements.filter(
          (achievement) =>
            typeof achievement === "object" &&
            achievement !== null &&
            "achieved" in achievement &&
            achievement.achieved === 1,
        ).length;
        result = { achieved, total };
      }
    }
  } catch (error) {
    console.error(
      `[homeapi] achievements fetch failed for ${appId}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  achievementCache.set(appId, { value: result, expiresAt: now + ACHIEVEMENT_CACHE_MS });
  return result;
}

async function fetchOwnedLastPlayed(steamId: string): Promise<Map<number, number>> {
  const query = new URLSearchParams({
    key: steamApiKey(),
    steamid: steamId,
    format: "json",
    include_appinfo: "0",
    include_played_free_games: "1",
  });
  const data = await fetchJson(
    `https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?${query}`,
  );
  const response =
    typeof data === "object" && data !== null && "response" in data
      ? data.response
      : undefined;
  const games =
    typeof response === "object" && response !== null && "games" in response
      ? response.games
      : undefined;
  const lastPlayed = new Map<number, number>();
  if (!Array.isArray(games)) return lastPlayed;
  for (const raw of games) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const game = raw as Record<string, unknown>;
    const appId = typeof game.appid === "number" ? game.appid : null;
    const unix = typeof game.rtime_last_played === "number" ? game.rtime_last_played : 0;
    if (appId != null && unix > 0) lastPlayed.set(appId, unix);
  }
  return lastPlayed;
}

export async function fetchRecentPlays(steamId: string) {
  const query = new URLSearchParams({
    key: steamApiKey(),
    steamid: steamId,
    format: "json",
  });
  const [data, lastPlayedByApp] = await Promise.all([
    fetchJson(
      `https://api.steampowered.com/IPlayerService/GetRecentlyPlayedGames/v1/?${query}`,
    ),
    fetchOwnedLastPlayed(steamId).catch((error) => {
      console.error(
        `[homeapi] owned-games last-played fetch failed: ${error instanceof Error ? error.message : String(error)}`,
      );
      return new Map<number, number>();
    }),
  ]);
  const response =
    typeof data === "object" && data !== null && "response" in data
      ? data.response
      : undefined;
  const games =
    typeof response === "object" && response !== null && "games" in response
      ? response.games
      : undefined;
  if (!Array.isArray(games)) return [];
  const plays: ProfileBase["recentPlays"] = [];
  for (const raw of games) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const game = raw as Record<string, unknown>;
    const appId = typeof game.appid === "number" ? game.appid : null;
    const lastPlayedUnix =
      appId != null ? (lastPlayedByApp.get(appId) ?? getRecordedLastPlayed(appId)) : undefined;
    plays.push({
      appId,
      game: typeof game.name === "string" ? game.name : null,
      cover: appId
        ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`
        : null,
      playtime2Weeks: typeof game.playtime_2weeks === "number" ? game.playtime_2weeks : null,
      playtimeForever: typeof game.playtime_forever === "number" ? game.playtime_forever : null,
      lastPlayedAt: lastPlayedUnix
        ? new Date(lastPlayedUnix * 1000).toISOString().replace(/\.\d{3}Z$/, "Z")
        : null,
      achievements: null,
    });
  }
  plays.sort((a, b) => {
    const aTime = a.lastPlayedAt ? Date.parse(a.lastPlayedAt) : 0;
    const bTime = b.lastPlayedAt ? Date.parse(b.lastPlayedAt) : 0;
    return bTime - aTime;
  });
  const shown = plays.slice(0, RECENT_PLAYS_SHOWN);
  await Promise.all(
    shown.map(async (play) => {
      if (play.appId == null) return;
      play.achievements = await fetchAchievements(steamId, play.appId);
    }),
  );
  return shown;
}

export async function fetchProfileBase(): Promise<ProfileBase> {
  const targetId = config.targetSteamId64;
  const profileBaseUrl = `https://steamcommunity.com/profiles/${targetId}`;

  const profileXml = await fetchText(`${profileBaseUrl}?xml=1`);
  const profile = parseProfileXml(profileXml);
  if (profile.steamId64 !== targetId) {
    throw new Error(`profile XML SteamID mismatch (${profile.steamId64})`);
  }

  const page = await fetchText(`${profileBaseUrl}/?l=english`);
  const counts = parseCounts(page);
  if (counts.games == null || counts.badges == null) {
    throw new Error("profile game/badge counts not found");
  }
  const level = parseLevel(page);
  const levelBadge = levelBadgeFor(level);
  const featuredBadge = parseFeaturedBadge(page);
  const avatarFrame = parseAvatarFrame(page);
  const { poster: background, video: backgroundVideo } =
    parseProfileBackground(page);

  let { comments, total: commentCount } = parseComments(page);
  if (commentCount && comments.length < COMMENTS_SHOWN) {
    try {
      const want = Math.min(COMMENTS_SHOWN, commentCount) - comments.length;
      const query = new URLSearchParams({
        start: String(comments.length),
        count: String(want),
        l: "english",
      });
      const data = await fetchJson(
        `https://steamcommunity.com/comment/Profile/render/${profile.steamId64}/?${query}`,
      );
      if (
        typeof data === "object" &&
        data !== null &&
        "success" in data &&
        data.success === true
      ) {
        const html =
          "comments_html" in data && typeof data.comments_html === "string"
            ? data.comments_html
            : "";
        comments = comments.concat(parseCommentBlocks(html));
        if ("total_count" in data && typeof data.total_count === "number") {
          commentCount = data.total_count;
        }
      }
    } catch (error) {
      console.error(
        `[homeapi] extra comments fetch failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const summary = await fetchPlayerSummary(targetId);
  const favoriteGroup =
    (await fetchFavoriteGroup(summary)) || parseFavoriteGroup(page);
  const recentPlays = await fetchRecentPlays(targetId);

  return {
    profile: {
      ...profile,
      persona: summary.personaname || profile.persona,
      avatar: summary.avatarfull || summary.avatarmedium || profile.avatar,
      avatarFrame,
      background,
      backgroundVideo,
    },
    level,
    levelBadge,
    featuredBadge,
    favoriteGroup,
    stats: {
      games: counts.games ?? null,
      badges: counts.badges ?? null,
      friends: counts.friends ?? null,
      screenshots: counts.screenshots ?? null,
      videos: counts.videos ?? null,
      reviews: counts.reviews ?? null,
      guides: counts.guides ?? null,
      artwork: counts.artwork ?? null,
      groups: counts.groups ?? null,
    },
    comments,
    commentCount,
    recentPlays,
  };
}
