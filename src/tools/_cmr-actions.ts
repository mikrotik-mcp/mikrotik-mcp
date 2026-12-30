import { z } from "zod";
import { cmrActionFields } from "../core/routeros-config-fields";
import type { ToolContext } from "../core/context";
import { Cmd, looksLikeError, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { assignmentMatches } from "./_profile-reset";
import { eventScriptName } from "../core/schema";
import { addVerifiedRow } from "./_create-rule";

type Row = Record<string, string | number | boolean>;
export const cmrResetWarnings: Readonly<Record<string, string>> = {
  "/cmr/layout": "Reset can clear the background and scale. The comment can persist.",
  "/cmr/layout/node":
    "Supply either device or target-layout. Omitted coordinates can be cleared. The parent layout cannot change.",
  "/cmr/layout/link":
    "Repeat the layout and both endpoints to keep them. The parent layout cannot change.",
  "/cmr/device":
    "Use an inactive, disconnected device. Repeat the pairing requirement if configured. Omitted labels can change VLAN and radio selection.",
  "/cmr/vlan":
    "Repeat port-labels and any configured labels and role on a disabled rule. Specify vlan-ids and disabled=true. Access uses only the first VLAN.",
  "/cmr/wifi/radio":
    "Repeat the device labels and disabled=true on a disabled rule. Omitted radio overrides can be cleared.",
};

/** Bind the reviewed settings to one topology entry, inactive device or disabled assignment. */
export function cmrRowReset(
  ctx: ToolContext,
  menu: string,
  path: string,
  id: string,
  cmd: Cmd,
  values: Row,
) {
  const find = new Cmd(`${path} find where`).set(".id", id);
  const device = menu === "/cmr/device",
    vlan = menu === "/cmr/vlan";
  const rule = vlan || menu === "/cmr/wifi/radio";
  if (rule) {
    if (values.disabled !== true) return "Error: Specify disabled=true for a disabled CMR rule.";
    if (vlan && (!values["port-labels"] || !values["vlan-ids"]))
      return "Error: Supply port-labels and vlan-ids.";
    find.raw("and disabled=yes");
    if (vlan) find.raw(values.role === undefined ? "and !role" : `and role=${quoted(values.role)}`);
    for (const k of vlan ? ["labels", "port-labels"] : ["labels"])
      find.raw(values[k] === undefined ? `and !${k}` : `and ${k}=${quoted(values[k]!)}`);
  }
  if (device) {
    find.raw("and inactive=yes and !controller and !pending and !remote-pending and !connected");
    if (values.ids !== undefined) find.raw(`and ids=${quoted(String(values.ids).toUpperCase())}`);
    find.raw(
      values["pairing-requirement"] === undefined
        ? "and !pairing-requirement"
        : `and pairing-requirement=${quoted(values["pairing-requirement"])}`,
    );
  }
  if (menu === "/cmr/layout/node" && !values.device && !values["target-layout"])
    return "Error: Supply device or target-layout for the node.";
  if (values.layout !== undefined) find.raw(`and layout=${quoted(values.layout)}`);
  const guards = [`([:len [${find.build()}]]=1)`];
  const references: string[] = [];
  for (const key of ["layout", "device", "target-layout", "node1", "node2"]) {
    const value = values[key];
    if (value === undefined) continue;
    const node = key === "node1" || key === "node2";
    const byId = /^\*[a-f0-9]+$/i.test(String(value));
    const target = key === "device" ? "/cmr device" : node ? "/cmr layout node" : "/cmr layout";
    const lookup = new Cmd(`${target} find where`).set(
      byId ? ".id" : key === "device" ? "identity" : "name",
      value,
    );
    if (node)
      lookup.raw(
        `and layout=${values.layout === undefined ? `[/cmr layout link get ${quoted(id)} layout]` : quoted(values.layout)}`,
      );
    guards.push(`([:len [${lookup.build()}]]=1)`);
    if (byId)
      references.push(
        `:if ([:len [${path} find where .id=${quoted(id)} and ${key}=${quoted(value)}]]=1) do={ :set ($row->"${key}") ${quoted(value)} }`,
      );
  }
  const guard = (body: string) =>
    `:if (${guards.join(" and ")}) do={ ${body} } else={ :put "skipped" }`;
  const get = new Cmd(`${path} get`).set("number", id);
  const read = guard(
    `:local row [${get.build()}]; :set ($row->"links"); ${references.join("; ")}${references.length ? ";" : ""} :put [:serialize to=json options=json.no-string-conversion value=$row]`,
  );
  const command = guard(cmd.build());
  return {
    command,
    preview: command,
    approval: command,
    async snapshot() {
      try {
        const row = JSON.parse(await executeMikrotikCommand(read, ctx));
        if (row?.[".id"] !== id.toUpperCase()) return;
        if (
          rule &&
          (row.disabled !== true ||
            (vlan && row.role !== values.role) ||
            ["labels", ...(vlan ? ["port-labels"] : [])].some((k) =>
              values[k] === undefined ? row[k]?.length : !assignmentMatches(k, row[k], values[k]!),
            ))
        )
          return;
        if (
          device &&
          (row.inactive !== true ||
            row.connected !== false ||
            row.controller ||
            row.pending ||
            row["remote-pending"] ||
            row["pairing-requirement"] !== values["pairing-requirement"] ||
            !row.ids ||
            (values.ids !== undefined && !assignmentMatches("ids", row.ids, values.ids)))
        )
          return;
        return JSON.stringify(row);
      } catch {
        return undefined;
      }
    },
    verified(after: string) {
      const row = JSON.parse(after);
      return Object.entries(values).every(([k, v]) => assignmentMatches(k, row[k], v));
    },
  };
}

const script = z.strictObject({
  name: eventScriptName.describe(
    "Existing reviewed system script. CMR requires reduced-rights execution. Permissions are never changed here.",
  ),
  reviewed: z.literal(true),
  variables: z
    .array(z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,62}$/))
    .min(1)
    .max(64)
    .optional(),
});
const method = z.enum(["get", "post", "put", "delete", "head", "patch"]);
const webhook = z.strictObject({
  url: z
    .url({ protocol: /^https$/ })
    .max(2048)
    .refine(
      (v) => /^https:\/\/[^/@?#]+(?:[/?]|$)/i.test(v) && !/[\\\s#]/.test(v),
      "Use an HTTPS URL without credentials or fragment.",
    ),
  method,
  body: z
    .string()
    .min(1)
    .max(4096)
    .optional()
    .describe(
      "CMR placeholders such as [device] are supported. Add Content-Type explicitly when needed.",
    ),
  headers: z
    .array(
      z
        .string()
        .max(1024)
        .regex(
          /^[A-Za-z0-9-]+: [\x20-\x2B\x2D-\x7E]+$/,
          "Use Header: value without commas or controls.",
        )
        .refine((v) => !/^(?:host|content-length|transfer-encoding|connection):/i.test(v)),
    )
    .min(1)
    .max(16)
    .optional(),
});
export const cmrActions = z
  .strictObject({
    script: script.nullish(),
    webhook: webhook.nullish(),
  })
  .refine((v) => v.script !== undefined || v.webhook !== undefined, "Provide a script or webhook.")
  .optional()
  .describe(
    "Only for /cmr/alert. Add with name and disabled=true, or edit actions alone on a disabled row. Each supplied group replaces its settings. Use null to clear a group. Copies clear both groups unless supplied.",
  );

/** Existing rules and copies may supply the other half of a condition. */
export function cmrConditionError(row: Row, fresh: boolean) {
  const has = (key: string) => row[key] !== undefined;
  const health = has("health-above") || has("health-below");
  if ((has("health-above") && has("health-below")) || (fresh && health !== has("health-value")))
    return "Error: Pair health-value with exactly one of health-above or health-below.";
  const events = [
    row.rebooted === true,
    row["unpaired-device-connected"] === true,
    has("upgrade-done"),
    has("upgrade-job-done"),
    has("interface-type") || has("interface-change"),
    has("log-topics") || has("log-regex"),
  ].filter(Boolean).length;
  if (events > 1) return "Error: Choose at most one CMR event condition.";
  if (
    fresh &&
    !events &&
    !health &&
    ![
      "connected",
      "disconnected-more-than",
      "upgrade-available",
      "cpu-above",
      "cpu-below",
      "mem-above",
      "mem-below",
      "hdd-above",
      "hdd-below",
    ].some(has)
  )
    return "Error: Supply at least one CMR alert condition.";
}

export const cmrUnsetHint =
  "Use exact action field names in unset alone on a disabled CMR alert. Only listed fields are cleared.";

export function describeCmrAction(name: string, operation: string) {
  if (operation === "unset")
    return { name, input_hint: cmrUnsetHint, type: "string", can_unset: true, sensitive: true };
  const key = cmrActionFields[name as keyof typeof cmrActionFields];
  return {
    name,
    input_key: `cmr_actions.${key}`,
    input_hint: cmrActions.description,
    type: name === "action.script-vars" || name === "action.http-headers" ? "array" : "string",
    enum: name === "action.http-method" ? method.options : undefined,
    can_unset: operation === "set",
    sensitive: true,
  };
}

type Actions = NonNullable<z.infer<typeof cmrActions>>;

export async function writeCmrActions(
  ctx: ToolContext,
  actions: Actions,
  target: { id: string; unset?: string[] } | { add: Cmd; name: string; source?: string },
) {
  const copy = "add" in target && target.source;
  const { script, webhook } = actions;
  const settings: Partial<Record<keyof typeof cmrActionFields, string | string[] | undefined>> = {};
  if ("id" in target && target.unset) {
    if (new Set(target.unset).size !== target.unset.length) return "Error: Duplicate unset field.";
    for (const field of target.unset) {
      if (!Object.hasOwn(cmrActionFields, field)) return `Error: ${cmrUnsetHint}`;
      settings[field as keyof typeof cmrActionFields] = undefined;
    }
  }
  if (copy || script !== undefined) {
    settings["action.script"] = script?.name;
    settings["action.script-vars"] = script?.variables;
  }
  if (copy || webhook !== undefined) {
    settings["action.http-url"] = webhook?.url;
    settings["action.http-method"] = webhook?.method;
    settings["action.http-body"] = webhook?.body;
    settings["action.http-headers"] = webhook?.headers;
  }
  const disabled = (id: string) =>
    new Cmd("/cmr alert find where").set(".id", id).raw("and disabled").build();
  const cmd =
    "add" in target ? target.add : new Cmd("/cmr alert set").raw(`[${disabled(target.id)}]`);
  for (const [key, value] of Object.entries(settings)) {
    if (value === undefined) cmd.switch(key, false);
    else cmd.set(key, Array.isArray(value) ? value.join(",") : value);
  }
  const error = "Error: CMR alert actions unconfirmed. Inspect the disabled rule before retrying.";
  const verify = async (id: string) => {
    const checks = [`[:len [${disabled(id)}]]=1`];
    if ("add" in target) {
      const read = new Cmd("/cmr alert get").set("number", id).set("value-name", "name");
      checks.push(`[:tostr [${read.build()}]]=${quoted(target.name)}`);
    }
    // Compare on the router so webhook credentials never enter an SSH reply.
    for (const [key, value] of Object.entries(settings)) {
      const read = new Cmd("/cmr alert get").set("number", id).set("value-name", key);
      checks.push(
        `[:tostr [${read.build()}]]=${quoted(Array.isArray(value) ? value.join(";") : (value ?? ""))}`,
      );
    }
    const result = await executeMikrotikCommand(`:put ((${checks.join(") and (")}))`, ctx);
    return result.trim() === "true" ? undefined : error;
  };
  try {
    if (script) {
      const check = new Cmd("/system script print count-only where").set("name", script.name);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return "Error: Expected exactly one reviewed saved script.";
    }
    if ("add" in target) {
      const duplicate = new Cmd("/cmr alert print count-only where").set("name", target.name);
      if ((await executeMikrotikCommand(duplicate.build(), ctx)).trim() !== "0")
        return "Error: Expected a new CMR alert name.";
      return await addVerifiedRow("/cmr alert", cmd, ctx, { copy_from: target.source }, verify);
    }
    if ((await executeMikrotikCommand(`:put [:len [${disabled(target.id)}]]`, ctx)).trim() !== "1")
      return "Error: Expected one disabled CMR alert.";
    const reply = await executeMikrotikCommand(cmd.build(), ctx);
    if (looksLikeError(reply)) return error;
    return (await verify(target.id)) ?? "Disabled CMR alert actions verified.";
  } catch {
    return error;
  }
}
