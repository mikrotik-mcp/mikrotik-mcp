import type { ToolContext } from "../core/context";
import { Cmd, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { eventScriptError } from "./_checked-write";
import { resolveSingleRowId } from "./_row-operation";

export const logActionMenu = "/system/logging/action";
export const logActionPath = "/system logging action";
export const logEmailNote =
  " Email delivery follows the TLS setting in /tool/e-mail. The action's email-start-tls flag has no effect.";
export const logNameError = "Error: Supply the full name of one existing logging action.";
type Props = Record<string, string | number | boolean>;

/** RouterOS silently expands a unique prefix when a rule references a destination by name. */
export function loggingActionId(ctx: ToolContext, name: string) {
  return resolveSingleRowId(logActionPath, "name", name, undefined, ctx);
}

const targets: Record<string, string> = {
  memory: "memory-lines memory-stop-on-full",
  disk: "disk-file-name disk-file-count disk-lines-per-file disk-stop-on-full",
  email: "email-to email-cc email-start-tls",
  echo: "remember",
  remote:
    "remote remote-port src-address vrf remote-log-format remote-protocol check-certificate cef-event-delimiter syslog-severity syslog-facility syslog-time-format add-topics-string",
  script: "script",
};

/** Only accept options for the selected destination, including partial edits and copied settings. */
export async function logActionError(
  ctx: ToolContext,
  values: Props,
  operation: "add" | "set" | "reset",
  confirmed?: boolean,
  id?: string,
) {
  const { target, script } = values;
  if (operation === "reset") {
    if (!values.name || !target)
      return "Error: Supply name and target explicitly for a logging action reset.";
    if (target === "memory" && !values["memory-lines"])
      return "Error: Specify memory-lines. Resetting retention can discard messages.";
    if (target === "disk" && !values["disk-file-name"])
      return "Error: Supply disk-file-name to avoid sharing the default log files.";
    if (target === "email" && !String(values["email-to"] ?? "").trim())
      return "Error: Specify an email-to recipient.";
    if (target === "remote") {
      if (!values.remote || !values["remote-protocol"])
        return "Error: Specify remote and remote-protocol explicitly.";
      if (values["remote-protocol"] === "tls" && values["check-certificate"] !== true)
        return "Error: Use check-certificate=true for a TLS reset.";
    }
  }
  if (target !== undefined && (target === "script") !== (script !== undefined))
    return "Error: Supply script exactly when target=script.";
  const source = operation === "reset" ? undefined : id;
  for (const [kind, fields] of Object.entries(targets)) {
    const key = fields.split(" ").find((k) => Object.hasOwn(values, k));
    if (!key) continue;
    if (target === undefined && source) {
      const check = new Cmd(`${logActionPath} print count-only where`)
        .set(".id", source)
        .raw("and")
        .set("target", kind);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
        return kind === "script"
          ? "Error: A script-only edit requires a current script target."
          : `Error: ${key} requires a current ${kind} target.`;
    } else if (target !== kind) return `Error: ${key} requires target=${kind}.`;
  }
  for (const [option, allowed, keys] of [
    ["remote-log-format", ["syslog"], ["syslog-severity", "syslog-facility", "add-topics-string"]],
    ["remote-log-format", ["cef"], ["cef-event-delimiter"]],
    ["remote-log-format", ["syslog", "cef"], ["syslog-time-format"]],
    ["remote-protocol", ["tls"], ["check-certificate"]],
  ] as const) {
    const key = keys.find((k) => Object.hasOwn(values, k));
    if (!key) continue;
    if (
      allowed.some((mode) => mode === values[option]) ||
      (option === "remote-log-format" &&
        values["bsd-syslog"] === true &&
        allowed.some((mode) => mode === "syslog"))
    )
      continue;
    if (values[option] === undefined && source) {
      const check = new Cmd(`${logActionPath} print count-only where`)
        .set(".id", source)
        .raw(`and (${allowed.map((mode) => `${option}=${mode}`).join(" or ")})`);
      if ((await executeMikrotikCommand(check.build(), ctx)).trim() === "1") continue;
    }
    return `Error: ${key} requires ${option}=${allowed.join(" or ")}.`;
  }
  if (typeof script === "string") {
    const error = await eventScriptError(ctx, [script], confirmed);
    if (error) return error;
  }
  if (values["disk-file-name"] !== undefined) {
    const check = new Cmd(`${logActionPath} print count-only where target=disk and`).set(
      "disk-file-name",
      values["disk-file-name"],
    );
    if (id && operation !== "add") check.raw(`and .id!=${quoted(id)}`);
    if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "0")
      return "Error: Supply a unique disk-file-name. Another action may use these files.";
  }
  if (values.vrf !== undefined) {
    const check = new Cmd("/ip vrf print count-only where").raw(
      `name=${quoted(String(values.vrf))}`,
    );
    if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
      return "Error: Use the exact name of an existing VRF.";
  }
}

/** Bind approval to an unreferenced custom destination. Never return old recipients or script references. */
export async function logResetState(ctx: ToolContext, id: string) {
  const query = new Cmd(`${logActionPath} print as-value where`)
    .set(".id", id)
    .raw("and !default and !managed");
  const digest = await executeMikrotikCommand(
    `:local rows [${query.build()}]; :if ([:len $rows]=1) do={ :if ([:len [/system logging find where action=($rows->0->".id")]]=0) do={ :put [:convert [:serialize to=json options=json.no-string-conversion value=$rows] from=raw to=hex transform=sha512] } }`,
    ctx,
  ).catch(() => "");
  return /^[a-f0-9]{128}$/i.test(digest.trim()) ? digest.trim() : undefined;
}

/** RouterOS accepts inapplicable fields without storing them. Verify each effective override. */
export async function logActionMismatch(
  ctx: ToolContext,
  selector: { id: string } | { name: string },
  values: Props,
) {
  const check = new Cmd(`${logActionPath} print count-only where`);
  if ("id" in selector) check.set(".id", selector.id);
  else check.set("name", selector.name);
  if (values.script !== undefined && !values.target) check.raw("and target=script");
  for (const [key, value] of Object.entries(values)) {
    if (key === "name" && "name" in selector) continue;
    check.raw("and");
    if ((key === "comment" && value === "") || (key === "remote-port" && Number(value) === 0))
      check.switch(key, false);
    else if (typeof value === "boolean") check.bool(key, value);
    else check.set(key, value);
  }
  if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
    return "Error: Logging action unconfirmed. Verify the destination and its settings before retrying.";
}
