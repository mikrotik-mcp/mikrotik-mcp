import { redactAuditText } from "./event";

export function cleanSessionText(s: string) {
  // Structured redaction serializes JSON. Preserve original spacing when nothing was masked.
  let safe = redactAuditText(s);
  if (safe !== s && /^\s*(?:\[|\{)/.test(s)) {
    // Comparing the original tokens also guards against duplicate keys lost by JSON.parse.
    const compact = s.replace(/"(?:\\.|[^"\\])*"|\s+/g, (part) => (part[0] === '"' ? part : ""));
    if (compact === safe) safe = s;
  }
  return safe.replace(/\b(?:sk-[\w-]{12,}|Bearer\s+[\w.~-]+)\b/gi, "[redacted]");
}

export function requestTitle(text: string) {
  return text.trim().split(/\r?\n/, 1)[0]!.slice(0, 100);
}
