/** RPKI — `/routing rpki` (BGP origin-validation sessions) — RouterOS v7. */
import { peerAddress, portNumber, rpkiIntervals, rpkiSeconds } from "../core/schema";
import { bgpReferenceError } from "./routing-bgp";
import { verifyBgpRow } from "./_bgp-row";
import { rowId } from "./_row-operation";
import { z } from "zod";
import { addVerifiedRow, addSelectors } from "./_create-rule";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { looksLikeError, isEmpty, commandUnsupported, Cmd } from "../core/routeros";

const UNSUPPORTED =
  "RPKI is not available on this device (requires RouterOS v7 with the routing package).";

const validatorAddress = peerAddress.describe("IPv4 or IPv6 address of the RTR validator.");
const validatorFields = {
  preference: z.int().min(0).max(4294967295).optional(),
  refresh_interval: rpkiIntervals["refresh-interval"].optional(),
  expire_interval: rpkiIntervals["expire-interval"].optional(),
  retry_interval: rpkiIntervals["retry-interval"].optional(),
  vrf: z.string().trim().min(1).optional(),
  comment: z.string().optional(),
  disabled: z.boolean().optional(),
};

const clearable = [
  "refresh-interval",
  "expire-interval",
  "retry-interval",
  "preference",
  "vrf",
  "comment",
];
/** Convert dedicated tool inputs to the native keys that identify stored RPKI settings. */
function validatorValues(input: Record<string, string | number | boolean | undefined>) {
  return Object.fromEntries(Object.entries(input).map(([k, v]) => [k.replaceAll("_", "-"), v]));
}
const validator = z.object({ address: z.string(), port: z.number(), group: z.string() });
const runtime = z.object({
  config: z.array(validator.partial()),
  sessions: z.array(
    validator.extend({
      state: z.string(),
      version: z.number().optional(),
      session: z.number().optional(),
      serial: z.number().optional(),
      expires: z.string().optional(),
    }),
  ),
});

/** RouterOS can expose a group reference instead of its name after a validator is enabled. */
function sessionState(raw: string, filter?: string) {
  let snapshot: z.infer<typeof runtime>;
  try {
    snapshot = runtime.parse(JSON.parse(raw));
  } catch {
    return "Error: Could not read RPKI session state.";
  }
  const rows = [];
  for (const { group, ...row } of snapshot.sessions) {
    if (!rowId.safeParse(group).success) {
      if (!filter || group === filter) rows.push({ group, ...row });
      continue;
    }
    const names = new Set(
      snapshot.config
        .filter((c) => c.address === row.address && c.port === row.port)
        .map((c) => c.group),
    );
    const [name] = names;
    if (names.size === 1 && name) {
      if (!filter || name === filter) rows.push({ group: name, ...row });
    } else if (!filter) {
      rows.push({ group_ref: group, ...row });
    } else if (!names.size || names.has(filter) || names.has(undefined)) {
      return "Error: Cannot resolve an RPKI session group uniquely. Omit group_filter to inspect group_ref.";
    }
  }
  return rows.length ? JSON.stringify({ sessions: rows }) : "No RPKI sessions found.";
}

