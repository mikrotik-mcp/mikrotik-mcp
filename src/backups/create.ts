/**
 * Capture a device's `/export` and save it to the local backup vault — shared by
 * the `create_local_backup` tool and the dashboard's "Create backup" action so
 * both produce identically-named, identically-stamped files.
 */
import { z } from "zod";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { deviceDateStamp } from "../core/datestamp";
import { supportsRowEdit } from "../core/routeros-config-fields";
import { tableQueryFields } from "../core/routeros-menus";
import { Cmd, invalidExport, menuPath, quoted } from "../core/routeros";
import { isRouterOS6 } from "../core/routeros-v6";
import { resolveDeviceName } from "../core/runtime";
import { deviceSlug } from "../core/slug";
import { writeBackup } from "./vault";

export interface CreateResult {
  ok: boolean;
  name?: string;
  bytes?: number;
  device?: string;
  error?: string;
}

/** Slugify a user label into a filename-safe fragment (empty string when blank). */
function labelSlug(label: string | undefined): string {
  const s = (label ?? "")
    .replace(/[^A-Za-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
  return s ? `_${s}` : "";
}

/** Comprehensive `/export` options shared by the tool and the dashboard. */
export interface ExportOptions {
  /** Filename label suffix, e.g. "pre-upgrade". */
  label?: string;
  /** Reveal secrets (keys/passwords). RouterOS `show-sensitive`. Default false. */
  showSensitive?: boolean;
  /** Include every parameter, even defaults. RouterOS `verbose`. */
  verbose?: boolean;
  /** Emit only non-default values. RouterOS `compact` (ignored if verbose). */
  compact?: boolean;
  /** One self-contained line per item (machine-readable). RouterOS `terse`. */
  terse?: boolean;
  /** RouterOS menu paths. Prefix exclusions with !. */
  path?: string | string[];
  /** Exact matches joined with and, never a raw RouterOS expression. */
  where?: { field: string; value: string | number | boolean }[];
}

/** RouterOS resolves path relative to the selected menu and where against a single table. */
function exportScope(opts: ExportOptions, section?: string) {
  const canonical = (s: string) => `/${menuPath(s).toLowerCase().replaceAll(" ", "/")}`;
  let menu = section === undefined ? "" : canonical(section);
  const items = typeof opts.path === "string" ? opts.path.split(",") : opts.path;
  if (items?.length === 0) throw new Error("Specify at least one export path.");
  const paths = items?.map((raw) => {
    const item = raw.trim(),
      exclude = item.startsWith("!");
    const value = exclude ? item.slice(1) : item;
    const full = value === "/" ? "/" : canonical(value);
    const relative =
      full === menu ? "/" : full.startsWith(`${menu}/`) ? full.slice(menu.length) : full;
    return (exclude ? "!" : "") + relative;
  });
  if (opts.where?.length) {
    if (paths && (paths.length !== 1 || paths[0]!.startsWith("!")))
      throw new Error("Use one included table path with where.");
    if (paths && paths[0] !== "/") menu += paths[0];
    const fields = tableQueryFields[menu as keyof typeof tableQueryFields]?.split(",");
    if (!fields)
      throw new Error(
        "Use where with one known table section or path, such as /ip/firewall/address-list.",
      );
    for (const { field } of opts.where) {
      if (
        field !== ".id" &&
        !fields.includes(field) &&
        !(field === "comment" && supportsRowEdit(menu, "comment"))
      )
        throw new Error(`Unsupported export filter field for ${menu}.`);
    }
    return { menu };
  }
  return { menu, path: paths?.join(",") };
}

type ExportTarget = { section?: string; file?: string; legacy?: boolean };

/** A where clause selects parent rows only. Exclude child menus before writing either destination. */
export async function prepareExportCommand(
  ctx: ToolContext,
  opts: ExportOptions,
  target: ExportTarget,
) {
  if (!opts.where?.length) return buildExportCommand(opts, target);
  const { menu } = exportScope(opts, target.section);
  const inspect = new Cmd("/console inspect request=child")
    .set("path", menu.slice(1).replaceAll("/", ","))
    .raw("as-value");
  const unavailable = "Cannot verify the filtered export scope on this router.";
  let children: string[];
  try {
    const raw = await executeMikrotikCommand(inspect.jsonResult(true), ctx, { maxMs: 10000 });
    const nodes = z
      .array(
        z.object({
          type: z.enum(["self", "child"]),
          name: z.string().min(1),
          "node-type": z.enum(["dir", "path", "cmd"]),
        }),
      )
      .parse(JSON.parse(raw));
    if (
      !nodes.some((n) => n.type === "self" && n.name === menu.split("/").at(-1)) ||
      !nodes.some((n) => n.type === "child" && n["node-type"] === "cmd" && n.name === "export")
    )
      throw new Error(unavailable);
    children = nodes
      .filter((n) => n.type === "child" && n["node-type"] !== "cmd")
      .map((n) => n.name);
  } catch {
    throw new Error(unavailable);
  }
  return buildExportCommand(opts, { ...target, children });
}

/** Build the `/export` command from {@link ExportOptions} (pure, unit-tested). */
export function buildExportCommand(
  opts: ExportOptions = {},
  target: ExportTarget & { children?: string[] } = {},
): string {
  const { menu, path } = exportScope(opts, target.section);
  const base = menu ? `/${menu.slice(1).replaceAll("/", " ")} export` : "/export";
  const cmd = new Cmd(base)
    .opt("file", target.file)
    // RouterOS rejects verbose and compact together.
    .raw(opts.verbose ? "verbose" : opts.compact ? "compact" : undefined)
    .raw(opts.terse ? "terse" : undefined)
    .raw(
      target.legacy
        ? opts.showSensitive
          ? undefined
          : "hide-sensitive"
        : opts.showSensitive
          ? "show-sensitive"
          : undefined,
    );
  if (opts.where?.length && !target.children)
    throw new Error("Inspect child menus before filtering an export.");
  const exclusions = target.children?.map((child) => {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(child))
      throw new Error("Unsupported child menu in export scope.");
    return `!/${child}`;
  });
  cmd.opt("path", exclusions?.length ? ["/", ...exclusions].join(",") : path);
  for (const [i, { field, value }] of (opts.where ?? []).entries()) {
    cmd.raw(i === 0 ? "where" : "and");
    if (field === "HTTPS" || field === "DHCP") {
      if (!["yes", "no", "true", "false"].includes(String(value)))
        throw new Error(`Use a boolean for ${field}.`);
      cmd.switch(field, value === true || value === "true" || value === "yes");
    } else if (typeof value === "boolean") cmd.bool(field, value);
    // A bare string can be interpreted as another property in a where expression.
    else if (typeof value === "string") cmd.raw(`${field}=${quoted(value)}`);
    else cmd.set(field, value);
  }
  return cmd.build();
}

/**
 * Run `/export` on the device behind `ctx` and write it to the vault as
 * `<device-slug>_<datestamp>.rsc` (24-hour, device-local clock). The device name
 * is slugified (spaces/underscores/etc → dash) so the filename stays vault-safe.
 */
export async function createLocalBackup(
  ctx: ToolContext,
  opts: ExportOptions = {},
): Promise<CreateResult> {
  const device = resolveDeviceName(ctx.device);
  let command: string;
  try {
    command = await prepareExportCommand(ctx, opts, { legacy: await isRouterOS6(ctx) });
  } catch (error) {
    return {
      ok: false,
      device,
      error: error instanceof Error ? error.message : "Invalid export settings.",
    };
  }
  const body = await executeMikrotikCommand(command, ctx);
  if (invalidExport(body)) {
    return { ok: false, device, error: "Empty, rejected or incomplete RouterOS export." };
  }
  const stamp = await deviceDateStamp(ctx);
  const name = `${deviceSlug(device)}_${stamp}${labelSlug(opts.label)}.rsc`;
  return { ok: true, device, name: writeBackup(name, body), bytes: Buffer.byteLength(body) };
}
