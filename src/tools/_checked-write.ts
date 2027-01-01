import { linkMemberError } from "./_interface-refs";
import { interfaceCondition } from "./_row-operation";
import { z } from "zod";
import { eventScriptName } from "../core/schema";
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { routingChangeError, verifySwitchFields } from "./_switch-update";
import type { ToolContext } from "../core/context";
import {
  Cmd,
  commandUnsupported,
  looksLikeError,
  yesno,
  quoted,
  quoteValue,
} from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";

/** Read only the setting needed to validate a partial interface edit or a copy. */
export async function inheritedInterfaceValue(
  ctx: ToolContext,
  path: "/interface bonding" | "/interface vrrp",
  source: { name: string } | { id: string },
  field:
    | "interval"
    | "version"
    | "link-monitoring"
    | "mii-interval"
    | "arp-interval"
    | "arp-ip-targets",
) {
  const get = new Cmd(`${path} get`);
  if ("id" in source) get.set("number", source.id);
  else get.raw(`number=[find where name=${quoted(source.name)}]`);
  get.set("value-name", field);
  const result = await executeMikrotikCommand(`:put [${get.build()}]`, ctx).catch(() => undefined);
  return result === undefined || looksLikeError(result) ? undefined : result.trim();
}

export const replacementName = z
  .string()
  .trim()
  .min(1)
  .regex(/^\P{Cc}+$/u)
  .optional()
  .describe(
    "Optional replacement name. Verify references before renaming. The existing name selects one row and the result is checked by its stable ID.",
  );

export const replacementInterface = replacementName.describe(
  "Move this static row to an unused interface. Check connectivity before moving an active entry. The current interface selects the row.",
);

// CHR 7.26rc4 truncates omitted PPP byte limits to 32 bits on set, comment and disable.
// Keep both values on the router so an unrelated edit never rounds a 64-bit quota.
export function pppQuotaWrite(
  cmd: Cmd,
  id: string,
  limits: { limit_bytes_in?: string | number; limit_bytes_out?: string | number } = {},
) {
  const script = new Cmd("");
  for (const [field, variable, value] of [
    ["limit-bytes-in", "quotaIn", limits.limit_bytes_in],
    ["limit-bytes-out", "quotaOut", limits.limit_bytes_out],
  ] as const) {
    const get = new Cmd("/ppp secret get").set("number", id).set("value-name", field).build();
    script.raw(`:local ${variable} ${value === undefined ? `[${get}]` : quoteValue(value)};`);
    cmd.raw(`${field}=$${variable}`);
  }
  const check = new Cmd("/ppp secret find where")
    .set(".id", id)
    .raw("and limit-bytes-in=$quotaIn and limit-bytes-out=$quotaOut");
  return script
    .raw(
      ':if ([:typeof $quotaIn]!="num" || [:typeof $quotaOut]!="num") do={ :error "failure: cannot read PPP byte limits" };',
    )
    .raw(cmd.build())
    .raw(`; :if ([:len [${check.build()}]] != 1) do={ :error "failure: PPP quota check failed" }`)
    .build()
    .trim();
}

export function prepareRename(
  path: string,
  input: { name: string; new_name?: string; unset?: string[] },
  ctx: ToolContext,
) {
  return prepareSelectorChange(path, "name", input.name, input.new_name, ctx, input.unset);
}

