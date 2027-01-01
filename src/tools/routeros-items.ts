/** Fixed RouterOS table operations. No arbitrary menus, selectors or CLI fragments. */
import {
  snapshotCommands,
  diagnosticFields,
  spectralFields,
  spectralCommonFields,
  cellularScanFields,
  radioMetricColumns,
  capsScanColumns,
  wifiDevelFields,
  wifiHistoryFields,
  linkSampleFields,
  serviceActions,
  structuredServiceActions,
  summaryFields,
  cmrPairFields,
  itemActions,
  itemSelectors,
  removableMenus,
  wirelessSessionMenus,
  counterMenus,
  allCounterMenus,
  globalCounterMenus,
  stateMenus,
  accessStateMenus,
  moveMenus,
  monitorMenus,
} from "../core/routeros-menus";
import { routerOSDurationNanos, routerOSDurationSeconds } from "../core/routeros-time";
import { shellActionCommand, shellActionFields } from "../core/routeros-shell";
import { redactSecrets } from "../utils";
import { isRouterOS6 } from "../core/routeros-v6";
import {
  monitorOptions,
  monitorTiming,
  readMonitor,
  hasMonitorOptions,
  monitorJSON,
} from "./_monitor";
import {
  diagnosticPath,
  saveDiagnosticFile,
  writeDiagnosticFile,
  privateSample,
  progressFileCommand,
} from "./_diagnostic-file";
import { evpnError } from "./routing-bgp";
import { referenceCondition, vtepError, vplsError } from "./_row-operation";
import { projectedRows } from "./_projected-rows";
import { inspectArguments, pppQuotaWrite } from "./_checked-write";
import { ip } from "./operations/read";
import { listItemIds } from "./_resolve-rule-id";
import { z } from "zod";
import { createPublicKey } from "node:crypto";
import { Cmd, hasConsoleError, looksLikeError, quoted, emptyActionResult } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { READ, WRITE, DANGEROUS, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import type { ToolContext } from "../core/context";

import { parseKeyValues, parseRouterosDate } from "../core/routeros-parse";
import {
  measurementTime,
  routerUint32,
  wholeMillisecondTimer,
  modemDiagnostic,
  routerDateTime,
  wifiSsid,
  netinstallInterface,
} from "../core/schema";

export const stableId = z
  .string()
  .regex(/^\*[0-9A-Fa-f]+$/)
  .describe("Stable .id from a fresh device listing, never a row number");
function cliMenu(menu: string) {
  return `/${menu.slice(1).replaceAll("/", " ")}`;
}
async function countById(path: string, id: string, ctx: ToolContext, filter?: string) {
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  if (filter) check.raw("and").raw(filter);
  const result = (await executeMikrotikCommand(check.build(), ctx)).trim();
  return result === "1" ? 1 : result === "0" ? 0 : null;
}

/** RouterOS silently drops unknown selectors and treats *1 and *01 as one row. */
async function hasDistinctRows(path: string, ids: string[], ctx: ToolContext) {
  const check = new Cmd(`${path} print count-only where`).set(".id", ids[0]!);
  for (const id of ids.slice(1)) check.raw("or").set(".id", id);
  return (await executeMikrotikCommand(check.build(), ctx)).trim() === String(ids.length);
}

const stateInput = {
  menu: z.enum(stateMenus),
  confirm_netinstall_interface: netinstallInterface
    .optional()
    .describe(
      "Only when enabling a Netinstall rule without a MAC restriction. Repeat the exact interface name after reviewing every device on that segment. Installation can erase files.",
    ),
  id: stableId,
  enabled: z.boolean(),
  confirm: z.boolean(),
};
const accessInput = {
  menu: z.enum(accessStateMenus),
  id: stableId,
  enabled: z.boolean(),
  confirm_target: z
    .string()
    .optional()
    .describe("Repeat the device, menu/action and ID from the preview, separated by spaces."),
};
async function changeState(
  a: {
    menu: (typeof stateMenus)[number] | (typeof accessStateMenus)[number];
    confirm_netinstall_interface?: string;
    id: string;
    enabled: boolean;
  },
  ctx: ToolContext,
) {
  const path = cliMenu(a.menu);
  const scope = a.confirm_netinstall_interface;
  const enablingNetinstall = a.menu === "/tool/netinstall" && a.enabled;
  if (scope && !enablingNetinstall)
    return "Error: confirm_netinstall_interface is for Netinstall activation only.";
  if ((await countById(path, a.id, ctx)) !== 1) return "Error: Target missing or inaccessible.";
  if (a.menu === "/interface/vxlan/vteps") {
    const issue = await vtepError(ctx, { disabled: !a.enabled }, a.id);
    if (issue) return issue;
  }
  if (a.menu === "/routing/bgp/vpls" && a.enabled) {
    const issue = await vplsError(ctx, a.menu, { disabled: false }, a.id);
    if (issue) return issue;
  }
  if (a.menu === "/routing/bgp/evpn" && a.enabled) {
    const issue = await evpnError(ctx, { disabled: false }, a.id);
    if (issue) return issue;
  }
  const requested = a.enabled ? "disabled=no" : "disabled=yes";
  const previous = await countById(path, a.id, ctx, requested);
  if (previous === null) return "Error: Could not determine current state.";
  if (previous === 1) return "Entry already in requested state.";
  if (enablingNetinstall) {
    // Match the scope in the write itself. RouterOS accepts abbreviated interface selectors.
    const match = new Cmd(`${path} find where`)
      .set(".id", a.id)
      .raw("and disabled=yes and")
      .switch("mac-address", !scope);
    const get = new Cmd(`${path} get`).set("number", a.id).set("value-name", "interface");
    const guard = scope ? ` and ([:tostr [${get.build()}]]=${quoted(scope)})` : "";
    const activate = new Cmd(
      `:local hits [${match.build()}]; :if (([:len $hits]=1)${guard}) do={ ${path} enable numbers=$hits; :put "enabled" }`,
    );
    const result = await executeMikrotikCommand(activate.build(), ctx).catch(() => "");
    if (result.trim() !== "enabled")
      return "Error: Activation unconfirmed. Verify the current MAC restriction. Only for a rule without one, review the entire segment and repeat its exact name in confirm_netinstall_interface.";
  } else {
    const write =
      a.menu === "/ppp/secret"
        ? pppQuotaWrite(
            new Cmd("/ppp secret set").set("numbers", a.id).bool("disabled", !a.enabled),
            a.id,
          )
        : new Cmd(path + (a.enabled ? " enable" : " disable")).set("numbers", a.id).build();
    if (looksLikeError(await executeMikrotikCommand(write, ctx)))
      return "Error: RouterOS rejected the state change.";
  }
  return (await countById(path, a.id, ctx, requested)) === 1
    ? "Entry state verified."
    : "Error: State change unconfirmed. Refresh before retrying.";
}
const moveInput = {
  menu: z.enum(moveMenus),
  id: stableId,
  before_id: stableId,
  confirm: z.boolean(),
};
const moveSchema = z.object(moveInput);
const monitorInput = {
  menu: z.enum(monitorMenus),
  id: stableId.optional(),
  ...monitorOptions,
};

const counterInput = {
  menu: z.enum([...counterMenus, ...globalCounterMenus]),
  scope: z
    .enum(["item", "all", "global"])
    .describe(
      "item needs one stable ID. all requires a reset-counters-all action. global is limited to relay and incoming RADIUS totals.",
    ),
  id: stableId.optional(),
  confirm: z.boolean(),
};

const removalFilters: Partial<Record<(typeof removableMenus)[number], string>> = {
  "/port": 'inactive and used-by=""',
  "/interface/lte": 'master~"."',
};

const removalInput = {
  menu: z.enum(removableMenus),
  id: stableId,
  confirm_target: z
    .string()
    .min(1)
    .max(240)
    .describe(
      "Repeat the slash-separated menu and ID separated by one space after confirming the router and row. For /task also append task-id from the same fresh row, for example /task *0 task-id=12. For /tool/netinstall/devices append the MAC from the reviewed BOOTP record. Check install-once rules before forgetting a device. For wireless registrations and /caps-man/remote-cap, send preview first, then repeat its exact confirm_target after operator review.",
    ),
};

async function removeWirelessSession(
  menu: string,
  id: string,
  confirmation: string,
  ctx: ToolContext,
) {
  const cap = menu === "/caps-man/remote-cap";
  const macField = cap ? "base-mac" : "mac-address";
  const labelField = cap ? "name" : "interface";
  const path = cliMenu(menu);
  const rows = await projectedRows(
    new Cmd(`${path} print`),
    [".id", macField, labelField],
    ctx,
    new Cmd("where").set(".id", id),
  );
  const row = rows?.length === 1 ? rows[0] : undefined;
  const mac = row?.[macField];
  const label = row?.[labelField];
  if (
    !mac ||
    !z.mac().safeParse(mac).success ||
    !label ||
    row?.[".id"]?.toUpperCase() !== id.toUpperCase()
  )
    return "Error: Expected one wireless session with a MAC and interface or CAP name. Refresh the table.";
  const target = JSON.stringify([ctx.device ?? "default", menu, id, mac, label]);
  if (confirmation === "preview")
    return JSON.stringify({
      confirm_target: target,
      impact: cap
        ? "Removing a managed CAP can interrupt its clients and management connection."
        : "Removing the registration interrupts the selected wireless connection.",
      warning: "Use wired management. The device may reconnect immediately.",
    });
  if (confirmation !== target)
    return "Error: Wireless session changed or confirmation mismatch. Preview again.";
  if (!(await inspectArguments(`${menu}/remove`, ctx, true))?.has("numbers"))
    return "Error: Cannot confirm removal support for this menu on this router.";
  // The registration can change between preview and execution. Recheck all identifiers on-device.
  const match = new Cmd(`${path} find where`)
    .set(".id", id)
    .raw("and")
    .set(macField, mac)
    .raw("and")
    .set(labelField, label);
  const remove = new Cmd(
    `:local hits [${match.build()}]; :if ([:len $hits]=1) do={ ${path} remove numbers=$hits; :put "removed" }`,
  );
  const reply = await executeMikrotikCommand(remove.build(), ctx).catch(() => "");
  if (reply.trim() !== "removed" || (await countById(path, id, ctx).catch(() => null)) !== 0)
    return "Error: Wireless session removal unconfirmed. Refresh the table before any further action.";
  return "Removal verified for the original session ID. The device may reconnect.";
}

const itemActionInput = {
  action: z
    .enum(itemActions)
    .describe(
      "Exact action path. Select one row. Wi-Fi liberate affects its entire network on this device.",
    ),
  id: stableId,
  confirm_target: z
    .string()
    .optional()
    .describe(
      "Repeat the exact preview target. Task termination binds the device and task-id. Routing cleanup binds the device and PID. Wi-Fi conversion binds the device, network, SSID and interface. Profile activation binds the device, user, profile and assignment state. Omit for a target preview.",
    ),
};
/** Activation starts validity immediately, even for first-auth plans. Recheck the assignment before starting it. */
async function activateUserProfile(id: string, confirmation: string | undefined, ctx: ToolContext) {
  const path = "/user-manager user-profile";
  const where = new Cmd("where").set(".id", id);
  const rows = await projectedRows(
    new Cmd(`${path} print`),
    [".id", "user", "profile", "state"],
    ctx,
    where,
  );
  const row = rows?.length === 1 ? rows[0] : undefined;
  if (!row?.user || !row.profile || row[".id"]?.toUpperCase() !== id.toUpperCase())
    return "Error: Expected one User Manager assignment. Refresh /user-manager/user-profile.";
  const { user, profile, state } = row;
  if (state === "running-active" || state === "running active")
    return "Assignment already active. No action performed.";
  if (state !== "waiting" && state !== "running")
    return "Error: Only a waiting or running assignment can be activated.";
  const target = JSON.stringify([
    ctx.device ?? "default",
    "/user-manager/user-profile/activate-user-profile",
    id,
    user,
    profile,
    state,
  ]);
  if (confirmation === undefined)
    return `No action performed. Activation can start validity now and change limits on connected sessions. Confirm ${target}`;
  if (confirmation !== target)
    return "Error: Assignment changed or confirmation mismatch. Preview again.";
  where
    .raw("and")
    .raw(referenceCondition("user", user))
    .raw("and")
    .raw(referenceCondition("profile", profile));
  const find = new Cmd(`${path} find`).raw(where.build()).raw("and").set("state", state);
  const cmd = new Cmd(
    `:local hits [${find.build()}]; :if ([:len $hits]=1) do={ ${path} activate-user-profile numbers=$hits; :put "accepted" }`,
  );
  const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 }).catch(() => "");
  if (result.trim() === "accepted") {
    const after = await projectedRows(new Cmd(`${path} print`), [".id", "state"], ctx, where);
    const saved = after?.length === 1 ? after[0] : undefined;
    if (saved?.[".id"]?.toUpperCase() === id.toUpperCase()) {
      if (saved.state === "running-active" || saved.state === "running active")
        return `User Manager assignment ${id} verified active.`;
      if (saved.state === "running")
        return "Error: Validity is running but the assignment is not active. Check profile limitations and schedules before retrying.";
    }
  }
  return "Error: Profile activation unconfirmed. Refresh the assignments before retrying.";
}

async function liberateWifiNetwork(id: string, confirmation: string | undefined, ctx: ToolContext) {
  const match = new Cmd("where").set(".id", id).raw("and dynamic");
  const rows = await projectedRows(
    new Cmd("/interface wifi print"),
    [".id", "name", "configuration.ssid"],
    ctx,
    match,
  );
  const row = rows?.length === 1 ? rows[0] : undefined;
  const name = row?.name;
  const ssid = row?.["configuration.ssid"];
  if (!name || !ssid || row?.[".id"]?.toUpperCase() !== id.toUpperCase())
    return "Error: Expected one dynamic Wi-Fi interface with its network SSID. Refresh /interface/wifi.";
  const network = new Cmd("/interface wifi network find where").set("ssid", ssid);
  const result = await executeMikrotikCommand(`:put [${network.build()}]`, ctx).catch(() => "");
  const networkId = stableId.safeParse(result.trim());
  if (!networkId.success) return "Error: Expected one local Wi-Fi network matching the SSID.";
  const target = JSON.stringify([
    ctx.device ?? "default",
    "/interface/wifi/liberate",
    id,
    name,
    networkId.data,
    ssid,
  ]);
  if (confirmation === undefined)
    return `No action performed. All interfaces of this network on the device, including the MLD, will become static and stop receiving network changes. Wi-Fi may disconnect. Use wired access. Confirm ${target}`;
  if (confirmation !== target) return "Error: Wi-Fi conversion target changed. Preview again.";

  // A dynamic interface can disappear or be reassigned after the preview.
  const identity = new Cmd("and").set("name", name).raw("and").set("configuration.ssid", ssid);
  const find = new Cmd("/interface wifi find").raw(match.build()).raw(identity.build());
  network.raw("and").set(".id", networkId.data);
  const cmd = new Cmd(
    `:local hits [${find.build()}]; :if (([:len $hits] = 1) && ([:len [${network.build()}]] = 1)) do={ /interface wifi liberate numbers=$hits; :put "accepted" }`,
  );
  const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 }).catch(() => "");
  if (raw.trim() === "accepted") {
    const read = new Cmd("/interface wifi print count-only where !dynamic").raw(identity.build());
    const count = await executeMikrotikCommand(read.build(), ctx).catch(() => "");
    if (count.trim() === "1")
      return "Selected Wi-Fi interface verified static. Check the other network interfaces and MLD before changing their settings.";
  }
  return "Error: Wi-Fi conversion unconfirmed. Check the interfaces and network before retrying.";
}

async function cleanAbandonedProcess(
  id: string,
  confirmation: string | undefined,
  ctx: ToolContext,
) {
  const match = new Cmd("/routing stats process find where")
    .set(".id", id)
    .raw("and id!=main and abandoned=yes");
  const read = new Cmd(
    `:local hits [${match.build()}]; :if ([:len $hits] = 1) do={ :put [/routing stats process get $hits pid] }`,
  );
  const pid = (await executeMikrotikCommand(read.build(), ctx)).trim();
  if (!/^[1-9]\d{0,9}$/.test(pid) || Number(pid) <= 1)
    return "Error: Expected one abandoned non-main routing process with a valid PID.";
  const target = `${ctx.device ?? "default"} /routing/stats/process/kill ${id} pid=${pid}`;
  if (confirmation === undefined)
    return `No action performed. Check the abandoned process and recovery access. Confirm ${target}`;
  if (confirmation !== target)
    return "Error: Device, row or routing PID changed. Refresh the table.";
  // The process may restart between the preview and the SSH command.
  match.raw("and").set("pid", pid);
  const cleanup = new Cmd(
    `:local hits [${match.build()}]; :if ([:len $hits] = 1) do={ /routing stats process kill numbers=$hits; :put "accepted" }`,
  );
  const reply = await executeMikrotikCommand(cleanup.build(), ctx).catch(() => "");
  return reply.trim() === "accepted"
    ? "Cleanup accepted. Refresh /routing/stats/process to check completion."
    : "Error: Cleanup unconfirmed. Verify process state before retrying.";
}

const serviceActionInput = {
  as_value: z
    .boolean()
    .optional()
    .describe(
      `Return a verified remaining count for Netinstall, or [] for supported actions. Verify the effect separately. Supported paths: ${[...structuredServiceActions].join(", ")}.`,
    ),
  download_beta: z.boolean().optional().describe("Local download-all only. Include beta releases."),
  reboot_after_download: z
    .boolean()
    .optional()
    .describe("Local download-all only. Reboot after downloading packages."),
  action: z
    .enum(serviceActions)
    .describe("Exact RouterOS operation path. Affects the service across the selected router."),
  confirm_action: z
    .string()
    .optional()
    .describe(
      "Repeat the exact operation after operator approval. Append ' reboot' for reboot_after_download=true. Omit for a local preview.",
    ),
};
const cmrLabels = z
  .string()
  .min(1)
  .max(512)
  .refine((value) =>
    value.split(",").every((label) => /^[+-]?[A-Za-z0-9_][A-Za-z0-9_.:-]{0,95}$/.test(label)),
  )
  .describe(
    "Comma-separated CMR labels. Plain entries use OR, +label requires a match and -label excludes it. Check automatic labels before use.",
  );
const snapshotInput = {
  ...monitorOptions,
  duration: monitorOptions.duration.describe(
    "20ms through 5s. Disk traffic and PPP info allow at most 25 intervals.",
  ),
  proplist: monitorOptions.proplist.describe(
    "Distinct diagnostic columns from describe_routeros_fields using the command verb as operation. Unavailable for show-capabilities.",
  ),
  interval: monitorOptions.interval.describe("Disk traffic and PPP info. Set with duration."),
  as_value: monitorOptions.as_value.describe(
    "Return native JSON values for disk traffic, bonding members, PPP modem info, LTE cells or capabilities and Wi-Fi mesh paths. A table may contain multiple rows.",
  ),
  user_command: modemDiagnostic
    .optional()
    .describe(
      "PPP client info only. Request signal quality (AT+CSQ) or firmware revision (AT+CGMR).",
    ),
  action: z.enum(
    Object.keys(snapshotCommands) as [
      keyof typeof snapshotCommands,
      ...(keyof typeof snapshotCommands)[],
    ],
  ),
  id: stableId.optional(),
  labels: cmrLabels.optional(),
  once: z
    .boolean()
    .optional()
    .describe(
      "For PPP info (default 3s) or bonding monitor-slaves (default 1s) choose a single snapshot or a timed series. For disk traffic omit once when supplying duration.",
    ),
  max_age: wholeMillisecondTimer(0)
    .optional()
    .describe(
      "LTE cell-monitor only. Maximum age as a RouterOS duration in whole milliseconds, e.g. 1.5s. Omit max_age_seconds.",
    ),
  max_age_seconds: z
    .int()
    .min(0)
    .max(86400)
    .optional()
    .describe("LTE cell-monitor only. Maximum sample age in seconds."),
};
// Hardware-gated actions vary by driver. Never guess a selector or issue a global command.
async function deviceSelector(action: string, ctx: ToolContext, required: string[] = []) {
  const inspect = new Cmd("/console inspect request=child")
    .set("path", action.slice(1).replaceAll("/", ","))
    .raw("as-value");
  try {
    const raw = await executeMikrotikCommand(inspect.jsonResult(true), ctx, { maxMs: 10000 });
    const rows = z
      .array(z.object({ name: z.string(), type: z.string(), "node-type": z.string() }))
      .parse(JSON.parse(raw));
    if (
      !rows.some(
        (r) => r.type === "self" && r["node-type"] === "cmd" && r.name === action.split("/").at(-1),
      )
    )
      return;
    const args = rows
      .filter((r) => r.type === "child" && r["node-type"] === "arg")
      .map((r) => r.name);
    if (
      (action.endsWith("/power-cycle") || action === "/interface/w60g/align") &&
      !args.includes("duration")
    )
      return;
    if (required.some((key) => !args.includes(key))) return;
    // Emit only local keys and count repeated advertisements as ambiguous.
    // Also count "numbers" on /task so a mixed or plural-only response fails closed.
    const allowed =
      action === "/task/terminate" ? [...itemSelectors(action), "numbers"] : ["number", "numbers"];
    if (action.startsWith("/interface/")) allowed.push("interface");
    const selectors = args.flatMap((arg) => allowed.filter((key) => key === arg));
    return selectors.length === 1 ? selectors[0] : undefined;
  } catch {
    return undefined;
  }
}

