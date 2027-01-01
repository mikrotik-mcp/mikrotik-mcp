import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { rowId, addressLiteral, interfaceCondition, interfaceNameError } from "./_row-operation";
import { routerOSVersion, printWithRowIds, isRouterOS7172 } from "../core/routeros-v6";
import {
  Cmd,
  commandUnsupported,
  extractCreatedId,
  readBackUnavailable,
  looksLikeError,
} from "../core/routeros";
import { parseRecords } from "../core/routeros-parse";
import { listItemIds, ruleResolver } from "./_resolve-rule-id";

export const addSelectors = {
  copy_from: rowId
    .optional()
    .describe(
      "Copy a row by its stable .id. Omitted values, including disabled, are inherited. Check the source before applying.",
    ),
  place_before: rowId
    .optional()
    .describe("Insert before this stable .id and check the resulting order."),
};

/** Read back the configured interface. An enslaved port can have a different actual-interface. */
export async function addInterfaceAddress(
  path: "/ip address" | "/ipv6 address",
  cmd: Cmd,
  ctx: ToolContext,
  input: { interface: string; copy_from?: string; disabled?: boolean; network?: string },
  cidr?: string,
) {
  const error = await interfaceNameError(ctx, input.interface);
  if (error) return error;
  const match = (read: Cmd) => {
    read.raw("and").raw(interfaceCondition(input.interface));
    if (cidr) read.raw("and").raw(`address=${addressLiteral(cidr)}`);
    if (path === "/ip address" && input.network !== undefined)
      read.raw("and").set("network", input.network);
    if (input.disabled !== undefined) read.raw("and").switch("disabled", input.disabled);
  };
  if (input.copy_from)
    return addVerifiedRow(path, cmd, ctx, input, async (id) => {
      const check = new Cmd(`${path} print count-only where`).set(".id", id);
      match(check);
      if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
        return "Error: Address copy unconfirmed. Verify the destination before retrying.";
    });
  return addWithDetails(
    path,
    cmd,
    path === "/ip address" ? "IP address" : "IPv6 address",
    ctx,
    match,
  );
}

export async function addWithDetails(
  path: string,
  cmd: Cmd,
  label: string,
  ctx: ToolContext,
  match?: (read: Cmd) => void,
) {
  const result = await executeMikrotikCommand(`:put [${cmd.build()}]`, ctx);
  if (looksLikeError(result)) return `Failed to add ${label}: ${result}`;
  const id = extractCreatedId(result);
  if (id) {
    const read = new Cmd(`${path} print detail show-ids where`).set(".id", id);
    match?.(read);
    const details = await executeMikrotikCommand(
      await printWithRowIds(read.build(), ctx),
      ctx,
    ).catch(() => "");
    if (
      !readBackUnavailable(details) &&
      details.match(/^[ \t]*(\*[\dA-F]+)\s/im)?.[1]?.toUpperCase() === id.toUpperCase()
    )
      return `${label} added successfully:\n\n${details}`;
  }
  return `Error: ${label} creation unconfirmed. Inspect the list before retrying.`;
}

