import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { resetCredentials } from "../core/routeros-config-fields";
import { Cmd } from "../core/routeros";
import { routerOSDurationNanos } from "../core/routeros-time";
import { mountPath, mountDirectory, mountList, mountMode } from "./_container-safety";
import { containerResetSchema } from "./container";

type Values = Record<string, string | number | boolean>;
const salt = randomBytes(32).toString("hex");
const protectedText = z.string().optional();
export const containerCredentials = {
  env_secret: protectedText.describe(
    "Replacement value for a disabled /container/envs entry (empty clears it), or existing inline env on a stopped container.",
  ),
  mount_secret: protectedText.describe("Repeat the current inline container mount expression."),
  cmd_secret: protectedText.describe("Repeat the existing container command override."),
  entrypoint_secret: protectedText.describe("Repeat the existing container entrypoint."),
  healthcheck_secret: protectedText.describe("Repeat the existing container healthcheck command."),
  shell_secret: protectedText.describe("Repeat the existing container shell override."),
};
export const containerWarning: Record<string, string> = {
  "/container/envs":
    "Repeat list and key on a disabled entry with disabled=true. Supply env_secret separately, including an explicit empty string to clear it. Check every consumer before enabling.",
  "/container/mounts":
    "Repeat list, src and dst with disabled=true. Specify mode explicitly. Omission would reset access to read-write. Review all consumers before enabling.",
  "/container":
    "Back up first. Reset can erase the image ID, tag, architecture and OS. Use update_container for ordinary changes. Set confirm_image_metadata_loss=true. Repeat name, interface, root-dir, layer-dir (empty if unset), file and/or remote-image and protected overrides. Require a stopped unprivileged container without devices or automatic restarts. Set privileged=false, start-on-boot=false, restart-policy=no and check-certificate=true. Omitted limits and other settings can reset to defaults.",
};

/** Validate public overrides with the same units and composite syntax as add and set. */
export function normalizeContainerReset(menu: string, v: Values, confirm?: boolean) {
  if (menu !== "/container") {
    if (v.disabled !== true || !mountList.safeParse(v.list).success)
      return "Error: Repeat the exact list and specify disabled=true.";
    if (menu === "/container/envs") {
      if (!mountList.safeParse(v.key).success) return "Error: Repeat the environment variable key.";
      return;
    }
    if (!mountMode.safeParse(v.mode).success) return "Error: Supply an explicit mount mode.";
    for (const k of ["src", "dst"]) {
      const path = mountDirectory.safeParse(v[k]);
      if (!path.success)
        return "Error: Repeat dedicated src and dst directories without root or dot segments.";
      v[k] = mountPath(path.data);
    }
    return;
  }
  if (!confirm)
    return "Error: Back up the container and set confirm_image_metadata_loss=true. Reset can erase image metadata.";
  if (
    v.privileged !== false ||
    v["start-on-boot"] !== false ||
    v["restart-policy"] !== "no" ||
    v["check-certificate"] !== true ||
    (v.devices !== undefined && v.devices !== "") ||
    (v["restart-interval"] !== undefined &&
      routerOSDurationNanos(String(v["restart-interval"])) !== 0n)
  )
    return "Error: Keep privilege and autostart off, omit devices, use restart-policy=no without a positive interval and enable certificate checks.";
  if (
    !v.interface ||
    (!v.file && !v["remote-image"]) ||
    !mountDirectory.safeParse(v["root-dir"]).success ||
    (v["layer-dir"] !== "" && !mountDirectory.safeParse(v["layer-dir"]).success)
  )
    return "Error: Repeat interface, image source, root-dir and layer-dir. Use an empty layer-dir when unset.";
  if (v["remote-image"] && v["ignore-remote-image-change"] !== true)
    return "Error: Require ignore-remote-image-change=true for a registry source.";
  const inputs = Object.fromEntries(
    Object.entries(v).map(([k, value]) => [k.replaceAll("-", "_"), value]),
  );
  const result = containerResetSchema.safeParse(inputs);
  if (!result.success)
    return `Error: Invalid container property ${result.error.issues[0]?.path.join(".") || "name"}.`;
  for (const [k, value] of Object.entries(result.data))
    if (value !== undefined) v[k.replaceAll("_", "-")] = value;
  for (const key of ["root-dir", "layer-dir"]) if (v[key]) v[key] = mountPath(String(v[key]));
}