/** Check the driver's syntax without starting a disruptive hardware operation. */
async function hardwareSyntaxValid(cmd: Cmd, ctx: ToolContext) {
  const syntax = new Cmd(`:put [:typeof [:parse ${quoted(cmd.build())}]]`);
  return (await executeMikrotikCommand(syntax.build(), ctx)).trim() === "code";
}

async function readTaskSerial(find: Cmd, ctx: ToolContext) {
  const read = new Cmd(
    `:local ts [${find.build()}]; :if ([:len $ts] = 1) do={ :put [/task get $ts task-id] }`,
  );
  return (await executeMikrotikCommand(read.build(), ctx)).trim();
}

// CHR recycles .id after task expiry. Bind its current task-id before opening
// a terminal, then check both IDs and the state again inside the same command.
async function changeTask(
  action: "remove" | "terminate",
  id: string,
  confirmation: string | undefined,
  ctx: ToolContext,
) {
  const removing = action === "remove";
  const find = new Cmd("/task find where")
    .set(".id", id)
    .raw(removing ? "and terminated and !current" : "and !terminated and !current");
  const serial = await readTaskSerial(find, ctx);
  if (!/^\d{1,10}$/.test(serial))
    return "Error: Expected one eligible non-current task. Refresh /task.";
  const target = removing
    ? `/task ${id} task-id=${serial}`
    : `${ctx.device ?? "default"} /task/terminate ${id} task-id=${serial}`;
  if (confirmation === undefined)
    return `No action performed. Check the task and confirm ${target}`;
  if (confirmation !== target)
    return "Error: Task confirmation changed. Refresh /task and include the latest task-id.";
  const selector = removing ? "numbers" : await deviceSelector("/task/terminate", ctx);
  if (!selector || (!removing && selector === "numbers"))
    return "Error: Cannot verify the task termination selector on this device.";
  // 7.25.3 requires the decimal form of the internal ID, not task-id.
  const decimal = Number.parseInt(id.slice(1), 16);
  if (!Number.isSafeInteger(decimal) || decimal > 2147483647) return "Error: Invalid task ID.";
  const mutation = new Cmd(removing ? "/task remove" : "/task terminate").set(
    selector,
    selector === "id" ? decimal : id,
  );
  find.raw("and").set("task-id", serial);
  const guarded = new Cmd(`:if ([:len [${find.build()}]]=1) do={`)
    .raw(mutation.build())
    .raw('; :put "mcp-task-updated" }');
  const reply = await executeMikrotikCommand(guarded.build(), ctx, {
    taskPty: "update",
    maxMs: 25000,
  });
  if (/(?:^|[\r\n])mcp-task-updated[\r\n]/.test(reply)) {
    // Removal can immediately renumber every following .id on 7.25.
    const check = new Cmd("/task print count-only where").set("task-id", serial);
    if (!removing) check.raw("and terminated");
    const count = (await executeMikrotikCommand(check.build(), ctx)).trim();
    if (count === (removing ? "0" : "1"))
      return removing ? "Removal verified." : "Task termination verified.";
  }
  return "Error: Task change unconfirmed. Refresh /task before any retry.";
}

const hardwareCommands = {
  "/interface/w60g/align": null,
  "/system/resource/hardware/power-cycle": null,
  "/system/resource/hardware/reset-overcurrent": null,
  "/interface/lte/run-modem-update": null,
  "/system/ups/beep": "number",
  "/disk/blink": "slots",
  "/disk/check": "numbers",
  "/disk/repair": "numbers",
  "/disk/test": "disk",
  "/system/ups/self-test": "number",
  "/system/ups/rtc": "number",
  "/interface/ethernet/cable-test": "numbers",
  "/caps-man/interface/reselect-channel": "interface",
  "/interface/ppp-client/firmware-upgrade": "number",
  "/interface/lte/firmware-upgrade": "number",
} as const;
const modemFile = z
  .string()
  .max(255)
  .regex(/^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*$/);
const modemUrl = z
  .url({ protocol: /^https$/ })
  .max(512)
  .refine((value) => {
    if (!value.startsWith("https://") || /[\s?#\\]/.test(value)) return false;
    const url = URL.parse(value);
    return !!url && !url.username && !url.password && url.pathname !== "/";
  }, "Use a public HTTPS firmware URL without credentials, query or fragment.");
const diskTestColumns = summaryFields["/disk"]!.values.split(" ");

/** A failed reader can report zero throughput. Older builds only expose the reason in state. */
function diskTestResult(raw: string, columns: string[]) {
  const failure =
    "Error: Disk test failed or returned no running sample. Verify available space and disk status.";
  try {
    const data: unknown = JSON.parse(raw);
    const rows = z
      .array(z.looseObject({ state: z.string().optional(), failed: z.boolean().optional() }))
      .parse(Array.isArray(data) ? data : [data]);
    if (
      !rows.some((row) => row.state === "run") ||
      rows.some((row) => row.failed || (row.state && row.state !== "run"))
    )
      return failure;
    const result = monitorJSON(raw, columns, failure, "table");
    return result.length <= 4096
      ? result
      : "Error: Disk JSON exceeds 4096 characters. Select fewer columns or entries.";
  } catch {
    return failure;
  }
}

/** A blink response identifies the selected slots but cannot confirm physical LED activity. */
function diskBlinkResult(raw: string, ids: string[]) {
  const failure = "Error: Could not verify disk blink targets. Check the physical slots.";
  try {
    const value: unknown = JSON.parse(raw);
    const rows = z
      .array(z.object({ ".id": stableId }))
      .parse(Array.isArray(value) ? value : [value]);
    const canonical = (id: string) => id.toUpperCase().replace(/^\*0+(?=[0-9A-F])/, "*");
    if (
      rows.length !== ids.length ||
      rows.some((row, i) => canonical(row[".id"]) !== canonical(ids[i]!))
    )
      return failure;
    return JSON.stringify(Array.isArray(value) ? rows : rows[0]);
  } catch {
    return failure;
  }
}

const hardwareInput = {
  file: diagnosticPath
    .optional()
    .describe(
      "Private .txt path on the router for one cable test, disk blink receipt or modem check (upgrade=false). Preview before confirming. Blink may record only a header.",
    ),
  append: z
    .boolean()
    .optional()
    .describe(
      "Append to an existing .txt file instead of creating a new file. Include append in the confirmed target.",
    ),
  duration: monitorOptions.duration.describe(
    "Cable test, alignment or modem firmware sampling window, 20ms through 5s. Alternative to duration_seconds.",
  ),
  as_value: monitorOptions.as_value.describe(
    "Cable tests, modem firmware, alignment and disk tests return JSON samples. Disk blink returns the selected .id values. UPS commands return [] on acceptance.",
  ),
  proplist: monitorOptions.proplist.describe(
    "Distinct cable-test, firmware-upgrade, align or disk test columns. Discover with describe_routeros_fields.",
  ),
  freeze_frame_interval: monitorOptions.freeze_frame_interval.describe(
    "Display refresh for disk test, blink, cable test, alignment or firmware.",
  ),
  without_paging: monitorOptions.without_paging.describe(
    "Disable console paging for disk test, blink, cable test, alignment or firmware.",
  ),
  once: monitorOptions.once.describe(
    "Take one sample for disk blink, cable test, firmware or supported alignment. Cable test defaults to once.",
  ),
  interval: monitorOptions.interval.describe(
    "Interval for timed blink, cable test, firmware or supported alignment.",
  ),
  action: z.enum(
    Object.keys(hardwareCommands) as [
      keyof typeof hardwareCommands,
      ...(keyof typeof hardwareCommands)[],
    ],
  ),
  id: stableId,
  additional_disk_ids: z
    .array(stableId)
    .min(1)
    .optional()
    .describe(
      "Only for /disk/test and /disk/blink. Select more disks alongside id. Use distinct stable IDs from the same /disk listing.",
    ),
  upgrade: z
    .boolean()
    .optional()
    .describe(
      "For LTE or PPP firmware-upgrade. Set false to check only. Defaults to true for existing callers.",
    ),
  update_channel: z
    .enum(["stable", "testing"])
    .optional()
    .describe(
      "Defaults to stable unless a file is selected. Sampled PPP version checks use the device default when omitted.",
    ),
  firmware_file: z
    .union([modemFile, modemUrl])
    .optional()
    .describe("Reviewed modem firmware path or HTTPS URL. Do not combine with update_channel."),
  hid_test_type: z
    .enum(["quick", "deep", "abort"])
    .optional()
    .describe("UPS self-test only. Defaults to quick."),
  disk_test: z
    .strictObject({
      direction: z.literal("read").optional(),
      type: z.enum(["device", "filesystem"]).optional(),
      block_size: z
        .int()
        .min(1)
        .max(1048576)
        .optional()
        .describe("Bytes per block. RouterOS defaults to 64 KiB."),
      thread_count: z.int().min(1).max(8).optional(),
      pattern: z.enum(["sequential", "random"]).optional(),
      entries_to_show: z.int().min(1).max(128).optional(),
    })
    .optional()
    .describe(
      "Only for /disk/test. Defaults to one sequential reader on the raw device. Select filesystem for mounted storage.",
    ),
  duration_seconds: z
    .int()
    .min(1)
    .max(10)
    .optional()
    .describe(
      "Required for USB power-cycle. Optional for disk test (default 3s), blink (default 5s), cable test, modem firmware or alignment (default 10s).",
    ),
  disks_safe: z
    .boolean()
    .optional()
    .describe(
      "For USB power-cycle, confirm attached storage is unmounted and independent management is available.",
    ),
  confirm_target: z
    .string()
    .optional()
    .describe(
      "Repeat the exact preview target, including any duration, disk test options, firmware choice, UPS test type, file and append mode shown.",
    ),
  backup_verified: z
    .boolean()
    .optional()
    .describe("Required for repair or modem upgrades. Confirm backups and a recovery plan."),
};
const signalCommands = {
  "/interface/wifi/devel": ["/interface/wifi", "number", ""],
  "/interface/wifi/spectral-history": ["/interface/wifi", "number", "freq,dbm,interference"],
  "/interface/wifi/spectral-scan": ["/interface/wifi", "number", "freq,magn,peak,interference"],
  "/interface/wireless/spectral-history": [
    "/interface/wireless",
    "number",
    "freq,avg,min,max,peak",
  ],
  "/interface/wireless/spectral-scan": ["/interface/wireless", "number", "freq,dbm,interference"],
  "/caps-man/interface/scan": ["/caps-man/interface", "interface", capsScanColumns.join(",")],
  "/interface/lte/scan": ["/interface/lte", "number", "access-technology,rsrp,rsrq,rssi"],
  "/interface/ppp-client/scan": [
    "/interface/ppp-client",
    "number",
    "access-technology,signal-strength",
  ],
  "/interface/wifi/sniffer": ["/interface/wifi", "number", "size,type"],
  "/interface/wifi/flat-snoop": ["/interface/wifi", "number", "frequency,bss-count,sta-count"],
  "/interface/wireless/snooper/flat-snoop": [
    "/interface/wireless",
    "interface",
    "channel,signal-strength",
  ],
} as const;
function spectralRange(value: string) {
  const pair = /^(\d{1,4}(?:\.\d{1,3})?)-(\d{1,4}(?:\.\d{1,3})?)$/.exec(value);
  return (
    !!pair && Number(pair[1]) > 0 && Number(pair[1]) < Number(pair[2]) && Number(pair[2]) <= 7000
  );
}

/** The driver defines devel output. Only expose named, numeric radio readings. */
function wifiDevelSample(raw: string) {
  const values = raw
    .split(/[;\r\n]/)
    .map((s) => s.trim())
    .filter((s) =>
      /^(?:freq|frequency|channel|noise-floor|signal|signal-strength|snr|tx-power|rssi|nf|load|registered-peers|authorized-peers)(?:\s*[:=]\s*|\s+)-?\d+(?:\.\d+)?(?:\s*(?:dBm|dB|MHz|%))?$/i.test(
        s,
      ),
    );
  return values.length
    ? values.join("\n").slice(0, 4096)
    : "Error: No recognized numeric WiFi readings. Driver output withheld.";
}

const surveyType = z.enum(["frequency", "bsss", "stas"]);
const signalInput = {
  action: z.enum([
    "/interface/wifi/spectral-history",
    "/interface/wifi/spectral-scan",
    "/interface/wifi/devel",
    "/interface/wireless/spectral-history",
    "/interface/wireless/spectral-scan",
    "/caps-man/interface/scan",
    "/interface/lte/scan",
    "/interface/ppp-client/scan",
    "/interface/wifi/sniffer",
    "/interface/wifi/flat-snoop",
    "/interface/wireless/snooper/flat-snoop",
  ]),
  id: stableId,
  filter_type: z
    .union([surveyType, z.array(surveyType).min(1).max(3)])
    .optional()
    .describe("WiFi flat-snoop only. One or more distinct lists. Defaults to frequency counts."),
  filter: z
    .enum(["beacon", "retry", "power", "protected", "to-ds", "from-ds"])
    .optional()
    .describe("WiFi sniffer only. Select one frame class for size and type statistics."),
  show_frame: z
    .literal("no")
    .optional()
    .describe("WiFi sniffer only. Always no to exclude frame data."),
  confirm_target: z
    .string()
    .describe(
      "Repeat the action and interface .id, then save_file or save_file_name if set, separated by spaces.",
    ),
  mode: z
    .enum(["ap", "sta"])
    .optional()
    .describe("WiFi devel only. Select ap or sta for this sample."),
  unset_mode: z
    .literal(true)
    .optional()
    .describe(
      "WiFi devel only. Send !mode instead of mode=ap or mode=sta. Omit both to use the driver default.",
    ),
  range: z
    .union([
      z.enum(["2.4ghz", "5ghz", "current-channel"]),
      z.string().max(17).refine(spectralRange),
    ])
    .optional()
    .describe(
      "Spectrum only. WiFi requires start-end in MHz within 2400-7000, e.g. 2400-2500. Legacy wireless also accepts a band or current-channel.",
    ),
  resolution: z
    .enum(["312khz", "625khz", "1.25mhz", "2.5mhz", "5mhz", "10mhz", "20mhz", "40mhz", "80mhz"])
    .optional()
    .describe("WiFi frequency step."),
  data: z.enum(["avg", "min", "max"]).optional().describe("WiFi signal statistic per interval."),
  peak_mode: z.enum(["disabled", "avg", "max"]).optional().describe("WiFi spectral-scan only."),
  peak_hold_duration: z
    .number()
    .min(0.1)
    .max(4294967.295)
    .multipleOf(0.001)
    .optional()
    .describe("WiFi spectral-scan peak hold in seconds."),
  show_interference: z
    .boolean()
    .optional()
    .describe("Classify interference on WiFi or legacy spectral-scan."),
  samples: z.int().min(10).max(10000).optional().describe("Legacy wireless samples per frequency."),
  average_samples: z
    .int()
    .positive()
    .optional()
    .describe("Legacy history power samples per frequency, only if advertised by the radio."),
  classify_samples: z
    .int()
    .positive()
    .optional()
    .describe(
      "Legacy history interference samples per frequency, only if advertised by the radio.",
    ),
  buckets: routerUint32
    .optional()
    .describe(
      "Legacy wireless frequency buckets. Use 0..200 for spectral-scan or 0..4294967295 for spectral-history.",
    ),
  peak_hold_time: measurementTime(0, 30000).describe(
    "Legacy spectral-scan peak hold from 0s to 30s.",
  ),
  rounds: z
    .int()
    .min(1)
    .max(30)
    .optional()
    .describe("CAPsMAN scan passes within the duration limit."),
  save_file: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/)
    .optional()
    .describe(
      "CAPsMAN only. Repeat this new filename stem in confirm_target. Treat the native file as sensitive.",
    ),
  save_file_name: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,62}$/)
    .optional()
    .describe(
      "Legacy spectral-scan only. New filename stem at the router root. Include it in confirm_target.",
    ),
  value: z
    .enum(["avg", "avg-peak", "interference", "max", "min"])
    .optional()
    .describe("Legacy spectral-history statistic."),
  audible: z
    .boolean()
    .optional()
    .describe(
      "Play legacy spectral-history on the radio's speaker. Incompatible with value=interference.",
    ),
  interval: measurementTime(20, 5000).describe(
    "Spectral history line interval from 20ms to 5s. Also accepted on WiFi spectral-scan if advertised.",
  ),
  duration: measurementTime(1, 3000).describe(
    "Radio measurement duration up to 3s. Defaults to 3s.",
  ),
  freeze_frame_interval: measurementTime(20, 30000).describe(
    "Radio display refresh from 20ms to 30s. Must fit within the sample duration.",
  ),
  as_value: z
    .boolean()
    .optional()
    .describe(
      "Request values. CAPsMAN, cellular scan, flat-snoop, WiFi sniffer and WiFi spectral-scan return JSON.",
    ),
  without_paging: z
    .boolean()
    .optional()
    .describe(
      "CAPsMAN, cellular scan, flat-snoop, WiFi sniffer, spectral-scan and devel on WiFi. Defaults to true.",
    ),
  proplist: z
    .array(
      z.enum([
        "freq",
        "magn",
        "peak",
        "interference",
        "graph",
        "dbm",
        "avg",
        "min",
        "max",
        ...new Set([
          ...capsScanColumns,
          ...Object.values(cellularScanFields).flat(),
          ...Object.values(radioMetricColumns).flat(),
        ]),
      ]),
    )
    .min(1)
    .max(6)
    .optional()
    .describe(
      "Up to six columns for this radio action. Operator and mcc-mnc require explicit selection.",
    ),
};
// Check the public bootstrap key and any explicit MAC before opening a pairing window.
function matchesDppUri(uri: string, mac: string) {
  if (!uri.startsWith("DPP:") || !uri.endsWith(";;") || /[\r\n\0]/.test(uri)) return false;
  const fields = uri.slice(4, -2).split(";");
  if (fields.some((field) => !/^[A-Z]:.+$/.test(field))) return false;
  const addresses = fields.filter((field) => field.startsWith("M:"));
  if (addresses.length > 1) return false;
  if (addresses.length) {
    const value = addresses[0]!.slice(2).toLowerCase();
    if (value !== mac.toLowerCase() && value !== mac.replaceAll(":", "").toLowerCase())
      return false;
  }
  const keys = fields.filter((field) => field.startsWith("K:"));
  if (keys.length !== 1) return false;
  const encoded = keys[0]!.slice(2);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) return false;
  try {
    return (
      createPublicKey({ key: Buffer.from(encoded, "base64"), format: "der", type: "spki" })
        .asymmetricKeyType === "ec"
    );
  } catch {
    return false;
  }
}

/** Return known radio prerequisites without echoing any enrollment data. */
function associationFailure(message: string) {
  if (message.includes("failure: interface not bound"))
    return "Error: The selected interface is not bound to a radio.";
  if (message.includes("failure: interface must be running in STA mode"))
    return "Error: Roaming requires a running WiFi station.";
}