export async function addVerifiedRow(
  path: string,
  cmd: Cmd,
  ctx: ToolContext,
  {
    copy_from: source,
    place_before: before,
    findCreated,
  }: { copy_from?: string; place_before?: string; findCreated?: Cmd },
  afterCreate?: (id: string) => Promise<string | undefined>,
) {
  const appendsOnly =
    path === "/routing isis interface-template" ||
    /^\/routing filter (?:community(?:-ext|-large)?|num)-list$/.test(path);
  const bridgeZero = path === "/interface bridge port" && /^\*0+$/.test(before ?? "");
  if (before && (appendsOnly || bridgeZero)) {
    const version = await routerOSVersion(ctx.device);
    const v7253 = version?.major === 7 && version.minor === 25 && version.patch === 3;
    const oldList = path.startsWith("/routing filter ") && isRouterOS7172(version);
    if (appendsOnly && (oldList || v7253 || version?.raw === "7.26rc4"))
      return `Error: RouterOS ${oldList ? "7.17.2" : v7253 ? "7.25.3" : "7.26rc4"} ignores place-before for this list. No row added.`;
    if (bridgeZero && v7253 && (await listItemIds(path, ctx))[0] !== "*0")
      return "Error: RouterOS 7.25.3 cannot insert before bridge port *0 outside the first position. No row added.";
  }
  const resolve = ruleResolver(path);
  for (const id of new Set([source, before])) {
    if (id !== undefined && (!rowId.safeParse(id).success || !(await resolve(id, ctx))))
      return "Error: Source or insertion point missing. Refresh the table.";
  }
  const lookup = findCreated?.build();
  if (lookup && (await executeMikrotikCommand(`:put [:len [${lookup}]]`, ctx)).trim() !== "0")
    return "Error: Destination already exists or could not be verified. No row added.";
  cmd.opt("copy-from", source).opt("place-before", before);
  const reply = (await executeMikrotikCommand(`:put [${cmd.build()}]`, ctx)).trim();
  if (commandUnsupported(reply)) return "Error: Creation is not supported on this router.";
  if (looksLikeError(reply))
    return "Error: RouterOS rejected creation. Check the table before retrying.";
  // CHR may replace a Btrfs subvolume's temporary add ID immediately.
  const id = rowId.safeParse(
    lookup && rowId.safeParse(reply).success
      ? (await executeMikrotikCommand(`:put [${lookup}]`, ctx).catch(() => "")).trim()
      : reply,
  );
  if (!id.success || !(await resolve(id.data, ctx)))
    return "Error: Creation unconfirmed. Check the table before retrying to avoid duplicates.";
  const error = await afterCreate?.(id.data);
  if (error) return error;
  const created = `Created and verified ${id.data} in ${path.replaceAll(" ", "/")}.`;
  if (!before) return created;
  const position = await placement(path, id.data, ctx, before);
  return `${created} ${position?.text ?? "WARNING: Order unconfirmed. Inspect the table before retrying."}`;
}

export function addVpnClient(
  path: string,
  cmd: Cmd,
  ctx: ToolContext,
  {
    name,
    copy_from,
    disabled,
    password,
    user,
    connect_to,
  }: {
    name: string;
    copy_from?: string;
    disabled?: boolean;
    password?: string;
    user: string;
    connect_to: string;
  },
) {
  if (!user.trim() || !connect_to.trim()) return "Error: Supply the destination and user.";
  if (copy_from) {
    if (!disabled) return "Error: Stage copies with disabled=true.";
    if (!password) return "Error: Supply a replacement password for the copy.";
    return copyVpnRow(path, cmd, ctx, copy_from, name);
  }
  if (!password && !disabled) return "Error: Supply a password or stage with disabled=true.";
  return addVerifiedRow(path, cmd, ctx, {}).catch(
    () => "Error: VPN client creation unconfirmed. Verify state before retrying.",
  );
}

export function copyVpnRow(path: string, cmd: Cmd, ctx: ToolContext, source: string, name: string) {
  const findCreated = new Cmd(`${path} find where`).set("name", name);
  return addVerifiedRow(path, cmd, ctx, { copy_from: source, findCreated }).catch(
    () => "Error: VPN copy unconfirmed. Verify state before retrying.",
  );
}

export const rulePreview = z
  .boolean()
  .optional()
  .describe(
    "Resolve place_before and show the exact command without adding a rule. On apply, save the returned stable ID for targeted removal.",
  );

export const firewallCreateFields = {
  copy_from: addSelectors.copy_from,
  disabled: z.boolean().optional(),
  log: z.boolean().optional(),
  log_prefix: z.string().optional(),
  preview: rulePreview,
};

