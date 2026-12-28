import { z } from "zod";
import { portNumber } from "../core/schema";
import type { ToolContext } from "../core/context";
import { Cmd, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";

export const appName = z.string().regex(/^[a-z][a-z0-9-]{0,40}$/);
export const appImage = z
  .string()
  .max(256)
  .regex(/^[a-z0-9][a-z0-9_.-]*(?:\/[a-z0-9][a-z0-9_.-]*)*:[A-Za-z0-9_][A-Za-z0-9_.-]*$/);
const variables = z
  .array(
    z.strictObject({
      key: z.string().regex(/^[A-Za-z_][A-Za-z_0-9]{0,127}$/),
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
export const appResources = {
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
    "Replace a disabled, single-service custom app created by prepare_routeros_app. Match its current image and variables. Include the current ports, volumes and required_devices. Replacement overwrites all variables and resources. Omitted service lists clear those settings. For router directories supply extra_mounts in both definitions, using [] for none. Change these mounts separately with identical YAML. Does not enable the app.",
  );

type MainService = Omit<z.infer<typeof definition>, "environment"> & {
  environment?: z.infer<typeof variables>;
};

export async function appMountError(ctx: ToolContext, spec: MainService) {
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

export function matchAppMounts(cmd: Cmd, mounts: string[]) {
  // Comparing the comma-separated CLI value misses multi-mount rows.
  if (mounts.length) cmd.raw(`and ([:tostr $"extra-mounts"] = ${quoted(mounts.join(";"))})`);
  else cmd.raw("and !extra-mounts");
}

export function appService(name: string, spec: MainService) {
  const { image, ports = [], volumes = [], required_devices = [] } = spec;
  const env = spec.environment?.map(({ key, value }) => `${key}=${value}`) ?? [];
  const section = (key: string, items: string[]) =>
    items.length ? [`    ${key}:`, ...items.map((v) => `      - ${JSON.stringify(v)}`)] : [];
  const yaml = [
    `name: ${JSON.stringify(name)}`,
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
  return { yaml, commands: `main:none:${image}`, lists, mounts };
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
  const old = appService(input.name, input.current),
    next = appService(input.name, input.replacement);
  if ([old, next].some((s) => Buffer.byteLength(s.yaml) > 4096))
    return "Error: App YAML exceeds 4096 bytes.";
  const mounted = old.mounts.length || next.mounts.length;
  if (mounted && (!input.current.extra_mounts || !input.replacement.extra_mounts))
    return "Error: Specify extra_mounts in current and replacement. Use [] for none.";
  // A YAML write can silently clear extra-mounts, even in the same set command.
  if (mounted && old.yaml !== next.yaml)
    return "Error: Edit extra_mounts separately. Explicitly clear router mounts before changing YAML.";
  const find = (s: typeof old, commands = s.commands) => {
    const selector = new Cmd("/app find where")
      .set(".id", id)
      .raw("and")
      .set("name", input.name)
      .raw(
        "and disabled=yes and custom=yes and auto-update=no and !running and !devices and !secrets and !configs and",
      )
      .set("yaml", s.yaml)
      .raw("and")
      .set("container-command-lines", commands);
    matchEmptyAppLists(selector, s.lists);
    matchAppMounts(selector, s.mounts);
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
    if (mounted) {
      const problem = await appMountError(ctx, input.replacement);
      if (problem) return problem;
      const mounts = next.mounts.join(",");
      if (
        mounts !== old.mounts.join(",") &&
        !(await write(new Cmd("/app set").raw(target).set("extra-mounts", mounts)))
      )
        return unknown;
      if (!(await matches(find(next), next.lists))) return unknown;
      return "Disabled app and router directory mounts verified. Review file access before activation.";
    }
    if (
      old.yaml !== next.yaml &&
      !(await write(new Cmd("/app set").raw(target).set("yaml", next.yaml)))
    )
      return unknown;
    // 7.26rc4 can retain the previous image even when YAML and command lines are set together.
    if (!(await matches(find(next), next.lists))) {
      const stale = find(next, old.commands);
      if (old.commands === next.commands || !(await matches(stale, next.lists))) return unknown;
      const sync = new Cmd("/app set").raw(stale).set("container-command-lines", next.commands);
      if (!(await write(sync)) || !(await matches(find(next), next.lists))) return unknown;
    }
    return "Disabled app definition, effective image, environment and resources verified.";
  } catch {
    return unknown;
  }
}
