import { redactAuditText } from "./event";

// Compare tokens in one pass so duplicate keys discarded by JSON.parse stay hidden.
function matchesCompactJson(input: string, compact: string): boolean {
  let quoted = false;
  let escaped = false;
  let offset = 0;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (!quoted && /[ \t\r\n]/.test(char)) continue;
    if (char !== compact[offset++]) return false;
    if (escaped) escaped = false;
    else if (char === '"') quoted = !quoted;
    else if (quoted && char === "\\") escaped = true;
  }
  return !quoted && offset === compact.length;
}

export function cleanSessionText(s: string) {
  // Structured redaction serializes JSON. Preserve original spacing when nothing was masked.
  let safe = redactAuditText(s);
  if (safe !== s && /^\s*(?:\[|\{)/.test(s) && matchesCompactJson(s, safe)) safe = s;
  return safe.replace(/\b(?:sk-[\w-]{12,}|Bearer\s+[\w.~-]+)\b/gi, "[redacted]");
}

export function requestTitle(text: string) {
  return text.trim().split(/\r?\n/, 1)[0]!.slice(0, 100);
}