// A lookup by the new selector could verify a different row. Resolve once and check by ID.
export async function prepareSelectorChange(
  path: string,
  field: "name" | "interface" | "slot",
  current: string,
  target: string | undefined,
  ctx: ToolContext,
  unset?: string[],
) {
  if (target === undefined) return;
  if (
    !current.trim() ||
    unset?.some((k) => [field, "numbers"].includes(k.trim().replace(/^!/, "")))
  )
    return "Error: Supply the current selector and omit it and numbers from unset.";
  if (path === "/routing table" && (current === "main" || target === "main"))
    return "Error: The main routing table name is reserved.";
  const match = (cmd: Cmd, value: string) =>
    path === "/ip dhcp-client" && field === "interface"
      ? cmd.raw(interfaceCondition(value))
      : cmd.set(field, value);
  const find = match(new Cmd(`${path} find where`), current);
  if (field === "interface" || path === "/queue simple") find.raw("and !dynamic");
  if (field === "slot") find.raw("and mounted=no and raid-master=none and swap=no");
  const id = (
    await executeMikrotikCommand(new Cmd(":put").raw(`[${find.build()}]`).build(), ctx)
  ).trim();
  if (commandUnsupported(id)) return "Error: This menu is not available on the target.";
  if (!/^\*[a-f0-9]+$/i.test(id)) return "Error: Expected exactly one matching editable row.";
  if (target !== current) {
    if (field === "interface" && !(path === "/routing igmp-proxy interface" && target === "all")) {
      const exists = new Cmd("/interface print count-only where").set("name", target);
      if ((await executeMikrotikCommand(exists.build(), ctx)).trim() !== "1")
        return "Error: Expected one existing destination interface.";
    }
    const scope = [
      "/interface ovpn-client",
      "/interface lte",
      "/interface bridge",
      "/interface vlan",
    ].includes(path)
      ? "/interface"
      : path;
    const check = match(new Cmd(`${scope} print count-only where`), target);
    if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
      return "Error: Duplicate or inaccessible destination selector.";
  }
  return {
    id,
    base: new Cmd(`${path} set`).set("numbers", id).build(),
    async write(
      command: string,
      verify?: (id: string) => Promise<boolean>,
      label = "Event scripts",
    ) {
      try {
        const raw = await executeMikrotikCommand(command, ctx);
        if (looksLikeError(raw)) return "Error: RouterOS rejected the row update.";
        const saved = match(
          new Cmd(`${path} print count-only where`).set(".id", id).raw("and"),
          target,
        );
        if ((await executeMikrotikCommand(saved.build(), ctx)).trim() === "1") {
          if (verify)
            return (await verify(id))
              ? `${label} verified on ${id}. Review any other settings separately.`
              : `Error: ${label} unconfirmed. Verify state before retrying.`;
          return `${field === "name" ? "Name" : field === "slot" ? "Slot" : "Interface"} verified on ${id}. Review any other settings separately.`;
        }
      } catch {
        // A failed readback does not mean the update failed.
      }
      return "Error: Change unconfirmed. Refresh the table before retrying.";
    },
  };
}

// Dedicated editors accept existing inline scripts too. Never fetch the previous source.
export async function prepareEventChange(
  ctx: ToolContext,
  path: "/interface vrrp" | "/ppp profile" | "/ip dhcp-client",
  current: string,
  target: string | undefined,
  scripts: Record<string, string | undefined>,
  unset?: string[],
) {
  const hasScript = Object.values(scripts).some((value) => value !== undefined);
  if (unset?.some((key) => Object.hasOwn(scripts, key.replaceAll("_", "-"))))
    return "Error: Clear an event script with an empty string instead of unset.";
  if (!hasScript && (path !== "/ip dhcp-client" || target === undefined)) return;
  if (target !== undefined && !target.trim()) return "Error: Supply a nonempty destination.";
  const row = await prepareSelectorChange(
    path,
    path === "/ip dhcp-client" ? "interface" : "name",
    current,
    target ?? current,
    ctx,
    unset,
  );
  if (!row || typeof row === "string" || !hasScript) return row;
  return {
    base: row.base,
    write(command: string) {
      const cmd = new Cmd(command);
      for (const [field, value] of Object.entries(scripts))
        if (value !== undefined) cmd.set(field, value);
      return row.write(cmd.build(), (id) => eventScriptsMatch(ctx, path, id, scripts));
    },
  };
}

/** Read the column names a particular RouterOS command accepts for value-name or proplist. */
export async function inspectFieldNames(
  input: string,
  ctx: ToolContext,
  publicNames?: ReadonlySet<string> | RegExp,
) {
  const cmd = new Cmd("/console inspect")
    .set("request", "completion")
    .set("input", input)
    .raw("as-value")
    .jsonResult(true);
  const raw: unknown = JSON.parse(await executeMikrotikCommand(cmd, ctx, { maxMs: 10000 }));
  if (raw === null) return new Set<string>();
  const rows = z
    .array(z.object({ type: z.string(), completion: z.string().optional() }))
    .parse(Array.isArray(raw) ? raw : [raw]);
  const names = new Set<string>();
  for (const { type, completion } of rows) {
    if (type !== "completion" || !completion) continue;
    // Console completion quotes multi-word columns such as "Will message enabled".
    // 7.17.2 leaves quoted multi-word completions open.
    const name = completion.replace(/^"([^"]+)"?$/, "$1");
    if (publicNames instanceof RegExp) {
      if (publicNames.test(name)) names.add(name);
      continue;
    }
    if (
      publicNames
        ? publicNames.has(name)
        : /^(?:[a-z0-9][a-z0-9.-]*|(?:basic-|supported-)?rates-a\/g)$/.test(name)
    )
      names.add(name);
  }
  return names;
}