export async function executeFirewallCreate(
  scope: string,
  cmd: Cmd,
  ctx: ToolContext,
  a: {
    action: string;
    copy_from?: string;
    disabled?: boolean;
    log?: boolean;
    log_prefix?: string;
    place_before?: string;
    preview?: boolean;
  },
) {
  if (a.copy_from !== undefined) {
    if (a.action.startsWith("sniff-"))
      return "failure: copy-from is unavailable for capture actions";
    if (!rowId.safeParse(a.copy_from).success || !(await ruleResolver(scope)(a.copy_from, ctx)))
      return "failure: copy-from source missing. Refresh the rule list.";
    cmd.set("copy-from", a.copy_from);
  }
  cmd.bool("disabled", a.disabled).bool("log", a.log).opt("log-prefix", a.log_prefix);
  return executeRuleCreate(scope, cmd, ctx, a.place_before, a.preview);
}

/** Create once and print the assigned ID, resolving insertion positions before writing. */
export async function executeRuleCreate(
  scope: string,
  command: Cmd,
  ctx: ToolContext,
  placeBefore?: string,
  preview = false,
): Promise<string> {
  if (placeBefore !== undefined && placeBefore !== "") {
    const id = await ruleResolver(scope)(placeBefore, ctx);
    if (!id || !/^\*[\dA-F]+$/i.test(id)) {
      return "failure: item referred by 'place-before' does not exist";
    }
    command.set("place-before", id);
  }
  if (preview) return `Preview: ${command.build()}`;
  return executeMikrotikCommand(`:put [${command.build()}]`, ctx);
}

/**
 * Where the new rule is in the list, as text for the caller, and its row.
 *
 * The row is counted from the ordered id list. It is not read from `print`:
 * right after `add place-before=…`, RouterOS prints the new rule with the row
 * number it would have at the END of the list (rule 6 of 7 for a rule that is
 * in fact row 0). A caller that trusts that number "repairs" a correct order.
 */
export async function placement(
  scope: string,
  id: string,
  ctx: ToolContext,
  placeBefore?: string,
): Promise<{ row: number; text: string } | null> {
  let ids: string[];
  try {
    ids = await listItemIds(scope, ctx);
  } catch {
    return null;
  }
  const row = ids.findIndex((item) => item.toLowerCase() === id.toLowerCase());
  if (row < 0) return null;
  const next = ids[row + 1];
  let text = `Row ${row} of ${ids.length} (rows count from 0)${next ? `, directly before ${next}` : ", the last row"}.`;
  const asked = placeBefore?.trim();
  if (asked) {
    // A row number means "take that row"; an id means "be directly before that item".
    const kept = /^\d+$/.test(asked)
      ? row === Number(asked)
      : next?.toLowerCase() === asked.toLowerCase();
    text += kept
      ? ` place_before=${asked} was applied.`
      : ` WARNING: place_before=${asked} was NOT applied. Read the order with the list tool of this table, then use its move tool.`;
  }
  return { row, text };
}

/** Keep a confirmed write distinct from an unavailable read-back so callers do not add duplicates. */
export async function readCreatedRule(
  scope: string,
  output: string,
  label: string,
  ctx: ToolContext,
  placeBefore?: string,
): Promise<string> {
  const id = extractCreatedId(output);
  if (!id) {
    return `Failed to verify ${label.toLowerCase()} creation: the add command completed without an internal ID. Do not retry creation; inspect ${scope} first.`;
  }
  try {
    const details = await executeMikrotikCommand(`${scope} print detail where .id=${id}`, ctx);
    const records = parseRecords(details);
    if (!readBackUnavailable(details) && records.format === "detail" && records.rows.length === 1) {
      const place = await placement(scope, id, ctx, placeBefore);
      if (!place) {
        const warning = placeBefore
          ? " WARNING: Order unconfirmed. Inspect the table before retrying."
          : "";
        return `${label} created successfully (id ${id}):${warning}\n\n${details}`;
      }
      // Put the real row in place of the one `print` showed.
      const shown = details.replace(/^( *)\d+(?= )/m, `$1${place.row}`);
      return `${label} created successfully (id ${id}). ${place.text}\n\n${shown}`;
    }
  } catch (error) {
    ctx.error(
      `Read-back unavailable for ${scope} ${id}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return `${label} created (id ${id}), but its current details could not be verified. Do not retry creation; inspect ${scope} for .id=${id}.`;
}
