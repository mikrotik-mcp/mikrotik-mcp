/**
 * Capture a device's `/export` and save it to the local backup vault — shared by
 * the `create_local_backup` tool and the dashboard's "Create backup" action so
 * both produce identically-named, identically-stamped files.
 */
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

/** Build the `/export` command from {@link ExportOptions} (pure, unit-tested). */
export function buildExportCommand(
  opts: ExportOptions = {},
  target: { section?: string; file?: string; legacy?: boolean } = {},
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
  cmd.opt("path", path);
  for (const [i, { field, value }] of (opts.where ?? []).entries()) {
    cmd.raw(i === 0 ? "where" : "and");
    if (typeof value === "boolean") cmd.bool(field, value);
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
  const body = await executeMikrotikCommand(
    buildExportCommand(opts, { legacy: await isRouterOS6(ctx) }),
    ctx,
  );
  if (invalidExport(body)) {
    return { ok: false, device, error: "Empty, rejected or incomplete RouterOS export." };
  }
  const stamp = await deviceDateStamp(ctx);
  const name = `${deviceSlug(device)}_${stamp}${labelSlug(opts.label)}.rsc`;
  return { ok: true, device, name: writeBackup(name, body), bytes: Buffer.byteLength(body) };
}