export async function inspectArguments(path: string, ctx: ToolContext, exact = false) {
  const cmd = new Cmd("/console inspect")
    .set("request", "child")
    .set("path", path.slice(1).replaceAll("/", ","))
    .raw("without-paging");
  const reply = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
  if (looksLikeError(reply)) return;
  if (exact && reply.match(/^\s*self\s+(\S+)\s+cmd\b/m)?.[1] !== path.split("/").at(-1)) return;
  return new Set(Array.from(reply.matchAll(/^\s*child\s+(\S+)\s+arg\b/gm), (m) => m[1]!));
}

/** The same menu exposes incompatible tables across switch chips, even on one release. */
export function switchTableChecks(table: "vlan" | "port-isolation") {
  const path = `/interface ethernet switch ${table}`;
  const fields = (a: Record<string, unknown>) =>
    Object.entries(a)
      .filter(([k, v]) => v !== undefined && !["action", "id", "confirm"].includes(k))
      .map(([k, v]): [string, unknown] => [k.replaceAll("_", "-"), v]);
  return {
    path,
    async validate(a: Record<string, unknown>, op: string, ctx: ToolContext) {
      // Remove exposes only numbers. Identify the table by its setter first.
      const args = await inspectArguments(
        `/interface/ethernet/switch/${table}/${op === "remove" ? "set" : op}`,
        ctx,
        true,
      ).catch(() => undefined);
      if (!args?.has("ports")) return "Switch table unavailable on this device. No change sent.";
      const legacy = table === "vlan" && args.has("switch");
      if (table === "vlan" && legacy === args.has("svl"))
        return "Cannot distinguish the switch VLAN tables. No change sent.";
      if (table === "port-isolation" && (!args.has("type") || args.has("forwarding-override")))
        return "Expected a CRS isolation rule table. No change sent.";
      if (legacy && op === "add" && !a.switch) return "This switch requires switch on add.";
      if (!legacy && (a.vlan_id === 0 || a.vlan_id === 4095))
        return "Use VLAN IDs 1..4094 on CRS switches.";
      for (const [key] of fields(a))
        if (!args.has(key)) return `${key} unavailable. No change sent.`;
      const target = a.id ?? a.copy_from;
      if (!legacy && typeof target === "string") {
        const check = new Cmd(`${path} print count-only where`)
          .set(".id", target)
          .raw("and")
          .bool("dynamic", false);
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Expected one static CRS row. No change sent.";
      }
    },
    verify: (a: Record<string, unknown>, id: string, ctx: ToolContext) =>
      verifySwitchFields(path, fields(a), id, ctx),
  };
}

// These documented fields are missing on some builds. Check the actual operation,
// then verify the saved value even if RouterOS accepted the command silently.
export async function writeInterface(
  menu: "/interface/bridge" | "/interface/vlan",
  operation: "add" | "set",
  input: {
    name: string;
    new_name?: string;
    copy_from?: string;
    unset?: string[];
    hello_time?: string;
    l3_hw_offloading?: boolean;
    confirm_l3_offloading?: boolean;
  },
  command: string | Cmd,
  ctx: ToolContext,
) {
  const key = menu === "/interface/bridge" ? "hello-time" : "l3-hw-offloading";
  if (menu === "/interface/vlan") {
    const error = routingChangeError(input);
    if (error) return error;
    if (input.copy_from && input.l3_hw_offloading === undefined && !input.confirm_l3_offloading) {
      const check = new Cmd("/interface vlan print count-only where")
        .set(".id", input.copy_from)
        .raw("and l3-hw-offloading=yes");
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
        return "Error: Review inherited hardware routing and set confirm_l3_offloading=true.";
    }
  } else if (input.unset?.some((k) => k.replaceAll("_", "-") === key))
    return `Error: Set ${key} explicitly instead of unsetting it.`;
  const value = menu === "/interface/bridge" ? input.hello_time : input.l3_hw_offloading;
  if (value !== undefined) {
    const args = await inspectArguments(`${menu}/${operation}`, ctx).catch(() => undefined);
    if (!args?.has(key)) return `Error: ${key} unavailable for ${operation}. No change sent.`;
  }
  if (menu === "/interface/vlan") {
    const error = await linkMemberError(ctx, menu, input, input.unset);
    if (error) return error;
  }
  const path = menu.replace("/interface/", "/interface ");
  const rename = operation === "set" ? await prepareRename(path, input, ctx) : undefined;
  if (typeof rename === "string") return rename;
  let result: string;
  if (typeof command === "string") {
    // Set callers supply only the patch so a rename can bind it to the original ID.
    if (rename) result = await rename.write(new Cmd(rename.base).raw(command).build());
    else {
      const selector = menu === "/interface/bridge" ? quoteValue(input.name) : quoted(input.name);
      result = await executeMikrotikCommand(
        new Cmd(`${path} set [find name=${selector}]`).raw(command).build(),
        ctx,
      );
    }
  } else
    result = input.copy_from
      ? await addVerifiedRow(path, command, ctx, input)
      : await executeMikrotikCommand(command.build(), ctx);
  if (value === undefined) return result;
  if (result.startsWith("Error:") || looksLikeError(result)) return result;
  const count = new Cmd(`${path} print count-only where`);
  if (rename) count.set(".id", rename.id).raw("and");
  count
    .set("name", input.new_name ?? input.name)
    .raw("and")
    .set(key, typeof value === "boolean" ? yesno(value) : value);
  if ((await executeMikrotikCommand(count.build(), ctx).catch(() => "")).trim() !== "1")
    return `Error: ${key} readback unconfirmed. Inspect the interface before retrying.`;
  return result;
}

