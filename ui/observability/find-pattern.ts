export interface FindOptions {
  matchCase: boolean;
  words: boolean;
  regex: boolean;
}

/** The search pattern, `null` for an empty query, or `"invalid"` for a bad regex. */
export function buildPattern(query: string, options: FindOptions): RegExp | null | "invalid" {
  if (!query) return null;
  let source = options.regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (options.words) source = `\\b(?:${source})\\b`;
  try {
    return new RegExp(source, options.matchCase ? "g" : "gi");
  } catch {
    return "invalid";
  }
}

/** Start and end offsets of every match in `text` (empty matches skipped). */
export function findMatches(text: string, pattern: RegExp, limit = 5000): [number, number][] {
  const found: [number, number][] = [];
  pattern.lastIndex = 0;
  for (const match of text.matchAll(pattern)) {
    if (!match[0]) continue;
    found.push([match.index, match.index + match[0].length]);
    if (found.length >= limit) break;
  }
  return found;
}