export const routingRpkiTools: ToolModule = [
  defineTool({
    name: "list_rpki_sessions",
    title: "List RPKI Sessions",
    annotations: READ,
    description:
      "List configured RPKI validators and stable IDs for editing. Use view=state for current RTR sessions " +
      "in /routing rpki session. Disabled validators have no session. Use configuration IDs for changes.",
    inputSchema: {
      group_filter: z.string().optional().describe("Show only sessions in this group"),
      view: z
        .enum(["configuration", "state"])
        .optional()
        .describe("Default configuration. Select state for runtime sessions."),
    },
    async handler(a, ctx) {
      ctx.info("Listing RPKI sessions");
      if (a.view === "state") {
        // Filtering on the router silently loses sessions whose group is an internal ID.
        const cmd = new Cmd(":do { :local sessions [/routing rpki session print as-value];")
          .raw(
            ':foreach i,r in=$sessions do={ :if ([:typeof ($r->"expires")]="time") do={ :set ($sessions->$i->"expires") [:tostr ($r->"expires")] } };',
          )
          .raw(
            ':put [:serialize to=json options=json.no-string-conversion value={"sessions"=$sessions;"config"=[/routing rpki print as-value proplist=group,address,port where disabled=no]}] }',
          );
        const raw = await executeMikrotikCommand(cmd.build(), ctx);
        if (commandUnsupported(raw)) return UNSUPPORTED;
        return sessionState(raw, a.group_filter);
      }
      const cmd = new Cmd("/routing rpki print detail show-ids");
      if (a.group_filter) cmd.raw("where").set("group", a.group_filter);
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return "Error: RPKI listing failed.";
      return isEmpty(result) ? "No RPKI sessions found." : `RPKI SESSIONS:\n\n${result}`;
    },
  }),

  defineTool({
    name: "add_rpki_session",
    title: "Add RPKI Session",
    annotations: WRITE,
    description:
      "Add an RTR validator for BGP origin validation. Supply a group, IP address and the validator's TCP port. " +
      "The tool supplies port 8282 for new entries when omitted. Copies inherit their source port. " +
      "Intervals are converted to integer seconds. Returns the new configuration row ID.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      group: z.string().trim().min(1).describe("RPKI group name referenced by BGP route filters"),
      address: validatorAddress,
      port: portNumber().optional().describe("RTR TCP port. Defaults to 8282 unless copied."),
      ...validatorFields,
    },
    async handler(a, ctx) {
      const error = await bgpReferenceError(ctx, { vrf: a.vrf });
      if (error) return error;
      const port = a.port ?? (a.copy_from ? undefined : 8282);
      ctx.info(`Adding RPKI session group=${a.group} -> ${a.address}:${port ?? "inherited"}`);
      const cmd = new Cmd("/routing rpki add")
        .set("group", a.group)
        .set("address", a.address)
        .opt("port", port)
        .opt("preference", a.preference)
        .opt("refresh-interval", rpkiSeconds(a.refresh_interval))
        .opt("expire-interval", rpkiSeconds(a.expire_interval))
        .opt("retry-interval", rpkiSeconds(a.retry_interval))
        .opt("vrf", a.vrf)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);

      return addVerifiedRow("/routing rpki", cmd, ctx, a, (id) =>
        verifyBgpRow(ctx, "/routing rpki", id, validatorValues({ ...a, port })),
      );
    },
  }),

  defineTool({
    name: "update_rpki_session",
    title: "Update RPKI Session",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing RPKI RTR session (`/routing rpki set`) by its `.id`. Use `list_rpki_sessions` to " +
      'obtain the `session_id` (e.g. "*1"). Updatable fields include `address`, `port`, interval timings ' +
      '(`refresh_interval`, `expire_interval`, `retry_interval`, e.g. "10m", "30s", "2h"), `comment`, and ' +
      "`disabled`. To toggle enabled/disabled only, prefer `set_rpki_session_enabled`. Returns the updated session " +
      "detail.",
    inputSchema: {
      group: z.string().trim().min(1).optional(),
      unset: z
        .array(z.enum(clearable.flatMap((key) => [key, key.replaceAll("-", "_")])))
        .min(1)
        .max(clearable.length)
        .optional()
        .describe(
          "Clear interval, preference, VRF or comment overrides. Keep the validator endpoint and group.",
        ),
      session_id: rowId,
      address: validatorAddress.optional(),
      port: portNumber().optional(),
      ...validatorFields,
    },
    async handler(a, ctx) {
      ctx.info(`Updating RPKI session ${a.session_id}`);
      const cmd = new Cmd("/routing rpki set").set("numbers", a.session_id);
      const base = cmd.build();
      cmd
        .opt("address", a.address)
        .opt("port", a.port)
        .opt("preference", a.preference)
        .opt("group", a.group)
        .opt("vrf", a.vrf)
        .opt("refresh-interval", rpkiSeconds(a.refresh_interval))
        .opt("expire-interval", rpkiSeconds(a.expire_interval))
        .opt("retry-interval", rpkiSeconds(a.retry_interval));
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      if (a.disabled !== undefined) cmd.bool("disabled", a.disabled);

      const { session_id, unset = [], ...patch } = a;
      const fields = validatorValues(patch);
      const clear = unset.map((k: string) => k.replaceAll("_", "-"));
      if (
        new Set(clear).size !== clear.length ||
        clear.some((k: string) => fields[k] !== undefined)
      )
        return "Error: Do not repeat a property or set and unset it together.";
      const error = await bgpReferenceError(ctx, { vrf: a.vrf });
      if (error) return error;
      const built = cmd.unset(clear).build();
      if (built === base) return "No updates specified.";

      const result = await executeMikrotikCommand(built, ctx);
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to update RPKI session: ${result}`;
      const mismatch = await verifyBgpRow(ctx, "/routing rpki", session_id, fields, clear);
      if (mismatch) return mismatch;
      const details = await executeMikrotikCommand(
        new Cmd("/routing rpki print detail where").set(".id", a.session_id).build(),
        ctx,
      );
      if (looksLikeError(details) || isEmpty(details))
        return "Error: Update unconfirmed. Refresh the RPKI configuration before retrying.";
      return `RPKI session updated successfully:\n\n${details}`;
    },
  }),

  defineTool({
    name: "remove_rpki_session",
    title: "Remove RPKI Session",
    annotations: DESTRUCTIVE,
    description:
      "Remove one configured validator using its stable ID from list_rpki_sessions. " +
      "Check for another available validator in the group before removal. To keep the settings, use set_rpki_session_enabled.",
    inputSchema: { session_id: rowId },
    async handler(a, ctx) {
      ctx.info(`Removing RPKI session ${a.session_id}`);
      const result = await executeMikrotikCommand(
        new Cmd("/routing rpki remove").set("numbers", a.session_id).build(),
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to remove RPKI session: ${result}`;
      const remaining = new Cmd("/routing rpki print count-only where").set(".id", a.session_id);
      if ((await executeMikrotikCommand(remaining.build(), ctx).catch(() => "")).trim() !== "0")
        return "Error: Removal unconfirmed. Refresh the RPKI configuration before retrying.";
      return `RPKI session '${a.session_id}' removed successfully.`;
    },
  }),

  defineTool({
    name: "set_rpki_session_enabled",
    title: "Enable or Disable RPKI Session",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Enable or disable a configured RPKI validator by its stable ID from list_rpki_sessions. " +
      "Disabling the current validator lets the group select another available entry. Use view=state to check active sessions.",
    inputSchema: {
      session_id: rowId,
      enabled: z.boolean(),
    },
    async handler(a, ctx) {
      ctx.info(`Setting RPKI session ${a.session_id} enabled=${a.enabled}`);
      const result = await executeMikrotikCommand(
        new Cmd("/routing rpki set")
          .set("numbers", a.session_id)
          .bool("disabled", !a.enabled)
          .build(),
        ctx,
      );
      if (commandUnsupported(result)) return UNSUPPORTED;
      if (looksLikeError(result)) return `Failed to update RPKI session: ${result}`;
      return (
        (await verifyBgpRow(ctx, "/routing rpki", a.session_id, { disabled: !a.enabled })) ??
        `RPKI session '${a.session_id}' ${a.enabled ? "enabled" : "disabled"}.`
      );
    },
  }),
  defineTool({
    name: "query_rpki_prefix",

    title: "Query an RPKI prefix or validate its origin AS",
    annotations: READ,
    description:
      "Query local RPKI records for an IPv4 or IPv6 prefix in a named group. Supply origin_as to check origin validity instead. Exact matching applies only to queries. An empty result is not proof of validity.",
    inputSchema: {
      group: z.string().min(1).max(128),
      prefix: z.union([z.cidrv4(), z.cidrv6()]),
      origin_as: z.number().int().min(1).max(4294967295).optional(),
      exact: z.boolean().default(false),
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Return results as a string of matching ROAs (empty if none) or result as valid, invalid or unknown when origin_as is supplied.",
        ),
    },
    async handler(a, ctx) {
      if (a.origin_as !== undefined && a.exact)
        return "Error: exact is available only for queries.";
      const cmd = new Cmd(
        a.origin_as === undefined ? "/routing rpki rpki-query" : "/routing rpki rpki-check",
      )
        .set("group", a.group)
        .set("prefix", a.prefix)
        .opt("origin-as", a.origin_as);
      if (a.exact) cmd.raw("exact");
      const failure = "Error: RPKI lookup failed. Verify group and router support.";
      const result = await executeMikrotikCommand(
        a.as_value ? cmd.raw("as-value").jsonResult(true) : cmd.build(),
        ctx,
        { maxMs: 10000 },
      );
      if (looksLikeError(result) || /rpki group not ready/i.test(result)) return failure;
      if (!a.as_value) return result.trim().slice(0, 8192) || "No RPKI data returned.";
      try {
        const value: unknown = JSON.parse(result);
        if (a.origin_as !== undefined)
          return JSON.stringify(
            z.object({ result: z.enum(["valid", "invalid", "unknown"]) }).parse(value),
          );
        const { results } = z.object({ results: z.string() }).parse(value);
        return JSON.stringify({
          results: results.slice(0, 8192),
          truncated: results.length > 8192 || undefined,
        });
      } catch {
        return failure;
      }
    },
  }),
];
