/**
 * Shared, pure firewall-chain analysis helpers over normalised {@link FirewallRule}
 * rows (produced by `rulesFromRows`). Kept separate so multiple tools can share
 * one definition of "where does the chain's default-deny sit" without each
 * re-deriving it.
 */
import type { FirewallRule } from "./firewall-audit";

const CATCH_ALL_ADDR = new Set(["0.0.0.0/0", "::/0"]);
const TERMINAL_DROP = new Set(["drop", "reject"]);

/**
 * True when a rule matches EVERY packet in its chain — no match conditions, or
 * only a catch-all address (`0.0.0.0/0` / `::/0`). Chain/action/admin fields are
 * already excluded from `rule.match` by the normaliser, so an empty `match` map
 * means "unconditional".
 */
export function ruleMatchesAll(rule: FirewallRule): boolean {
  for (const [k, v] of Object.entries(rule.match)) {
    if ((k === "src-address" || k === "dst-address") && CATCH_ALL_ADDR.has(v)) continue;
    return false;
  }
  return true;
}

/**
 * Find the first active unconditional drop/reject in chain order. Anything
 * reaching this rule is dropped, so a later catch-all cannot serve as the
 * insertion anchor: a rule placed there would never be reached. Returns
 * null if no active, non-dynamic catch-all drop/reject exists.
 */
export function findFirstUnconditionalDrop(rules: FirewallRule[]): FirewallRule | null {
  for (const r of rules) {
    if (r.disabled || r.dynamic) continue;
    if (TERMINAL_DROP.has(r.action) && ruleMatchesAll(r)) return r;
  }
  return null;
}
