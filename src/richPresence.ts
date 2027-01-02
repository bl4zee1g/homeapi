export type RichPresenceDetails = {
  localized: string | null;
  fields: Record<string, string>;
};

export function normalizeRichPresence(raw: unknown): Record<string, string> | null {
  const fields: Record<string, string> = {};
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry !== "object" || entry === null) continue;
      const item = entry as Record<string, unknown>;
      if (typeof item.key === "string" && typeof item.value === "string" && item.key) {
        fields[item.key] = item.value;
      }
    }
  } else if (typeof raw === "object" && raw !== null) {
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof value === "string" && key) fields[key] = value;
    }
  }
  return Object.keys(fields).length > 0 ? fields : null;
}

export function buildRichPresenceDetails(
  localized: string | null,
  fields: Record<string, string> | null,
): RichPresenceDetails | null {
  const trimmedLocalized = localized?.trim() || null;
  if (!trimmedLocalized && !fields) return null;
  return {
    localized: trimmedLocalized,
    fields: fields ?? {},
  };
}