const digest = (expression: string) =>
  `[:convert ("${salt}" . ${expression}) from=raw to=hex transform=sha512]`;

/** Keep private environment and command data on the router. Bind approval to the complete stopped configuration. */
export function containerReset(
  ctx: ToolContext,
  menu: string,
  path: string,
  id: string,
  cmd: Cmd,
  values: Values,
  secrets: Record<string, string | undefined>,
) {
  const image = menu === "/container";
  const env = menu === "/container/envs";
  const find = new Cmd(`${path} find where`).set(".id", id);
  if (image) {
    find.raw(
      "and stopped=yes and dynamic=no and privileged=no and !devices and start-on-boot=no and restart-policy=no",
    );
    for (const k of ["name", "interface", "root-dir", "layer-dir", "file", "remote-image"])
      find.raw("and").set(k, values[k] ?? "");
    for (const k of ["user", "envlists", "mountlists"]) {
      if (values[k] === undefined) find.raw(`and !${k}`);
      else find.raw("and").set(k, values[k]!);
    }
  } else {
    find.raw("and disabled=yes and").set("list", values.list!);
    for (const k of env ? ["key"] : ["src", "dst"]) find.raw("and").set(k, values[k]!);
    if (env && secrets.env_secret === undefined)
      return "Error: Supply env_secret. An empty string explicitly clears the variable.";
  }
  const preview = new Cmd(cmd.build());
  const proofs: string[] = [];
  for (const [field, input] of Object.entries(resetCredentials[menu] ?? {})) {
    const value = secrets[input];
    if (value === undefined) {
      find.raw(`and !${field}`);
      continue;
    }
    if (image && !value) return "Error: Repeat nonempty overrides or omit them when unset.";
    cmd.set(field, value);
    preview.set(field, `<${input}>`);
    const expected = image ? JSON.stringify(value.split(",")) : value;
    const fingerprint = createHash("sha512").update(salt).update(expected).digest("hex");
    const prop = `($state->"${field}")`;
    const raw = image
      ? `[:serialize to=json options=json.no-string-conversion value=${prop}]`
      : prop;
    proofs.push(`(${digest(raw)}="${fingerprint}")`);
  }
  const check = new Cmd(`${path} find where`).set(".id", id);
  for (const [k, v] of Object.entries(values)) {
    check.raw("and");
    if (typeof v === "boolean") check.bool(k, v);
    else check.set(k, v);
  }
  const get = new Cmd(`${path} get`).set("number", id);
  const matches = proofs.length ? proofs.join(" and ") : "true";
  const guard = (body: string) =>
    `:if ([:len [${find.build()}]]=1) do={ :local state [${get.build()}]; ${body} } else={ :put "skipped" }`;
  const command = guard(
    image && proofs.length
      ? `:if (${matches}) do={ ${cmd.build()} } else={ :put "skipped" }`
      : cmd.build(),
  );
  const redacted = guard(preview.build());
  const stable = image
    ? '[:serialize to=json options=json.no-string-conversion value={($state->"config-json");($state->"layers")}]'
    : '($state->".id")';
  const read = guard(
    `:put ${digest("[:serialize to=json options=json.no-string-conversion value=$state]")}; :put ${digest(stable)}; :put (([:len [${check.build()}]]=1) and ${matches})`,
  );
  let previous: string | undefined;
  return {
    command,
    preview: redacted,
    approval: [redacted, proofs],
    async snapshot() {
      const output = (await executeMikrotikCommand(read, ctx).catch(() => "")).trim();
      if (!/^[a-f0-9]{128}\r?\n[a-f0-9]{128}\r?\n(?:true|false)$/.test(output)) return;
      const [, identity] = output.split(/\r?\n/);
      previous ??= identity;
      if (identity !== previous) return;
      return output;
    },
    verified(after: string) {
      return after.endsWith("\ntrue");
    },
  };
}