function checkedScript(name: string) {
  return new Cmd("/system script find where")
    .set("name", name)
    .raw("and")
    .bool("dont-require-permissions", false)
    .build();
}

export async function eventScriptError(
  ctx: ToolContext,
  names: (string | undefined)[],
  confirmed: boolean | undefined,
  policy: boolean | readonly string[] = false,
) {
  for (const name of new Set(names)) {
    if (name === undefined) continue;
    if (!confirmed) return "Error: Review the saved scripts and set confirm_scripts=true.";
    const id = (
      await executeMikrotikCommand(new Cmd(":put").raw(`[${checkedScript(name)}]`).build(), ctx)
    ).trim();
    if (!/^\*[0-9a-fA-F]+$/.test(id))
      return "Error: Expected a single saved script with permission checks enabled.";
    if (policy) {
      const allowed = policy === true ? ["read", "write", "test", "reboot"] : policy;
      const read = new Cmd("/system script get").set("number", id).set("value-name", "policy");
      const policies = (
        await executeMikrotikCommand(new Cmd(":put").raw(`[${read.build()}]`).build(), ctx)
      ).trim();
      if (!policies.split(/[;,]/).every((key) => allowed.includes(key.trim())))
        return policy === true
          ? "Error: Netwatch scripts are limited to read, write, test and reboot."
          : "Error: The saved script requires permissions outside the event policy.";
    }
  }
}

export const dhcpHooks = {
  "/ip dhcp-server": "lease-script",
  "/ip dhcp-client": "script",
  "/ipv6 dhcp-server": "binding-script",
  "/ipv6 dhcp-client": "script",
  "/ip dhcp-server alert": "on-alert",
} as const;

export function dhcpPath(menu: string) {
  const path = `/${menu.slice(1).replaceAll("/", " ")}`;
  return Object.hasOwn(dhcpHooks, path) ? (path as keyof typeof dhcpHooks) : undefined;
}

const monitorPolicies = ["ftp", "reboot", "read", "write", "test", "romon"];