const pairingInput = {
  action: z.enum([
    "/interface/wifi/wps-push-button",
    "/interface/wifi/wps-client",
    "/interface/wireless/wps-push-button",
    "/interface/wireless/wps-client",
    "/interface/wifi/roam",
    "/interface/wireless/setup-repeater",
  ]),
  id: stableId,
  mac: z
    .string()
    .regex(/^(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/)
    .optional(),
  ssid: wifiSsid.optional(),
  passphrase: z.string().min(8).max(63).optional(),
  profile: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/)
    .optional(),
  country: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(/^[A-Za-z][A-Za-z0-9 .,'()&-]*$/)
    .describe(
      "Repeater only. Use the local regulatory country from get_legacy_wireless_info (country-list).",
    )
    .optional(),
  dpp_uri: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe(
      "WiFi wps-client only. DPP bootstrap URI from the trusted AP. Any M field must match mac.",
    ),
  duration: measurementTime(1000, 120000).describe(
    "WPS client or repeater timeout from 1s to 2m. Defaults to 15s.",
  ),
  interval: measurementTime(20, 5000).describe(
    "Status update interval for WPS client or repeater, 20ms through 5s.",
  ),
  freeze_frame_interval: measurementTime(20, 30000).describe(
    "WiFi wps-client display refresh in whole milliseconds, 20ms to 30s within duration.",
  ),
  without_paging: z.boolean().optional().describe("WiFi wps-client only. Disable console paging."),
  as_value: z
    .boolean()
    .optional()
    .describe(
      "WiFi roam and wps-client only. Return a JSON submission receipt without credentials.",
    ),
  physical_pairing: z.boolean().optional(),
  confirm_target: z
    .string()
    .describe("Repeat action and ID, then the AP MAC when applicable, separated by spaces."),
};
const boundOperationInput = {
  id: stableId,
  request: z.discriminatedUnion("action", [
    z.strictObject({
      action: z.literal("hardware"),
      device_path: z.string().regex(/^[A-Za-z0-9._:/-]{1,128}$/),
      allow: z.boolean(),
    }),
    z.strictObject({
      action: z.literal("variable"),
      reset: z
        .boolean()
        .optional()
        .describe(
          "Use /system script environment reset instead of set. Confirm with reset-variable followed by ID, name and value.",
        ),
      name: z.string().regex(/^[A-Za-z0-9_]{1,64}$/),
      value: z
        .string()
        .regex(/^[A-Za-z0-9_.:/ -]{1,128}$/)
        .describe(
          "Non-secret scalar. RouterOS infers the type even for quoted text. Use canonical values such as true, 5 or 00:05:00. The saved representation is checked after writing.",
        ),
    }),
    z.strictObject({
      action: z.literal("binding"),
      mac: z.string().regex(/^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/),
      type: z.enum(["regular", "blocked"]),
      comment: z.string().optional().describe("Comment for the new HotSpot IP binding."),
    }),
  ]),
  confirm_target: z
    .string()
    .describe(
      "Repeat action, ID, selected path/name/MAC and the requested value, separated by spaces. Hardware values: allow or deny.",
    ),
};
// Commas and spaces delimit RouterOS lists and the exact confirmation text.
const qkdIdentifier = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
const qkdIdentifiers = z
  .array(qkdIdentifier)
  .min(1)
  .max(16)
  .refine((ids) => new Set(ids).size === ids.length, "Use distinct IDs.");

const snmpAddress = z
  .string()
  .max(128)
  .refine((value) => {
    const [addr, vrf, ...rest] = value.split("@");
    return (
      !rest.length && ip.safeParse(addr).success && (vrf === undefined || /^[\w.-]+$/.test(vrf))
    );
  }, "Use one IPv4 or IPv6 address, optionally followed by @VRF.");

// RouterOS 7.26rc4 accepts 2.40.x silently but emits a binding without the OID value.
const snmpOid = z
  .string()
  .max(1408)
  .refine((value) => {
    const arcs = value.replace(/^\./, "").split(".");
    return (
      arcs.length >= 2 &&
      arcs.length <= 128 &&
      Number(arcs[0]) <= 2 &&
      Number(arcs[1]) <= 39 &&
      arcs.every((arc) => /^(?:0|[1-9]\d{0,9})$/.test(arc) && Number(arc) <= 0xffffffff)
    );
  }, "Use a dotted OID with 2 to 128 arcs, first arc 0-2 and second arc 0-39.");

const snmpReadOptions = {
  address: snmpAddress.describe(
    "One managed IPv4 address. IPv6 and @VRF require router support (verified on 7.26rc4).",
  ),
  port: z.int().min(1).max(65535).optional().describe("SNMP agent UDP port. Defaults to 161."),
  tries: z.int().min(1).max(3).optional().describe("One to three attempts, default one."),
  try_timeout: measurementTime(1, 6000).describe(
    "Per-attempt timeout. Defaults to 2s. Combined attempt budget must not exceed 6s.",
  ),
  authentication_protocol: z
    .enum(["SHA256", "SHA384", "SHA512"])
    .optional()
    .describe("SNMPv3 SHA-2 authentication, default SHA256."),
  encryption_protocol: z
    .enum(["AES", "AES256"])
    .optional()
    .describe("SNMPv3 privacy, default AES."),
  next: z
    .boolean()
    .optional()
    .describe(
      "GET only. Read the next instance of the same metric. For uptime, start at sysUpTime.",
    ),
  as_value: z.boolean().optional().describe("Return RouterOS key-value rows."),
  user: z.string().regex(/^[A-Za-z0-9._-]{1,32}$/),
  authentication_password: z.string().min(8).max(128),
  encryption_password: z.string().min(8).max(128),
  confirm_address: snmpAddress.describe("Repeat the exact address including any VRF."),
  version: z.literal("3").optional().describe("Health reads require SNMPv3."),
  security: z.literal("private").optional().describe("Require authentication and encryption."),
  without_paging: z.boolean().optional().describe("Suppress the RouterOS console pager."),
};

const uptimeObject = "1.3.6.1.2.1.1.3";
const cpuLoad = "1.3.6.1.2.1.25.3.3.1.2";
const healthScalars = new Set([
  uptimeObject,
  "1.3.6.1.2.1.2.1", // Interface count
  "1.3.6.1.2.1.25.1.1", // Host uptime
  "1.3.6.1.2.1.25.2.2", // Physical memory
  "1.3.6.1.4.1.14988.1.1.3.14", // RouterOS CPU frequency
]);
// Restrict walks to numeric telemetry columns, excluding device identities and configuration.
const healthColumns = new Set([
  cpuLoad,
  ...[4, 5, 6, 7].map((n) => `1.3.6.1.2.1.25.2.3.1.${n}`),
  ...[4, 5, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21].map(
    (n) => `1.3.6.1.2.1.2.2.1.${n}`,
  ),
  ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 15, 19].map((n) => `1.3.6.1.2.1.31.1.1.1.${n}`),
]);

/** Keep GETNEXT inside one approved object and prevent walks above a single metric column. */
function snmpHealthRoot(oid: string, walk: boolean, next: boolean) {
  if (walk) return healthColumns.has(oid) ? oid : undefined;
  if (next && (healthColumns.has(oid) || healthScalars.has(oid))) return oid;
  const parent = oid.slice(0, oid.lastIndexOf("."));
  if (healthColumns.has(parent)) return parent;
  if (!next && healthScalars.has(parent) && oid.endsWith(".0")) return parent;
  return undefined;
}

/** Validate numeric health readings before returning the original text, including 64-bit counters. */
function validSnmpRead(raw: string, oid: string, root: string, walk: boolean, next: boolean) {
  const values = /^(?:\.id=\*[0-9A-F]+;)?oid=/i.test(raw);
  const rows = values
    ? raw.split(/;(?=\.id=)/)
    : raw.replace(/^OID\s+TYPE\s+VALUE\s+/, "").split(/\r?\n/);
  if (!walk && rows.length !== 1) return false;
  let previous = next && oid !== root ? Number(oid.slice(root.length + 1)) : -1;
  for (const row of rows) {
    const match = values
      ? /^(?:\.id=\*[0-9A-Fa-f]+;)?oid=\.?([\d.]+);type=([\w-]+);value=(-?\d+)$/.exec(row)
      : /^\.?([\d.]+)\s+([\w-]+)\s+(-?\d+)$/.exec(row.trim());
    if (!match) return false;
    const [, name, type, value] = match;
    if (
      !name ||
      !type ||
      !value ||
      !/^(?:integer|counter|counter-64bit|gauge|timeticks|unsigned-integer)$/.test(type)
    )
      return false;
    if (value.length > 20 || (type !== "integer" && value.startsWith("-"))) return false;
    if (root === uptimeObject && type !== "timeticks") return false;
    if (!walk && !next) return name === oid;
    if (healthScalars.has(root)) return name === `${root}.0`;
    if (!name.startsWith(`${root}.`)) return false;
    const index = name.slice(root.length + 1);
    if (
      !/^(?:0|[1-9]\d{0,9})$/.test(index) ||
      Number(index) > 0xffffffff ||
      Number(index) <= previous
    )
      return false;
    previous = Number(index);
  }
  return true;
}

const notification = z
  .strictObject({
    metric: z.literal("send-trap"),
    confirm_receivers: z
      .array(ip)
      .min(1)
      .describe(
        "All existing trap-target addresses in router order, from inspect_snmp_configuration with include_traps=true. Does not change destinations.",
      ),
    oid: snmpOid.describe("Dotted object identifier such as 1.3.6.1.2.1.1.5.0."),
    type: z.enum([
      "integer",
      "string",
      "nullobj",
      "obj-id",
      "ip-address",
      "counter32",
      "timeticks",
      "unsigned",
    ]),
    value: z
      .union([z.string().max(65535), z.int()])
      .optional()
      .describe(
        "Omit for nullobj. Use text for string, dotted OID for obj-id, IPv4 for ip-address, signed 32-bit integer for integer, or unsigned 32-bit integer for counter32, timeticks (hundredths of a second) and unsigned. Do not send secrets.",
      ),
  })
  .refine(
    ({ type, value }) => {
      if (type === "nullobj") return value === undefined;
      if (type === "string") return typeof value === "string" && Buffer.byteLength(value) <= 65535;
      if (type === "obj-id") return snmpOid.safeParse(value).success;
      if (type === "ip-address") return z.ipv4().safeParse(value).success;
      if (!/^-?(?:0|[1-9]\d{0,9})$/.test(String(value))) return false;
      const n = Number(value);
      return type === "integer" ? n >= -2147483648 && n <= 2147483647 : n >= 0 && n <= 0xffffffff;
    },
    { path: ["value"], message: "Value does not match the SNMP trap type or range." },
  );

async function sendTrap(
  r: z.infer<typeof notification> | { metric: "test-trap"; confirm_configured_receivers: true },
  ctx: ToolContext,
) {
  const test = r.metric === "test-trap";
  const cmd = new Cmd("/snmp send-trap")
    .set("oid", test ? "1.3.6.1.2.1.1.6.0" : r.oid.replace(/^\./, ""))
    .set("type", test ? "string" : r.type);
  if (test) cmd.set("value", "MCP-test");
  else if (r.value !== undefined) {
    const text = String(r.value);
    cmd.raw(`value=${quoted(r.type === "obj-id" ? text.replace(/^\./, "") : text)}`);
  }
  const expected = test ? "[:len $targets]>0" : `$targets=${quoted(r.confirm_receivers.join(";"))}`;
  const guarded = new Cmd(":local targets [:tostr [/snmp get trap-target]];").raw(
    `:if ([/snmp get enabled] && (${expected})) do={ ${cmd.build()}; :put "submitted" } else={ :put "not-ready" }`,
  );
  const result = (await executeMikrotikCommand(guarded.build(), ctx, { maxMs: 8000 })).trim();
  if (result === "not-ready")
    return "Error: SNMP disabled or trap targets missing or changed. No notification sent.";
  if (result !== "submitted")
    return "Error: SNMP notification unconfirmed. Check the collector before retrying.";
  const warning =
    !test && r.type === "ip-address"
      ? " RouterOS 7.26rc4 can encode IPv4 values with a nonstandard length."
      : "";
  return `${test ? "Test" : "SNMP"} notification submitted. Verify receipt independently.${warning}`;
}

const linkMac = z.string().regex(/^(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/);
const wifiDashboardId = z
  .union([stableId, z.array(stableId).min(1), z.literal("all")])
  .describe(
    "One /interface/wifi .id, a list of distinct IDs, or all to include every Wi-Fi interface.",
  );

/** Only an explicit all may omit the Wi-Fi interface filter. */
async function selectDashboardInterfaces(cmd: Cmd, id: string | string[], ctx: ToolContext) {
  if (id === "all") return true;
  const ids = Array.isArray(id) ? id : [id];
  if (!(await hasDistinctRows("/interface wifi", ids, ctx))) return false;
  cmd.set("interface", ids.join(","));
  return true;
}

const meshColumns = summaryFields["/interface/mesh"]!.values.split(" ");
/** Expose peer information only when the caller selects it for this specific diagnostic. */
function linkColumns(path: string) {
  const columns = linkSampleFields[path]!.values.split(" ");
  return z
    .array(z.enum(columns))
    .min(1)
    .max(columns.length)
    .optional()
    .describe("Distinct request fields. Select identifiers only when authorized to inspect them.");
}
const discoveryOptions = {
  duration: monitorOptions.duration,
  freeze_frame_interval: monitorOptions.freeze_frame_interval,
  without_paging: monitorOptions.without_paging,
  as_value: z
    .literal(true)
    .optional()
    .describe("Counts always use as-value. Supply proplist to include the selected observations."),
};

/** Native JSON truncates sub-second RoMON times and can turn uptimes into dates. */
function timedLinkSample(cmd: Cmd) {
  return new Cmd(`:local sample [${cmd.build()}];`)
    .raw(
      ':foreach i,v in=$sample do={ :if ([:typeof $v]="array") do={ :foreach k,x in=$v do={ :if ([:typeof $x]="time") do={ :set ($sample->$i->$k) [:tostr $x] } } } else={ :if ([:typeof $v]="time") do={ :set ($sample->$i) [:tostr $v] } } };',
    )
    .raw(":put [:serialize to=json options=json.no-string-conversion value=$sample]")
    .build();
}

const linkCheckInput = {
  request: z.discriminatedUnion("action", [
    z.strictObject({
      action: z.literal("romon-count"),
      ...discoveryOptions,
      proplist: linkColumns("/tool/romon/discover"),
    }),
    z.strictObject({
      action: z.literal("romon-ping"),
      proplist: linkColumns("/tool/romon/ping"),
      as_value: z
        .boolean()
        .optional()
        .describe("Return structured per-ping rows with precise round-trip durations."),
      without_paging: monitorOptions.without_paging,
      mac: linkMac,
      count: z.int().min(1).max(5).optional(),
      size: z.int().min(1).max(1400).optional().describe("Payload bytes."),
      interval_ms: z.int().min(10).max(5000).optional(),
    }),
    z.strictObject({
      action: z.literal("mesh-status"),
      duration: monitorOptions.duration,
      freeze_frame_interval: monitorOptions.freeze_frame_interval,
      without_paging: monitorOptions.without_paging,
      as_value: z
        .boolean()
        .optional()
        .describe("Return structured mesh samples. Defaults to status and time."),
      proplist: z
        .array(z.enum(meshColumns))
        .min(1)
        .max(meshColumns.length)
        .optional()
        .describe("Distinct mesh traceroute fields. Include address explicitly to see hop MACs."),
      id: stableId,
      mac: linkMac,
      hoplimit: z.int().min(1).max(255).optional(),
    }),
    z.strictObject({
      action: z.literal("pppoe-count"),
      id: stableId.describe("Stable .id of the authorized local interface."),
      ...discoveryOptions,
      duration: monitorOptions.duration.describe(
        "Defaults to 5s. A short scan can finish before the first offer.",
      ),
      proplist: linkColumns("/interface/pppoe-client/scan"),
    }),
    z.strictObject({
      action: z.literal("w60g-count"),
      id: stableId.describe("Local 60 GHz interface. Scanning interrupts this link."),
      ...discoveryOptions,
      proplist: linkColumns("/interface/w60g/scan"),
    }),
    z.strictObject({ action: z.literal("wifi-count"), id: wifiDashboardId }),
  ]),
  authorized_network: z.literal(true),
};
const imageUpdateInput = { menu: z.enum(["/app", "/container"]), id: stableId };
const wifiLogFilters = {
  authorized_network: z.literal(true),
  address: z.mac().optional(),
  bssid: z.mac().optional(),
  event: z.enum(["connected", "disconnected", "failed"]).optional(),
  time: z.string().trim().min(1).max(32).optional(),
  time_start: z.string().trim().min(1).max(40).optional(),
  time_end: z.string().trim().min(1).max(40).optional(),
};
/** RouterOS accepts impossible dates such as February 31. Check the calendar before filtering. */
function wifiLogDate(value: string) {
  const stamp = value.replace(
    /^(\d{4})-(\d{1,2})-(\d{1,2})/,
    (_, y, m, d) => `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`,
  );
  const fraction = /:\d\d:\d\d\.(\d{1,9})$/.exec(stamp)?.[1];
  const ms = parseRouterosDate(fraction ? stamp.slice(0, -fraction.length - 1) : stamp);
  return ms === null ? null : BigInt(ms) * 1000000n + BigInt((fraction ?? "").padEnd(9, "0"));
}
const wifiTimeBound = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .refine((v) => z.iso.time().safeParse(v).success || wifiLogDate(v) !== null)
  .describe("Router-local date or time, e.g. 2026-03-01 09:00:00.")
  .optional();
const wifiDashboardFilters = {
  ...wifiLogFilters,
  duration: monitorOptions.duration.describe(
    "Capture a final history snapshot over 20ms to 5s. Default 1s. Use time for the lookback period.",
  ),
  freeze_frame_interval: monitorOptions.freeze_frame_interval,
  without_paging: monitorOptions.without_paging,
  as_value: monitorOptions.as_value.describe(
    "Return a JSON snapshot with native values. An empty history returns [].",
  ),
  proplist: monitorOptions.proplist.describe(
    "Distinct columns for this action from describe_routeros_fields. Client identifiers require explicit selection.",
  ),
  time: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .refine((v) => {
      const ns = routerOSDurationNanos(v);
      return ns !== null && ns <= 4294967295000000000n;
    })
    .describe("Look back by this RouterOS interval, e.g. 6h.")
    .optional(),
  time_start: wifiTimeBound,
  time_end: wifiTimeBound,
};
const dashboardSampling = {
  ...monitorOptions,
  proplist: monitorOptions.proplist.describe(
    "Distinct public columns from describe_routeros_fields using the dashboard menu and operation=show.",
  ),
  as_value: monitorOptions.as_value.describe(
    "Return a single JSON summary for the selection. Omit for text samples.",
  ),
};
const dashboardInput = {
  request: z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("/system/dashboard/show"), ...dashboardSampling }),
    z.strictObject({
      action: z.literal("/interface/wifi/dashboard/show"),
      id: wifiDashboardId,
      ...dashboardSampling,
    }),
    z.strictObject({
      action: z.literal("/interface/wifi/dashboard/show-logs"),
      id: wifiDashboardId,
      ...wifiDashboardFilters,
    }),
    z.strictObject({
      action: z.literal("/interface/wifi/dashboard/show-clients"),
      id: wifiDashboardId,
      ...wifiDashboardFilters,
    }),
    z.strictObject({
      action: z.literal("/cmr/device/wifi-logs"),
      id: stableId.optional(),
      labels: cmrLabels.optional(),
      ...wifiLogFilters,
    }),
    z.strictObject({
      action: z.literal("/cmr/upgrade/show-devices"),
      id: stableId,
      only_upgradable: z.boolean().optional(),
    }),
    z.strictObject({ action: z.literal("/cmr/upgrade/job/show-devices"), id: stableId }),
    z.strictObject({
      action: z.literal("/cmr/alert/show-devices"),
      id: stableId,
      on_only: z.boolean().optional(),
    }),
  ]),
};

const cmrPairOptions = {
  username: z.string().trim().min(1).max(128).optional(),
  password: z.string().min(1).max(512).optional(),
  duration: monitorOptions.duration.describe("Observe pairing for 20ms to 5s. Defaults to 5s."),
  freeze_frame_interval: monitorOptions.freeze_frame_interval,
  without_paging: monitorOptions.without_paging,
  as_value: monitorOptions.as_value.describe(
    "Return a JSON snapshot of the selected pairing fields. Defaults to status only.",
  ),
};
const statusCommand = z.enum([
  "/system resource print",
  "/system resource cpu print",
  "/system health print",
  "/system clock print",
  "/system identity print",
]);
const cmrExecution = {
  order: cmrLabels
    .optional()
    .describe("Device label groups in execution order. Required for continue-order."),
  strategy: z.enum(["parallel", "sequential"]).optional(),
  fail_policy: z.enum(["stop", "continue", "continue-order"]).optional(),
};
const cmrStatus = z.strictObject({
  action: z.literal("/cmr/device/run-script"),
  script: z
    .enum([
      ...statusCommand.options,
      ...statusCommand.options.map((command) => command.replaceAll(" ", "/")),
    ])
    .describe("One fixed status command. CMR executes it with elevated permissions."),
  numbers: z
    .array(stableId)
    .min(1)
    .max(16)
    .optional()
    .describe("Stable CMR IDs. When combined with labels, only matching IDs run."),
  labels: cmrLabels.optional(),
  ...cmrExecution,
  timeout: measurementTime(20, 20000).describe(
    "Per-device RouterOS timeout from 20ms to 20s. Defaults to 5s.",
  ),
});
const cmrPort = z.string().regex(/^[A-Za-z0-9._-]{1,63}$/);
const cmrColumns = summaryFields["/cmr/client"]!.values.split(" ");
const cmrPush = z.strictObject({
  action: z.enum(["/cmr/push-button", "/cmr/client/push-button"]),
  progress_file: diagnosticPath
    .optional()
    .describe(
      "Private .txt pairing sample. Review the exact file and selected peer fields in the preview.",
    ),
  append: z
    .boolean()
    .optional()
    .describe("Append to an existing progress_file. Confirm the full preview."),
  interface: z
    .union([cmrPort, z.array(cmrPort).min(1).max(16)])
    .describe(
      "One exact interface, or an array of interface or interface list names. Verify current list membership before opening pairing.",
    ),
  ...monitorOptions,
  proplist: z
    .array(z.enum(cmrColumns))
    .min(1)
    .max(cmrColumns.length)
    .optional()
    .describe("Distinct pairing fields. Peer identities are opt-in."),
});

