import { z } from "zod";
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
const definition = z.strictObject({
  image: appImage,
  environment: variables
    .refine(unique, "Duplicate environment variable.")
    .describe("All non-secret variables in YAML order. Use [] for no variables."),
});
export const appDefinition = z
  .strictObject({ name: appName, current: definition, replacement: definition })
  .optional()
  .describe(
    "Replace a disabled, single-service custom app created by prepare_routeros_app. Match its current image and variables. Replacement overwrites all variables. Does not enable the app.",
  );

export function appYaml(name: string, image: string, env?: string[]) {
  // On add, RouterOS rebuilds the effective environment from service YAML.
  return [
    `name: ${JSON.stringify(name)}`,
    "services:",
    "  main:",
    `    image: ${JSON.stringify(image)}`,
    ...(env?.length
      ? ["    environment:", ...env.map((pair) => `      - ${JSON.stringify(pair)}`)]
      : []),
  ].join("\n");
}
export function mainVariables(pairs: string[]) {
  return pairs.map((pair) => `main:${pair.replace(/^([^=]+)=$/, "$1")}`);
}

export async function writeAppDefinition(
  ctx: ToolContext,
  id: string,
  input: NonNullable<z.infer<typeof appDefinition>>,
) {
  const state = (spec: z.infer<typeof definition>) => {
    const env = spec.environment.map(({ key, value }) => `${key}=${value}`);
    return {
      yaml: appYaml(input.name, spec.image, env),
      commands: `main:none:${spec.image}`,
      environment: mainVariables(env).join(";"),
    };
  };
  const old = state(input.current),
    next = state(input.replacement);
  if ([old, next].some((s) => Buffer.byteLength(s.yaml) > 4096))
    return "Error: App YAML exceeds 4096 bytes.";
  const find = (s: typeof old, commands = s.commands) => {
    const selector = new Cmd("/app find where")
      .set(".id", id)
      .raw("and")
      .set("name", input.name)
      .raw(
        "and disabled=yes and custom=yes and auto-update=no and !running and !devices and !extra-mounts and !firewall-redirects and !secrets and !required-mounts and !required-hw-devices and !configs and",
      )
      .set("yaml", s.yaml)
      .raw("and")
      .set("container-command-lines", commands);
    if (!s.environment) selector.raw("and !environment");
    return `[${selector.build()}]`;
  };
  const matches = async (selector: string, expected: string) => {
    const read = async (expr: string) =>
      (await executeMikrotikCommand(new Cmd(":put").raw(expr).build(), ctx)).trim();
    if ((await read(selector)).toUpperCase() !== id.toUpperCase()) return false;
    // RouterOS reparses quotes in environment= selectors. Compare the effective list on-device.
    return (
      !expected ||
      (await read(`([:tostr [/app get ${selector} environment]] = ${quoted(expected)})`)) === "true"
    );
  };
  const write = async (cmd: Cmd) =>
    (await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 30000 })).trim() === "";
  const unknown =
    "Error: App definition unconfirmed. Verify YAML, image and environment on the disabled app before retrying.";
  try {
    const target = find(old);
    if (!(await matches(target, old.environment)))
      return "Error: Expected the exact disabled custom app, original image and environment without additional resources or auto-update.";
    if (
      old.yaml !== next.yaml &&
      !(await write(new Cmd("/app set").raw(target).set("yaml", next.yaml)))
    )
      return unknown;
    // 7.26rc4 can retain the previous image even when YAML and command lines are set together.
    if (!(await matches(find(next), next.environment))) {
      const stale = find(next, old.commands);
      if (old.commands === next.commands || !(await matches(stale, next.environment)))
        return unknown;
      const sync = new Cmd("/app set").raw(stale).set("container-command-lines", next.commands);
      if (!(await write(sync)) || !(await matches(find(next), next.environment))) return unknown;
    }
    return "Disabled app definition, effective image and environment verified.";
  } catch {
    return unknown;
  }
}