// DHCP, scheduler and traffic monitor accept saved names. MQTT and HotSpot require command text.
export async function prepareRowScripts(
  ctx: ToolContext,
  menu: string,
  changes: Record<string, string | number | boolean>,
  confirmed?: boolean,
  id?: string,
) {
  const dhcp = dhcpPath(menu);
  const pathWithHook =
    dhcp ??
    (menu === "/system/scheduler"
      ? "/system scheduler"
      : menu === "/tool/traffic-monitor"
        ? "/tool traffic-monitor"
        : undefined);
  if (id && pathWithHook) {
    const field = dhcp ? dhcpHooks[dhcp] : "on-event";
    const value = changes[field];
    if (value === undefined) return;
    if (typeof value !== "string" || (value !== "" && !eventScriptName.safeParse(value).success))
      return `Error: Use a saved script name or an empty string for ${field}.`;
    if (value) {
      const policy = dhcp
        ? false
        : pathWithHook === "/tool traffic-monitor"
          ? monitorPolicies
          : String(changes.policy).split(",");
      const error = await eventScriptError(ctx, [value], confirmed, policy);
      if (error) return error;
    }
    return async (target: string) => {
      if (!(await eventScriptsMatch(ctx, pathWithHook, target, { [field]: value })))
        return dhcp
          ? "Error: DHCP script unconfirmed. Verify the row before retrying."
          : "Error: Event script unconfirmed. Verify the row before enabling.";
    };
  }
  const ppp = menu === "/ppp/profile";
  const vrrp = menu === "/interface/vrrp";
  if (!ppp && !vrrp && menu !== "/iot/mqtt/subscriptions" && menu !== "/ip/hotspot/user/profile")
    return;
  const mqtt = menu === "/iot/mqtt/subscriptions";
  const path = vrrp
    ? "/interface vrrp"
    : ppp
      ? "/ppp profile"
      : mqtt
        ? "/iot mqtt subscriptions"
        : "/ip hotspot user profile";
  if (
    mqtt &&
    id &&
    (changes.broker !== undefined || changes.topic !== undefined) &&
    changes["on-message"] === undefined &&
    !(await eventScriptsMatch(ctx, path, id, { "on-message": "" }))
  )
    return "Error: Clear or explicitly replace on-message before changing the subscription target.";
  const expected: Record<string, string> = {};
  const names: string[] = [];
  for (const field of vrrp
    ? ["on-backup", "on-fail", "on-master"]
    : ppp
      ? ["on-up", "on-down"]
      : mqtt
        ? ["on-message"]
        : ["on-login", "on-logout"]) {
    const name = changes[field] ?? (!id && changes["copy-from"] ? "" : undefined);
    if (name === undefined) continue;
    if (name === "") expected[field] = "";
    else {
      const parsed = eventScriptName.safeParse(name);
      if (!parsed.success) return `Error: Use a saved script name or an empty string for ${field}.`;
      names.push(parsed.data);
      expected[field] = new Cmd("/system script run")
        .raw(`[${checkedScript(parsed.data)}]`)
        .build();
    }
  }
  if (!Object.keys(expected).length) return;
  const error = await eventScriptError(ctx, names, confirmed);
  if (error) return error;
  if (mqtt && names.length) {
    const broker = new Cmd("/iot mqtt brokers print count-only where");
    if (typeof changes.broker === "string" && changes.broker.trim())
      broker.set("name", changes.broker);
    else if (id && changes.broker === undefined) {
      const read = new Cmd("/iot mqtt subscriptions get")
        .set("number", id)
        .set("value-name", "broker");
      broker.raw(`name=[${read.build()}]`);
    } else return "Error: Supply the MQTT broker name.";
    broker.raw("and ssl=yes and connected=no and auto-connect=no");
    if ((await executeMikrotikCommand(broker.build(), ctx).catch(() => "")).trim() !== "1")
      return "Error: Stage on-message on a disconnected TLS broker with auto-connect=no.";
  }
  Object.assign(changes, expected);
  return async (target: string) => {
    if (!(await eventScriptsMatch(ctx, path, target, expected)))
      return "Error: Event scripts unconfirmed. Verify the row before retrying.";
  };
}

export async function copyDhcpRow(
  path: keyof typeof dhcpHooks,
  cmd: Cmd,
  ctx: ToolContext,
  input: { interface: string; copy_from?: string; disabled?: boolean },
  script?: string,
) {
  const source = input.copy_from;
  if (!source) return "Error: Missing DHCP copy source.";
  const field = dhcpHooks[path];
  // The source may have an inline script. Keep unreviewed hooks inactive.
  const inheritDisabled = input.disabled === true && field !== "on-alert";
  if (!inheritDisabled && !script && !(await eventScriptsMatch(ctx, path, source, { [field]: "" })))
    return field === "on-alert"
      ? "Error: Cannot inherit an unreviewed DHCP alert script. Supply a reviewed on_alert or use a clean source."
      : "Error: Source may have a DHCP script. Copy with disabled=true to review it before activation.";
  return addVerifiedRow(path, cmd, ctx, input, async (id) => {
    const check = new Cmd(`${path} print count-only where`).set(".id", id).raw("and");
    check.raw(interfaceCondition(input.interface));
    if (input.disabled !== undefined) check.raw("and").bool("disabled", input.disabled);
    if (
      (await executeMikrotikCommand(check.build(), ctx)).trim() !== "1" ||
      !(await eventScriptsMatch(ctx, path, id, {
        [field]: script || (inheritDisabled ? undefined : ""),
      }))
    )
      return "Error: DHCP copy unconfirmed. Inspect the new row before retrying.";
  }).catch(() => "Error: DHCP copy unconfirmed. Inspect the table before retrying.");
}