/** Bind physical pairing to reviewed ports and sampling time before opening discovery. */
async function pushCmrButton(
  r: z.infer<typeof cmrPush>,
  confirmation: string | undefined,
  ctx: ToolContext,
) {
  const names = Array.isArray(r.interface) ? r.interface : [r.interface];
  if (!r.progress_file && r.append !== undefined) return "Error: append requires progress_file.";
  if (new Set(names).size !== names.length) return "Error: Duplicate CMR interface.";
  if (r.proplist && new Set(r.proplist).size !== r.proplist.length)
    return "Error: Select distinct pairing columns.";
  if (r.duration ? r.once : r.once === false || r.interval !== undefined)
    return "Error: Use once or supply a duration for repeated pairing samples.";
  const timing = monitorTiming(r.duration, r.interval, r.freeze_frame_interval);
  if (typeof timing === "string") return timing;
  const columns = r.proplist ?? ["state", "error"];
  const fields = r.progress_file
    ? [...new Set([...columns, "state", "error"])]
    : r.as_value && !columns.includes("error")
      ? [...columns, "error"]
      : columns;
  const cmd = new Cmd(cliMenu(r.action))
    .set("interface", names.join(","))
    .raw(r.duration ? undefined : "once")
    .opt("duration", timing.windowMs && `${timing.windowMs}ms`)
    .opt("interval", timing.stepMs && `${timing.stepMs}ms`)
    .opt("freeze-frame-interval", timing.refreshMs && `${timing.refreshMs}ms`)
    .raw(r.without_paging ? "without-paging" : undefined)
    .raw(r.as_value && !r.progress_file ? "as-value" : undefined)
    .opt("proplist", r.progress_file || hasMonitorOptions(r) ? fields.join(",") : undefined);
  // Bind the file switches in the preview before checking confirmation.
  const log = r.progress_file && progressFileCommand(cmd, r.progress_file, r.append);
  const simple = !log && !Array.isArray(r.interface) && !hasMonitorOptions(r);
  const target = simple ? `${r.action} ${names[0]}` : cmd.build();
  if (confirmation !== undefined && confirmation !== target)
    return "Error: Confirm the exact CMR target.";
  for (const name of names) {
    const check = new Cmd("/interface print count-only where").set("name", name);
    const matches = (await executeMikrotikCommand(check.build(), ctx)).trim();
    if (matches === "1") continue;
    const lists = new Cmd("/interface list print count-only where").set("name", name);
    if (
      matches !== "0" ||
      !Array.isArray(r.interface) ||
      (await executeMikrotikCommand(lists.build(), ctx)).trim() !== "1"
    )
      return "Error: Expected one named interface. For interface lists supply an array and review membership.";
  }
  if (!confirmation) return `Preview only. ${cmd.build()}. Confirm ${target}`;
  if (log && r.progress_file)
    return privateSample(log, ctx, r.progress_file, "pairing", r.as_value);
  const raw = await executeMikrotikCommand(r.as_value ? cmd.jsonResult(true) : cmd.build(), ctx, {
    maxMs: 30000,
  });
  const failure = "Error: CMR pairing unconfirmed. Verify state before retrying.";
  if (looksLikeError(raw) || /"error"\s*:\s*"[^"]+|^\s*error:\s*\S/im.test(raw)) return failure;
  if (r.as_value) return monitorJSON(raw, columns, failure);
  if (hasMonitorOptions(r)) return redactSecrets(raw).trim().slice(0, 4096) || failure;
  return "Request accepted. Verify CMR status before retrying.";
}
const cmrInput = {
  request: z.discriminatedUnion("action", [
    cmrStatus,
    z.strictObject({
      action: z.literal("/cmr/client/pair"),
      controller_address: z
        .string()
        .min(1)
        .max(255)
        .regex(/^[A-Za-z0-9_.:%-]+$/)
        .describe("Exact active or sole pending controller address, verified before approval."),
      ...cmrPairOptions,
      proplist: z.array(z.enum(cmrPairFields["/cmr/client"])).min(1).max(2).optional(),
    }),
    z.strictObject({
      action: z.literal("/cmr/device/pair"),
      id: stableId.optional(),
      labels: cmrLabels.optional(),
      ...cmrPairOptions,
      proplist: z.array(z.enum(cmrPairFields["/cmr/device"])).min(1).max(2).optional(),
    }),
    cmrPush,
    z.strictObject({
      action: z.enum(["/cmr/layout/add-devices", "/cmr/layout/rebuild-links"]),
      id: stableId,
      device_id: stableId.optional(),
      devices: z
        .array(stableId)
        .min(1)
        .max(16)
        .optional()
        .describe("Explicit device IDs instead of device_id or labels."),
      labels: cmrLabels.optional(),
    }),
    z.strictObject({ action: z.literal("/cmr/upgrade/job/run-next"), id: stableId }),
    z.strictObject({
      action: z.literal("/cmr/device/reboot"),
      id: stableId.optional(),
      labels: cmrLabels.optional(),
    }),
    z.strictObject({
      action: z.literal("/cmr/device/upgrade"),
      id: stableId.optional(),
      labels: cmrLabels.optional(),
      ...cmrExecution,
      channel: z
        .enum(["long-term", "stable", "testing", "development"])
        .or(z.string().regex(/^7\.\d+(?:\.\d+)?$/))
        .optional(),
      schedule_time: z
        .string()
        .regex(/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:@(sun|mon|tue|wed|thu|fri|sat))?$/)
        .optional(),
      packages: z
        .array(z.string().regex(/^[a-z0-9-]{1,64}$/))
        .min(1)
        .max(64)
        .optional(),
    }),
  ]),
  confirm_target: z
    .string()
    .optional()
    .describe("Repeat the exact target from the preview after reviewing the operation."),
};

const cmrResult = z.object({
  ".id": stableId,
  device: z.string().min(1),
  status: z.string().min(1),
  output: z.string().optional(),
});
async function runCmrStatus(
  r: z.infer<typeof cmrStatus>,
  confirmation: string | undefined,
  ctx: ToolContext,
) {
  if (!r.numbers && !r.labels) return "Error: Choose CMR device IDs or labels.";
  const ids = new Set(r.numbers?.map((id) => id.toUpperCase()));
  if (r.numbers && ids.size !== r.numbers.length) return "Error: Duplicate CMR device ID.";
  // On 7.26rc4, labels alone fail with as-value unless numbers is explicitly empty.
  const cmd = new Cmd("/cmr device run-script")
    .set("numbers", r.numbers?.join(",") ?? "")
    .opt("labels", r.labels)
    // A slash-separated script is parsed as syntax unless it is explicitly quoted.
    .raw(`script=${quoted(r.script)}`)
    .opt("order", r.order)
    .opt("strategy", r.strategy)
    .opt("fail-policy", r.fail_policy)
    .set("timeout", r.timeout ?? "5s")
    .set("duration", "25s")
    .set("proplist", "device,status,output")
    .raw("as-value");
  if (confirmation !== undefined && confirmation !== cmd.build())
    return "Error: Confirm the exact CMR status command and selection.";
  for (const id of r.numbers ?? []) {
    if (
      (await countById(
        "/cmr device",
        id,
        ctx,
        "(controller or (connected and !pending and !remote-pending))",
      )) !== 1
    )
      return "Error: Expected a controller or a connected, paired CMR device for each ID.";
  }
  if (!confirmation)
    return `Preview only. Labels select current members at execution time. Confirm ${cmd.build()}`;
  try {
    const reply = await executeMikrotikCommand(cmd.jsonResult(true), ctx, { maxMs: 30000 });
    const raw: unknown = JSON.parse(reply);
    const rows = z
      .array(cmrResult)
      .min(1)
      .parse(Array.isArray(raw) ? raw : [raw]);
    const seen = new Set<string>();
    for (const row of rows) {
      const id = row[".id"].toUpperCase();
      if (seen.has(id) || (ids.size && !ids.has(id)))
        return "Error: Unexpected CMR result IDs. Verify the device list.";
      seen.add(id);
      if (row.output !== undefined) row.output = redactSecrets(row.output);
    }
    const missing = r.labels ? [] : [...ids].filter((id) => !seen.has(id));
    const text = JSON.stringify({ untrusted_results: rows, missing });
    if (text.length > 8192)
      return "Error: CMR results exceed 8192 characters. Select fewer devices.";
    return { text, isError: missing.length > 0 || rows.some((row) => row.status !== "success") };
  } catch {
    return "Error: No verified CMR status result. Check selection, package and connectivity.";
  }
}

type PairRequest = Extract<
  z.infer<typeof cmrInput.request>,
  { action: "/cmr/client/pair" | "/cmr/device/pair" }
>;
/** Approve only the reviewed peer selection and distinguish local approval from a completed pairing. */
async function pairCmr(r: PairRequest, confirmation: string | undefined, ctx: ToolContext) {
  const columns = r.proplist ?? ["status"];
  if (new Set(columns).size !== columns.length) return "Error: Select distinct pairing columns.";
  const timing = monitorTiming(r.duration ?? "5s", undefined, r.freeze_frame_interval);
  if (typeof timing === "string") return timing;
  if (timing.refreshMs && timing.windowMs && timing.refreshMs > timing.windowMs)
    return "Error: Set freeze_frame_interval within the pairing duration.";
  const auth = r.password !== undefined;
  if (auth !== (r.username !== undefined)) return "Error: Supply both credentials or neither.";
  const cmd = new Cmd(cliMenu(r.action));
  let target: string;
  if (r.action === "/cmr/client/pair") {
    target = r.controller_address;
  } else if (r.labels !== undefined) {
    if (r.id !== undefined || auth)
      return "Error: Pair labels separately without an ID or credentials.";
    target = `labels=${r.labels}`;
    // RouterOS 7.26rc4 resolves labels only with an explicit empty numbers selector.
    cmd.set("numbers", "").set("labels", r.labels);
  } else {
    if (!r.id) return "Error: Specify one CMR device ID or a reviewed label selector.";
    target = r.id;
    cmd.set("numbers", r.id);
  }
  const expected = [r.action, target, auth ? "authenticated" : "local"].join(" ");
  if (confirmation !== undefined && confirmation !== expected)
    return "Error: Confirm the exact CMR peer and approval mode.";
  if (r.action === "/cmr/client/pair") {
    const active = await executeMikrotikCommand(
      new Cmd(":put [/cmr client get controller-address]").build(),
      ctx,
    );
    if (!active.trim()) {
      // While waiting for local confirmation, 7.26 can expose the peer only in pairing-status.
      const state = new Cmd("/cmr client print as-value");
      const raw = await executeMikrotikCommand(state.jsonResult(true), ctx);
      try {
        const pending = z
          .object({
            "controller-addresses": z.tuple([z.literal(r.controller_address)]),
            "pairing-status": z.tuple([z.string().startsWith(`${r.controller_address}: `)]),
            status: z.string(),
          })
          .parse(JSON.parse(raw));
        if (!pending.status.split(",").includes("waiting-for-pairing"))
          return "Error: No pending CMR pairing.";
      } catch {
        return "Error: Verify one configured and pending CMR controller before approval.";
      }
    } else if (active.trim() !== r.controller_address)
      return "Error: Active controller address did not match.";
    else if (auth) {
      const configured = await executeMikrotikCommand(
        new Cmd(":put [:tostr [/cmr client get controller-addresses]]").build(),
        ctx,
      );
      if (configured.trim() !== r.controller_address)
        return "Error: Verify a single configured controller before sending credentials.";
    }
  } else if (r.id && (await countById("/cmr device", r.id, ctx)) !== 1)
    return "Error: Expected one CMR device.";
  if (!confirmation)
    return `Preview only. This approves pairing locally. Verify the remote peers and confirm ${expected}`;
  cmd
    .opt("username", r.username)
    .opt("password", r.password)
    .set("duration", r.duration ? `${timing.windowMs}ms` : "5s")
    .opt("freeze-frame-interval", timing.refreshMs && `${timing.refreshMs}ms`)
    .raw(r.without_paging ? "without-paging" : undefined)
    .set("proplist", [...new Set([...columns, "status"])].join(","))
    .raw("as-value");
  const failure = "Error: CMR pairing unconfirmed. Verify both peers before retrying.";
  try {
    const result = await executeMikrotikCommand(cmd.jsonResult(true), ctx, { maxMs: 12000 });
    if (looksLikeError(result)) return failure;
    const raw: unknown = JSON.parse(result);
    const rows = z
      .array(z.record(z.string(), z.string()))
      .min(1)
      .parse(Array.isArray(raw) ? raw : [raw]);
    if (rows.some((row) => !row.status?.trim() || columns.some((key) => !row[key]?.trim())))
      return failure;
    if (r.action === "/cmr/client/pair") {
      if (rows.length !== 1 || (rows[0]!.address && rows[0]!.address !== r.controller_address))
        return failure;
    } else if (r.id && (rows.length !== 1 || rows[0]![".id"]?.toUpperCase() !== r.id.toUpperCase()))
      return failure;
    if (
      rows.some((row) =>
        /failed|failure|denied|invalid|rejected|wrong password|error/i.test(row.status!),
      )
    )
      return "Error: CMR pairing rejected. Inspect peer status before retrying.";
    if (hasMonitorOptions(r)) {
      // Check the original values before JSON escaping can disguise an echoed credential.
      if (
        auth &&
        rows.some((row) =>
          columns.some((key) => row[key]!.includes(r.password!) || row[key]!.includes(r.username!)),
        )
      )
        return failure;
      const samples = rows.map((row) =>
        Object.fromEntries(columns.map((key) => [key, redactSecrets(row[key]!)])),
      );
      const text = r.as_value
        ? JSON.stringify(Array.isArray(raw) ? samples : samples[0])
        : samples
            .map((sample) =>
              Object.entries(sample)
                .map(([k, v]) => `${k}: ${v}`)
                .join("\n"),
            )
            .join("\n\n");
      return text.length > 8192 ? failure : text;
    }
    return "CMR pairing requested. Check pairing status on both peers. Local approval alone does not establish a connection.";
  } catch {
    return failure;
  }
}

const taskInput = {
  source: statusCommand,
  file_name: z
    .string()
    .regex(/^mcp-task-[A-Za-z0-9_-]{1,48}\.txt$/)
    .optional()
    .describe(
      "Router-local mcp-task-<label>.txt. Omit for a terminal snapshot without a file. Use a new name unless explicitly appending.",
    ),
  copy_from: stableId
    .optional()
    .describe(
      "Fresh .id of a completed task with the same permitted source. The output filename and options come from this request.",
    ),
  switch_to: z
    .boolean()
    .optional()
    .describe(
      "Return the final screen in a separate SSH terminal. Defaults to true without file_name and false with a file. Does not switch an existing Shell session.",
    ),
  append: z.boolean().default(false),
  save_interval: z
    .string()
    .trim()
    .max(128)
    .refine((v) => {
      const ns = routerOSDurationNanos(v);
      return (
        ns !== null &&
        ns >= 10_000_000_000n &&
        ns <= 3_600_000_000_000n &&
        ns % 1_000_000_000n === 0n
      );
    }, "Use 10s through 1h in whole seconds.")
    .optional()
    .describe(
      "File autosave interval from 10s to 1h in whole seconds. Defaults to 10s. RouterOS reads 1:00 as one hour.",
    ),
  max_lines: z.int().min(64).max(4096).default(128),
  max_size: z
    .int()
    .min(16384)
    .max(1048576)
    .optional()
    .describe("File limit in bytes. Defaults to 65536. This tool caps it at 1 MiB."),
  save_timestamp: z
    .boolean()
    .optional()
    .describe("Add timestamps to the file. Defaults to true with file_name."),
  no_header_paging: z.boolean().default(true),
  confirm_target: z
    .string()
    .optional()
    .describe("Repeat the exact device and command confirmation from the preview."),
};

