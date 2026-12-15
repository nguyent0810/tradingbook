import { BANNED_IMPERATIVE_PATTERNS } from "@/lib/trades/trade-suggestion-copy";

/** Longest commentary we store; anything longer is treated as a bad output. */
export const COMMENTARY_MAX_CHARS = 1200;

export type CopyCheck = { ok: true } | { ok: false; reason: string; matches: string[] };

/**
 * ADR 0003 / audit F08: commentary describes, never urges. Same pattern list as
 * every other copy surface, so AI text cannot slip past a looser filter.
 */
export function checkCommentaryCopy(text: string): CopyCheck {
  const trimmed = text.trim();
  if (trimmed.length === 0) return { ok: false, reason: "empty_output", matches: [] };
  if (trimmed.length > COMMENTARY_MAX_CHARS) {
    return { ok: false, reason: "output_too_long", matches: [] };
  }
  const matches = BANNED_IMPERATIVE_PATTERNS.filter((re) => re.test(trimmed)).map(String);
  if (matches.length > 0) return { ok: false, reason: "banned_imperative", matches };
  return { ok: true };
}
