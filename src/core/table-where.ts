import type { z } from "zod";
import { validId } from "./routeros-menus";
import { supportsTableFilter, tableFilter, validDhcpStatus } from "./schema";

type Filter = z.infer<typeof tableFilter>;

/** Recognize a single public comparison, flag or stable ID. */
function predicate(
  term: string,
  allowed: readonly string[],
  menu: string,
  exactOnly: boolean,
): Filter | string | undefined {
  const flag =
    /^(!?)([a-zA-Z][a-zA-Z0-9./-]*)$/.exec(term) ??
    /^(!?)\$"(DHCP|HTTPS|[a-zA-Z][a-zA-Z0-9./-]* [a-zA-Z ]+)"$/.exec(term);
  if (flag && allowed.includes(flag[2]!)) {
    return { field: flag[2]!, value: !flag[1] };
  }
  const pair = /^([a-zA-Z0-9./-]+)\s*(!=|<=|>=|=|<|>|~)\s*(.*)$/.exec(term);
  let field: string, operator: string, literal: string;
  if (pair) {
    field = pair[1]!;
    operator = pair[2]!;
    literal = pair[3]!;
  } else {
    const membership = /^("[^"]*"|[^"\s]+)\s+in\s+("[^"]*"|[^"\s]+)$/.exec(term);
    if (!membership) return;
    const left = membership[1]!;
    const right = membership[2]!;
    if (allowed.includes(left) === allowed.includes(right)) return;
    [field, operator, literal] = allowed.includes(left)
      ? [left, "in", right]
      : [right, "contains", left];
  }
  const token = /^(?:"([^"\\$\r\n;]*)"|([A-Za-z0-9_.:@,%*/+-]+))$/.exec(literal);
  if (!token || (exactOnly && operator !== "=")) return;
  const value = token[1] ?? token[2]!;
  if (field === ".id") return operator === "=" && validId(menu, value) ? value : undefined;
  if (!allowed.includes(field)) return;
  if (field === "status" && operator !== "~" && !validDhcpStatus(menu, value)) return;
  const filter = tableFilter.safeParse(
    operator === "=" ? { field, value } : { field, operator, value },
  );
  return filter.success ? filter.data : undefined;
}

/** Keep RouterOS precedence. Only trusted operators, validated IDs and rebuilt comparisons reach the console. */
export function tableFilters(
  where: string,
  allowed: readonly string[],
  menu: string,
  exactOnly = false,
) {
  if (!where || where.length > 4096 || /[;\r\n]/.test(where)) return;
  const filters: Filter[] = [];
  const parts: (number | string)[] = [];
  let depth = 0,
    start = 0,
    expectTerm = true,
    grouped = false,
    and = false,
    or = false;
  const ids: string[] = [];
  // A literal may contain parentheses or logical operators. Its contents are validated by predicate.
  const tokens =
    /"[^"]*"|(?:![ \t]*)?\(|\)(?:[ \t]*=[ \t]*(?:true|false)\b)?|[ \t]+(?:and|or)[ \t]+|&&|\|\||$/gi;
  for (const match of where.matchAll(tokens)) {
    if (match[0].startsWith('"')) continue;
    const term = where.slice(start, match.index).trim();
    if (term) {
      if (!expectTerm) return;
      const value = predicate(term, allowed, menu, exactOnly);
      if (!value) return;
      if (typeof value === "string") {
        ids.push(value);
        parts.push(`.id=${value}`);
      } else {
        parts.push(filters.length);
        filters.push(value);
      }
      expectTerm = false;
    }
    if (!match[0]) break;
    start = match.index + match[0].length;
    const token = match[0].trim().toLowerCase();
    if (token.endsWith("(")) {
      if (!expectTerm || ++depth > 8) return;
      grouped = true;
      parts.push(token.startsWith("!") ? "!(" : "(");
    } else if (token.startsWith(")")) {
      if (expectTerm || depth === 0) return;
      depth--;
      parts.push(token.endsWith("false") ? ")=false" : token.endsWith("true") ? ")=true" : ")");
    } else {
      if (expectTerm) return;
      expectTerm = true;
      if (token === "or" || token === "||") {
        or = true;
        parts.push(" or ");
      } else {
        and = true;
        parts.push(" and ");
      }
    }
  }
  const complex = grouped || (or && (and || ids.length > 0));
  if (
    depth !== 0 ||
    expectTerm ||
    filters.length + (complex ? ids.length : 0) > 8 ||
    (ids.length > 1 && !or)
  )
    return;
  if (exactOnly && (complex || or)) return;
  // Protocol flags run in a separate lookup and cannot participate in grouped expressions.
  if (!filters.every((f) => supportsTableFilter(menu, f, or || complex))) return;
  const render = complex
    ? (conditions: string[]) =>
        parts.map((p) => (typeof p === "number" ? conditions[p] : p)).join("")
    : undefined;
  return { filters, id: complex ? undefined : ids[0], matchAny: or && !complex, render };
}
