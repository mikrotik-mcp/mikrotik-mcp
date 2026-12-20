import type { Lab } from "../../../../src/network-lab/model";

export const maxInput = 500_000;
export const pretty = (value: unknown) => JSON.stringify(value, null, 2);

/** Keep syntax and lab validation separate so a well-formed draft can still be saved for later. */
export function reviewDraft(lab: Lab, text: string) {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return { status: "syntax" as const, message: e instanceof Error ? e.message : "Invalid JSON" };
  }
  const parsed = lab.schema.strict().safeParse(value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return {
      status: "schema" as const,
      value,
      message: [issue.path.join("."), issue.message].filter(Boolean).join(" · "),
    };
  }
  return { status: "valid" as const, value: value as Record<string, unknown> };
}

/** Locate keys in the actual draft, including minified imports and escaped strings. */
export function keyPositions(text: string, paths: boolean) {
  const keys = new Map<string, number>();
  let depth = 0;
  let index = 0;
  for (const token of text.matchAll(/"(?:[^"\\]|\\.)*"(?:\s*:)?|[{}[\]]/g)) {
    const t = token[0];
    if (t === "{" || t === "[") depth++;
    else if (t === "}" || t === "]") depth--;
    else if (t.endsWith(":") && depth === (paths ? 3 : 1)) {
      const key = JSON.parse(t.slice(0, -1)) as string;
      if (!paths) keys.set(key, token.index);
      else if (key === "name") keys.set(String(index++), token.index);
    }
  }
  return keys;
}
