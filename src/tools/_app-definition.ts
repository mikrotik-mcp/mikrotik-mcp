import { z } from "zod";
import { rowId } from "./_row-operation";
import { portNumber } from "../core/schema";
import type { ToolContext } from "../core/context";
import { Cmd, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";

export const appName = z.string().regex(/^[a-z][a-z0-9-]{0,40}$/);
export const appImage = z
  .string()
  .max(256)
  .regex(/^[a-z0-9][a-z0-9_.-]*(?:\/[a-z0-9][a-z0-9_.-]*)*:[A-Za-z0-9_][A-Za-z0-9_.-]*$/);
const variableName = z.string().regex(/^[A-Za-z_][A-Za-z_0-9]{0,127}$/);
const variables = z
  .array(
    z.strictObject({
      key: variableName,
      value: z
        .string()
        .max(512)
        .regex(/^[^\p{Cc}[\],;]*$/u),
    }),
  )
  .max(32);
const unique = (rows: z.infer<typeof variables>) =>
  new Set(rows.map((row) => row.key)).size === rows.length;
export const appEnvironment = variables
  .min(1)
  .refine(unique, "Duplicate environment variable.")
  .optional()
  .describe("Non-secret main service variables. No RouterOS placeholders or list separators.");
const ports = z
  .array(
    z.strictObject({
      router_port: portNumber(),
      container_port: portNumber(),
      protocol: z.enum(["tcp", "udp"]),
      name: z
        .string()
        .regex(/^[A-Za-z][A-Za-z0-9_-]{0,62}$/)
        .optional(),
    }),
  )
  .max(32)
  .refine((rows) => {
    const named = rows.filter((r) => r.name);
    return (
      new Set(rows.map((r) => `${r.protocol}:${r.router_port}`)).size === rows.length &&
      new Set(named.map((r) => r.name)).size === named.length &&
      !rows.some((r) => r.name === "web" && r.protocol !== "tcp")
    );
  }, "Use distinct router ports per protocol and unique names. Reserve web for TCP.");
const absolutePath = z
  .string()
  .max(256)
  .regex(/^\/[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/);
const volumes = z
  .array(
    z.strictObject({
      source: z
        .string()
        .max(128)
        .regex(/^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/),
      target: absolutePath,
      read_only: z.boolean(),
    }),
  )
  .max(16)
  .refine((rows) => {
    const names = new Set(rows.map((r) => r.source));
    return (
      new Set(rows.map((r) => r.target)).size === rows.length &&
      new Set([...names].map((s) => s.replaceAll("/", "-"))).size === names.size
    );
  }, "Duplicate target or colliding app storage names.");
const extraMounts = z
  .array(
    z.strictObject({
      source: absolutePath.refine(
        (path) => path.includes("/", 1),
        "Use a dedicated directory below the storage root.",
      ),
      target: absolutePath,
      read_only: z
        .boolean()
        .describe(
          "Use true for read-only access. False lets the app change router files when enabled.",
        ),
    }),
  )
  .max(8);
const appSecrets = z
  .array(
    z
      .strictObject({
        name: z.string().regex(/^[a-z][a-z0-9_-]{0,62}$/),
        environment_keys: z.array(variableName).min(1).max(32).optional(),
        as_file: z.boolean().optional().describe("Expose /run/secrets/<name> in main."),
        value: z
          .string()
          .min(1)
          .max(255)
          .regex(/^[^\p{Cc}[\],;"\\]+$/u)
          .optional()
          .describe(
            "Sensitive. Omit for RouterOS generation. Never paste the value into environment, reason or labels.",
          ),
      })
      .refine(
        (row) => row.as_file || row.environment_keys?.length,
        "Select an environment key or as_file.",
      ),
  )
  .max(16)
  .refine((rows) => new Set(rows.map((s) => s.name)).size === rows.length, "Duplicate secret name.")
  .refine(
    (rows) => rows.every((s) => s.value === undefined) || rows.every((s) => s.value !== undefined),
    "Supply every secret value or omit all for RouterOS generation.",
  );
export const appResources = {
  devices: z
    .array(
      z.strictObject({
        id: rowId,
        location: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9.:_-]{0,127}$/),
        port: z.string().regex(/^serial\d+$/),
        target: z.string().regex(/^tty(?:USB|ACM|S)[0-9]{1,3}$/),
      }),
    )
    .max(8)
    .refine(
      (rows) =>
        (["id", "location", "port", "target"] as const).every(
          (key) => new Set(rows.map((r) => r[key].toLowerCase())).size === rows.length,
        ),
      "Device IDs, locations, ports and target names must be distinct.",
    )
    .optional()
    .describe(
      "Additional unused RouterOS serial ports. Match each /system/resource/hardware ID, location and device-name (port). Supply a container target such as ttyUSB0. Grants port access on activation.",
    ),
  secrets: appSecrets
    .optional()
    .describe(
      "Named secrets for main. Use environment_keys or as_file. Omit all values for RouterOS generation on startup. Supply [] explicitly to remove existing declarations.",
    ),
  extra_mounts: extraMounts
    .optional()
    .describe(
      "Additional router directories for main. Use existing, unshared absolute source paths and non-overlapping absolute targets. Review all file access before activation.",
    ),
  ports: ports
    .optional()
    .describe(
      "Router to container redirects on activation. Without a web mapping, RouterOS can assign web to the first unnamed TCP port.",
    ),
  volumes: volumes
    .optional()
    .describe(
      "Named volumes or relative paths inside the app storage. Supply absolute container targets. For existing router directories use extra_mounts.",
    ),
  required_devices: z
    .array(z.string().regex(/^\/dev\/tty(?:USB|ACM)[0-9]{1,3}$/))
    .max(8)
    .refine((rows) => new Set(rows).size === rows.length, "Duplicate serial device.")
    .optional()
    .describe(
      "USB serial device requirements for main. Review hardware access before enabling this app.",
    ),
};
const definition = z.strictObject({
  ...appResources,
  image: appImage,
  environment: variables
    .refine(unique, "Duplicate environment variable.")
    .describe("All non-secret variables in YAML order. Use [] for no variables."),
});
export const appDefinition = z
  .strictObject({ name: appName, current: definition, replacement: definition })
  .optional()
  .describe(
    "Replace a disabled, single-service custom app created by prepare_routeros_app. Match its current image and variables. Include the current ports, volumes, required_devices, devices and secrets. Change devices separately from YAML with both lists explicit. Repeat secrets in replacement or use [] to remove them. Replacement overwrites all variables and resources. Other omitted service lists clear those settings. For router directories supply extra_mounts in both definitions, using [] for none. Change these mounts separately with identical YAML. Does not enable the app.",
  );

type MainService = Omit<z.infer<typeof definition>, "environment"> & {
  environment?: z.infer<typeof variables>;
};

export function appSecretError(spec: MainService) {
  if (!spec.secrets?.length) return;
  const keys = [
    ...(spec.environment ?? []).map((v) => v.key),
    ...spec.secrets.flatMap((s) => s.environment_keys ?? []),
  ];
  if (keys.length > 32 || new Set(keys).size !== keys.length)
    return "Error: Use at most 32 distinct environment keys across variables and secrets.";
  if (
    spec.secrets.some((s) => s.as_file) &&
    [...(spec.volumes ?? []), ...(spec.extra_mounts ?? [])].some(
      (m) =>
        m.target === "/run" || m.target === "/run/secrets" || m.target.startsWith("/run/secrets/"),
    )
  )
    return "Error: Mounted directories cannot overlap /run/secrets.";
}

export async function appResourceError(ctx: ToolContext, spec: MainService) {
  for (const device of spec.devices ?? []) {
    if (spec.required_devices?.includes(`/dev/${device.target}`))
      return "Error: Additional device targets cannot overlap required_devices.";
    const hardware = new Cmd("/system resource hardware print count-only where")
      .set(".id", device.id)
      .raw("and")
      .set("device-name", device.port)
      .raw("and")
      .set("location", device.location)
      .raw('and owner="" and !inactive and device-path~"^tty(S|USB|ACM)[0-9]"');
    const port = new Cmd("/port print count-only where")
      .set("name", device.port)
      .raw('and used-by="" and !inactive');
    for (const check of [hardware, port]) {
      if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
        return "Error: Verify the exact hardware ID, location and unused serial port. No changes made.";
    }
  }
  const targets = spec.volumes?.map((v) => v.target) ?? [];
  const sources = new Set<string>();
  for (const { source, target } of spec.extra_mounts ?? []) {
    if (
      targets.some((t) => t === target || t.startsWith(`${target}/`) || target.startsWith(`${t}/`))
    )
      return "Error: Router mounts cannot overlap another mount or app volume.";
    targets.push(target);
    sources.add(source.slice(1));
  }
  for (const name of sources) {
    // /file matches relative names even though /app stores absolute paths.
    const check = new Cmd("/file print count-only where type=directory and !shared and").set(
      "name",
      name,
    );
    if ((await executeMikrotikCommand(check.build(), ctx).catch(() => "")).trim() !== "1")
      return "Error: Each extra mount requires one accessible, unshared source directory. No changes made.";
  }
}

export function appService(name: string, spec: MainService) {
  const { image, ports = [], volumes = [], required_devices = [] } = spec;
  const secrets = [...(spec.secrets ?? [])].sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  const env = spec.environment?.map(({ key, value }) => `${key}=${value}`) ?? [];
  for (const s of secrets)
    for (const key of s.environment_keys ?? []) env.push(`${key}=[secret:${s.name}]`);
  const section = (key: string, items: string[]) =>
    items.length ? [`    ${key}:`, ...items.map((v) => `      - ${JSON.stringify(v)}`)] : [];
  const yaml = [
    `name: ${JSON.stringify(name)}`,
    ...(secrets.length ? ["secrets:", ...secrets.map((s) => `  ${JSON.stringify(s.name)}:`)] : []),
    "services:",
    "  main:",
    `    image: ${JSON.stringify(image)}`,
    ...section("environment", env),
    ...section(
      "ports",
      ports.map(
        (p) =>
          `${p.router_port}:${p.container_port}${p.protocol === "udp" ? "/udp" : ""}${p.name ? `:${p.name}` : ""}`,
      ),
    ),
    ...section(
      "volumes",
      volumes.map((v) => `${v.source}:${v.target}:${v.read_only ? "ro" : "rw"}`),
    ),
    ...section("devices", required_devices),
    ...section(
      "secrets",
      secrets.filter((s) => s.as_file).map((s) => s.name),
    ),
  ].join("\n");
  // CHR assigns web only to an unnamed TCP port, and flattens app storage subdirectories.
  const web = ports.some((p) => p.name === "web")
    ? -1
    : ports.findIndex((p) => !p.name && p.protocol === "tcp");
  const lists = {
    environment: env.map((pair) => `main:${pair.replace(/^([^=]+)=$/, "$1")}`),
    "firewall-redirects": ports.map(
      (p, i) =>
        `${p.router_port}:${p.container_port}:${p.protocol}${i === web ? ":web" : p.name ? `:${p.name}` : ""}`,
    ),
    "required-mounts": [...new Set(volumes.map((v) => v.source.replaceAll("/", "-")))],
    "required-hw-devices": required_devices.map((d) => `${d.slice(5)}:none:default`),
  };
  const mounts = (spec.extra_mounts ?? []).map(
    (m) => `main:${m.source}:${m.target}:${m.read_only ? "ro" : "rw"}`,
  );
  const declarations = secrets.map((s) => `${s.name}:=`);
  const values =
    secrets[0]?.value !== undefined ? secrets.map((s) => `${s.name}:=${s.value}`) : undefined;
  // The CLI accepts the hardware ID, but get and print return the hardware location.
  const devices = (spec.devices ?? []).map((d) => `${d.location}:${d.target}`);
  const bindings = (spec.devices ?? []).map((d) => `${d.id}:${d.target}`).join(",");
  return {
    yaml,
    commands: `main:none:${image}`,
    lists,
    mounts,
    declarations,
    values,
    devices,
    bindings,
  };
}

export function matchAppList(
  cmd: Cmd,
  key: "secrets" | "devices" | "extra-mounts",
  values: string[],
) {
  // CHR flattens a list with semicolons. Compare on the router so stored values never leave it.
  if (values.length) cmd.raw(`and ([:tostr $"${key}"] = ${quoted(values.join(";"))})`);
  else cmd.raw(`and !${key}`);
}

type AppLists = ReturnType<typeof appService>["lists"];
export function matchEmptyAppLists(cmd: Cmd, lists: AppLists) {
  for (const [key, values] of Object.entries(lists)) if (!values.length) cmd.raw(`and !${key}`);
}

export async function verifyAppLists(ctx: ToolContext, selector: string, lists: AppLists) {
  // A find equality test can reparse quotes or miss multi-value lists. Compare privately on the device.
  for (const [key, values] of Object.entries(lists)) {
    if (!values.length) continue;
    const cmd = new Cmd(":put").raw(
      `([:tostr [/app get ${selector} ${key}]] = ${quoted(values.join(";"))})`,
    );
    if ((await executeMikrotikCommand(cmd.build(), ctx)).trim() !== "true") return false;
  }
  return true;
}

export async function writeAppDefinition(
  ctx: ToolContext,
  id: string,
  input: NonNullable<z.infer<typeof appDefinition>>,
) {
  const error = appSecretError(input.current) ?? appSecretError(input.replacement);
  if (error) return error;
  if (input.current.secrets?.length && !input.replacement.secrets)
    return "Error: Specify replacement secrets. Use [] to remove all declarations.";
  const old = appService(input.name, input.current),
    next = appService(input.name, input.replacement);
  if ([old, next].some((s) => Buffer.byteLength(s.yaml) > 4096))
    return "Error: App YAML exceeds 4096 bytes.";
  const mounted = old.mounts.length || next.mounts.length;
  const attached = old.devices.length || next.devices.length;
  if (attached && (!input.current.devices || !input.replacement.devices))
    return "Error: Specify devices in current and replacement. Use [] for none.";
  if (attached && old.yaml !== next.yaml)
    return "Error: Detach devices before changing YAML. Use identical YAML for device edits.";
  if (mounted && (!input.current.extra_mounts || !input.replacement.extra_mounts))
    return "Error: Specify extra_mounts in current and replacement. Use [] for none.";
  // A YAML write can silently clear extra-mounts, even in the same set command.
  if (mounted && old.yaml !== next.yaml)
    return "Error: Edit extra_mounts separately. Explicitly clear router mounts before changing YAML.";
  const yamlChanged = old.yaml !== next.yaml;
  const valuesChanged = old.values?.join(",") !== next.values?.join(",");
  if ((mounted || attached) && valuesChanged)
    return "Error: Change secret values separately from router mounts or devices.";
  if (old.values && !next.values && next.declarations.length)
    return "Error: Remove stored secrets explicitly with [] before switching to generated values.";
  const find = (s: typeof old, commands = s.commands, secrets = s.values ?? s.declarations) => {
    const selector = new Cmd("/app find where")
      .set(".id", id)
      .raw("and")
      .set("name", input.name)
      .raw("and disabled=yes and custom=yes and auto-update=no and !running and !configs");
    matchAppList(selector, "devices", s.devices);
    matchAppList(selector, "secrets", secrets);
    selector.raw("and").set("yaml", s.yaml).raw("and").set("container-command-lines", commands);
    matchEmptyAppLists(selector, s.lists);
    matchAppList(selector, "extra-mounts", s.mounts);
    return `[${selector.build()}]`;
  };
  const matches = async (selector: string, lists: AppLists) => {
    const row = await executeMikrotikCommand(new Cmd(":put").raw(selector).build(), ctx);
    return (
      row.trim().toUpperCase() === id.toUpperCase() && (await verifyAppLists(ctx, selector, lists))
    );
  };
  const write = async (cmd: Cmd) =>
    (await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 })).trim() === "";
  const unknown =
    "Error: App definition unconfirmed. Verify YAML, image, environment and resources on the disabled app before retrying.";
  try {
    const target = find(old);
    if (!(await matches(target, old.lists)))
      return "Error: Expected the exact disabled custom app, original image, environment and resources without unmanaged settings or auto-update.";
    if (mounted || attached) {
      const problem = await appResourceError(ctx, input.replacement);
      if (problem) return problem;
      const mounts = next.mounts.join(",");
      const changeMounts = mounts !== old.mounts.join(",");
      const changeDevices = next.devices.join(";") !== old.devices.join(";");
      const update = new Cmd("/app set").raw(target);
      if (changeMounts) update.set("extra-mounts", mounts);
      if (changeDevices) update.set("devices", next.bindings);
      if ((changeMounts || changeDevices) && !(await write(update))) return unknown;
      if (!(await matches(find(next), next.lists))) return unknown;
      if (attached)
        return "Disabled app, devices and mounts verified. Review hardware access before activation.";
      return "Disabled app and router directory mounts verified. Review file access before activation.";
    }
    if (yamlChanged) {
      if (!(await write(new Cmd("/app set").raw(target).set("yaml", next.yaml)))) return unknown;
      // 7.26rc4 resets secrets and can retain the old image even when all three are set together.
      const staged = find(next, next.commands, next.declarations);
      if (!(await matches(staged, next.lists))) {
        const stale = find(next, old.commands, next.declarations);
        if (old.commands === next.commands || !(await matches(stale, next.lists))) return unknown;
        const sync = new Cmd("/app set").raw(stale).set("container-command-lines", next.commands);
        if (!(await write(sync)) || !(await matches(staged, next.lists))) return unknown;
      }
    }
    if (next.values && (yamlChanged || valuesChanged)) {
      const selector = yamlChanged ? find(next, next.commands, next.declarations) : target;
      if (
        !(await write(new Cmd("/app set").raw(selector).set("secrets", next.values.join(",")))) ||
        !(await matches(find(next), next.lists))
      )
        return unknown;
    }
    return "Disabled app definition, effective image, environment and resources verified.";
  } catch {
    return unknown;
  }
}
