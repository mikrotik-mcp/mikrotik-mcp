import { z } from "zod";
import type { ToolContext } from "../core/context";
import { Cmd, looksLikeError, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { eventScriptName } from "../core/schema";
import { addVerifiedRow } from "./_create-rule";

export const cmrActionFields = {
  "action.script": "script.name",
  "action.script-vars": "script.variables",
  "action.http-url": "webhook.url",
  "action.http-method": "webhook.method",
  "action.http-body": "webhook.body",
  "action.http-headers": "webhook.headers",
};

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

export function describeCmrAction(name: string) {
  const key = cmrActionFields[name as keyof typeof cmrActionFields];
  return {
    name,
    input_key: `cmr_actions.${key}`,
    input_hint: cmrActions.description,
    type: name === "action.script-vars" || name === "action.http-headers" ? "array" : "string",
    enum: name === "action.http-method" ? method.options : undefined,
    can_unset: false,
    sensitive: true,
  };
}

type Actions = NonNullable<z.infer<typeof cmrActions>>;

export async function writeCmrActions(
  ctx: ToolContext,
  actions: Actions,
  target: { id: string } | { add: Cmd; name: string; source?: string },
) {
  const copy = "add" in target && target.source;
  const { script, webhook } = actions;
  const settings: Partial<Record<keyof typeof cmrActionFields, string | string[] | undefined>> = {};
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