export const itemTools: ToolModule = [
  defineTool({
    name: "control_routeros_shell",
    title: "Switch tasks, quit or open a Telnet client in a RouterOS shell",
    annotations: { ...DANGEROUS, openWorldHint: true },
    description:
      "Send /task next (Ctrl+T), /quit (including Enter), /system telnet (address, optional port and vrf) or /tool mac-telnet (host, optional interface on RouterOS 7.22+) in the selected interactive Shell pane. Match the exact target approved in the pane. Use Telnet only on trusted networks. Login stays in the pane. Do not send credentials. Get a single-use token for this command from Shell controls in the dashboard. Expires in 60 seconds or when the pane changes. Never supply the dashboard or session token. Returns dispatch status only. Check the pane for the outcome.",
    inputSchema: {
      ...shellActionFields,
      token: z.uuid().describe("Single-use code from Shell controls on the selected router."),
    },
    async handler({ command, token, ...target }, ctx) {
      const line = shellActionCommand(command, target);
      if (!line)
        return "Error: Use address, port and vrf only with Telnet, host and interface only with MAC Telnet. Other controls take no target.";
      return executeMikrotikCommand(line, ctx, { shellToken: token });
    },
  }),
  defineTool({
    name: "add_routeros_task",
    title: "View or save a RouterOS task snapshot",
    annotations: DANGEROUS,
    description:
      "Start /task add over SSH with one fixed, finite status command. Omit file_name to view the completed screen without saving a file. Supply file_name to save output and switch_to=true to also view it. Copying and file options require file_name. No arbitrary scripts. Files persist after logout. Use a unique file name. Append requires an existing task file and can rotate it at max_size. Omit confirm_target to preview. Unavailable in Safe Mode. Check the file separately for the command result.",
    inputSchema: taskInput,
    async handler(input, ctx) {
      const a = z.object(taskInput).parse(input);
      const view = a.switch_to ?? !a.file_name;
      if (
        !a.file_name &&
        (!view ||
          a.copy_from ||
          a.append ||
          a.save_interval !== undefined ||
          a.max_size !== undefined ||
          a.save_timestamp !== undefined)
      )
        return "Error: Supply file_name for copy_from, append, save_interval, max_size, save_timestamp or switch_to=false.";
      const cmd = new Cmd("/task add")
        .opt("copy-from", a.copy_from)
        .set("source", a.source)
        .opt("file-name", a.file_name)
        .opt("save-interval", a.file_name ? (a.save_interval ?? "10s") : undefined)
        .set("max-lines", a.max_lines)
        .opt("max-size", a.file_name ? (a.max_size ?? 65536) : undefined)
        .switch("switch-to", view || undefined)
        .switch("append", a.append || undefined)
        .switch("save-timestamp", a.file_name && a.save_timestamp !== false ? true : undefined)
        .switch("no-header-paging", a.no_header_paging || undefined)
        .build();
      const target = [ctx.device ?? "default", cmd];
      let copyCheck: string | undefined;
      if (a.copy_from) {
        const original = new Cmd("/task find where")
          .set(".id", a.copy_from)
          .raw("and terminated and !current and")
          .set("source", a.source);
        const serial = await readTaskSerial(original, ctx);
        if (!/^\d{1,10}$/.test(serial))
          return "Error: Expected a completed task matching the selected status command.";
        target.push(serial);
        original.raw("and").set("task-id", serial);
        copyCheck = `&& ([:len [${original.build()}]]=1)`;
      }
      const confirmation = JSON.stringify(target);
      if (a.confirm_target === undefined)
        return JSON.stringify({ command: cmd, confirm_target: confirmation });
      if (a.confirm_target !== confirmation)
        return "Error: Confirm the exact task preview for this device.";
      if (!a.file_name) {
        // Only the completed screen belongs to this PTY. Its row ID can be reused after disconnect.
        const screen = await executeMikrotikCommand(cmd, ctx, { taskPty: "view", maxMs: 25000 });
        if (!screen.trim() || looksLikeError(screen))
          return "Error: Could not confirm a completed task view.";
        return JSON.stringify({ started: true, untrusted_view: redactSecrets(screen) });
      }
      // RouterOS stores file-name without .txt and keeps completed tasks briefly.
      const filename = a.file_name.slice(0, -4);
      const check = new Cmd("/file print count-only where").set("name", a.file_name).build();
      if ((await executeMikrotikCommand(check, ctx)).trim() !== (a.append ? "1" : "0"))
        return "Error: Expected a new output file, or one existing file for append.";
      const find = new Cmd(":put [/task find where").set("file-name", filename).raw("]").build();
      if ((await executeMikrotikCommand(find, ctx)).trim())
        return "Error: Cannot verify an unused task name. Inspect /task or choose another name.";
      // PTY startup can take several seconds. Recheck both names at execution time.
      const guarded = new Cmd(":if (([:len [/file find where")
        .set("name", a.file_name)
        .raw(a.append ? "]]=1)" : "]]=0)")
        .raw("&& ([:len [/task find where")
        .set("file-name", filename)
        .raw(copyCheck ? `]]=0) ${copyCheck}) do={` : "]]=0)) do={")
        .raw(cmd)
        .raw('} else={ :put "task-conflict" }')
        .build();
      const output = await executeMikrotikCommand(guarded, ctx, {
        taskPty: view ? "view" : "add",
        maxMs: 25000,
      });
      if (view ? !output.trim() : !output.includes(`Executing "${a.source}" in the background.`))
        return "Error: Could not confirm task launch. Inspect /task and the output file before retrying.";
      const match = new Cmd(":put [/task find where")
        .set("file-name", filename)
        .raw("and")
        .set("source", a.source)
        .raw("]")
        .build();
      const id = (await executeMikrotikCommand(match, ctx)).trim();
      if (!stableId.safeParse(id).success)
        return "Error: Task launch acknowledged but no unique task verified. Inspect the file before retrying.";
      return JSON.stringify({
        id,
        file_name: a.file_name,
        started: true,
        ...(view ? { untrusted_view: redactSecrets(output) } : {}),
        file_present: (await executeMikrotikCommand(check, ctx)).trim() === "1",
      });
    },
  }),
  defineTool({
    name: "manage_cmr_operation",
    title: "Pair CMR peers, edit a layout or maintain a CMR device",
    annotations: DANGEROUS,
    description:
      "Run one fixed status command via /cmr/device/run-script, pair trusted CMR peers, open physical pairing, add or relink devices on a layout, reboot or upgrade managed devices, or advance an upgrade job. Pairing grants local approval. Credentials require one trusted peer. Review label membership, backups and recovery before group changes. Omit confirm_target to preview. For status commands, labels, device lists or ordered upgrades, confirm the full preview command. Labels select current members at execution time.",
    inputSchema: cmrInput,
    async handler(input, ctx) {
      const { request: r, confirm_target } = z.object(cmrInput).parse(input);
      if (r.action === "/cmr/client/pair" || r.action === "/cmr/device/pair")
        return pairCmr(r, confirm_target, ctx);
      if ("fail_policy" in r && r.fail_policy === "continue-order" && !r.order)
        return "Error: continue-order requires order.";
      if (r.action === "/cmr/device/run-script") return runCmrStatus(r, confirm_target, ctx);
      if ("interface" in r) return pushCmrButton(r, confirm_target, ctx);
      const cmd = new Cmd(cliMenu(r.action));
      const layout =
        r.action === "/cmr/layout/add-devices" || r.action === "/cmr/layout/rebuild-links";
      const labels = "labels" in r ? r.labels : undefined;
      const devices = layout ? (r.devices ?? (r.device_id ? [r.device_id] : undefined)) : undefined;
      if (layout) {
        if ([r.devices, r.device_id, labels].filter((v) => v !== undefined).length !== 1)
          return "Error: Choose one device_id, devices list or labels for the layout.";
        if (devices && new Set(devices.map((id) => id.toUpperCase())).size !== devices.length)
          return "Error: Duplicate CMR device ID.";
      }
      if (
        (r.action === "/cmr/device/reboot" || r.action === "/cmr/device/upgrade") &&
        Boolean(r.id) === Boolean(labels)
      )
        return "Error: Choose one device ID or labels.";
      cmd.opt(r.action === "/cmr/upgrade/job/run-next" ? "number" : "numbers", r.id);
      cmd.opt("devices", devices?.join(",")).opt("labels", labels);
      if (r.action === "/cmr/device/upgrade")
        cmd
          .opt("order", r.order)
          .opt("channel", r.channel)
          .opt("schedule-time", r.schedule_time)
          .opt("strategy", r.strategy)
          .opt("fail-policy", r.fail_policy)
          .opt("packages", r.packages?.join(","));
      const full =
        labels || (layout && r.devices) || (r.action === "/cmr/device/upgrade" && r.order);
      const target = full
        ? cmd.build()
        : [r.action, r.id, layout ? r.device_id : undefined].filter(Boolean).join(" ");
      if (confirm_target !== undefined && confirm_target !== target)
        return "Error: Confirm the exact CMR target.";
      if (r.id) {
        const path = cliMenu(r.action.slice(0, r.action.lastIndexOf("/")));
        if ((await countById(path, r.id, ctx)) !== 1) return "Error: Expected one CMR row.";
      }
      for (const device of devices ?? [])
        if ((await countById("/cmr device", device, ctx)) !== 1)
          return "Error: Expected one layout device.";
      if (!confirm_target) return `Preview only. ${cmd.build()}. Confirm ${target}`;
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 });
      return looksLikeError(result)
        ? "Error: CMR command rejected. Verify package, target and permissions."
        : "Request accepted. Verify CMR status before retrying.";
    },
  }),
  defineTool({
    name: "read_routeros_dashboard",
    title: "Read a RouterOS dashboard or CMR device list",
    annotations: READ,
    description:
      "Read system or Wi-Fi summaries, Wi-Fi events or clients, or devices covered by one CMR alert, upgrade rule or job. For Wi-Fi use id with one stable ID, a list of IDs or all. For Wi-Fi history use duration to sample for up to 5s (default 1s) and time to filter past events. For dashboard show, read once by default or set duration for up to 5s of text samples. Set proplist or as_value inside request. Use a single stable ID for CMR rows. Wi-Fi logs and client statistics require authorized_network=true. For CMR logs a label selector can replace the ID. Logs may include client addresses. Output is capped at 8192 characters.",
    inputSchema: dashboardInput,
    async handler(input, ctx) {
      const { request: r } = z.object(dashboardInput).parse(input);
      const cmd = new Cmd(cliMenu(r.action));
      const history =
        r.action === "/interface/wifi/dashboard/show-clients" ||
        r.action === "/interface/wifi/dashboard/show-logs"
          ? r
          : undefined;
      const timing =
        history && monitorTiming(history.duration, undefined, history.freeze_frame_interval);
      if (typeof timing === "string") return timing;
      let columns: string[] = [];
      if (history && timing) {
        const spec = wifiHistoryFields[history.action]!;
        columns = history.proplist ?? spec.defaults.split(" ");
        const allowed = spec.values.split(" ");
        if (
          new Set(columns).size !== columns.length ||
          columns.some((key) => !allowed.includes(key))
        )
          return "Error: Choose distinct Wi-Fi history columns for this action.";
        if (timing.refreshMs && timing.refreshMs > (timing.windowMs ?? 1000))
          return "Error: Frame interval exceeds the history sampling duration.";
      }
      if ("time_start" in r && r.action !== "/cmr/device/wifi-logs" && r.time_start && r.time_end) {
        const start = wifiLogDate(r.time_start),
          end = wifiLogDate(r.time_end);
        if (start !== null && end !== null && start > end)
          return "Error: time_start is after time_end.";
      }
      if (r.action === "/cmr/device/wifi-logs" && Boolean(r.id) === Boolean(r.labels))
        return "Error: Choose one CMR ID or labels.";
      if ("id" in r && r.id) {
        if (r.action.startsWith("/interface/wifi/")) {
          if (!(await selectDashboardInterfaces(cmd, r.id, ctx)))
            return "Error: Select distinct Wi-Fi interfaces from a fresh listing.";
        } else {
          const path = cliMenu(r.action.slice(0, r.action.lastIndexOf("/")));
          if (typeof r.id !== "string" || (await countById(path, r.id, ctx)) !== 1)
            return "Error: Expected one dashboard target.";
          cmd.set(r.action === "/cmr/device/wifi-logs" ? "numbers" : "number", r.id);
        }
      }
      if (
        (r.action === "/system/dashboard/show" || r.action === "/interface/wifi/dashboard/show") &&
        hasMonitorOptions(r)
      ) {
        const sample = await readMonitor(
          r.action.slice(0, r.action.lastIndexOf("/")),
          { ...r, id: undefined },
          ctx,
          {
            show: cmd,
          },
        );
        if (sample.length <= 8192) return sample;
        return r.as_value
          ? "Error: Dashboard JSON exceeds 8192 characters. Select fewer fields."
          : sample.slice(0, 8192);
      }
      if (r.action === "/cmr/device/wifi-logs") cmd.opt("labels", r.labels);
      switch (r.action) {
        case "/cmr/alert/show-devices":
          cmd.bool("on-only", r.on_only);
          break;
        case "/cmr/upgrade/show-devices":
          cmd.bool("only-upgradable", r.only_upgradable);
          break;
        case "/cmr/device/wifi-logs":
        case "/interface/wifi/dashboard/show-logs":
        case "/interface/wifi/dashboard/show-clients":
          cmd
            .opt("address", r.address)
            .opt("bssid", r.bssid)
            .opt("event", r.event)
            .opt("time", r.time)
            .opt("time-start", r.time_start?.replace(/(\d)T(\d)/, "$1 $2"))
            .opt("time-end", r.time_end?.replace(/(\d)T(\d)/, "$1 $2"));
          break;
      }
      if (history && timing) {
        // These dashboards stream even on an empty table. The time filter does not stop them.
        cmd
          .set("duration", timing.windowMs ? `${timing.windowMs}ms` : "1s")
          .opt("freeze-frame-interval", timing.refreshMs && `${timing.refreshMs}ms`)
          .raw(history.without_paging ? "without-paging" : undefined);
        const failure = "Error: Dashboard unavailable. Verify package and target.";
        if (history.as_value) {
          const raw = await executeMikrotikCommand(
            cmd.raw("as-value").set("proplist", columns.join(",")).jsonResult(true),
            ctx,
            { maxMs: 10000 },
          ).catch(() => "");
          if (raw.trim() === "null") return "[]";
          const sample = monitorJSON(raw, columns, failure, "table");
          return sample.length <= 8192
            ? sample
            : "Error: Dashboard JSON exceeds 8192 characters. Narrow the history range or select fewer columns.";
        }
        const rows = await projectedRows(cmd, columns, ctx);
        if (!rows) return failure;
        if (!rows.length) return "No matching Wi-Fi dashboard entries.";
        const notice = "[truncated]";
        let text = "";
        for (const row of rows) {
          const line = redactSecrets(JSON.stringify(row));
          if (text.length + line.length + 1 + notice.length > 8192) return text + notice;
          text += `${line}\n`;
        }
        return text.trimEnd();
      }
      if (r.action.endsWith("/show") || r.action === "/cmr/device/wifi-logs") cmd.raw("once");
      else cmd.raw("without-paging");
      const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
      return !raw.trim() || looksLikeError(raw)
        ? "Error: Dashboard unavailable. Verify package and target."
        : redactSecrets(raw).slice(0, 8192);
    },
  }),
  defineTool({
    name: "check_routeros_image_update",
    title: "Check for an app or container update",
    annotations: WRITE,
    description:
      "Ask the configured registry about one app or container by stable ID. Always validates the TLS certificate. Does not install or restart the image.",
    inputSchema: imageUpdateInput,
    async handler(input, ctx) {
      const { menu, id } = z.object(imageUpdateInput).parse(input);
      if ((await countById(menu, id, ctx)) !== 1) return "Error: Expected one app or container.";
      const cmd = new Cmd(`${menu} check-update`)
        .set(menu === "/app" ? "numbers" : "number", id)
        .bool("check-certificate", true);
      const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 });
      if (looksLikeError(raw))
        return "Error: Update check rejected. Verify image source, version and registry trust.";
      return raw.trim()
        ? redactSecrets(raw).slice(0, 4096)
        : "Update check requested. Refresh the image status.";
    },
  }),
  defineTool({
    name: "set_routeros_access_enabled",
    title: "Enable or Disable One Service Account or SNMP Community",
    annotations: DANGEROUS,
    description:
      "Grant or suspend access for one PPP, HotSpot, SMB, User Manager or Back To Home user, or one SNMP community. Review permissions and recovery access first. Use list_back_to_home_users for Back To Home and read_routeros_table elsewhere. Omit confirm_target to preview locally. Changing account state may leave existing sessions active.",
    inputSchema: accessInput,
    async handler(input, ctx) {
      const a = z.object(accessInput).parse(input);
      const target = `${ctx.device ?? "default"} ${a.menu}/${a.enabled ? "enable" : "disable"} ${a.id}`;
      if (a.confirm_target === undefined)
        return `Preview only. To change access supply confirm_target: ${target}`;
      if (a.confirm_target !== target) return "Error: Confirm the exact access change.";
      return changeState(a, ctx);
    },
  }),
  defineTool({
    name: "set_routeros_item_enabled",

    title: "Enable or Disable a RouterOS Table Entry",
    annotations: DESTRUCTIVE,
    description:
      "Toggle one entry in a supported menu, including interface lists, Wi-Fi access rules, DNS adlists, DHCP servers, routing and IP services. Confirm the ID, device and menu first. For Dude-managed rows also check the downstream device. Service and provisioning changes may affect other hosts. Changes can interrupt connectivity. Checks disabled state before and after the operation.",
    inputSchema: stateInput,
    async handler(input, ctx) {
      const a = z.object(stateInput).parse(input);
      if (!a.confirm) return "Error: Explicit confirmation required.";
      return changeState(a, ctx);
    },
  }),
  defineTool({
    name: "move_routeros_item",

    title: "Move a RouterOS Entry Before Another",
    annotations: DESTRUCTIVE,
    description:
      "Reorder one item using two stable IDs from the same supported ordered table. Covers simple queues, DNS static, bridge ports, VRFs, routing rules and filters, IPsec policies, Wi-Fi access lists and more. Can change policy precedence. Verifies adjacency after moving.",
    inputSchema: moveInput,
    async handler(input, ctx) {
      const a = moveSchema.parse(input);
      return moveBefore(a, ctx);
    },
  }),
  defineTool({
    name: "monitor_routeros_item",

    title: "Read RouterOS monitor samples",
    annotations: READ,
    description:
      "Read once by default, or supply duration for up to 5s of text samples on RouterOS 7. Use as_value for one JSON object. Use describe_routeros_fields with operation=monitor to choose proplist. Omit id for /interface/ethernet/switch/l3hw-settings and its advanced submenu, /interface/ethernet/switch/qos, /ip/traffic-flow, /queue, /radius/incoming, /system/resource, /user-manager. For all other supported menus provide exactly one .id. For an OpenVPN client use monitor_ovpn_client.",
    inputSchema: monitorInput,
    async handler(input, ctx) {
      const a = z.object(monitorInput).parse(input);
      return readMonitor(a.menu, a, ctx);
    },
  }),
  saveDiagnosticFile,
  defineTool({
    name: "reset_routeros_counters",

    title: "Reset selected RouterOS counters",
    annotations: DESTRUCTIVE,
    description:
      "Discard counters on one row (including supported switch ports and switch rules), all rows of a supported table or a global relay/RADIUS counter. Read values first. Global menus: /ip/dhcp-relay, /ipv6/dhcp-relay, /radius/incoming. Use reset_firewall_rule_counters for IP firewall rules and reset_interface_counters for generic interfaces.",
    inputSchema: counterInput,
    async handler(input, ctx) {
      const { menu, scope, id, confirm } = z.object(counterInput).parse(input);
      if (!confirm) return "Error: Confirm the loss of counter history.";
      const global = globalCounterMenus.some((x) => x === menu);
      if (global !== (scope === "global") || (scope === "item") !== Boolean(id))
        return "Error: Counter scope or ID does not match the menu.";
      if (scope === "all" && !allCounterMenus.some((x) => x === menu))
        return "Error: This menu does not support resetting all rows.";
      const path = cliMenu(menu);
      const cmd = new Cmd(path + (scope === "all" ? " reset-counters-all" : " reset-counters"));
      if (id) {
        if ((await countById(path, id, ctx)) !== 1)
          return "Error: Could not identify the selected row.";
        cmd.set("numbers", id);
      }
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      return looksLikeError(result)
        ? "Error: RouterOS rejected counter reset."
        : "Counter reset accepted. Read counters again to check current traffic.";
    },
  }),
  defineTool({
    name: "remove_routeros_item",

    title: "Remove a single confirmed RouterOS row",
    annotations: DANGEROUS,
    description:
      "Permanently remove one existing table item, including network configuration, Wi-Fi, routing, service, package-specific and account records. Can destroy data, revoke access, end a session or break connectivity. Check device, menu, backups and ID before confirming. For /dude/ros menus check the managed device too. Use read_routeros_table first. Only unused inactive ports, terminated non-current tasks and the last slave APN on an LTE modem can be removed from those menus. Wireless registration or remote CAP removal can interrupt management and client access. Use confirm_target=preview first for these sessions. No row numbers, expressions or bulk deletion.",
    inputSchema: removalInput,
    async handler(input, ctx) {
      const { menu, id, confirm_target } = z.object(removalInput).parse(input);
      if (menu === "/task") return changeTask("remove", id, confirm_target, ctx);
      if (wirelessSessionMenus.some((entry) => entry === menu))
        return removeWirelessSession(menu, id, confirm_target, ctx);
      const path = cliMenu(menu);
      if (menu === "/tool/netinstall/devices") {
        const mac = confirm_target.split(" ")[2];
        if (!mac || !z.mac().safeParse(mac).success || confirm_target !== `${menu} ${id} ${mac}`)
          return "Error: Confirm the Netinstall devices menu, ID and current MAC separated by spaces.";
        // BOOTP records can change between requests. Match both selectors in the removal command.
        const match = new Cmd(`${path} find where`)
          .set(".id", id)
          .raw("and")
          .set("mac-address", mac);
        const forget = new Cmd(
          `:local hits [${match.build()}]; :if ([:len $hits]=1) do={ ${path} remove numbers=$hits; :put "removed" }`,
        );
        const reply = await executeMikrotikCommand(forget.build(), ctx).catch(() => "");
        if (reply.trim() !== "removed" || (await countById(path, id, ctx).catch(() => null)) !== 0)
          return "Error: Netinstall record removal unconfirmed. Refresh the device list before retrying.";
        return "Removal verified. Check install-once rules before the next Etherboot request.";
      }
      if (confirm_target !== `${menu} ${id}`)
        return "Error: Confirm the exact menu and ID before removal.";
      if ((await countById(path, id, ctx, removalFilters[menu])) !== 1)
        return "Error: Expected one accessible, removable row. Refresh the table.";
      const result = await executeMikrotikCommand(
        new Cmd(`${path} remove`).set("numbers", id).build(),
        ctx,
      );
      if (looksLikeError(result)) return "Error: RouterOS rejected removal.";
      return (await countById(path, id, ctx)) === 0
        ? "Removal verified."
        : "Error: Removal unconfirmed. Refresh the table before any retry.";
    },
  }),
  defineTool({
    name: "run_routeros_item_action",
    title: "Request one named RouterOS maintenance action",
    annotations: DANGEROUS,
    description:
      "Select one existing row. For /user-manager/user-profile/activate-user-profile, preview the assignment first. Activation can start validity immediately and change limits on connected sessions. For /task/terminate, pass the current .id from read_routeros_table as id. The tool detects number or legacy id and verifies task-id again before termination. For /interface/wifi/liberate, select a dynamic Wi-Fi ID from read_routeros_table. All interfaces of that network on this device become static, including the MLD. Future network updates no longer apply to them. Use a wired management connection. Supports task termination, power-line pairing and reset, fixed CMR alert and upgrade operations, package, disk, wireless, certificate, access, DHCP, interface and routing actions. For /routing/stats/process/kill, use read_routeros_table first. Only an abandoned non-main process is eligible. Actions may disrupt service, overwrite configuration or revoke access. Omit confirm_target to check the selected action and ID without executing the action. Verify the device and row before confirming. No bulk selectors.",
    inputSchema: itemActionInput,
    async handler(input, ctx) {
      const { action, id, confirm_target } = z.object(itemActionInput).parse(input);
      if (action === "/user-manager/user-profile/activate-user-profile")
        return activateUserProfile(id, confirm_target, ctx);
      if (action === "/task/terminate") return changeTask("terminate", id, confirm_target, ctx);
      if (action === "/interface/wifi/liberate")
        return liberateWifiNetwork(id, confirm_target, ctx);
      if (action === "/routing/stats/process/kill")
        return cleanAbandonedProcess(id, confirm_target, ctx);
      const target = `${action} ${id}`;
      if (confirm_target !== undefined && confirm_target !== target)
        return "Error: Action confirmation does not match the selected target.";
      const path = cliMenu(action.slice(0, action.lastIndexOf("/")));
      if ((await countById(path, id, ctx)) !== 1)
        return "Error: Expected one accessible row. Refresh the table.";
      if (confirm_target === undefined)
        return `Target present. No action performed. Review the effect before confirming ${target}.`;
      const cmd = new Cmd(cliMenu(action)).set(itemSelectors(action)[0], id);
      const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 });
      if (looksLikeError(raw)) return "Error: RouterOS rejected the item action.";
      return `Request accepted for ${target}. Refresh the affected menu to verify completion. Do not retry an uncertain action automatically.`;
    },
  }),
  defineTool({
    name: "run_routeros_service_action",
    title: "Request a router-wide service operation",
    annotations: DANGEROUS,
    description:
      "Run one fixed global operation for EasyMesh pairing, switch QoS counters, CMR, app certificates, application traffic counters, fan detection, package sources, NTP, tracing, CRLs, MPLS, DNS, routing, proxy, TR-069, Dude database vacuum, User Manager, Netinstall or IoT (including Wiliot). Local package downloads default to stable releases without a reboot. No filters. Clear, flush and reset can discard all entries or settings. Tracing may collect sensitive diagnostics until stopped. Review service impact and backup first. Omit confirm_action for preview.",
    inputSchema: serviceActionInput,
    async handler(input, ctx) {
      const { action, confirm_action, download_beta, reboot_after_download, as_value } = z
        .object(serviceActionInput)
        .parse(input);
      const clearDevices = action === "/tool/netinstall/devices/clear";
      if (as_value !== undefined && !structuredServiceActions.has(action))
        return "Error: This service operation does not support as_value.";
      const download = action === "/system/package/local-update/download-all";
      if (!download && (download_beta !== undefined || reboot_after_download !== undefined))
        return "Error: Package download options apply only to local-update/download-all.";
      const target = reboot_after_download ? `${action} reboot` : action;
      if (clearDevices && confirm_action === undefined)
        return `Preview only. This clears every Netinstall BOOTP record. Check install-once rules and pending installations before confirming ${action}.`;
      if (confirm_action === undefined)
        return `Preview only. ${action} applies to the whole service on the selected device. Settings or records may be lost. Verify backups, scope and maintenance window before confirming.${download ? ` Include beta = ${download_beta ?? false}. Reboot = ${reboot_after_download ?? false}. Set confirm_action to "${target}".` : ""}`;
      if (confirm_action !== target) return `Error: Repeat the exact target "${target}".`;
      const cmd = new Cmd(cliMenu(action));
      if (download)
        cmd
          .bool("download-beta", download_beta ?? false)
          .bool("reboot-after-download", reboot_after_download ?? false);
      if (as_value) cmd.raw("as-value");
      const raw = await executeMikrotikCommand(
        !clearDevices && as_value ? cmd.jsonResult(true) : cmd.build(),
        ctx,
        {
          maxMs: 30000,
        },
      );
      if (looksLikeError(raw))
        return "Error: RouterOS rejected the service operation. Verify device support and permissions.";
      if (!clearDevices && as_value) return emptyActionResult(raw);
      if (clearDevices) {
        const count = await executeMikrotikCommand(
          "/tool netinstall devices print count-only",
          ctx,
        ).catch(() => "");
        if (count.trim() !== "0")
          return "Error: Netinstall list is not confirmed empty. Check for new BOOTP requests before retrying.";
        return as_value
          ? JSON.stringify({ remaining: 0 })
          : "Request accepted. Netinstall device list verified empty.";
      }
      return `Request accepted for ${action}. Verify service status before retrying.${action === "/system/rtrace/start" ? " Stop tracing with /system/rtrace/stop as soon as the diagnostic window ends." : ""}`;
    },
  }),
  defineTool({
    name: "diagnose_routeros_item",

    title: "Read bounded device diagnostics",
    annotations: READ,
    description:
      "Read one bounded CMR device dashboard or traffic sample, Wi-Fi meshpoint paths, disk traffic or SMART, file sync status, bonding slave status, CAPsMAN hardware or available channels, LTE capabilities or signal levels, wireless alignment quality or PPP modem model. Use a fresh .id from the corresponding menu. For CMR dashboard or apptraffic, labels may replace the ID to select a reviewed group. PPP client info also accepts user_command for signal quality or firmware revision. For monitor-traffic, monitor-slaves, cell-monitor and meshpoint-paths use duration, freeze_frame_interval, proplist, without_paging or as_value. Disk traffic and PPP info accept interval. PPP info masks IMSI, ICCID and serial numbers. LTE show-capabilities accepts as_value only. Discover columns with describe_routeros_fields using the verb as operation. No scans. May require specific drivers.",
    inputSchema: snapshotInput,
    async handler(input, ctx) {
      const { action, id, labels, max_age, max_age_seconds, once, user_command, ...sampling } = z
        .object(snapshotInput)
        .parse(input);
      const ppp = action === "/interface/ppp-client/info";
      const samplingRequested = hasMonitorOptions(sampling);
      if (user_command !== undefined && !ppp)
        return "Error: Only PPP client info accepts user_command.";
      if (max_age !== undefined && max_age_seconds !== undefined)
        return "Error: Choose either max_age or max_age_seconds.";
      const age =
        max_age !== undefined
          ? `${routerOSDurationNanos(max_age)! / 1000000n}ms`
          : max_age_seconds !== undefined
            ? `${max_age_seconds}s`
            : undefined;
      if (age !== undefined && action !== "/interface/lte/cell-monitor")
        return "Error: Only LTE cell-monitor accepts a maximum sample age.";
      if (action === "/disk/monitor-traffic" && (once !== undefined || samplingRequested)) {
        if (labels !== undefined)
          return "Error: Disk traffic requires one disk ID and sampling options only.";
        return readMonitor("/disk", { id, once, ...sampling }, ctx, "monitor-traffic");
      }
      const diagnostic = diagnosticFields[action];
      const { duration, interval, freeze_frame_interval, as_value, without_paging, proplist } =
        sampling;
      if (samplingRequested) {
        if (!diagnostic || (interval !== undefined && !ppp))
          return "Error: Check supported sampling options for this diagnostic. Only disk traffic and PPP info accept interval.";
        if (
          !diagnostic.durationMs &&
          (duration || freeze_frame_interval || proplist || without_paging !== undefined)
        )
          return "Error: LTE show-capabilities accepts only as_value.";
        if (
          proplist &&
          (new Set(proplist).size !== proplist.length ||
            proplist.some((k) => !diagnostic.values.split(" ").includes(k)))
        )
          return "Error: Choose distinct public columns for this diagnostic.";
      }
      if (ppp && (once ? duration || interval : !duration && (once === false || interval)))
        return "Error: Choose once or set duration for repeated PPP information.";
      if (ppp && !user_command && proplist?.includes("user-command"))
        return "Error: Select a diagnostic user_command for that reply.";
      const timing = monitorTiming(duration, interval, freeze_frame_interval);
      if (typeof timing === "string") return timing;
      const { windowMs: durationMs, refreshMs, stepMs } = timing;
      if (once !== undefined && !ppp && action !== "/interface/bonding/monitor-slaves")
        return "Error: Only bonding monitor-slaves, PPP info and disk traffic accept once.";
      const [selector, flags] = snapshotCommands[action];
      const cmd = new Cmd(cliMenu(action));
      if (labels !== undefined) {
        if (
          id !== undefined ||
          (action !== "/cmr/device/dashboard" && action !== "/cmr/device/apptraffic")
        )
          return "Error: Only CMR samples accept labels instead of an ID.";
        cmd.set("labels", labels);
      } else {
        if (!id) return "Error: Provide a stable target ID.";
        const menu = cliMenu(
          action === "/interface/wireless/align/monitor"
            ? "/interface/wireless"
            : action.slice(0, action.lastIndexOf("/")),
        );
        if ((await countById(menu, id, ctx)) !== 1)
          return "Error: Expected one diagnostic target. Refresh the table.";
        cmd.set(selector, id);
      }
      if (ppp) {
        const fields = ["manufacturer", "model", "revision"];
        const required = user_command ? ["user-command"] : [];
        if (user_command === "AT+CSQ") required.push("signal-strength", "frame-error-rate");
        const selected = proplist ?? [...fields, ...required];
        if (once) cmd.raw("once");
        else if (durationMs)
          cmd.set("duration", `${durationMs}ms`).opt("interval", stepMs && `${stepMs}ms`);
        else cmd.raw(flags);
        cmd
          .opt("user-command", user_command)
          .opt("freeze-frame-interval", refreshMs && `${refreshMs}ms`)
          .raw(without_paging ? "without-paging" : undefined)
          .raw(as_value ? "as-value" : undefined)
          .set("proplist", [...new Set([...selected, ...required])].join(","));
        const raw = await executeMikrotikCommand(
          as_value ? cmd.jsonResult(true) : cmd.build(),
          ctx,
          { maxMs: 12000 },
        ).catch(() => "");
        const failure = "Error: Modem diagnostic unavailable.";
        if (!raw.trim() || looksLikeError(raw)) return failure;
        // The first sample can be empty. CSQ may populate native fields instead of user-command.
        try {
          const last: Record<string, string | number> = as_value
            ? z.record(z.string(), z.union([z.string(), z.number()])).parse(JSON.parse(raw))
            : parseKeyValues(
                raw
                  .trim()
                  .split(/\r?\n\r?\n/)
                  .at(-1) ?? "",
              );
          const reply = last["user-command"];
          if (
            /^\s*(?:ERROR\b|\+CM[ES] ERROR:)/im.test(String(reply ?? "")) ||
            (user_command &&
              !reply &&
              !(user_command === "AT+CSQ" && last["signal-strength"] !== undefined))
          )
            return failure;
          const result: Record<string, string | number> = {};
          for (const key of selected) {
            const value = last[key];
            if (value === undefined || value === "") continue;
            result[key] = ["imsi", "iccid", "serial-number"].includes(key)
              ? "[redacted]"
              : typeof value === "number"
                ? value
                : redactSecrets(value).replace(/\d{12,}/g, "[redacted]");
          }
          if (!Object.keys(result).length) return "Error: No modem information returned.";
          if (!as_value)
            return Object.entries(result)
              .map(([k, v]) => `${k}: ${v}`)
              .join("\n")
              .slice(0, 1024);
          const json = JSON.stringify(result);
          return json.length <= 4096 ? json : failure;
        } catch {
          return failure;
        }
      }
      cmd.bool("once", once);
      cmd.opt("max-age", age);
      if (diagnostic && samplingRequested) {
        if (await isRouterOS6(ctx)) return "Error: Diagnostic sampling options require RouterOS 7.";
        const ms = durationMs ?? diagnostic.durationMs;
        cmd
          .opt("duration", ms && `${ms}ms`)
          .opt("freeze-frame-interval", refreshMs && `${refreshMs}ms`)
          .raw(without_paging ? "without-paging" : undefined)
          .raw(as_value ? "as-value" : undefined)
          .opt("proplist", proplist?.join(","));
        if (as_value) {
          // Preserve sub-second cell ages before RouterOS serializes them as whole seconds.
          const read =
            action === "/interface/lte/cell-monitor" && (!proplist || proplist.includes("age"))
              ? new Cmd(`:local cells [${cmd.build()}];`)
                  .raw(
                    ':foreach i,r in=$cells do={ :if ([:typeof $r]="array") do={ :if ([:typeof ($r->"age")]="time") do={ :set ($cells->$i->"age") [:tostr ($r->"age")] } } else={ :if (($i="age") && ([:typeof $r]="time")) do={ :set ($cells->$i) [:tostr $r] } } };',
                  )
                  .raw(":put [:serialize to=json options=json.no-string-conversion value=$cells]")
                  .build()
              : cmd.jsonResult(true);
          const failure = "Error: No usable diagnostic JSON. Check device support.";
          const raw = await executeMikrotikCommand(read, ctx, { maxMs: 15000 }).catch(() => "");
          const columns =
            proplist ?? [diagnostic.values, diagnostic.flags].filter(Boolean).join(" ").split(" ");
          return monitorJSON(raw, columns, failure, "table");
        }
      } else if (flags) cmd.raw(flags);
      const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 12000 });
      if (!raw.trim() || looksLikeError(raw))
        return "Error: No usable diagnostic sample. Check device support.";
      const text = proplist ? raw.replace(/^[ \t]*;;;[^\r\n]*(?:\r?\n)?/gm, "") : raw;
      // The numeric LACP aggregation key is public. Keep key=value redaction for credentials.
      const display =
        action === "/interface/bonding/monitor-slaves"
          ? text.replace(/(^|\s)key=(\d+)(?=\s|$)/g, "$1lacp-key=$2")
          : text;
      return redactSecrets(display).slice(0, 8192);
    },
  }),
  defineTool({
    name: "run_routeros_hardware_task",

    title: "Request maintenance on a specific device component",
    annotations: DANGEROUS,
    description:
      "Operate on one disk, UPS, Ethernet port, CAPsMAN interface, modem or USB hardware item. Disk LED identification and read tests also support multiple disks. 60 GHz alignment briefly drops the link. Use independent management and confirm the interruption for alignment. New modem sampling options require explicit upgrade=false for checks or upgrade=true for installation. A sample does not confirm installation. For alignment, USB hub actions and run-modem-update, the router must advertise a single-item selector. Check the physical USB fault before reset-overcurrent. Preview by omitting confirm_target. Cable tests and channel changes can disrupt service. Disk benchmark uses reads only. Unmount before repair. Modem firmware changes interrupt connectivity. Use upgrade=false to check only. Verify image integrity and compatibility before installation. Deep UPS tests may affect battery capacity. Verify power, backups and independent recovery first.",
    inputSchema: hardwareInput,
    async handler(input, ctx) {
      const {
        action,
        id,
        confirm_target,
        backup_verified,
        duration_seconds,
        additional_disk_ids,
        file,
        append,
        disk_test,
        duration,
        as_value,
        proplist,
        freeze_frame_interval,
        without_paging,
        once: requestedOnce,
        interval,
        disks_safe,
        upgrade,
        update_channel,
        firmware_file,
        hid_test_type,
      } = z.object(hardwareInput).parse(input);
      const power = action === "/system/resource/hardware/power-cycle";
      const benchmark = action === "/disk/test";
      const blink = action === "/disk/blink";
      const modem = action.endsWith("/firmware-upgrade");
      const align = action === "/interface/w60g/align";
      const cable = action === "/interface/ethernet/cable-test";
      if (append !== undefined && !file) return "Error: Supply file for append mode.";
      if (file && ((!blink && !cable && !modem) || as_value || requestedOnce === false))
        return "Error: File output requires a single text sample for cable test, disk blink or a modem check.";
      if (file && modem && (upgrade !== false || firmware_file))
        return "Error: File output requires upgrade=false and no firmware image.";
      const once = file ? true : requestedOnce;
      const diagnostic = modem || align || cable;
      const menuPath = action.slice(0, action.lastIndexOf("/"));
      const columns = benchmark
        ? diskTestColumns
        : diagnostic
          ? summaryFields[menuPath]!.values.split(" ")
          : undefined;
      if (as_value !== undefined && !blink && !columns && !action.startsWith("/system/ups/"))
        return "Error: This hardware task does not support as_value.";
      if (!blink && !diagnostic && (once !== undefined || interval !== undefined))
        return "Error: Only disk blink and interface diagnostics accept once or interval.";
      if (duration && (!diagnostic || duration_seconds !== undefined))
        return "Error: Choose duration or duration_seconds for an interface diagnostic.";
      const window =
        duration ?? (duration_seconds !== undefined ? `${duration_seconds}s` : undefined);
      if (once && (window || interval !== undefined))
        return "Error: Choose once or timed sampling.";
      if (diagnostic && !window && !align && (once === false || interval !== undefined))
        return "Error: Supply a duration for interval or once=false.";
      if (
        !blink &&
        !columns &&
        (freeze_frame_interval !== undefined || without_paging !== undefined)
      )
        return "Error: Display options apply only to disk test, blink or interface diagnostics.";
      if (
        proplist &&
        (!columns ||
          new Set(proplist).size !== proplist.length ||
          proplist.some((k) => !columns.includes(k)))
      )
        return "Error: Choose distinct public columns for this command.";
      const sampling =
        file !== undefined || duration_seconds !== undefined || hasMonitorOptions(input);
      if (modem && upgrade === undefined && sampling)
        return "Error: Choose upgrade=false to check or upgrade=true to install before requesting firmware samples.";
      const timing = monitorTiming(
        once
          ? undefined
          : blink
            ? (window ?? "5s")
            : align
              ? (window ?? "10s")
              : diagnostic
                ? window
                : undefined,
        interval,
        freeze_frame_interval,
      );
      if (typeof timing === "string") return timing;
      if (additional_disk_ids && !blink && !benchmark)
        return "Error: Only /disk/blink and /disk/test accept additional disk IDs.";
      const ids = [id, ...(additional_disk_ids ?? [])];
      const selection = ids.join(",");
      if ((power && duration_seconds === undefined) || (!power && disks_safe !== undefined))
        return "Error: Only power-cycle requires a duration and accepts disks_safe.";
      if (duration_seconds !== undefined && !power && !benchmark && !blink && !diagnostic)
        return "Error: Duration applies only to disk test, disk blink, USB power-cycle or interface diagnostics.";
      if (disk_test && !benchmark) return "Error: Only /disk/test accepts disk_test options.";
      const readOptions = benchmark
        ? new Cmd("direction=read")
            .set("type", disk_test?.type ?? "device")
            .set("thread-count", disk_test?.thread_count ?? 1)
            .set("duration", `${duration_seconds ?? 3}s`)
            .opt("block-size", disk_test?.block_size)
            .opt("pattern", disk_test?.pattern)
            .opt("entries-to-show", disk_test?.entries_to_show)
            .build()
        : undefined;
      const custom =
        upgrade !== undefined || update_channel !== undefined || firmware_file !== undefined;
      if (
        (!modem && custom) ||
        (firmware_file && update_channel) ||
        (hid_test_type && action !== "/system/ups/self-test")
      )
        return "Error: Select one modem firmware source or a UPS self-test type only for the corresponding action.";
      const install = upgrade ?? true;
      // Older PPP drivers have no update-channel. Keep legacy requests and installs pinned to stable.
      const source =
        firmware_file ??
        update_channel ??
        (!install && sampling && action === "/interface/ppp-client/firmware-upgrade"
          ? undefined
          : "stable");
      const target = [
        action,
        selection,
        action === "/interface/w60g/align" ? "interrupt-link" : undefined,
        disk_test ? readOptions : once ? "once" : (duration ?? duration_seconds),
        hid_test_type,
        custom ? (install ? "upgrade" : "check") : undefined,
        custom ? (source ?? "device-default") : undefined,
        file,
        append ? "append" : undefined,
      ]
        .filter((v) => v !== undefined)
        .join(" ");
      if (confirm_target !== undefined && confirm_target !== target)
        return "Error: Action or component changed.";
      const requiresBackup =
        action === "/disk/repair" ||
        (modem && install) ||
        action === "/interface/lte/run-modem-update";
      if (confirm_target && power && !disks_safe)
        return "Error: Confirm safe storage and an independent management route.";
      if (confirm_target && requiresBackup && !backup_verified)
        return "Error: Verify backups and an independent recovery path first.";
      const menu = cliMenu(menuPath);
      const fixed = hardwareCommands[action];
      const selector =
        fixed ??
        (await deviceSelector(action, ctx, [
          ...(once ? ["once"] : []),
          ...(interval ? ["interval"] : []),
          ...(as_value ? ["as-value"] : []),
          ...(without_paging ? ["without-paging"] : []),
          ...(freeze_frame_interval ? ["freeze-frame-interval"] : []),
          ...(proplist ? ["proplist"] : []),
        ]));
      if (!selector)
        return "Error: RouterOS did not advertise a unique selector for this hardware command.";
      if (menu === "/system resource hardware") {
        const usb = new Cmd("/system resource hardware print count-only where")
          .set(".id", id)
          .raw("and type=usb");
        if ((await executeMikrotikCommand(usb.build(), ctx)).trim() !== "1")
          return "Error: Select one available USB component.";
      } else if (additional_disk_ids) {
        if (!(await hasDistinctRows(menu, ids, ctx)))
          return "Error: Select distinct accessible disks from a fresh listing.";
      } else if ((await countById(menu, id, ctx)) !== 1)
        return "Error: Select one accessible component.";
      const cmd = new Cmd(cliMenu(action)).set(selector, selection);
      if (action === "/system/ups/self-test") cmd.set("hid-test-type", hid_test_type ?? "quick");
      if (modem) {
        if (firmware_file && !firmware_file.startsWith("https://")) {
          const staged = new Cmd("/file print count-only where")
            .set("name", firmware_file)
            .raw("and type!=directory and type!=disk and size>0");
          if ((await executeMikrotikCommand(staged.build(), ctx)).trim() !== "1")
            return "Error: Expected a staged nonempty modem firmware image.";
        }
        cmd
          .bool("upgrade", install)
          .opt(firmware_file ? "firmware-file" : "update-channel", source);
      }
      if (readOptions) cmd.raw(readOptions);
      else if (once || (cable && !window)) cmd.raw("once");
      else if (blink || power) cmd.set("duration", `${duration_seconds ?? 5}s`);
      else if (diagnostic && timing.windowMs)
        cmd.set("duration", duration ? `${timing.windowMs}ms` : (window ?? "10s"));
      // Project only after checking for failures, even if the caller asked only for a measurement.
      const status = benchmark ? "state" : modem ? "status" : undefined;
      const fields =
        (as_value || file) && proplist && status && !proplist.includes(status)
          ? [...proplist, status]
          : proplist;
      cmd
        .opt("interval", timing.stepMs && `${timing.stepMs}ms`)
        .opt("freeze-frame-interval", timing.refreshMs && `${timing.refreshMs}ms`)
        .raw(without_paging ? "without-paging" : undefined)
        .raw(as_value ? "as-value" : undefined)
        .opt("proplist", fields?.join(","))
        .opt("file", file)
        .raw(append ? "append" : undefined);
      if (!fixed && !(await hardwareSyntaxValid(cmd, ctx)))
        return "Error: Cannot verify hardware command syntax.";
      if (!confirm_target)
        return `Preview only. ${cmd.build()}. Confirm ${target} during a maintenance window.${requiresBackup ? " Backups and recovery plan required." : ""}`;
      if (file) {
        const legacy = await isRouterOS6(ctx);
        if (
          fields &&
          (legacy ||
            !(await inspectArguments(action, ctx, true).catch(() => undefined))?.has("proplist"))
        )
          return "Error: Column selection is unavailable on this router. Nothing written.";
        const rows = new Cmd(`${menu} find where`).set(".id", id);
        for (const extra of additional_disk_ids ?? []) rows.raw("or").set(".id", extra);
        return writeDiagnosticFile(cmd, ctx, {
          action,
          file,
          append: append ?? false,
          legacy,
          checks: [`([:len [${rows.build()}]]=${ids.length})`],
        });
      }
      const raw = await executeMikrotikCommand(as_value ? cmd.jsonResult(true) : cmd.build(), ctx, {
        maxMs: 60000,
      });
      if (
        looksLikeError(raw) ||
        /\bstatus"?\s*[:=]\s*"?(?:failed|failure|error|interrupted|could not|not supported|unable to)\b/i.test(
          raw,
        )
      )
        return "Error: Hardware task rejected. Inspect status and prerequisites.";
      if (diagnostic && as_value) {
        const failure =
          "Error: No usable diagnostic sample. Verify device support and status before retrying.";
        const result = monitorJSON(raw, proplist ?? columns!, failure, cable ? [id] : undefined);
        return result.length <= 4096
          ? result
          : "Error: Diagnostic JSON exceeds 4096 characters. Select fewer fields.";
      }
      if (as_value) {
        if (benchmark) return diskTestResult(raw, proplist ?? diskTestColumns);
        if (blink) return diskBlinkResult(raw, ids);
        return emptyActionResult(raw);
      }
      if (benchmark) {
        if (!raw.trim() || /^[ \t]*[NR]*F[NR]*(?:[ \t]|$)/m.test(raw))
          return "Error: Disk test failed or returned no sample. Check disk status.";
        const output = redactSecrets(raw);
        return output.length > 4096
          ? `Request accepted. Showing the latest disk samples.\n${output.slice(-4096).replace(/^[^\n]*\n/, "")}`
          : `Request accepted. Verify the disk samples. ${output}`;
      }
      const display = redactSecrets(
        proplist ? raw.replace(/^[ \t]*;;;[^\r\n]*(?:\r?\n)?/gm, "") : raw,
      ).slice(0, 4096);
      if ((modem && !install) || align || (cable && proplist))
        return display.trim() ? display : "Error: No diagnostic output returned.";
      return `Request accepted. Verify completion before retrying. ${display}`;
    },
  }),
  defineTool({
    name: "sample_routeros_radio",

    title: "Sample spectrum or signal quality on one radio",
    annotations: DANGEROUS,
    description:
      "Collect up to three seconds of signal measurements, spectrum or frame size/type metadata on a confirmed local interface. May temporarily disconnect the radio or modem. For CAPsMAN, LTE and PPP scans, use describe_routeros_fields with operation=scan for selectable columns. WiFi spectrum requires a spectral-capable radio and an explicit MHz range. CAPsMAN scan and legacy wireless spectral-scan can save measurements to a confirmed new file. /interface/wifi/devel accepts mode ap or sta on a bound interface and returns recognized numeric metrics only. Use operation=flat-snoop or sniffer for selectable radio metrics. WiFi flat-snoop defaults to frequency counts. WiFi sniffer returns size and type only. No SSIDs, station addresses, packet bytes or streaming.",
    inputSchema: signalInput,
    async handler(input, ctx) {
      const { action, id, confirm_target, ...options } = z.object(signalInput).parse(input);
      const caps = action === "/caps-man/interface/scan";
      const file = options.save_file_name ?? options.save_file;
      if (confirm_target !== [action, id, ...(file ? [file] : [])].join(" "))
        return "Error: Confirm action, interface and any output filename.";
      const [menu, selector, fields] = signalCommands[action];
      const devel = action === "/interface/wifi/devel";
      if (options.unset_mode && options.mode !== undefined)
        return "Error: Supply mode or unset_mode, not both.";
      const cellular = action === "/interface/lte/scan" || action === "/interface/ppp-client/scan";
      const metrics = radioMetricColumns[action];
      const sniffer = action === "/interface/wifi/sniffer";
      const survey = action === "/interface/wifi/flat-snoop";
      const lists = [options.filter_type ?? "frequency"].flat();
      if (new Set(lists).size !== lists.length) return "Error: Select distinct filter_type lists.";
      const allowed =
        cellular || caps || metrics
          ? [
              ...spectralCommonFields,
              "as-value",
              "without-paging",
              ...(caps ? ["rounds", "save-file"] : []),
              ...(survey ? ["filter-type"] : []),
              ...(sniffer ? ["filter", "show-frame"] : []),
            ]
          : devel
            ? wifiDevelFields
            : spectralFields[action]?.split(" ").concat(spectralCommonFields);
      const history = action.endsWith("spectral-history");
      const defaults =
        !survey || (lists.length === 1 && lists[0] === "frequency")
          ? fields
          : lists.includes("frequency")
            ? "type,frequency,bss-count,sta-count,signal,noise"
            : "type,frequency,signal,snr,noise";
      const columns = cellular
        ? [...cellularScanFields[action]]
        : metrics
          ? [...metrics]
          : fields.split(",");
      if (spectralFields[action] && !history) columns.push("graph");
      if (history && menu === "/interface/wireless") columns.push("interference");
      if (
        options.proplist &&
        (new Set(options.proplist).size !== options.proplist.length ||
          options.proplist.some((field) => !columns.includes(field)))
      )
        return "Error: Choose distinct supported radio columns for this action.";
      if (options.freeze_frame_interval) {
        const timing = monitorTiming(
          options.duration ?? "3s",
          undefined,
          options.freeze_frame_interval,
        );
        if (typeof timing === "string") return timing;
        if (timing.refreshMs! > timing.windowMs!)
          return "Error: Refresh interval exceeds the sample duration.";
      }
      if (
        spectralFields[action] &&
        menu === "/interface/wifi" &&
        (!options.range ||
          !spectralRange(options.range) ||
          Number(options.range.split("-")[0]) < 2400)
      )
        return "Error: WiFi spectrum requires an increasing MHz range within 2400-7000.";
      if (
        action === "/interface/wireless/spectral-scan" &&
        options.buckets !== undefined &&
        options.buckets > 200
      )
        return "Error: Use 0..200 buckets for wireless spectral-scan.";
      if (options.value === "interference" && options.audible)
        return "Error: Interference classification cannot be played aloud.";
      const cmd = new Cmd(cliMenu(action))
        .set(selector, id)
        .set("duration", options.duration ?? "3s")
        .opt(
          "proplist",
          options.proplist?.join(",") ??
            (options.value === "interference" ? "freq,interference" : defaults),
        );
      if (survey) cmd.set("filter-type", lists.join(","));
      if (sniffer) cmd.set("show-frame", "no");
      const needsProbe: string[] = [];
      for (const [key, value] of Object.entries(options)) {
        if (value === undefined) continue;
        const field = key.replaceAll("_", "-");
        if (devel && key === "unset_mode") {
          cmd.switch("mode", false);
          continue;
        }
        if (!allowed?.includes(field))
          return `Error: Unsupported radio option for this action: ${key}`;
        // Documented options absent from both the 7.25.3 and 7.26rc4 command trees.
        if (
          field === "average-samples" ||
          field === "classify-samples" ||
          (field === "interval" && !history)
        )
          needsProbe.push(field);
        if (
          field === "duration" ||
          field === "without-paging" ||
          field === "filter-type" ||
          field === "show-frame" ||
          Array.isArray(value)
        )
          continue;
        if (field === "as-value") cmd.raw(options.as_value ? "as-value" : undefined);
        else if (typeof value === "boolean") cmd.bool(field, value);
        else cmd.set(field, value);
      }
      const needsBound = devel || sniffer || survey;
      if ((await countById(cliMenu(menu), id, ctx, needsBound ? "bound=yes" : undefined)) !== 1)
        return needsBound
          ? "Error: This measurement requires one bound local WiFi interface."
          : "Error: Expected one radio interface.";
      if (needsProbe.length) {
        const supported = await inspectArguments(action, ctx, true).catch(() => undefined);
        const missing = needsProbe.find((field) => !supported?.has(field));
        if (missing) return `Error: Device did not advertise ${missing} for ${action}.`;
      }
      const check = file
        ? new Cmd("/file print count-only where").raw(`name~${quoted(`^${file}`)}`).build()
        : undefined;
      if (check && (await executeMikrotikCommand(check, ctx)).trim() !== "0")
        return "Error: File prefix already exists or could not be checked. Choose a new name.";
      if (!history && options.without_paging !== false) cmd.raw("without-paging");
      const structured =
        (caps || cellular || metrics || action === "/interface/wifi/spectral-scan") &&
        options.as_value;
      const raw = await executeMikrotikCommand(
        structured
          ? cmd.jsonResult(true)
          : options.as_value
            ? `:put [${cmd.build()}]`
            : cmd.build(),
        ctx,
        { maxMs: 10000 },
      );
      if (check) {
        if (looksLikeError(raw) || (await executeMikrotikCommand(check, ctx)).trim() !== "1")
          return `Error: ${caps ? "CAPsMAN" : "Spectrum"} output file unconfirmed. Check the router before retrying.`;
        if (!raw.trim())
          return caps ? "CAPsMAN output file created." : "Spectrum output file created.";
      }
      if (looksLikeError(raw) || !raw.trim())
        return "Error: No measurements. Verify driver and device support.";
      if (devel) return wifiDevelSample(raw);
      if (
        /(?:[0-9a-f]{2}:){5}[0-9a-f]{2}|\b(?:ssid|address|raw|payload|wlan\.addr[1-4])\b/i.test(raw)
      )
        return "Error: Unexpected identifying fields in sample.";
      if (structured) {
        const failure = caps
          ? "Error: No CAPsMAN measurements. Verify radio support."
          : cellular
            ? "Error: No cellular measurements. Verify driver and device support."
            : metrics
              ? "Error: No radio metrics. Verify driver and device support."
              : "Error: No spectrum measurements. Verify driver and device support.";
        const result = monitorJSON(raw, options.proplist ?? defaults.split(","), failure, "table");
        if (result === "[]") return failure;
        return result.length <= 4096
          ? result
          : "Error: Radio JSON exceeds 4096 characters. Select fewer columns.";
      }
      return redactSecrets(raw).slice(0, 4096);
    },
  }),
  defineTool({
    name: "pause_routeros_policy",

    title: "Temporarily pause a DNS adlist service or Kid Control entry",
    annotations: DANGEROUS,
    description:
      "Pause DNS adlist processing globally or pause access for one selected Kid Control entry. Confirm the different effects before use. Choose minutes, duration (up to 1h, or 0 to resume DNS blocking), or till (Kid Control only, within the next hour on the router clock). Never pauses other rows by a filter.",
    inputSchema: {
      action: z.enum(["/ip/kid-control/pause", "/ip/dns/adlist/pause"]),
      as_value: z
        .boolean()
        .optional()
        .describe(
          "DNS adlist only. Return [] when accepted. Verify effective blocking separately.",
        ),
      minutes: z.number().int().min(1).max(60).optional(),
      duration: z
        .string()
        .max(32)
        .refine((v) => {
          if (v === "0") return true;
          const seconds = routerOSDurationSeconds(v);
          return !v.includes(".") && seconds !== null && seconds > 0 && seconds <= 3600;
        }, "Use a whole-second interval through 1h or 0 to resume DNS blocking.")
        .optional()
        .describe("For example 30s or 5m. Only DNS accepts 0."),
      till: routerDateTime
        .optional()
        .describe("Kid Control end time as YYYY-MM-DD HH:MM:SS on the router."),
      id: z
        .string()
        .regex(/^\*[0-9A-Fa-f]+$/)
        .optional(),
      confirm_target: z
        .string()
        .describe(
          "Repeat action path, ID or global, and the exact minutes, duration or till separated by spaces.",
        ),
    },
    async handler(a, ctx) {
      const kid = a.action === "/ip/kid-control/pause";
      if (kid && a.as_value !== undefined) return "Error: Only DNS adlist pause accepts as_value.";
      if (
        [a.minutes, a.duration, a.till].filter((v) => v !== undefined).length !== 1 ||
        (kid ? a.duration === "0" : a.till !== undefined) ||
        kid !== (a.id !== undefined) ||
        a.confirm_target !==
          [a.action, a.id ?? "global", a.minutes ?? a.duration ?? a.till].join(" ")
      )
        return "Error: Confirm scope and duration.";
      if (kid && (await countById("/ip kid-control", a.id, ctx)) !== 1)
        return "Error: Expected one Kid Control entry.";
      if (a.till) {
        const clock = new Cmd(':put ([/system clock get date]." ".[/system clock get time])');
        const now = routerDateTime.safeParse(
          (await executeMikrotikCommand(clock.build(), ctx)).trim(),
        );
        if (!now.success) return "Error: Cannot verify router time.";
        // Compare local wall times without applying the MCP host's time zone.
        const remaining =
          Date.parse(`${a.till.replace(" ", "T")}Z`) - Date.parse(`${now.data.replace(" ", "T")}Z`);
        if (!(remaining > 0 && remaining <= 3600000))
          return "Error: Choose a time in the next hour on the router clock.";
      }
      const cmd = new Cmd(kid ? "/ip kid-control pause" : "/ip dns adlist pause")
        .opt("numbers", a.id)
        .opt("duration", a.minutes !== undefined ? `${a.minutes}m` : a.duration)
        .opt("till", a.till);
      const raw = await executeMikrotikCommand(
        a.as_value ? cmd.raw("as-value").jsonResult(true) : cmd.build(),
        ctx,
      );
      if (looksLikeError(raw)) return "Error: Pause rejected.";
      if (a.as_value) return emptyActionResult(raw);
      if (a.duration === "0") return "DNS adlist resume accepted. Verify effective blocking.";
      return "Pause accepted. Verify effective status and policy resumption after the interval.";
    },
  }),
  defineTool({
    name: "rename_managed_cap",

    title: "Change the identity of one managed CAP",
    annotations: DANGEROUS,
    description:
      "Set a managed access point identity via WiFi CAPsMAN or legacy CAPsMAN. Select the controller type, a fresh remote CAP ID and its base MAC. A new identity may affect provisioning rules. Check both identifiers before confirming.",
    inputSchema: {
      controller: z.enum(["wifi", "legacy"]),
      id: stableId,
      base_mac: z.string().regex(/^(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}$/),
      identity: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$/),
      confirm: z.boolean(),
    },
    async handler(a, ctx) {
      if (!a.confirm) return "Error: Confirm the remote CAP identity.";
      const wifi = a.controller === "wifi";
      const path = wifi ? "/interface wifi capsman remote-cap" : "/caps-man remote-cap";
      const check = new Cmd(`${path} print count-only where`)
        .set(".id", a.id)
        .raw("and")
        .set("base-mac", a.base_mac.toUpperCase());
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: CAP ID and MAC did not match.";
      const cmd = new Cmd(`${path} set-identity`)
        .set("numbers", a.id)
        .set(wifi ? "name" : "identity", a.identity);
      if (looksLikeError(await executeMikrotikCommand(cmd.build(), ctx)))
        return "Error: Identity change rejected.";
      const post = check.raw("and").set("identity", a.identity);
      if ((await executeMikrotikCommand(post.build(), ctx)).trim() !== "1")
        return "Error: CAP identity unconfirmed. Recheck after provisioning before retrying.";
      return "CAP identity verified.";
    },
  }),
  defineTool({
    name: "manage_radio_association",

    title: "Request one local wireless association",
    annotations: DANGEROUS,
    description:
      "Coordinate push-button WPS on a trusted network, roam a WiFi station to its known AP or configure a legacy repeater. Requires physical_pairing for WPS. WPS client requires exact AP MAC, SSID and a new local profile name. WiFi wps-client also accepts dpp_uri from the trusted AP. Repeater setup resets the master interface. Provide the MAC, SSID, passphrase and optionally the local country. May interrupt management or enable nearby enrollment. No PIN, retry loop or credential output.",
    inputSchema: pairingInput,
    async handler(input, ctx) {
      const a = z.object(pairingInput).parse(input);
      const { action, id } = a;
      const push = action.endsWith("/wps-push-button");
      const client = action.endsWith("/wps-client");
      const wifiClient = action === "/interface/wifi/wps-client";
      const repeater = action.endsWith("/setup-repeater");
      if ((push || client) && !a.physical_pairing)
        return "Error: Confirm a supervised physical pairing window.";
      if (
        (!client && !repeater && (a.duration !== undefined || a.interval !== undefined)) ||
        (!wifiClient &&
          (a.dpp_uri !== undefined ||
            a.freeze_frame_interval !== undefined ||
            a.without_paging !== undefined)) ||
        (!wifiClient && action !== "/interface/wifi/roam" && a.as_value !== undefined) ||
        (!repeater && a.country !== undefined) ||
        push === (a.mac !== undefined) ||
        (client || repeater) !== (a.ssid !== undefined) ||
        repeater !== (a.passphrase !== undefined) ||
        client !== (a.profile !== undefined)
      )
        return "Error: Verify fields for the requested association.";
      const duration = a.duration ?? "15s";
      if (a.freeze_frame_interval) {
        const refresh = routerOSDurationNanos(a.freeze_frame_interval)!;
        if (refresh % 1_000_000n || refresh > routerOSDurationNanos(duration)!)
          return "Error: Use a refresh interval in whole milliseconds within the pairing duration.";
      }
      if (a.dpp_uri && !matchesDppUri(a.dpp_uri, a.mac!))
        return "Error: Check the DPP bootstrap URI and selected AP MAC.";
      if (a.confirm_target !== [action, id, a.mac].filter(Boolean).join(" "))
        return "Error: Confirm exact action, radio and applicable MAC.";
      const menu = cliMenu(action.slice(0, action.lastIndexOf("/")));
      if ((await countById(menu, id, ctx)) !== 1) return "Error: Expected one radio.";
      if (client) {
        if (a.dpp_uri && !(await inspectArguments(action, ctx, true))?.has("dpp-uri"))
          return "Error: DPP URI support not confirmed on this radio.";
        const check = new Cmd(
          menu === "/interface wifi"
            ? "/interface wifi security print count-only where"
            : "/interface wireless security-profiles print count-only where",
        ).set("name", a.profile!);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
          return "Error: Cannot verify a new profile name.";
      }
      try {
        const cmd = new Cmd(cliMenu(action)).set(push ? "numbers" : "number", id);
        if (!push) cmd.set(client ? "mac-address" : repeater ? "address" : "addr", a.mac!);
        if (client || repeater)
          cmd
            .set("ssid", a.ssid!)
            .opt("create-profile", a.profile)
            .opt("passphrase", a.passphrase)
            .opt("country", a.country)
            .opt("dpp-uri", a.dpp_uri)
            .set("proplist", "status")
            .set("duration", duration)
            .opt("interval", a.interval)
            .opt("freeze-frame-interval", a.freeze_frame_interval)
            .switch("without-paging", a.without_paging || undefined);
        if (a.as_value) cmd.raw("as-value");
        const maxMs = Number(routerOSDurationNanos(duration)! / 1_000_000n) + 5000;
        const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs });
        if (looksLikeError(result))
          return associationFailure(result) ?? "Error: Association request rejected.";
        if (a.as_value) return JSON.stringify({ submitted: true, association_verified: false });
        return "Request submitted. Verify actual association and close any enrollment window.";
      } catch (error) {
        return (
          associationFailure(error instanceof Error ? error.message : "") ??
          "Error: Wireless request outcome unknown. Verify locally before retrying."
        );
      }
    },
  }),
  defineTool({
    name: "check_qkd_provider",

    title: "Check a QKD provider without exporting keys",
    annotations: DANGEROUS,
    description:
      "Check the QKD store size for an SAE or the configured peer. On an approved test provider only, request up to 16 test keys or select them by ID. Additional SAEs also receive access to the requested keys. Confirm all recipients and consumption. Never retry a key request automatically. Only counts are reported. A missing script result does not prove zero inventory or failed consumption.",
    inputSchema: {
      id: stableId,
      action: z.enum(["status", "request-one", "request", "request-by-id"]),
      sae_id: qkdIdentifier.optional().describe("Status only. Omit for the configured peer SAE."),
      number: z
        .int()
        .min(1)
        .max(16)
        .optional()
        .describe("Required for request. Check the provider's limit first."),
      additional_sae_ids: qkdIdentifiers
        .optional()
        .describe("Request only. Additional authorized recipients of the same keys."),
      key_id: qkdIdentifier
        .optional()
        .describe("One test key ID for request-by-id. Omit when using key_ids."),
      key_ids: qkdIdentifiers
        .optional()
        .describe("Ordered test key IDs for request-by-id. Do not combine with key_id."),
      confirm_consumption: z.boolean().optional(),
      confirm_target: z
        .string()
        .describe(
          "Repeat action and provider ID, then the status SAE, request count and any comma-separated recipients, or comma-separated key IDs. Separate parts with spaces.",
        ),
    },
    async handler(a, ctx) {
      const status = a.action === "status";
      const byId = a.action === "request-by-id";
      const request = a.action === "request";
      const ids = a.key_ids ?? (a.key_id ? [a.key_id] : undefined);
      if (
        (!status && a.sae_id !== undefined) ||
        (a.key_id && a.key_ids) ||
        byId !== !!ids ||
        request !== (a.number !== undefined) ||
        (!request && a.additional_sae_ids) ||
        (!status && !a.confirm_consumption)
      )
        return "Error: Verify the request and confirm any consumption of key material.";
      const target = [
        a.action,
        a.id,
        a.sae_id,
        a.number,
        a.additional_sae_ids?.join(","),
        ids?.join(","),
      ]
        .filter(Boolean)
        .join(" ");
      if (a.confirm_target !== target) return "Error: Confirm the exact provider request.";
      const expected = ids?.length ?? a.number ?? 1;
      const cmd = new Cmd(
        status
          ? "/system keymat-provider qkd-get-status"
          : byId
            ? "/system keymat-provider qkd-get-key-with-ids"
            : "/system keymat-provider qkd-get-key",
      ).set("numbers", a.id);
      if (status) cmd.opt("sae-id", a.sae_id);
      else if (ids) cmd.set("key-ids", ids.join(","));
      else cmd.set("number", expected).opt("additional-sae-ids", a.additional_sae_ids?.join(","));
      // Some builds deliver the request but return nil to the script. Never count that as zero.
      const query = new Cmd(`:local reply [${cmd.build()}];`).raw(
        status
          ? ':if ([:typeof ($reply->"stored-key-count")]="num") do={ :put ($reply->"stored-key-count") }'
          : ':if ([:typeof ($reply->"keys")]="array") do={ :put [:len ($reply->"keys")] }',
      );
      try {
        if (
          (await countById("/system keymat-provider", a.id, ctx, "type=qkd and disabled=no")) !== 1
        )
          return "Error: Select one enabled QKD provider.";
        const raw = (await executeMikrotikCommand(query.build(), ctx, { maxMs: 15000 })).trim();
        if (/^(?:0|[1-9]\d{0,9})$/.test(raw) && (status || raw === String(expected)))
          return JSON.stringify({
            metric: status ? "stored-key-count" : "test-keys-returned",
            count: Number(raw),
          });
      } catch {
        /* Suppress key responses, including any transport error. */
      }
      return "Error: No verified QKD count. Do not retry a key request automatically.";
    },
  }),
  defineTool({
    name: "apply_routeros_row_operation",

    title: "Confirm a hardware, variable or HotSpot row operation",
    annotations: DANGEROUS,
    description:
      "Change USB device authorization by device path, set or reset one existing non-secret script environment scalar by name, or make a regular or blocked HotSpot binding for a verified MAC. Requires the matching stable ID. Never use for credentials or script source. Check USB dependencies, variable consumers or existing bindings first.",
    inputSchema: boundOperationInput,
    async handler(input, ctx) {
      const { id, request: r, confirm_target } = z.object(boundOperationInput).parse(input);
      let path: string, field: string, target: string, value: string, cmd: Cmd;
      switch (r.action) {
        case "hardware":
          path = "/system resource hardware";
          field = "device-path";
          target = r.device_path;
          value = r.allow ? "allow" : "deny";
          cmd = new Cmd(`${path} authorize`).set("numbers", id).bool("allow", r.allow);
          break;
        case "variable":
          if (
            /pass|key|token|secret|cred|cookie|authorization|(?:^|_)(?:pin|pwd)(?:_|$)/i.test(
              r.name,
            )
          )
            return "Error: Sensitive variables are excluded.";
          path = "/system script environment";
          field = "name";
          target = r.name;
          value = r.value;
          cmd = new Cmd(`${path} ${r.reset ? "reset" : "set"}`)
            .set("numbers", id)
            .set("value", value);
          break;
        case "binding":
          path = "/ip hotspot host";
          field = "mac-address";
          target = r.mac;
          value = r.type;
          cmd = new Cmd(`${path} make-binding`)
            .set("numbers", id)
            .set("type", value)
            .opt("comment", r.comment);
          break;
      }
      const resetVariable = r.action === "variable" && r.reset;
      if (
        confirm_target !==
        [resetVariable ? "reset-variable" : r.action, id, target, value].join(" ")
      )
        return "Error: Confirm the exact row and change.";
      const mode = r.action === "variable" ? "find" : "print count-only";
      const check = new Cmd(`${path} ${mode} where`)
        .set(".id", id)
        .raw("and")
        .set(field, target)
        .build();
      // Nested print count-only emits a second line before the verification result.
      const count = mode === "find" ? `:put [:len [${check}]]` : check;
      if ((await executeMikrotikCommand(count, ctx)).trim() !== "1")
        return "Error: Row ID and identity did not match.";
      if (r.action === "binding") {
        const existing = new Cmd("/ip hotspot ip-binding print count-only where").set(
          "mac-address",
          target,
        );
        if ((await executeMikrotikCommand(existing.build(), ctx)).trim() !== "0")
          return "Error: Existing or unknown binding state.";
      }
      const write = resetVariable
        ? `:if ([:len [${check}]]=1) do={ ${cmd.build()} } else={ :put "changed" }`
        : cmd.build();
      const raw = await executeMikrotikCommand(write, ctx);
      if (looksLikeError(raw) || (resetVariable && raw.trim()))
        return "Error: Row operation rejected.";
      if (r.action === "variable") {
        const get = new Cmd(`${path} get`).set("number", id).set("value-name", "value");
        const expected = value === "yes" ? "true" : value === "no" ? "false" : value;
        const verify = `:if ([:len [${check}]]=1) do={ :put ([${get.build()}]=${quoted(expected)}) }`;
        const result = await executeMikrotikCommand(verify, ctx).catch(() => "");
        return result.trim() === "true"
          ? "Request accepted. Variable identity and saved representation verified."
          : "Error: Variable write unconfirmed. RouterOS may have converted the value. Inspect it before retrying.";
      }
      return "Request accepted. Verify the affected service before proceeding.";
    },
  }),
  defineTool({
    name: "check_snmp_health",

    title: "Check SNMPv3 health or send an SNMP notification",
    annotations: DANGEROUS,
    description:
      "Check uptime or processor-load, or select numeric CPU, storage and interface counters with get or walk and a dotted OID on one authorized device. Uses SNMPv3 SHA-2/AES privacy and bounded timeouts. Defaults to SHA256, AES and one 2s attempt. test-trap sends a fixed test. send-trap sends one typed, non-secret value for a specified OID to the confirmed existing receivers. Inspect the router's trap targets and version first. The collector may trigger alerts. Submission does not confirm delivery.",
    inputSchema: {
      request: z.discriminatedUnion("metric", [
        z.strictObject({
          metric: z.literal("test-trap"),
          confirm_configured_receivers: z.literal(true),
        }),
        notification,
        z.strictObject({
          ...snmpReadOptions,
          metric: z.enum(["uptime", "processor-load"]),
        }),
        z.strictObject({
          ...snmpReadOptions,
          metric: z.enum(["get", "walk"]),
          oid: snmpOid.describe(
            "Numeric health OID from print_mode=oid. GET takes an instance, WALK a column. For example, 1.3.6.1.2.1.25.2.3.1.6.65536 reads used memory.",
          ),
        }),
      ]),
    },
    async handler(a, ctx) {
      const r = a.request;
      try {
        if (r.metric === "test-trap" || r.metric === "send-trap") return await sendTrap(r, ctx);
        if (r.address !== r.confirm_address) return "Error: Confirm the managed device address.";
        const walk = r.metric === "processor-load" || r.metric === "walk";
        if (walk && r.next !== undefined) return "Error: next applies only to SNMP GET.";
        const oid =
          "oid" in r
            ? r.oid.replace(/^\./, "")
            : r.metric === "uptime"
              ? r.next
                ? uptimeObject
                : `${uptimeObject}.0`
              : cpuLoad;
        const root = snmpHealthRoot(oid, walk, r.next === true);
        if (!root)
          return "Error: Select a numeric health instance for GET or a CPU, storage or interface column for WALK.";
        const tries = r.tries ?? 1;
        const timeout = r.try_timeout ?? "2s";
        const ns = routerOSDurationNanos(timeout);
        if (ns === null || ns * BigInt(tries) > 6000000000n)
          return "Error: Combined SNMP attempt budget exceeds 6s.";
        const cmd = new Cmd(walk ? "/tool snmp-walk" : "/tool snmp-get")
          .set("address", r.address)
          .opt("port", r.port)
          .set("version", "3")
          .set("security", "private")
          .set("community", r.user)
          .set("authentication-protocol", r.authentication_protocol ?? "SHA256")
          .set("authentication-password", r.authentication_password)
          .set("encryption-protocol", r.encryption_protocol ?? "AES")
          .set("encryption-password", r.encryption_password)
          .set("oid", oid)
          .bool("next", r.next)
          .set("tries", tries)
          .set("try-timeout", timeout)
          .raw(r.without_paging ? "without-paging" : undefined)
          .raw(r.as_value ? "as-value" : undefined);
        const result = await executeMikrotikCommand(
          r.as_value ? `:put [${cmd.build()}]` : cmd.build(),
          ctx,
          { maxMs: 8000 },
        );
        if (/invalid value for argument address/i.test(result))
          return "Error: SNMP address rejected. Check IPv6 and VRF support on this router.";
        if (looksLikeError(result)) return "Error: SNMP request rejected.";
        if (
          !result.trim() ||
          result.includes(r.authentication_password) ||
          result.includes(r.encryption_password)
        )
          return "Error: No safe metric returned.";
        if (result.length > 65536)
          return "Error: SNMP result exceeds 64 KiB. Read one instance with GET.";
        if (!validSnmpRead(result.trim(), oid, root, walk, r.next === true))
          return r.metric === "uptime" && r.next
            ? "Error: GETNEXT did not return the sysUpTime scalar."
            : "Error: No matching numeric SNMP metric. Check the OID, instance and read permissions.";
        return result;
      } catch (error) {
        if (error instanceof Error && /invalid value for argument address/i.test(error.message))
          return "Error: SNMP address rejected. Check IPv6 and VRF support on this router.";
        return "Error: SNMP query unconfirmed. Verify device support and connectivity.";
      }
    },
  }),
  defineTool({
    name: "check_local_link_health",

    title: "Check local link health",
    annotations: DANGEROUS,
    description:
      "On an authorized local network only. Count RoMON responses, PPPoE service rows, WiFi dashboard clients or 60 GHz observations. PPPoE, RoMON and 60 GHz discovery return only counts unless request.proplist explicitly selects columns. A concentrator can offer multiple services. Check up to five RoMON pings (default three) or mesh status to one known MAC. Mesh status returns timing and status by default. Only request address when authorized to inspect hop MACs. Scanning 60 GHz drops the link for the scan (default 3s). Verify independent management first.",
    inputSchema: linkCheckInput,
    async handler(input, ctx) {
      const { request: r } = z.object(linkCheckInput).parse(input);
      const mesh = r.action === "mesh-status" ? r : undefined;
      const discovery =
        r.action === "romon-count" || r.action === "pppoe-count" || r.action === "w60g-count"
          ? r
          : undefined;
      const ping = r.action === "romon-ping" ? r : undefined;
      const timed = discovery ?? mesh;
      const timing = timed && monitorTiming(timed.duration, undefined, timed.freeze_frame_interval);
      if (typeof timing === "string") return timing;
      const defaultMs = r.action === "pppoe-count" ? 5000 : 3000;
      if (timing?.refreshMs && timing.refreshMs > (timing.windowMs ?? defaultMs))
        return "Error: Refresh interval must fit within the observation window.";
      const selected = (timed ?? ping)?.proplist;
      if (selected && new Set(selected).size !== selected.length)
        return "Error: Select distinct link columns.";
      const columns =
        selected ?? (ping ? ["sent", "received", "packet-loss", "avg-rtt"] : ["status", "time"]);
      if ("id" in r && r.action !== "wifi-count") {
        const menu =
          r.action === "mesh-status"
            ? "/interface mesh"
            : r.action === "w60g-count"
              ? "/interface w60g"
              : "/interface";
        if ((await countById(menu, r.id, ctx)) !== 1) return "Error: Verify local interface.";
      }
      let cmd: Cmd;
      switch (r.action) {
        case "romon-count":
          cmd = new Cmd("/tool romon discover");
          break;
        case "romon-ping":
          cmd = new Cmd("/tool romon ping")
            .set("id", r.mac)
            .set("count", r.count ?? 3)
            // RouterOS 7.17.2 omits the size column unless the payload size is explicit.
            .opt("size", r.size ?? (columns.includes("size") ? 32 : undefined))
            .opt("interval", r.interval_ms === undefined ? undefined : `${r.interval_ms}ms`)
            .raw(r.without_paging ? "without-paging" : undefined)
            .raw(r.as_value ? "as-value" : undefined)
            .set("proplist", columns.join(","));
          break;
        case "mesh-status":
          // RouterOS rejects address before mesh in a serialized traceroute.
          cmd = new Cmd("/interface mesh traceroute")
            .set("mesh", r.id)
            .set("address", r.mac)
            .opt("hoplimit", r.hoplimit)
            .set("duration", timing?.windowMs ? `${timing.windowMs}ms` : "3s")
            .opt("freeze-frame-interval", timing?.refreshMs && `${timing.refreshMs}ms`)
            .raw(r.without_paging ? "without-paging" : undefined)
            .raw(r.as_value ? "as-value" : undefined)
            .set("proplist", columns.join(","));
          break;
        case "wifi-count":
          cmd = new Cmd("/interface wifi dashboard show-clients");
          if (!(await selectDashboardInterfaces(cmd, r.id, ctx)))
            return "Error: Verify local interface.";
          cmd.set("duration", "1s").set("proplist", "conn,disconn,fail");
          break;
        case "w60g-count": {
          const selector = await deviceSelector("/interface/w60g/scan", ctx, [
            "duration",
            "as-value",
            ...(selected ? ["proplist"] : []),
            ...(timing?.refreshMs ? ["freeze-frame-interval"] : []),
            ...(r.without_paging ? ["without-paging"] : []),
          ]);
          if (!selector) return "Error: Cannot verify the 60 GHz scan selector or options.";
          cmd = new Cmd("/interface w60g scan").set(selector, r.id);
          break;
        }
        case "pppoe-count":
          cmd = new Cmd("/interface pppoe-client scan").set("interface", r.id);
          break;
      }
      if (discovery) {
        cmd
          .set("duration", timing?.windowMs ? `${timing.windowMs}ms` : `${defaultMs / 1000}s`)
          .opt("freeze-frame-interval", timing?.refreshMs && `${timing.refreshMs}ms`)
          .raw(discovery.without_paging ? "without-paging" : undefined)
          .opt(
            "proplist",
            selected?.join(",") ??
              (discovery.action === "pppoe-count"
                ? "service"
                : discovery.action === "romon-count"
                  ? "hops"
                  : undefined),
          );
      }
      const count = r.action.endsWith("-count");
      const aggregate = count && !selected;
      if (count) cmd.raw("as-value");
      if (r.action === "w60g-count" && !(await hardwareSyntaxValid(cmd, ctx)))
        return "Error: Cannot verify hardware command syntax.";
      // A single response is a dictionary. Its length counts fields, not observations.
      if (aggregate)
        cmd = new Cmd(`:local sample [${cmd.build()}];`).raw(
          ':if (([:len $sample] > 0) && ([:typeof ($sample->0)]!="array")) do={ :put 1 } else={ :put [:len $sample] }',
        );
      const maxMs =
        r.action === "romon-ping"
          ? Math.max(10000, (r.count ?? 3) * (r.interval_ms ?? 1000) + 3000)
          : 10000;
      const projected = !!(discovery && selected);
      const read =
        ping?.as_value || (projected && columns.includes("uptime"))
          ? timedLinkSample(cmd)
          : projected || mesh?.as_value
            ? cmd.jsonResult(true)
            : cmd.build();
      const raw = (await executeMikrotikCommand(read, ctx, { maxMs }).catch(() => "")).trim();
      const failure = "Error: No suitable link metric.";
      if (hasConsoleError(raw) || looksLikeError(raw) || !raw) return failure;
      if (projected || ping?.as_value) {
        const list = raw === "null" ? "[]" : raw.startsWith("{") ? `[${raw}]` : raw;
        const result = monitorJSON(list, columns, failure, "table");
        if (result === failure || result.length > 8192) return failure;
        if (!projected) return result === "[]" ? failure : result;
        const rows: unknown[] = JSON.parse(result);
        return JSON.stringify({ observations: rows.length, rows });
      }
      if (mesh?.as_value) {
        const result = monitorJSON(raw, columns, failure, "table");
        return result === "[]" || result.length > 4096 ? failure : result;
      }
      if (
        !columns.includes("address") &&
        !columns.includes("host") &&
        /(?:[A-F0-9]{2}:){5}[A-F0-9]{2}/i.test(raw)
      )
        return failure;
      if (aggregate)
        return /^\d{1,8}$/.test(raw)
          ? JSON.stringify({ observations: Number(raw) })
          : "Error: Invalid observation count.";
      return mesh ? redactSecrets(raw).slice(0, 4096) : raw.slice(0, 512);
    },
  }),
];

export async function moveBefore(a: z.infer<typeof moveSchema>, ctx: ToolContext) {
  if (!a.confirm || a.id.toUpperCase() === a.before_id.toUpperCase())
    return "Error: Confirm two distinct IDs.";
  const path = cliMenu(a.menu);
  const position = async () => {
    const ids = (await listItemIds(path, ctx)).map((s) => s.toUpperCase());
    const from = ids.indexOf(a.id.toUpperCase()),
      to = ids.indexOf(a.before_id.toUpperCase());
    if (from < 0 || to < 0) return "missing";
    return from + 1 === to ? "adjacent" : "different";
  };
  const initial = await position();
  if (initial === "missing") return "Error: An ID is missing. Refresh the table.";
  if (initial === "adjacent") return "Order already correct.";
  const cmd = new Cmd(`${path} move`).set("numbers", a.id).set("destination", a.before_id);
  if (looksLikeError(await executeMikrotikCommand(cmd.build(), ctx)))
    return "Error: RouterOS rejected the move.";
  return (await position()) === "adjacent"
    ? "New order verified."
    : "Error: Order not confirmed. Inspect before retrying.";
}