export const eventCopySource = addSelectors.copy_from.describe(
  "Copy a stable row .id to a new name with disabled=true. Use only reviewed saved script names with confirm_scripts=true. Omitted or empty event scripts are cleared. Review inherited settings before enabling.",
);

export async function copyEventRow(
  ctx: ToolContext,
  path: "/system scheduler" | "/tool traffic-monitor" | "/tool netwatch",
  cmd: Cmd,
  input: {
    copy_from?: string;
    name?: string;
    disabled?: boolean;
    confirm_scripts?: boolean;
    policy?: string;
    on_event?: string;
    up_script?: string;
    down_script?: string;
    test_script?: string;
  },
  settings: Record<string, string | number | undefined>,
) {
  const { copy_from, name, disabled, confirm_scripts } = input;
  if (!copy_from || !name?.trim() || !disabled)
    return "Error: Supply a new name and disabled=true for an event copy.";
  const events: Record<string, string> =
    path === "/tool netwatch"
      ? {
          "up-script": input.up_script ?? "",
          "down-script": input.down_script ?? "",
          "test-script": input.test_script ?? "",
        }
      : { "on-event": input.on_event ?? "" };
  const names = Object.values(events).filter(Boolean);
  if (names.some((value) => !eventScriptName.safeParse(value).success))
    return "Error: Use only saved script names or empty event fields when copying.";
  const policy =
    path === "/tool netwatch"
      ? true
      : path === "/tool traffic-monitor"
        ? monitorPolicies
        : (input.policy ?? "read").split(",");
  const invalid = await eventScriptError(ctx, names, confirm_scripts, policy);
  if (invalid) return invalid;
  for (const [field, value] of Object.entries(events)) cmd.set(field, value);
  const findCreated = new Cmd(`${path} find where`).set("name", name);
  return addVerifiedRow(path, cmd, ctx, { copy_from, findCreated }, async (id) => {
    const check = new Cmd(`${path} print count-only where`)
      .set(".id", id)
      .raw("and disabled=yes and")
      .set("name", name);
    for (const [field, value] of Object.entries(settings))
      if (value !== undefined) check.raw("and").set(field, value);
    if (
      (await executeMikrotikCommand(check.build(), ctx)).trim() !== "1" ||
      !(await eventScriptsMatch(ctx, path, id, events))
    )
      return "Error: Event copy unconfirmed. Verify settings and scripts before enabling.";
  }).catch(() => "Error: Event copy unconfirmed. Inspect the table before retrying.");
}

// Check references on-device. A previous binding may contain an inline script.
export async function eventScriptsMatch(
  ctx: ToolContext,
  path:
    | "/tool netwatch"
    | "/system scheduler"
    | "/system script"
    | "/tool traffic-monitor"
    | "/iot mqtt subscriptions"
    | "/ip hotspot user profile"
    | "/interface vrrp"
    | "/ppp profile"
    | keyof typeof dhcpHooks,
  id: string,
  expected: Partial<
    Record<
      | (typeof dhcpHooks)[keyof typeof dhcpHooks]
      | "up-script"
      | "down-script"
      | "test-script"
      | "on-event"
      | "source"
      | "on-master"
      | "on-backup"
      | "on-fail"
      | "on-up"
      | "on-down"
      | "on-message"
      | "on-login"
      | "on-logout",
      string | undefined
    >
  >,
) {
  const match = new Cmd(`${path} find where`).set(".id", id);
  const checks = [`[:len [${match.build()}]]=1`];
  for (const [field, name] of Object.entries(expected)) {
    if (name === undefined) continue;
    const get = new Cmd(`${path} get`).set("number", id).set("value-name", field);
    checks.push(`[:tostr [${get.build()}]]=${quoted(name)}`);
  }
  if (checks.length === 1) return true;
  const cmd = new Cmd(":put").raw(`((${checks.join(") and (")}))`);
  return (await executeMikrotikCommand(cmd.build(), ctx).catch(() => "")).trim() === "true";
}
