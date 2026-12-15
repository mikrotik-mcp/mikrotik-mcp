import { z } from "zod";
import { defineLab, bars, label, groups } from "./model";
export const doctor = defineLab({
  id: "review_router_script",
  group: "Operations",
  title: "Script doctor",
  description:
    "Statically review redacted RouterOS source for unbalanced delimiters, undeclared variables, dynamic commands and policy assumptions. Never paste passwords or tokens.",
  schema: z.object({
    inspections: z
      .array(
        z.object({
          name: label,
          lines: z.number().int().min(0).nullable(),
          issues: z.array(label).max(200),
        }),
      )
      .max(250)
      .optional(),
    script: z.string().min(1).max(32768).optional(),
    permissions: z.array(label).max(30).default([]),
    globals: z.array(label).max(100).default([]),
  }),
  example: {
    script: ':local site "North"\n:log info $site\n:if ($ready) do={\n /interface enable $link\n',
    permissions: ["read"],
    globals: ["link"],
  },
  analyze({ script, globals, permissions, inspections }) {
    if (inspections && script === undefined) {
      return {
        title: `${inspections.length} router scripts`,
        note: "Read-only server inspection. Only names, line counts and up to 200 finding categories per script are retained. The source stays on the server.",
        columns: ["Script", "Lines", "Flags", "Review"],
        rows: inspections.map((s) => [
          s.name,
          s.lines,
          s.lines === null ? null : s.issues.length,
          s.issues.join(", ") || "No flags",
        ]),
        chart: bars(
          inspections.map((s) => s.name),
          inspections.map((s) => (s.lines === null ? null : s.issues.length)),
          "flags",
          "Findings",
        ),
      };
    }
    if (!script || inspections) throw new Error("Supply one script or router inspections.");
    const vars = new Set(globals),
      stack: { end: string; line: number }[] = [],
      findings: (string | number)[][] = [];
    const delimiters = new Map([
      ["(", ")"],
      ["{", "}"],
      ["[", "]"],
    ]);
    let quote = 0;
    const lines = script.split(/\r?\n/);
    for (const [index, line] of lines.entries()) {
      const n = index + 1;
      let code = "";
      for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (c === "\\") {
          i++;
          continue;
        }
        if (c === '"') {
          quote = quote ? 0 : n;
          code += " ";
          continue;
        }
        if (quote) continue;
        if (c === "#") break;
        if (delimiters.has(c)) stack.push({ end: delimiters.get(c)!, line: n });
        if (")]}".includes(c) && stack.pop()?.end !== c)
          findings.push([n, "Syntax", `Unmatched ${c}`]);
        code += c;
      }
      for (const m of code.matchAll(/:(?:local|global|foreach|for)\s+([\w]+)|\$([a-zA-Z]\w*)/g)) {
        if (m[1]) vars.add(m[1]);
        else if (!vars.has(m[2])) findings.push([n, "Scope", `Check variable ${m[2]}`]);
      }
      if (/:(?:execute|parse)\b/.test(code))
        findings.push([n, "Dynamic", "Review generated commands separately"]);
      if (/:(?:while|do)\b/.test(code) && !/:delay\b/.test(code))
        findings.push([n, "Loop", "Check exit conditions and pacing"]);
      if (/\b(?:enable|disable|add|set|remove)\b/.test(code) && !permissions.includes("write"))
        findings.push([n, "Policy", "Check write permission in the invoking context"]);
      if (/\b(?:ping|fetch|traceroute)\b/.test(code) && !permissions.includes("test"))
        findings.push([n, "Policy", "Check test permission"]);
    }
    if (quote) findings.push([quote, "Syntax", "Unclosed string"]);
    for (const s of stack) findings.push([s.line, "Syntax", `Missing ${s.end}`]);
    const totals = groups(findings, (r) => String(r[1]));
    return {
      title: `${findings.length} findings · ${lines.length} lines`,
      note: "Heuristic review. Local scope, quoted substitutions and runtime permissions still need validation. Source is omitted from this report.",
      columns: ["Line", "Area", "Review"],
      rows: findings.slice(0, 200),
      chart: bars(
        totals.map((a) => a[0]),
        totals.map((a) => a[1].length),
        "flags",
        "Findings",
      ),
    };
  },
});
