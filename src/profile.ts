import { config } from "./config.ts";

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
  gameextrainfo?: string;
};

export type SummaryPresence = {
  onlineState: "online" | "in-game" | "offline";
  currentGame: string | null;
};

export type ProfileBase = {
  profile: {
    persona: string;
    avatar: string | null;
    avatarFrame: { static: string | null; animated: string | null } | null;
    steamId64: string;
    memberSince: string | null;
    location: string | null;
  };
  level: number | null;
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
  }>;
  summary: PlayerSummary;
};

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
      `[steambot] favorite group fetch failed: ${error instanceof Error ? error.message : String(error)}`,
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
    gameextrainfo: typeof player.gameextrainfo === "string" ? player.gameextrainfo : undefined,
  };
}

export async function fetchRecentPlays(steamId: string) {
  const query = new URLSearchParams({
    key: steamApiKey(),
    steamid: steamId,
    format: "json",
    count: String(RECENT_PLAYS_SHOWN),
  });
  const data = await fetchJson(
    `https://api.steampowered.com/IPlayerService/GetRecentlyPlayedGames/v1/?${query}`,
  );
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
    plays.push({
      appId,
      game: typeof game.name === "string" ? game.name : null,
      cover: appId
        ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${appId}/header.jpg`
        : null,
      playtime2Weeks: typeof game.playtime_2weeks === "number" ? game.playtime_2weeks : null,
      playtimeForever: typeof game.playtime_forever === "number" ? game.playtime_forever : null,
    });
  }
  return plays;
}

export function presenceFromSummary(summary: PlayerSummary): SummaryPresence {
  const game = (summary.gameextrainfo || "").trim() || null;
  return {
    onlineState: game ? "in-game" : summary.personastate ? "online" : "offline",
    currentGame: game,
  };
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
  const featuredBadge = parseFeaturedBadge(page);
  const avatarFrame = parseAvatarFrame(page);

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
        `[steambot] extra comments fetch failed: ${error instanceof Error ? error.message : String(error)}`,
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
    },
    level,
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
    summary,
  };
}
