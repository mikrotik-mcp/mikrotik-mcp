/**
 * Backup, export, and file management — `/system backup`, `/export`, `/file`.
 *
 * Covers creating/restoring system backups, generating configuration exports,
 * importing scripts, and moving files on and off the device filesystem.
 */
import { isRouterOS6, legacyPrint, legacyRows } from "../core/routeros-v6";
import { X509Certificate, createHash } from "node:crypto";
import { fingerprintOf } from "../core/approvals";
import { inactiveManagerPath, guardManagerDatabase, managerDirectory } from "./user-manager";
import { inspectArguments } from "./_checked-write";
import { applyFileProgress, progressOptions } from "./_update-check";
import { progressFileOptions, progressFileCommand, readFileProgress } from "./_diagnostic-file";
import { listItemIds } from "./_resolve-rule-id";
import { projectedRecords } from "./_projected-rows";
import { z } from "zod";
import { filePrintInput, filePrintOptions, waitForFile } from "../core/file-print";
import { dataPath, reservedFile } from "../core/schema";
import { exportFilters } from "./_export-options";
import { prepareExportCommand } from "../backups/create";
import type { ToolContext } from "../core/context";
import { redactSecrets } from "../utils";
import { checkDiskSpace } from "../backups/disk-check";
import { backupDir, writeBinaryBackup, writeBackup } from "../backups/vault";
import {
  withDeviceSftp,
  downloadFileFromDevice,
  executeMikrotikCommand,
  uploadFileToDevice,
} from "../core/connector";
import { resolveSecret } from "../core/secret-ref";
import { deviceDateStamp } from "../core/datestamp";
import { WRITE, READ, defineTool, DANGEROUS } from "../core/registry";
import type { ToolModule } from "../core/registry";
import {
  Cmd,
  consoleCommand,
  invalidExport,
  isEmpty,
  looksLikeError,
  quoted,
  quoteValue,
  commandUnsupported,
} from "../core/routeros";
import { getDevice, resolveDeviceName } from "../core/runtime";
import { deviceSlug } from "../core/slug";
import { validId } from "../core/routeros-menus";
import { isMacTelnetDevice } from "../core/transport";

const backupPasswordRef = z.string().regex(/^env:MIKROTIK_BACKUP_PASSWORD(?:_[A-Z0-9_]+)?$/);
const downloadKeyRef = z.string().regex(/^env:MIKROTIK_BACKUP_DOWNLOAD_KEY(?:_[A-Z0-9_]+)?$/);
const cloudName = z.string().regex(/^[A-Za-z0-9_-]{1,60}$/);
const cloudUnavailable = "Cloud services not supported on CHR free";
const cloudUnconfirmed = "Error: Cloud operation unconfirmed. Verify state before retrying.";
const cloudAction = z.enum([
  "upload",
  "create-and-upload",
  "download",
  "download-and-apply",
  "remove",
]);

function backupSecret(ref: string, schema: z.ZodString) {
  const value = resolveSecret(schema.parse(ref));
  if (!value.trim() || value.includes("\0")) throw new Error("Invalid backup secret.");
  return value;
}

const exportInput = {
  ...exportFilters,
  file: z
    .string()
    .min(1)
    .optional()
    .describe("RouterOS file, with or without .rsc. Use file or name, never both."),
  confirm_overwrite: z
    .string()
    .min(1)
    .optional()
    .describe(
      "To replace an existing router script, repeat its exact relative filename including .rsc. Verify a separate backup first.",
    ),
  name: z
    .string()
    .min(1)
    .optional()
    .describe("Destination name, with or without the .rsc extension"),
  hide_sensitive: z
    .boolean()
    .default(true)
    .describe(
      "Keep secrets hidden by default. Maps to RouterOS hide-sensitive on v6 and the inverse of show-sensitive on v7.",
    ),
  verbose: z.boolean().default(false),
  compact: z.boolean().default(false),
  terse: z.boolean().default(false).describe("One command per line with full menu paths"),
};
const exportSchema = z.object({
  ...exportInput,
  section: z.string().optional(),
  export_type: z.enum(["full", "compact", "verbose"]).optional(),
});

async function runExport(input: z.input<typeof exportSchema>, ctx: ToolContext) {
  const a = exportSchema.parse(input);
  if (a.name !== undefined && a.file !== undefined)
    return "Error: Supply file or name, never both.";
  const section = a.section;
  const prefix = section === undefined ? "export" : `export_${section.replace(/[ /]/g, "_")}`;
  const name =
    (a.file ?? a.name)?.replace(/\.rsc$/i, "") ?? `${prefix}_${await deviceDateStamp(ctx)}`;
  if (!name) return "Error: Supply a filename before the .rsc extension.";
  const file = `${name}.rsc`;
  if (
    !dataPath.safeParse(file.replaceAll(" ", "_")).success ||
    file.split("/").some((part) => part !== part.trim()) ||
    reservedFile.test(file) ||
    /\.rsc$/i.test(name)
  )
    return "Error: Use a relative .rsc file path without traversal, a repeated suffix or automatic import.";
  if (a.confirm_overwrite !== undefined && (a.confirm_overwrite !== file || !(a.name || a.file)))
    return "Error: Confirm replacement with the exact .rsc filename.";
  const disk = await checkDiskSpace(ctx);
  const legacy = await isRouterOS6(ctx);
  let cmd: string;
  try {
    cmd = await prepareExportCommand(
      ctx,
      {
        verbose: a.verbose || a.export_type === "verbose",
        compact: a.compact || a.export_type === "compact",
        terse: a.terse,
        showSensitive: !a.hide_sensitive,
        path: a.path,
        where: a.where,
      },
      { section, file: disk.low ? undefined : name, legacy },
    );
  } catch (error) {
    return error instanceof Error ? `Error: ${error.message}` : "Error: Invalid export settings.";
  }
  const failure = section ? "Failed to export section" : "Failed to create export";
  if (!disk.low) {
    const existing = new Cmd("/file find where").set("name", file);
    if (a.confirm_overwrite) existing.raw("and type=script");
    cmd = `:if ([:len [${existing.build()}]]=${a.confirm_overwrite ? 1 : 0}) do={ ${cmd}; :put "written" } else={ :put "conflict" }`;
  }
  const result = await executeMikrotikCommand(cmd, ctx);
  if (disk.low) {
    // A partial export may include secret material. Never echo the body on failure.
    if (invalidExport(result)) return `${failure}: empty, rejected or incomplete script.`;
    const device = resolveDeviceName(ctx.device);
    const vaultName = writeBackup(`${deviceSlug(device)}_${file.replaceAll(/[ /]/g, "_")}`, result);
    return `[LOW DISK — ${disk.usedPct?.toFixed(0)}% used] Export saved to LOCAL VAULT as '${vaultName}' (${Buffer.byteLength(result)} bytes) at ${backupDir()} — no file was written to the device.`;
  }
  if (result.trim() === "conflict")
    return a.confirm_overwrite
      ? "Error: Expected one existing .rsc script."
      : "Error: Destination already exists. Choose a new name or supply confirm_overwrite with the exact .rsc filename.";
  if (result.trim() !== "written") return `${failure}: RouterOS did not confirm the export.`;
  const check = new Cmd("/file print count-only where").set("name", file).build();
  if (!(await waitForFile(async () => (await executeMikrotikCommand(check, ctx)).trim())))
    return `Error: Export '${file}' unconfirmed. Verify the file before retrying.`;
  const metadata = legacy
    ? new Cmd("/file print as-value")
    : new Cmd("/file print").set("proplist", "name,type,size");
  const read = metadata.raw("where").set("name", file).build();
  const details = await executeMikrotikCommand(
    legacy ? legacyPrint(read, "name,type,size") : read,
    ctx,
  );
  if (looksLikeError(details) || isEmpty(details))
    return `Error: Could not read back export '${file}'.`;
  return `${section ? "Section export" : "Export"} created successfully:\n\n${details}`;
}

/** Keep private VPN profiles on the device while checking the complete file. */
function readLocalProfile(file: string) {
  // /file get contents silently returns an empty value above 61439 bytes.
  return new Cmd(":local src")
    .raw(quoted(file))
    .raw('; :local bytes [/file get $src size]; :local profile "";')
    .raw(':if ($bytes > 1048576) do={ :error "profile exceeds 1 MiB" };')
    .raw(":if ($bytes <= 61439) do={ :set profile [/file get $src contents] } else={")
    .raw(":for pos from=0 to=($bytes-1) step=32768 do={")
    .raw(
      ':set profile ($profile . ([/file read file=$src offset=$pos chunk-size=32768 as-value]->"data")) } };',
    )
    .raw(':if ([:len $profile] != $bytes) do={ :error "incomplete profile" };');
}

// Read only section counts. RouterOS can return an empty success for a partial import.
async function wireGuardFilePeers(file: string, ctx: ToolContext, keySource?: Cmd) {
  const cmd = readLocalProfile(file).raw(
    ':if ([:typeof [:find $profile "[Interface]"]] != "num") do={ :error "missing interface" };',
  );
  if (keySource) {
    cmd
      .raw(":local material [")
      .raw(keySource.build())
      .raw("];")
      .raw(
        ':if (([:len $material] != 44) || ([:typeof [:find $profile $material]] != "num")) do={ :error "key mismatch" };',
      );
  }
  cmd
    .raw(':local peers 0; :local pos [:find $profile "[Peer]"];')
    .raw(':while ([:typeof $pos] = "num") do={ :local i $pos;')
    .raw(':while (($i>0) && ([:pick $profile ($i-1) $i]~"[ \\t]")) do={ :set i ($i-1) };')
    .raw(':if (($i=0) || ([:pick $profile ($i-1) $i]="\\n")) do={ :set peers ($peers+1) };')
    .raw(':set pos [:find $profile "[Peer]" $pos] }; :put $peers');
  const raw = (await executeMikrotikCommand(cmd.build(), ctx)).trim();
  return /^\d+$/.test(raw) ? Number(raw) : undefined;
}

async function wireGuardImport(
  request: { file?: string; config_string?: string; as_value?: boolean },
  confirmation: string | undefined,
  ctx: ToolContext,
) {
  const { file, config_string: profile } = request;
  const value = profile ?? file;
  if (value === undefined || (file !== undefined && profile !== undefined))
    return "Error: Supply exactly one WireGuard file or config_string.";
  let expected: number | undefined;
  const cmd = new Cmd("/interface wireguard wg-import");
  if (profile !== undefined) {
    if (
      profile.includes("\0") ||
      Buffer.byteLength(profile) > 61439 ||
      profile.match(/^[ \t]*\[Interface\][ \t]*(?:[#;].*)?\r?$/gm)?.length !== 1
    )
      return "Error: Expected one WireGuard interface and up to 61439 UTF-8 bytes.";
    expected = profile.match(/^[ \t]*\[Peer\][ \t]*(?:[#;].*)?\r?$/gm)?.length ?? 0;
    const digest = createHash("sha256")
      .update(JSON.stringify([ctx.device, profile]))
      .digest("hex");
    const target = `wg-import inline ${digest}`;
    if (confirmation === undefined)
      return `Preview only. Review the interface, ${expected} peer(s), addresses and routing impact. Confirm with confirm_target: ${target}`;
    if (target !== confirmation) return "Error: Confirm the exact WireGuard profile and device.";
  } else if (file !== undefined) {
    if (confirmation !== `wg-import ${file}`) return "Error: Confirm the exact VPN transfer.";
    const check = new Cmd("/file print count-only where")
      .set("name", file)
      .raw("and size>0 and size<=1048576");
    if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
      return "Error: Verify the local WireGuard file is nonempty and at most 1 MiB.";
    expected = await wireGuardFilePeers(file, ctx);
    if (expected === undefined) return "Error: Could not verify the WireGuard file sections.";
  }
  // 7.17.2 uses file, newer versions support config-file and config-string. Never probe by importing twice.
  const fields = await inspectArguments("/interface/wireguard/wg-import", ctx, true).catch(
    () => undefined,
  );
  const source =
    profile !== undefined
      ? "config-string"
      : fields?.has("file") && !fields.has("config-file")
        ? "file"
        : "config-file";
  if (fields && (!fields.has(source) || (request.as_value && !fields.has("as-value"))))
    return "Error: WireGuard import options unavailable. No profile submitted.";
  cmd.set(source, value);
  const menu = "/interface wireguard";
  const before = new Set(await listItemIds(menu, ctx));
  const result = await executeMikrotikCommand(
    request.as_value ? cmd.receiptShape() : cmd.build(),
    ctx,
    { maxMs: 30000 },
  );
  const after = await listItemIds(menu, ctx);
  const added = after.filter((id) => !before.has(id));
  const uncertain =
    "Error: WireGuard import unconfirmed. Changes may be partial. Check interfaces, peers and routes before retrying.";
  if (looksLikeError(result) || added.length !== 1 || after.length !== before.size + 1)
    return uncertain;
  const id = added[0]!;
  const count = new Cmd(
    "/interface wireguard peers print count-only where interface=[/interface wireguard get",
  )
    .raw(id)
    .raw("name]");
  if ((await executeMikrotikCommand(count.build(), ctx)).trim() !== String(expected))
    return uncertain;
  const state = new Cmd("/interface wireguard print count-only where")
    .set(".id", id)
    .raw("and disabled=yes");
  const disabled = (await executeMikrotikCommand(state.build(), ctx)).trim();
  if (disabled !== "0" && disabled !== "1") return uncertain;
  if (request.as_value)
    return result.trim() === "array:0"
      ? JSON.stringify({ id, disabled: disabled === "1", peers: expected })
      : uncertain;
  return `WireGuard interface ${id} added (${disabled === "1" ? "disabled" : "enabled"}), ${expected} peer(s) verified by count. Check addresses, routes and reachability.`;
}

const wgFile = z
  .string()
  .min(1)
  .max(240)
  .refine(
    (path) =>
      path.split("/").every((part) => part.trim() === part) &&
      dataPath.safeParse(path.replaceAll(" ", "_")).success &&
      !reservedFile.test(path) &&
      !/\.rsc$/i.test(path),
    "Use a relative data file path without traversal or reserved file extensions.",
  );
const ovpnFile = z.string().regex(/^[A-Za-z0-9_-]{1,60}\.ovpn$/);
const localCert = z.string().regex(/^[A-Za-z0-9_-]{1,60}\.(?:crt|pem)$/);
const vpnId = z.string().regex(/^\*[0-9A-Fa-f]+$/);
const wgReceipt = z
  .boolean()
  .optional()
  .describe(
    "Request native as-value and return verified interface or file metadata only. Never return the profile, key or QR code.",
  );
const vpnFileInput = {
  request: z.discriminatedUnion("action", [
    z.strictObject({
      action: z.literal("wg-import"),
      as_value: wgReceipt,
      file: wgFile
        .optional()
        .describe("Trusted local profile path up to 1 MiB. Omit for config_string."),
      config_string: z
        .string()
        .min(1)
        .max(61439)
        .optional()
        .describe(
          "Sensitive inline WireGuard configuration on RouterOS 7.19+. Omit file and preview without confirm_target first.",
        ),
    }),
    z.strictObject({
      action: z.literal("wg-export"),
      id: vpnId,
      file: wgFile,
      as_value: wgReceipt,
    }),
    z.strictObject({
      action: z.literal("peer-export"),
      id: vpnId,
      file: wgFile,
      as_value: wgReceipt,
      show_sensitive: z
        .boolean()
        .optional()
        .describe(
          "Request show-sensitive on the router only. Append show-sensitive to confirm_target. The local file can contain keys even without this flag.",
        ),
    }),
    z.strictObject({
      action: z.literal("ovpn-import"),
      ...progressOptions,
      ...progressFileOptions,
      file: ovpnFile,
      skip_cert_import: z
        .boolean()
        .optional()
        .describe(
          "Ignore embedded certificates if already installed manually. Omit key_passphrase when true.",
        ),
      username: z.string().min(1).max(128),
      password: z.string().min(1).max(256),
      key_passphrase: z.string().min(1).max(256).optional(),
    }),
    z.strictObject({
      action: z.literal("ovpn-export"),
      ...progressOptions,
      ...progressFileOptions,
      file: ovpnFile.describe(
        "Unused .ovpn destination for the verified router-generated profile.",
      ),
      server: z.string().regex(/^[a-zA-Z0-9._-]{1,63}$/),
      address: z.string().regex(/^[A-Za-z0-9.:-]{1,253}$/),
      ca: localCert,
      certificate: localCert,
      client_key: z.string().regex(/^[A-Za-z0-9_-]{1,60}\.(?:key|pem)$/),
    }),
  ]),
  confirm_target: z
    .string()
    .optional()
    .describe(
      "Repeat action, ID or server when exporting, and filename separated by spaces. Include any progress_file and append flag last. For inline WireGuard, omit to preview, then repeat the exact target.",
    ),
  sensitive_file_approved: z.literal(true),
};

type OpenVpnRequest = Extract<
  z.infer<typeof vpnFileInput.request>,
  { action: "ovpn-import" | "ovpn-export" }
>;

/** RouterOS reuses second-based names and may report a duplicate import as a success. */
function openVpnCommand(cmd: Cmd, request: OpenVpnRequest) {
  const lookup =
    request.action === "ovpn-import"
      ? '/interface ovpn-client find where name=("ovpn-import" . $n)'
      : '/file find where name=("client" . $n . ".ovpn")';
  return new Cmd(":local stamp ([:tonsec [:timestamp]] / 1000000000); :local safe true;")
    .raw(":for n from=$stamp to=($stamp+30) do={ :if ([:len [")
    .raw(lookup)
    .raw("]]>0) do={ :set safe false } }; :if ($safe) do={")
    .raw(
      request.progress_file
        ? progressFileCommand(cmd, request.progress_file, request.append)
            .raw('; :put ("stamp:" . $stamp)')
            .build()
        : request.as_value
          ? cmd.jsonResult(true)
          : cmd.build(),
    )
    .raw('} else={ :put "occupied" }')
    .build();
}

/** RouterOS can report success when the supplied key is an unrelated text file. */
function openVpnPemCheck(file: string, key: boolean) {
  const label = key ? "(ENCRYPTED |EC |RSA )?PRIVATE KEY" : "CERTIFICATE";
  return new Cmd(":local part [/file get")
    .raw(quoted(file))
    .raw("contents]; :if (($part~")
    .raw(quoted(`^-----BEGIN ${label}-----`))
    .raw(") and ($part~")
    .raw(quoted(`-----END ${label}-----`))
    .raw(")) do={ :put 1 }");
}

/** RouterOS file= redirects progress to a text file. Only move the actual matching profile. */
async function saveOpenVpnProfile(
  generated: string,
  r: Extract<OpenVpnRequest, { action: "ovpn-export" }>,
  ctx: ToolContext,
) {
  const save = readLocalProfile(generated)
    .raw(":local dest")
    .raw(quoted(r.file))
    .raw(";")
    .raw(":local valid ([:typeof [:find $profile")
    .raw(quoted(`\nremote ${r.address} `))
    .raw(']]="num");');
  for (const [tag, file] of [
    ["ca", r.ca],
    ["cert", r.certificate],
    ["key", r.client_key],
  ] as const) {
    save
      .raw(":do { :local part [/file get")
      .raw(quoted(file))
      .raw("contents];")
      .raw(":if (([:len $part]=0) or ([:typeof [:find $profile (")
      .raw(quoted(`<${tag}>\n`))
      .raw(". $part .")
      .raw(quoted(`</${tag}>`))
      .raw(')]]!="num")) do={ :set valid false } };');
  }
  save.raw(":if ($valid) do={");
  if (generated !== r.file)
    save.raw(
      ':if ([:len [/file find where name=$dest]]>0) do={ :error "destination occupied" }; /file set numbers=[/file find where name=$src] name=$dest;',
    );
  save.raw(
    ":if ((($src=$dest) or ([:len [/file find where name=$src]]=0)) and ([:len [/file find where name=$dest and size=$bytes]]=1)) do={ :put 1 } }",
  );
  return (await executeMikrotikCommand(save.build(), ctx)).trim() === "1";
}

const fileText = z
  .string()
  .max(61439)
  .refine((s) => Buffer.byteLength(s) <= 61439, "RouterOS contents allows up to 61439 UTF-8 bytes")
  .describe("UTF-8 text up to 61439 bytes. Use upload_file for larger files or binary data.");
const uncertainWrite =
  "Error: File write unconfirmed. Inspect the file before retrying. It may be incomplete.";

async function verifyFileSize(ctx: ToolContext, name: string, bytes: number, id: string) {
  const check = new Cmd("/file print count-only where")
    .set("name", name)
    .raw("and")
    .set(".id", id)
    .raw("and")
    .set("size", bytes)
    .raw("and type!=directory and type!=disk");
  return (await executeMikrotikCommand(check.build(), ctx)).trim() === "1";
}

// Non-ASCII UTF-8 bytes need three console characters each. Split at character
// boundaries only when a single add would exceed the 65535-byte console line.
async function createTextFile(ctx: ToolContext, name: string, contents: string) {
  const add = (part: string) =>
    new Cmd("/file add").set("name", name).set("type", "file").set("contents", part).build();
  const chunks: string[] = [];
  if (consoleCommand(add(contents)).length > 65000) {
    let part = "",
      bytes = 0;
    for (const c of contents) {
      if (bytes + Buffer.byteLength(c) > 20000) {
        chunks.push(part);
        part = "";
        bytes = 0;
      }
      part += c;
      bytes += Buffer.byteLength(c);
    }
    chunks.push(part);
  } else chunks.push(contents);
  try {
    const id = (await executeMikrotikCommand(`:put [${add(chunks[0]!)}]`, ctx)).trim();
    if (!validId("/file", id)) return uncertainWrite;
    let size = Buffer.byteLength(chunks[0]!);
    for (const part of chunks.slice(1)) {
      const find = new Cmd("/file find where")
        .set(".id", id)
        .raw("and")
        .set("name", name)
        .raw("and")
        .set("size", size);
      const read = new Cmd("/file get").set("number", id).set("value-name", "contents");
      const append = new Cmd("/file set")
        .set("numbers", id)
        .raw(`contents=([${read.build()}].${quoted(part)})`);
      const result = await executeMikrotikCommand(
        `:if ([:len [${find.build()}]]=1) do={ ${append.build()}; :put "saved" }`,
        ctx,
      );
      if (result.trim() !== "saved") return uncertainWrite;
      size += Buffer.byteLength(part);
    }
    if (await verifyFileSize(ctx, name, size, id))
      return `Created ${name}. Verified file ID and size (${size} bytes).`;
  } catch {
    return uncertainWrite;
  }
  return uncertainWrite;
}

async function replaceFileText(ctx: ToolContext, name: string, contents: string, confirm?: string) {
  const find = new Cmd("/file find where")
    .set("name", name)
    .raw("and type!=directory and type!=disk");
  const id = (await executeMikrotikCommand(`:put [${find.build()}]`, ctx)).trim();
  if (!validId("/file", id)) return "Error: Expected one existing data file.";
  const bytes = Buffer.byteLength(contents);
  const approval = fingerprintOf("manage_router_file", ctx.device, ["write", name, id, contents]);
  const target = `write ${name} ${id} ${bytes} ${approval}`;
  const cmd = new Cmd("/file set").set("numbers", id).set("contents", contents);
  if (consoleCommand(cmd.build()).length > 65535)
    return "Error: Encoded replacement exceeds one console line. Use upload_file after reviewing the target.";
  if (confirm === undefined)
    return `Preview only. Overwrite ${name} with ${bytes} bytes. Confirm ${target}`;
  if (confirm !== target)
    return "Error: Confirmation does not match the file or replacement contents.";
  try {
    const result = await executeMikrotikCommand(cmd.build(), ctx);
    if (!looksLikeError(result) && (await verifyFileSize(ctx, name, bytes, id)))
      return `Replaced ${name}. Verified file ID and size (${bytes} bytes).`;
  } catch {
    return uncertainWrite;
  }
  return uncertainWrite;
}

const rootFilename = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,100}$/;

/** Check the whole file on the router. A rename changes its path-derived ID. */
function checkedFile(name: string, absent: string | undefined, body: string) {
  const find = new Cmd("/file find where")
    .set("name", name)
    .raw("and !shared and type!=directory and type!=disk and size<61440");
  const free = absent
    ? ` and [:len [${new Cmd("/file find where").set("name", absent).build()}]]=0`
    : "";
  return `:local picked [${find.build()}]; :if ([:len $picked]=1${free}) do={ :local item [/file get number=[:pick $picked 0]]; :if ([:len ($item->"contents")]=($item->"size")) do={ :local digest [:convert ($item->"contents") from=raw to=hex transform=sha512]; ${body} } }`;
}

/** Reset text or rename an unshared file only while the reviewed contents still match. */
async function resetRouterFile(
  ctx: ToolContext,
  source: string,
  destination?: string,
  contents?: string,
  confirm?: string,
) {
  const name = destination ?? source;
  if (
    reservedFile.test(source) ||
    reservedFile.test(name) ||
    name.slice(0, name.lastIndexOf("/") + 1) !== source.slice(0, source.lastIndexOf("/") + 1)
  )
    return "Error: Select data files in the same directory.";
  const rename = name !== source;
  if (!rename && contents === undefined)
    return "Error: Supply a new destination or explicit contents. Empty text truncates the file.";
  const args = await inspectArguments("/file/reset", ctx, true);
  if (
    !["numbers", "name", ...(contents === undefined ? [] : ["contents"])].every((k) => args?.has(k))
  )
    return "Error: This device did not advertise the required /file reset arguments.";
  const read = checkedFile(
    source,
    rename ? name : undefined,
    ':put (($item->".id") . ":" . $digest)',
  );
  const state = (await executeMikrotikCommand(read, ctx).catch(() => "")).trim();
  const [id, previous] = state.split(":");
  if (
    !id ||
    !validId("/file", id) ||
    !previous ||
    !/^[a-f0-9]{128}$/.test(previous) ||
    state !== `${id}:${previous}`
  )
    return "Error: Expected one unshared file up to 61439 bytes and a free destination. Check file access and on-device digest support.";
  const reset = new Cmd("/file reset").set("numbers", id).set("name", name);
  if (contents !== undefined) reset.set("contents", contents);
  const write = checkedFile(
    source,
    rename ? name : undefined,
    `:if (([:tostr ($item->".id")]=${quoted(id)}) and ($digest=${quoted(previous)})) do={ ${reset.build()}; :put "done" }`,
  );
  if (consoleCommand(write).length > 65535)
    return "Error: Encoded reset exceeds one console line. Use upload_file after reviewing the target.";
  const target = fingerprintOf("manage_router_file", ctx.device, [
    "reset",
    source,
    name,
    state,
    contents,
  ]);
  if (confirm === undefined)
    return `Preview only. Reset ${source} (${id})${rename ? ` to ${name}` : ""}. ${contents === undefined ? "Preserve contents" : `Replace with ${Buffer.byteLength(contents)} bytes`}. Confirm ${target}`;
  if (confirm !== target) return "Error: File or request changed. Preview again.";
  const uncertain =
    "Error: File reset unconfirmed. Verify both paths and contents before retrying.";
  try {
    if ((await executeMikrotikCommand(write, ctx)).trim() !== "done") return uncertain;
    const expected =
      contents === undefined ? previous : createHash("sha512").update(contents).digest("hex");
    const verify = checkedFile(
      name,
      rename ? source : undefined,
      `:put (($digest=${quoted(expected)})${rename ? "" : ` and ([:tostr ($item->".id")]=${quoted(id)})`})`,
    );
    if ((await executeMikrotikCommand(verify, ctx)).trim() === "true")
      return `Verified file reset at ${name} and exact contents.`;
  } catch {
    return uncertain;
  }
  return uncertain;
}

/** Older releases have no head or tail. Select lines only from a complete, bounded file. */
async function legacyFileLines(
  find: string,
  count: number,
  tail: boolean,
  numbered: boolean,
  ctx: ToolContext,
) {
  const cmd = new Cmd(`:local f [${find}]; :local size [/file get $f size];`)
    .raw(':if ($size>4095) do={ :error "File exceeds preview limit" };')
    .raw(
      ':local v [/file get $f contents]; :if ([:len $v]!=$size) do={ :error "Incomplete file" };',
    )
    .raw(':put ([:len $v] . ":" . $v . ",")');
  const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 10000 });
  const [file] = z.tuple([z.object({ data: z.string() })]).parse(legacyRows(raw, ["data"]));
  const lines = file.data.split(/\r\n?|\n/);
  if (lines.at(-1) === "") lines.pop();
  const start = tail ? Math.max(0, lines.length - count) : 0;
  return lines
    .slice(start, start + count)
    .map((line, i) => (numbered ? `${start + i + 1}: ${line}` : line));
}

export const backupTools: ToolModule = [
  defineTool({
    name: "list_files",
    title: "List Router File Metadata",
    annotations: READ,
    description:
      "List files and directories of any type on the router, including USB and container storage. " +
      "Returns names, types and sizes without reading contents. Use backup_info for an exact filename and its timestamp.",
    inputSchema: {
      ...filePrintInput,
      name_filter: z.string().min(1).optional().describe("RouterOS name regex, e.g. home-socks5"),
      size_bytes: z
        .boolean()
        .optional()
        .describe("Return JSON with integer size_bytes, or null when no size is reported."),
    },
    async handler(a, ctx) {
      const legacy = await isRouterOS6(ctx);
      const cmd = new Cmd(legacy || a.size_bytes ? "/file print as-value" : "/file print");
      const options = filePrintOptions(a);
      if (legacy && options)
        return { text: "File listing options require RouterOS 7.", isError: true };
      if (!legacy) cmd.raw(options).set("proplist", "name,type,size");
      if (a.name_filter) cmd.raw(`where name~${quoted(a.name_filter)}`);
      if (a.size_bytes) {
        const rows = await projectedRecords(cmd, ["name", "type", "size"], ctx);
        if (
          !rows ||
          rows.some(({ size }) => !/^\d*$/.test(size) || !Number.isSafeInteger(Number(size)))
        )
          return { text: "Unable to read exact file sizes.", isError: true };
        return JSON.stringify(
          rows.map(({ name, type, size }) => ({
            name,
            type,
            size_bytes: size === "" ? null : Number(size),
          })),
        );
      }
      const result = await executeMikrotikCommand(
        legacy ? legacyPrint(cmd.build(), "name,type,size") : cmd.build(),
        ctx,
      );
      if (looksLikeError(result)) return { text: result, isError: true };
      return isEmpty(result) ? "No files matched." : `FILES:\n\n${result}`;
    },
  }),
  defineTool({
    name: "create_backup",
    title: "Create System Backup",
    annotations: WRITE,
    description:
      "Creates a binary system backup (`/system backup save`) — a full snapshot of all" +
      " device configuration, suitable for disaster recovery and full-config restore. Unlike" +
      " `create_export` or `export_section` which produce human-readable text files, this produces" +
      " an opaque `.backup` binary that can only be applied via `restore_backup`. Name defaults to" +
      " `backup_<device-datetime>` if omitted; `dont_encrypt=true` skips encryption;" +
      " otherwise supply password_ref pointing to a dedicated host secret. Binary backups contain sensitive configuration. Returns file details of the" +
      " created `.backup` file on success.",
    inputSchema: {
      name: z.string().optional(),
      dont_encrypt: z.boolean().default(false),
      password_ref: backupPasswordRef
        .optional()
        .describe(
          "Dedicated MCP host environment reference, e.g. env:MIKROTIK_BACKUP_PASSWORD. Never send the value.",
        ),
      include_password: z
        .boolean()
        .default(true)
        .describe(
          "Binary backups include sensitive settings. Use a sanitized export to omit them.",
        ),
    },
    async handler(a, ctx) {
      if (a.include_password === false)
        return {
          isError: true,
          text: "Binary backups include sensitive settings. Use create_export to omit credentials.",
        };
      if (a.dont_encrypt && a.password_ref)
        return { isError: true, text: "Cannot combine dont_encrypt and password_ref." };
      let password: string | undefined;
      if (!a.dont_encrypt) {
        if (!a.password_ref)
          return {
            isError: true,
            text: "Encryption requires password_ref (env:MIKROTIK_BACKUP_PASSWORD). Nothing saved.",
          };
        try {
          password = backupSecret(a.password_ref, backupPasswordRef);
        } catch {
          return { isError: true, text: "Backup password unavailable. Nothing saved." };
        }
      }
      // Default name uses the DEVICE's local date-time (Jalali in Tehran, else
      // Gregorian) — not the MCP host clock — so the filename matches the router.
      const name = a.name || `backup_${await deviceDateStamp(ctx)}`;
      ctx.info(`Creating backup: name=${name}`);

      const disk = await checkDiskSpace(ctx);

      const cmd = new Cmd("/system backup save").set("name", name);
      if (password !== undefined) cmd.set("encryption", "aes-sha256").set("password", password);
      else cmd.raw("dont-encrypt=yes");

      let result: string;
      try {
        result = await executeMikrotikCommand(cmd.build(), ctx);
      } catch {
        return {
          isError: true,
          text: "Backup command failed. Check list_backups before retrying.",
        };
      }
      if (looksLikeError(result) || !(result.includes("saved") || result.trim() === "")) {
        if (password !== undefined)
          result = "Encrypted backup failed. No unencrypted retry was attempted.";
        if (disk.low) {
          return (
            `Failed to create backup (device disk is ${disk.usedPct?.toFixed(0)}% used): ${result}\n\n` +
            "Tip: use create_local_backup or create_export instead — text exports can be captured " +
            "directly to the local vault without using any device disk space."
          );
        }
        return `Failed to create backup: ${result}`;
      }

      const verify = new Cmd("/file print count-only where").set("name", `${name}.backup`).build();
      if (!(await waitForFile(async () => (await executeMikrotikCommand(verify, ctx)).trim())))
        return {
          isError: true,
          text: "Backup file not confirmed. Check list_backups before retrying.",
        };

      // Backup created on device. If disk is low, download it to the local vault
      // over SFTP and remove from the device to free space. The SSH user needs the
      // `read` (and `sensitive` for .backup files) policy for SFTP downloads to work.
      if (disk.low) {
        const dc = getDevice(ctx.device);
        if (isMacTelnetDevice(dc)) {
          // MAC-Telnet has no SFTP — leave the file on device with a warning.
          return (
            `Backup '${name}.backup' created on device, but disk is ${disk.usedPct?.toFixed(0)}% used. ` +
            "This is a MAC-Telnet device (no SFTP), so the file cannot be downloaded automatically. " +
            "Free disk space manually or use create_local_backup for a text export that bypasses device storage."
          );
        }
        const deviceFile = `${name}.backup`;
        try {
          ctx.info(`Low disk (${disk.usedPct?.toFixed(0)}%) — downloading backup to local vault`);
          const data = await downloadFileFromDevice(ctx.device, deviceFile);
          const device = resolveDeviceName(ctx.device);
          const vaultName = writeBinaryBackup(`${deviceSlug(device)}_${deviceFile}`, data);
          const cleanup = new Cmd("/file remove").raw(`[find where name=${quoted(deviceFile)}]`);
          const reply = await executeMikrotikCommand(cleanup.build(), ctx);
          if (reply.trim()) {
            return `Backup '${deviceFile}' downloaded to local vault as '${vaultName}', but device cleanup could not be confirmed: ${reply}`;
          }
          return (
            `[LOW DISK — ${disk.usedPct?.toFixed(0)}% used] Backup '${deviceFile}' created, downloaded to ` +
            `local vault as '${vaultName}' (${data.length} bytes) at ${backupDir()}, and removed from ` +
            "the device to free disk space."
          );
        } catch (e) {
          // Download/cleanup failed — the backup is still on device. A common cause
          // is the SSH user missing the `read` or `sensitive` policy on RouterOS.
          return (
            `Backup '${name}.backup' created on device, but the automatic download-and-cleanup ` +
            `failed: ${e instanceof Error ? e.message : String(e)}. The file is still on the device. ` +
            "Ensure the SSH user has the 'read' and 'sensitive' policies for SFTP downloads to work."
          );
        }
      }

      const fileDetails = await executeMikrotikCommand(
        `/file print detail where name=${quoteValue(`${name}.backup`)}`,
        ctx,
      );
      return fileDetails
        ? `Backup created successfully:\n\n${fileDetails}`
        : `Backup '${name}.backup' created successfully.`;
    },
  }),

  defineTool({
    name: "list_backups",
    title: "List Backup Files",
    annotations: READ,
    description:
      "Lists `.backup` binary files on the device filesystem (`/file print where type=backup`)." +
      " By default shows only binary backup files; set `include_exports=true` to also include" +
      " `.rsc` script files. Filter by name substring with `name_filter`. For detailed metadata on" +
      " a specific file use `backup_info`. Returns a table of matching files or a not-found message.",
    inputSchema: {
      name_filter: z.string().optional(),
      include_exports: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info(`Listing backups with filter: name=${a.name_filter}`);

      let cmd = "/file print where type=backup";
      if (a.include_exports) cmd = "/file print where (type=backup or type=script)";

      if (a.name_filter) {
        if (a.include_exports) {
          cmd = `/file print where (type=backup or type=script) and name~${quoted(a.name_filter)}`;
        } else {
          cmd = `/file print where type=backup and name~${quoted(a.name_filter)}`;
        }
      }

      const result = await executeMikrotikCommand(cmd, ctx);
      if (isEmpty(result)) return "No backup files found.";
      return `BACKUP FILES:\n\n${result}`;
    },
  }),

  defineTool({
    name: "create_export",
    title: "Create Full Configuration Export",
    annotations: WRITE,
    description:
      "Export a RouterOS .rsc script. Plain and compact exports omit defaults. Verbose includes defaults and takes precedence over compact. Use path for menu selection. For exact item matches with where, specify one table path. Existing router scripts require confirm_overwrite. Secrets are hidden by default. When storage is low the script is saved to the local vault.",
    inputSchema: {
      ...exportInput,
      file_format: z.literal("rsc").default("rsc").describe("RouterOS exports only .rsc scripts"),
      export_type: z.enum(["full", "compact", "verbose"]).default("full"),
    },
    async handler(a, ctx) {
      if (a.file_format !== undefined && a.file_format !== "rsc")
        return "Error: RouterOS exports only .rsc scripts.";
      return runExport(a, ctx);
    },
  }),

  defineTool({
    name: "export_section",
    title: "Export Configuration Section",
    annotations: WRITE,
    description:
      "Export one menu, such as ip firewall address-list, to a RouterOS .rsc script. Use where for exact matches on one table. Existing router scripts require confirm_overwrite. Secrets are hidden by default. When storage is low the script is saved to the local vault.",
    inputSchema: {
      ...exportInput,
      section: z.string().trim().min(1),
    },
    async handler(a, ctx) {
      return runExport(a, ctx);
    },
  }),

  defineTool({
    name: "download_file",
    title: "Download File from Device",
    annotations: READ,
    description:
      "Downloads a file from the device filesystem over SFTP and returns its raw bytes base64-encoded" +
      " as `FILE_CONTENT_BASE64:<data>`. Works for any file type — `.backup`, `.rsc`, `.p12`" +
      " certificates, keys, etc. By default checks existence first. Set timeout_ms for a single bounded SFTP download without a separate check. Use public_certificate instead to read one public CRT without SFTP. The SSH" +
      " user MUST have the `read` policy (and `sensitive` for `.backup` / certificate files) on" +
      " RouterOS for SFTP downloads to work. NOT available on MAC-Telnet devices (Layer-2 has no" +
      " file transfer). To list available files use `list_backups`; for file metadata use" +
      " `backup_info`; to push a file onto the device use `upload_file`.",
    inputSchema: {
      timeout_ms: z
        .number()
        .int()
        .min(1000)
        .max(180000)
        .optional()
        .describe("Total SFTP connection and read budget, 1000–180000 ms."),
      public_certificate: z
        .boolean()
        .optional()
        .describe(
          "Read only one public PEM certificate from a root .crt file up to 4095 bytes over the command channel.",
        ),
      filename: z
        .string()
        .describe("Name of the file on the device, e.g. 'cert.p12' or 'backup.backup'"),
    },
    async handler(a, ctx) {
      ctx.info(`Downloading file: filename=${a.filename}`);

      if (a.public_certificate) {
        if (
          a.timeout_ms !== undefined ||
          !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\.crt$/i.test(a.filename)
        )
          return "Error: Use a root .crt filename without an SFTP timeout.";
        const find = new Cmd("/file find where")
          .set("name", a.filename)
          .raw("and size>0 and size<=4095");
        const read = `:local ids [${find.build()}]; :if ([:len $ids]=1) do={ :put [/file get [:pick $ids 0] contents] }`;
        const raw = await executeMikrotikCommand(read, ctx).catch(() => undefined);
        if (raw === undefined)
          return "Error: Public certificate read failed. Check connectivity and file permissions.";
        const invalid = "Error: Expected exactly one public PEM certificate of at most 4095 bytes.";
        const pem = raw.trim();
        const match =
          /^-----BEGIN CERTIFICATE-----\r?\n([a-zA-Z0-9+/=\r\n]+)\r?\n-----END CERTIFICATE-----$/.exec(
            pem,
          );
        if (!match || Buffer.byteLength(pem) > 4095) return invalid;
        try {
          const cert = new X509Certificate(pem);
          if (cert.raw.toString("base64") !== match[1].replace(/[\r\n]/g, "")) return invalid;
          return `FILE_CONTENT_BASE64:${Buffer.from(pem).toString("base64")}`;
        } catch {
          return invalid;
        }
      }

      try {
        if (a.timeout_ms === undefined) {
          const count = await executeMikrotikCommand(
            new Cmd("/file print count-only where").set("name", a.filename).build(),
            ctx,
          );
          if (count.trim() === "0") return `File '${a.filename}' not found on the device.`;
          if (count.trim() !== "1")
            return "Error: Unable to verify file existence or read permission.";
        }
        const data = await downloadFileFromDevice(ctx.device, a.filename, a.timeout_ms);
        return `FILE_CONTENT_BASE64:${data.toString("base64")}`;
      } catch (e) {
        const reason = e instanceof Error ? e.message : String(e);
        if (/permission|denied|authentication|auth methods/i.test(reason))
          return "Error: SFTP access denied. Check credentials and RouterOS read and sensitive policies.";
        if (/time[ -]?out|timed out|did not finish in/i.test(reason))
          return "Error: Download timed out. Check connectivity or adjust timeout_ms.";
        if (/no such file/i.test(reason)) return "Error: File not found.";
        if (/MAC-Telnet/i.test(reason))
          return "Error: SFTP requires SSH, unavailable over MAC-Telnet.";
        return "Error: SFTP download failed. Check whether the device is offline or the connection closed.";
      }
    },
  }),

  defineTool({
    name: "upload_file",
    title: "Upload File to Device",
    annotations: WRITE,
    description:
      "Transfer a file to the device filesystem over SFTP (the file subsystem RouterOS exposes on its SSH" +
      " server) — this actually pushes the bytes, then verifies the file appears in `/file`. Use it to put" +
      " a file on the router before another tool can use it: a `.rsc` config script (then apply with" +
      " `import_configuration`), a `.backup` file (then `restore_backup`), or a certificate/key (then" +
      " `import_certificate`). `filename` is the DESTINATION path on the device — root by default" +
      " (e.g. `config.rsc`), or an external-disk path (e.g. `disk1/cert.pem`). `content_base64` is the file's" +
      " raw bytes, base64-encoded (binary-safe — works for `.backup`/cert files, not just text). Overwrites" +
      " any existing file of the same name. NOT available on MAC-Telnet devices (Layer-2 has no file" +
      " transfer) — there, have the router pull the file itself with `/tool fetch` from a reachable URL.",
    inputSchema: {
      filename: z
        .string()
        .describe("Destination path on the device, e.g. 'config.rsc' or 'disk1/cert.pem'"),
      content_base64: z.string().describe("File bytes, base64-encoded (binary-safe)"),
    },
    async handler(a, ctx) {
      ctx.info(`Uploading file: filename=${a.filename}`);
      const data = Buffer.from(a.content_base64, "base64");
      if (data.length === 0) {
        return "Nothing to upload: content_base64 is empty or decoded to 0 bytes.";
      }

      try {
        await uploadFileToDevice(ctx.device, a.filename, data);
      } catch (e) {
        return `Failed to upload '${a.filename}': ${e instanceof Error ? e.message : String(e)}`;
      }

      // Confirm the bytes landed: a successful SFTP write should surface the file
      // in /file by the same name (RouterOS lists uploaded files there).
      const verify = await executeMikrotikCommand(
        `/file print count-only where name=${quoted(a.filename)}`,
        ctx,
      );
      if (verify.trim() === "0") {
        return (
          `File '${a.filename}' was transferred (${data.length} bytes) but did not appear in /file under ` +
          "that exact name — RouterOS may have stored it at a slightly different path. Run list_files to " +
          "confirm, then apply it (import_configuration / restore_backup / import_certificate)."
        );
      }
      return (
        `File '${a.filename}' uploaded successfully (${data.length} bytes) and is now in /file. Apply it: ` +
        "import_configuration for a `.rsc`, restore_backup for a `.backup`, or import_certificate for a cert."
      );
    },
  }),

  defineTool({
    name: "restore_backup",
    title: "Restore System Backup",
    annotations: DANGEROUS,
    description:
      "Loads a `.backup` file from the device filesystem and replaces the running configuration" +
      " (`/system backup load`). DANGEROUS: the device REBOOTS immediately — all current config is" +
      " replaced with the snapshot. Verifies file existence first (`/file print count-only`)." +
      " Provide `password` if the backup was created with encryption. For applying a text `.rsc`" +
      " script without rebooting use `import_configuration`; to create a new backup first use" +
      " `create_backup`.",
    inputSchema: {
      filename: z.string(),
      password: z.string().optional(),
      force_v6_to_v7_configuration_upgrade: z
        .boolean()
        .optional()
        .describe("Convert configuration from a RouterOS v6 backup when loading on v7"),
    },
    async handler(a, ctx) {
      ctx.info(`Restoring backup: filename=${a.filename}`);

      const count = await executeMikrotikCommand(
        new Cmd("/file print count-only where").set("name", a.filename).build(),
        ctx,
      );
      if (count.trim() === "0") return `Backup file '${a.filename}' not found.`;
      if (count.trim() !== "1") return "Error: Could not verify a unique backup file.";

      const cmd = new Cmd("/system backup load")
        .set("name", a.filename)
        .set("password", a.password ?? "")
        .bool("force-v6-to-v7-configuration-upgrade", a.force_v6_to_v7_configuration_upgrade)
        .build();

      const result = await executeMikrotikCommand(cmd, ctx);

      if (
        /Restoring system configuration|System configuration restored, rebooting now/i.test(
          result,
        ) ||
        result.trim() === ""
      ) {
        return `Backup '${a.filename}' restore requested. System will reboot. Verify the configuration after reconnecting.`;
      }
      return "Error: Backup restore unconfirmed. Verify the router before retrying.";
    },
  }),

  defineTool({
    name: "import_configuration",
    title: "Import RouterOS Configuration Script",
    annotations: DANGEROUS,
    description:
      "Check or execute a trusted .rsc file already on the device (/import file-name=...). Use dry_run=true to check syntax only. Otherwise commands run immediately and earlier lines can remain applied after an error. dry_run and from_line automatically select verbose=yes when omitted. Verbose script lines are withheld.",
    inputSchema: {
      filename: z.string().min(1),
      run_after_reset: z
        .boolean()
        .optional()
        .describe("Deprecated. True is rejected because /import cannot defer execution."),
      verbose: z.union([z.boolean(), z.enum(["yes", "no", "progress"])]).optional(),
      dry_run: z.boolean().optional().describe("Check syntax without applying changes"),
      from_line: z
        .number()
        .int()
        .min(1)
        .max(4294967295)
        .optional()
        .describe("First line to process, starting at 1"),
    },
    async handler(a, ctx) {
      if (a.run_after_reset)
        return "Error: /import cannot defer execution. Nothing was run. run_after_reset is a filename option of reset_configuration, which erases the router.";
      const needsVerbose = a.dry_run || a.from_line !== undefined;
      const verbose = typeof a.verbose === "boolean" ? (a.verbose ? "yes" : "no") : a.verbose;
      if (needsVerbose && verbose !== undefined && verbose !== "yes")
        return "Error: dry_run and from_line require verbose=yes. No import attempted.";
      ctx.info(`${a.dry_run ? "Checking" : "Importing"} configuration: filename=${a.filename}`);

      const count = await executeMikrotikCommand(
        new Cmd("/file print count-only where").set("name", a.filename).build(),
        ctx,
      );
      if (count.trim() === "0") return `Configuration file '${a.filename}' not found.`;
      if (count.trim() !== "1") return "Error: Could not verify a unique configuration file.";

      const cmd = new Cmd("/import")
        .set("file-name", a.filename)
        .opt("verbose", needsVerbose ? "yes" : verbose)
        .opt("from-line", a.from_line)
        .switch("dry-run", a.dry_run || undefined)
        .build();

      const result = await executeMikrotikCommand(cmd, ctx, { maxMs: 120000 });
      if (a.dry_run) {
        // The success message itself contains "syntax error".
        const status = /(?:^|\n)No syntax errors found(?: in the import file)?\.?$/i.exec(
          result.trim(),
        );
        const preceding = status ? result.trim().slice(0, status.index) : "";
        return status && !looksLikeError(preceding) && !/script error/i.test(preceding)
          ? "Syntax check passed. No configuration applied."
          : "Error: Syntax check failed or unconfirmed. No live import attempted.";
      }
      const failed = looksLikeError(result) || /script error/i.test(result);
      if (
        !failed &&
        (result.trim() === "" || result.includes("Script file loaded and executed successfully"))
      ) {
        return `Configuration '${a.filename}' imported successfully.`;
      }
      return "Error: Import failed or unconfirmed. Earlier lines may have been applied. Check the router before retrying.";
    },
  }),

  defineTool({
    name: "remove_file",
    title: "Remove File from Device",
    annotations: DANGEROUS,
    description:
      "Permanently deletes a named file from the device filesystem (`/file remove <filename>`)." +
      " DANGEROUS: deletion is immediate and irreversible — applies to any file type (`.backup`," +
      " `.rsc`, logs, etc.). Verifies existence first via `/file print count-only`; returns" +
      " success or a not-found message.",
    inputSchema: {
      filename: z.string(),
    },
    async handler(a, ctx) {
      ctx.info(`Removing file: filename=${a.filename}`);

      const count = await executeMikrotikCommand(
        `/file print count-only where name=${quoteValue(a.filename)}`,
        ctx,
      );
      if (count.trim() === "0") return `File '${a.filename}' not found.`;

      const result = await executeMikrotikCommand(`/file remove ${quoteValue(a.filename)}`, ctx);

      if (result.trim() === "") return `File '${a.filename}' removed successfully.`;
      return `Failed to remove file: ${result}`;
    },
  }),

  defineTool({
    name: "backup_info",
    title: "Get Backup File Details",
    annotations: READ,
    description:
      "Returns detailed metadata for a specific file on the device filesystem" +
      " including size, type and the timestamp supported by this RouterOS release. File contents" +
      " are never requested. Use `list_files` to search arbitrary files or `list_backups` for backups; to retrieve the file" +
      " contents use `download_file`.",
    inputSchema: {
      filename: z.string(),
    },
    async handler(a, ctx) {
      ctx.info(`Getting backup info: filename=${a.filename}`);

      const metadata = (timestamp: string) =>
        new Cmd("/file print detail")
          .set("proplist", `name,type,size,${timestamp}`)
          .raw(`where name=${quoted(a.filename)}`)
          .build();
      // RouterOS 7.16 replaced creation-time with last-modified.
      let result: string;
      try {
        result = await executeMikrotikCommand(
          (await isRouterOS6(ctx))
            ? legacyPrint(
                new Cmd("/file print as-value where").set("name", a.filename).build(),
                "name,type,size,creation-time",
              )
            : metadata("last-modified"),
          ctx,
        );
      } catch (error) {
        if (!/input does not match any value of value-name/i.test(String(error))) throw error;
        result = "input does not match any value of value-name";
      }
      if (/input does not match any value of value-name/i.test(result))
        result = await executeMikrotikCommand(metadata("creation-time"), ctx);
      if (looksLikeError(result)) return { text: result, isError: true };
      if (isEmpty(result)) return `Backup file '${a.filename}' not found.`;
      return `BACKUP FILE DETAILS:\n\n${result}`;
    },
  }),
  defineTool({
    name: "create_router_file",

    title: "Create a file or directory",
    annotations: WRITE,
    description:
      "Create a file or directory with /file add using a relative path under an existing parent. Optional contents writes UTF-8 text. Large escaped values may need multiple writes. Refuses existing files. Inspect any unconfirmed result before retrying.",
    inputSchema: {
      name: dataPath.describe("Relative file or directory name, e.g. flash/reports"),
      type: z.enum(["directory", "file"]).default("file"),
      contents: fileText.optional(),
    },
    async handler({ name, type, contents }, ctx) {
      if (contents !== undefined && (type !== "file" || reservedFile.test(name)))
        return "Error: Supply contents only for a regular data file.";
      const count = new Cmd("/file print count-only where").set("name", name).build();
      if ((await executeMikrotikCommand(count, ctx)).trim() !== "0")
        return "Error: Path already exists or could not be checked.";
      if (contents !== undefined) return createTextFile(ctx, name, contents);
      const result =
        type === "directory" && (await isRouterOS6(ctx))
          ? await withDeviceSftp(
              resolveDeviceName(ctx.device),
              "write",
              (sftp) =>
                new Promise<string>((resolve, reject) =>
                  sftp.mkdir(name, (err) => (err ? reject(err) : resolve(""))),
                ),
            )
          : await executeMikrotikCommand(
              new Cmd("/file add").set("name", name).set("type", type).build(),
              ctx,
            );
      if (looksLikeError(result)) return "Error: RouterOS rejected file creation.";
      if ((await executeMikrotikCommand(count, ctx)).trim() !== "1")
        return "Error: Creation could not be verified. Check list_files before retrying.";
      return `Created and verified ${type} at ${name}`;
    },
  }),
  defineTool({
    name: "manage_router_file",

    title: "Copy, rename, replace or reset a router file",
    annotations: DANGEROUS,
    description:
      "Copy or rename one file in the router root or use write with contents to overwrite one existing data file. Omit confirm_target to preview. Write checks the stable ID and size. Reset uses /file reset on one unshared file up to 61439 bytes. Set destination in the same directory, contents or both. Omit contents to preserve them. An empty string truncates the file. Reset verifies the exact bytes on the router. Verify free space and back up the original first.",
    inputSchema: {
      action: z.enum(["copy", "rename", "write", "reset"]),
      type: z
        .never({
          error:
            "RouterOS ignores file type changes. Use create_router_file for a new file or directory.",
        })
        .optional()
        .describe("Creation only. RouterOS ignores type changes on existing files."),
      source: dataPath,
      contents: fileText.optional(),
      destination: dataPath
        .optional()
        .describe(
          "Required root filename for copy and rename. Optional same-directory path for reset.",
        ),
      confirm_target: z
        .string()
        .optional()
        .describe("Repeat the exact confirmation text from the preview."),
    },
    async handler(a, ctx) {
      if (a.action === "reset")
        return resetRouterFile(ctx, a.source, a.destination, a.contents, a.confirm_target);
      if (a.action === "write") {
        if (a.destination !== undefined || a.contents === undefined || reservedFile.test(a.source))
          return "Error: Supply a data file and contents without destination.";
        return replaceFileText(ctx, a.source, a.contents, a.confirm_target);
      }
      if (
        !a.destination ||
        a.contents !== undefined ||
        !rootFilename.test(a.source) ||
        !rootFilename.test(a.destination)
      )
        return "Error: Copy and rename require two root filenames without contents.";
      const target = [a.action, a.source, a.destination].join(" ");
      if (a.source === a.destination || [a.source, a.destination].some((s) => reservedFile.test(s)))
        return "Error: Select distinct data files.";
      if (a.confirm_target !== undefined && a.confirm_target !== target)
        return "Error: Confirmation does not match.";
      const count = async (name: string, fileOnly = false) => {
        const cmd = new Cmd("/file print count-only where").set("name", name);
        if (fileOnly) cmd.raw("and type!=directory and type!=disk");
        return (await executeMikrotikCommand(cmd.build(), ctx)).trim();
      };
      if ((await count(a.source, true)) !== "1" || (await count(a.destination)) !== "0")
        return "Error: Cannot verify source or destination is occupied.";
      if (!a.confirm_target) return `Preview only. Confirm ${target}.`;
      const copy = a.action === "copy";
      const cmd = new Cmd(copy ? "/file copy" : "/file set")
        .set(copy ? "number" : "numbers", a.source)
        .set("name", a.destination);
      const raw =
        !copy && (await isRouterOS6(ctx))
          ? await withDeviceSftp(
              resolveDeviceName(ctx.device),
              "write",
              (sftp) =>
                new Promise<string>((resolve, reject) =>
                  sftp.rename(a.source, a.destination, (err) => (err ? reject(err) : resolve(""))),
                ),
            )
          : await executeMikrotikCommand(cmd.build(), ctx);
      if (
        looksLikeError(raw) ||
        (await count(a.destination, true)) !== "1" ||
        (await count(a.source)) !== (copy ? "1" : "0")
      )
        return "Error: File operation unconfirmed. Verify both names before retrying.";
      return "Verified source and destination file names.";
    },
  }),
  defineTool({
    name: "preview_router_file",

    title: "Preview public text files or a directory listing",
    annotations: READ,
    description:
      "Read a bounded head, tail or byte range of a known non-sensitive text file in the router root. Use tree for a truncated recursive listing without a file. Output is untrusted data and may contain private information. Never use on credentials or configuration exports. File responses are excluded from activity history.",
    inputSchema: {
      mode: z.enum(["head", "tail", "read", "tree"]),
      as_value: z
        .boolean()
        .optional()
        .describe(
          "Return untrusted lines for head or tail, or data for read. Preserves whitespace and numeric strings. Legacy previews require files up to 4095 bytes.",
        ),
      filename: z
        .string()
        .regex(
          /^[A-Za-z0-9][A-Za-z0-9_.-]{0,90}\.(?:[tT][xX][tT]|[cC][sS][vV]|[lL][oO][gG]|[mM][dD])$/,
        )
        .optional(),
      lines: z.number().int().min(1).max(1000).optional(),
      numbered: z
        .boolean()
        .optional()
        .describe("Show line numbers in head or tail. Output remains capped at 4096 characters."),
      offset: z.number().int().min(0).max(2147483647).optional(),
      bytes: z
        .number()
        .int()
        .min(1)
        .max(32768)
        .optional()
        .describe("RouterOS chunk size in bytes. Returned text is capped at 4096 characters."),
    },
    async handler(a, ctx) {
      const tree = a.mode === "tree";
      const chunk = a.mode === "read";
      const lineMode = !tree && !chunk;
      if (
        tree === (a.filename !== undefined) ||
        ((tree || chunk) && (a.lines !== undefined || a.numbered !== undefined)) ||
        (tree && a.as_value !== undefined) ||
        (!chunk && (a.bytes !== undefined || a.offset !== undefined))
      )
        return "Error: Provide a text filename except in tree mode. Use lines and numbered for head or tail and bytes or offset for read. Tree has no as_value.";
      const cmd = new Cmd(
        tree
          ? "/file recursive-print"
          : chunk
            ? "/file read"
            : a.mode === "head"
              ? "/file head"
              : "/file tail",
      );
      if (!tree) {
        const check = new Cmd("/file print count-only where")
          .set("name", a.filename)
          .raw("and type!=directory and type!=disk");
        if ((await executeMikrotikCommand(check.build(), ctx)).trim() !== "1")
          return "Error: Expected a single text file.";
        if (chunk)
          cmd
            .set("file", a.filename)
            .set("offset", a.offset ?? 0)
            .set("chunk-size", a.bytes ?? 1024);
        else
          cmd
            .set("number", a.filename)
            .set("n", a.lines ?? 10)
            .switch("numbered", a.numbered);
      }
      const legacy = !tree && (await isRouterOS6(ctx));
      const offset = a.offset ?? 0;
      const file = new Cmd("/file find where").set("name", a.filename).build();
      let request = a.as_value ? cmd.raw("as-value").jsonResult(true) : cmd.build();
      if (legacy && chunk) {
        const read = `[:pick [/file get $f contents] ${offset} ${offset + (a.bytes ?? 1024)}]`;
        request = new Cmd(`:local f [${file}]; :local size [/file get $f size];`)
          .raw(
            `:if ($size>4095 || $size<${offset}) do={ :error "File exceeds RouterOS 6 preview bounds" };`,
          )
          .raw(a.as_value ? `:local v ${read}; :put ([:len $v] . ":" . $v . ",")` : `:put ${read}`)
          .build();
      }
      const failure = "Error: File preview failed. Verify version, file and offset.";
      let result: string;
      let lines: string[] | undefined;
      try {
        result =
          legacy && lineMode ? "" : await executeMikrotikCommand(request, ctx, { maxMs: 10000 });
        if (lineMode) {
          const count = a.lines ?? 10;
          if (
            legacy ||
            /^bad command name (?:head|tail) \(line \d+ column \d+\)$/i.test(result.trim())
          ) {
            lines = await legacyFileLines(file, count, a.mode === "tail", !!a.numbered, ctx);
          } else if (a.as_value) {
            const value: unknown = JSON.parse(result);
            // RouterOS returns [] for an empty file and {lines:[""]} for a blank line.
            lines =
              Array.isArray(value) && !value.length
                ? []
                : z.object({ lines: z.array(z.string()).max(count) }).parse(value).lines;
          }
          if (lines) result = lines.join("\n");
        } else if (a.as_value) {
          const chunkResult = z.object({ data: z.string() });
          result = legacy
            ? z.tuple([chunkResult]).parse(legacyRows(result, ["data"]))[0].data
            : chunkResult.parse(JSON.parse(result)).data;
        }
      } catch {
        return failure;
      }
      let omitted = false;
      if (tree && commandUnsupported(result) && result.includes("recursive-print")) {
        // CHR 7.25.3 lists nested paths through /file print. Bound the fallback
        // on the router, projecting only metadata, never file contents.
        const listing = new Cmd("/file print terse without-paging")
          .set("proplist", "name,type,size")
          .raw("from=[:pick $ids 0 100]")
          .build();
        const fallback = new Cmd(
          `:local ids [/file find]; :put [:len $ids]; :if ([:len $ids]>0) do={ ${listing} }`,
        );
        const raw = await executeMikrotikCommand(fallback.build(), ctx, { maxMs: 10000 });
        const [count, ...lines] = raw.trim().split(/\r?\n/);
        if (!count || !/^\d+$/.test(count) || (Number(count) > 0 && !lines.length))
          return "Error: File listing unavailable.";
        omitted = Number(count) > 100;
        result = lines.join("\n");
      }
      if (!a.as_value && !lines && looksLikeError(result)) return failure;
      if (/-----BEGIN [^-]*PRIVATE KEY-----/.test(result))
        return "Error: Refusing to display private material.";
      // Number prefixes hide labels such as "password:" from anchored redaction rules.
      const safe = a.numbered
        ? redactSecrets(result).replace(
            /^([ \t]*\d+: )([^\r\n]*)/gm,
            (_, prefix: string, body: string) => prefix + redactSecrets(body),
          )
        : redactSecrets(result);
      const text = safe.slice(0, 4096);
      const truncated = omitted || safe.length > 4096;
      if (a.as_value) {
        // Validated file text may itself contain RouterOS error messages.
        const data = {
          mode: a.mode,
          ...(lines ? { lines: lines.length ? text.split("\n") : [] } : { data: text }),
          untrusted: true,
          truncated,
        };
        return { text: JSON.stringify(data), structuredContent: data, isError: false };
      }
      return JSON.stringify({ mode: a.mode, untrusted_text: text, truncated });
    },
  }),
  defineTool({
    name: "manage_cloud_backup",

    title: "Manage an encrypted MikroTik cloud backup",
    annotations: DANGEROUS,
    description:
      "Upload an encrypted .backup or create-and-upload the current configuration. Replacing a named backup changes its download key. Download by owned ID or a dedicated download key reference to a new root .backup. Only download-and-apply restores the configuration and reboots the router. Verify device compatibility and recovery access first. Replacement, removal and restore require backup_verified=true. Never send actual keys or passwords.",
    inputSchema: {
      action: cloudAction,
      ...progressOptions,
      ...progressFileOptions,
      progress_file: progressFileOptions.progress_file.describe(
        "Private .txt status log on the router. Use a new file for downloads by key. Logging can return before the operation finishes.",
      ),
      as_value: progressOptions.as_value.describe(
        "Return a JSON status and verification flag. A working snapshot or restore request does not verify completion.",
      ),
      id: z
        .string()
        .regex(/^\*[0-9A-Fa-f]+$/)
        .optional(),
      cloud_name: cloudName.optional().describe("New cloud name for either upload action."),
      replace: cloudName
        .optional()
        .describe("Existing cloud name to overwrite, including when reusing the name."),
      file: z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,60}\.backup$/)
        .optional()
        .describe("Source for upload or new destination for either download action."),
      password_ref: backupPasswordRef
        .optional()
        .describe(
          "Dedicated host reference such as env:MIKROTIK_BACKUP_PASSWORD for create-and-upload or download-and-apply.",
        ),
      secret_download_key_ref: downloadKeyRef
        .optional()
        .describe(
          "For downloads from another router, supply env:MIKROTIK_BACKUP_DOWNLOAD_KEY or a suffixed reference instead of id. Use duration for sampling. Omit once, append and without_paging.",
        ),
      confirm_target: z
        .string()
        .describe(
          "Repeat action, cloud name (uploads) or ID or download key reference, then file if supplied. For replacement append replace and the old name. For restore append reboot. Finish with progress_file if supplied and append if enabled. Separate with spaces.",
        ),
      backup_verified: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const action = cloudAction.parse(a.action);
      const create = action === "create-and-upload",
        restore = action === "download-and-apply",
        remove = action === "remove";
      const upload = create || action === "upload";
      const byKey = a.secret_download_key_ref !== undefined;
      if (a.append !== undefined && !a.progress_file)
        return "Error: append requires progress_file.";
      // Without number=, RouterOS parses bare switches as the positional slot selector.
      if (byKey && (a.once || a.append || a.without_paging))
        return "Error: For a download by key omit once, append and without_paging. Use duration for a bounded sample.";
      if (
        upload !== (a.cloud_name !== undefined) ||
        (!upload && a.replace !== undefined) ||
        (create || remove) !== (a.file === undefined) ||
        (create || restore) !== (a.password_ref !== undefined) ||
        (byKey && (upload || remove)) ||
        (upload || byKey) !== (a.id === undefined)
      )
        return "Error: Verify the source, destination and required references for this cloud action.";
      const target = [
        action,
        a.cloud_name ?? a.id ?? a.secret_download_key_ref,
        a.file,
        a.replace && "replace",
        a.replace,
        restore && "reboot",
        a.progress_file,
        a.append && "append",
      ]
        .filter(Boolean)
        .join(" ");
      if (a.confirm_target !== target || ((remove || restore || a.replace) && !a.backup_verified))
        return "Error: Confirm the exact transfer and verify a recovery backup before removing, replacing or restoring.";
      const remote = new Cmd("/system backup cloud print count-only where").opt(
        upload ? "name" : ".id",
        a.cloud_name ?? a.id,
      );
      const local = a.file
        ? new Cmd("/file print count-only where").set("name", a.file)
        : undefined;
      const count = async (cmd: Cmd) =>
        (await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 60000 })).trim();
      try {
        const password = a.password_ref
          ? backupSecret(a.password_ref, backupPasswordRef)
          : undefined;
        const key = a.secret_download_key_ref
          ? backupSecret(a.secret_download_key_ref, downloadKeyRef)
          : undefined;
        const verb = upload ? "upload-file" : remove ? "remove-file" : "download-file";
        const cmd = new Cmd(`/system backup cloud ${verb}`);
        if (upload)
          cmd
            .set("action", action)
            .set("name", a.cloud_name)
            .opt("src-file", a.file)
            .opt("replace", a.replace);
        else {
          cmd.opt("number", a.id).opt("secret-download-key", key);
          if (!remove) cmd.set("action", action).set("dst-file", a.file!.slice(0, -7));
        }
        cmd.opt("password", password);
        const nativeJson = a.as_value && !a.progress_file && !byKey;
        const invalid = await applyFileProgress(
          cmd,
          { ...a, as_value: nativeJson || undefined },
          `/system/backup/cloud/${verb}`,
          ctx,
        );
        if (invalid) return invalid;
        if (!byKey && (await count(remote)) !== (upload && a.replace !== a.cloud_name ? "0" : "1"))
          return "Error: Remote backup conflict or missing ID.";
        if (
          a.replace &&
          a.replace !== a.cloud_name &&
          (await count(
            new Cmd("/system backup cloud print count-only where").set("name", a.replace),
          )) !== "1"
        )
          return "Error: Expected exactly one cloud backup to replace.";
        if (local && (await count(local)) !== (upload ? "1" : "0"))
          return "Error: Local backup conflict or missing file.";
        const request = a.progress_file
          ? progressFileCommand(cmd, a.progress_file, a.append).build()
          : nativeJson
            ? cmd.jsonResult(true)
            : cmd.build();
        let result = (await executeMikrotikCommand(request, ctx, { maxMs: 60000 })).trim();
        if (result.includes(cloudUnavailable)) return `Error: ${cloudUnavailable} license.`;
        if (looksLikeError(result) || /server error:|interrupted/i.test(result))
          return "Error: Cloud operation rejected. Inspect backup status.";
        if (a.progress_file) {
          if (result === "guard")
            return "Error: Check the log directory and append mode. No cloud operation requested.";
          result = await readFileProgress(a.progress_file, result, ctx, "cloud");
        }
        // A partially written download or a pre-existing remote name cannot prove completion.
        const statuses = nativeJson
          ? [z.string().parse(JSON.parse(result)?.status)]
          : result
              .split(/[\r\n]+/)
              .map(
                (line) =>
                  /^status[:=]\s*"?([a-z.]+)"?$/i.exec(line.trim())?.[1]?.toLowerCase() ?? "",
              );
        const status = statuses.at(-1);
        if (statuses.some((s) => s !== "working..." && s !== "finished")) return cloudUnconfirmed;
        if (status === "working..." && (a.once || a.duration || a.progress_file))
          return a.as_value
            ? JSON.stringify({ status, verified: false })
            : "Cloud operation still working. Verify state before retrying.";
        if (status !== "finished") return cloudUnconfirmed;
        if (restore)
          return a.as_value
            ? JSON.stringify({ status, restore_requested: true, verified: false })
            : "Cloud restore requested. Verify configuration and connectivity after the reboot.";
        if (action === "download") local!.raw("and size>0 and type!=directory and type!=disk");
        const verified =
          action === "download"
            ? await waitForFile(() => count(local!))
            : (await count(remote)) === (remove ? "0" : "1");
        if (!verified) return cloudUnconfirmed;
        if (a.as_value) return JSON.stringify({ status, verified });
        return "Backup entry change verified. File integrity and restore readiness require separate verification.";
      } catch (error) {
        if (error instanceof Error && error.message.includes(cloudUnavailable))
          return `Error: ${cloudUnavailable} license.`;
        return "Error: Cloud operation unconfirmed. Verify secret references and device state before retrying.";
      }
    },
  }),
  defineTool({
    name: "transfer_routeros_database",

    title: "Transfer a local Dude or User Manager database",
    annotations: DANGEROUS,
    description:
      "Export or import a Dude .db, restore User Manager from .umb (replaces existing records), or migrate a trusted local legacy directory. Use a root file for import or export. Migration defaults to overwrite=no. With overwrite=true the router deletes current data before migration. Use the detected legacy directory, disable User Manager and payments and review the new confirmation token. Omit confirm_target to check the file. Verify another backup and plan downtime before any import. Use save_user_manager_database for a User Manager backup.",
    inputSchema: {
      action: z.enum([
        "/dude/export-db",
        "/dude/import-db",
        "/user-manager/database/load",
        "/user-manager/database/migrate-legacy-db",
      ]),
      path: managerDirectory.describe(
        "Trusted local .db or .umb root file, or the legacy User Manager directory.",
      ),
      overwrite: z
        .boolean()
        .optional()
        .describe(
          "Legacy migration only. Deletes current data first, even if migration then fails. Requires a separate verified backup and a fresh preview.",
        ),
      confirm_target: z.string().optional(),
      backup_verified: z.boolean().optional(),
    },
    async handler(a, ctx) {
      const action = z
        .enum([
          "/dude/export-db",
          "/dude/import-db",
          "/user-manager/database/load",
          "/user-manager/database/migrate-legacy-db",
        ])
        .parse(a.action);
      const exporting = action === "/dude/export-db";
      const migrate = action.endsWith("/migrate-legacy-db");
      if (!migrate && a.overwrite !== undefined)
        return "Error: Only legacy User Manager migration accepts overwrite.";
      if (
        !migrate &&
        (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,80}\.(?:db|umb)$/.test(a.path) ||
          !a.path.endsWith(action.endsWith("/load") ? ".umb" : ".db"))
      )
        return "Error: Check the database file type.";
      if (migrate && /\.(?:db|umb)$/i.test(a.path))
        return "Error: Supply the legacy database directory.";
      const target = `${action} ${a.path}`;
      if (a.overwrite) {
        if (a.confirm_target !== undefined && !a.backup_verified)
          return "Error: Verify a separate .umb backup before replacing current data.";
        const current = await inactiveManagerPath(ctx);
        const source = a.path.replace(/^\//, "");
        if (!current || current.replace(/^\//, "") === source)
          return "Error: Verify a distinct legacy directory and disable User Manager and payments.";
        const args = await inspectArguments(action, ctx, true);
        if (!args?.has("overwrite") || !args.has("database-path"))
          return "Error: Cannot verify migration overwrite support.";
        const detected = (
          await executeMikrotikCommand(
            ":put [/user-manager database get found-legacy-db-path]",
            ctx,
          )
        ).trim();
        if (detected.replace(/^\//, "") !== source)
          return "Error: Select the router's detected found-legacy-db-path to overwrite.";
        const find = new Cmd("/file find where")
          .set("name", source)
          .raw("and type=directory")
          .build();
        const id = (await executeMikrotikCommand(`:put [:tostr [${find}]]`, ctx)).trim();
        if (!validId("/file", id)) return "Error: Verify the detected legacy directory.";
        const cmd = new Cmd("/user-manager database migrate-legacy-db")
          .set("database-path", a.path)
          .bool("overwrite", true);
        const command = guardManagerDatabase(
          current,
          cmd.build(),
          ` and ([/user-manager database get found-legacy-db-path]=${quoted(detected)}) and ([:tostr [${find}]]=${quoted(id)})`,
        );
        const token = fingerprintOf("transfer_routeros_database", ctx.device, [action, command]);
        if (a.confirm_target === undefined)
          return JSON.stringify({
            action,
            source: a.path,
            current,
            overwrite: true,
            warning:
              "Deletes current data before migration. Verify an independent .umb backup and set backup_verified=true.",
            confirm_target: token,
          });
        if (a.confirm_target !== token)
          return "Error: Database, source or confirmation changed. Preview the overwrite again.";
        try {
          const reply = (await executeMikrotikCommand(command, ctx, { maxMs: 60000 })).trim();
          if (reply === "changed") return "Error: Database state changed. Migration skipped.";
          if (!looksLikeError(reply) && (await inactiveManagerPath(ctx)) === current)
            return "Migration request accepted. Verify migrated records, RADIUS and payment settings before enabling.";
        } catch {
          // RouterOS can delete the previous data before failing to migrate.
        }
        return "Error: Migration unconfirmed. Current data may have been deleted. Check records and backup before retrying.";
      }
      if (
        a.confirm_target !== undefined &&
        (a.confirm_target !== target || (!exporting && !a.backup_verified))
      )
        return "Error: Verify the backup and confirm the exact transfer.";
      const count = new Cmd("/file print count-only where").set("name", a.path.replace(/^\//, ""));
      if (migrate) count.raw("and type=directory");
      if ((await executeMikrotikCommand(count.build(), ctx)).trim() !== (exporting ? "0" : "1"))
        return "Error: Path absent or occupied.";
      if (!a.confirm_target)
        return `Preview only. Confirm ${target} after verifying database and backup state.`;
      const field = action.startsWith("/dude") ? "backup-file" : migrate ? "database-path" : "name";
      const cmd = new Cmd(`/${action.slice(1).replaceAll("/", " ")}`).set(field, a.path);
      if (migrate) cmd.bool("overwrite", false);
      const result = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 60000 });
      if (looksLikeError(result)) return "Error: Database transfer rejected.";
      if (exporting && (await executeMikrotikCommand(count.build(), ctx)).trim() !== "1")
        return "Error: Export unconfirmed. Verify files before retrying.";
      return "Request accepted. Verify database integrity and service status before retrying.";
    },
  }),
  defineTool({
    name: "transfer_local_vpn_profile",

    title: "Import or export a local WireGuard or OpenVPN profile",
    annotations: DANGEROUS,
    description:
      "Transfer a trusted VPN profile on the router. For WireGuard, import a local file or inline config_string. Import can create enabled interfaces and change routing. Verify peer count and addresses. OpenVPN checks the new client ID or verifies the generated profile before renaming it. Use as_value for a JSON receipt. Short progress windows can leave the outcome unknown. Check the router before retrying. Exports may contain private keys. Restrict access to local storage, protect backups, collect the file securely and remove it when finished. Never returns profile text, QR images or key material. Use an unused export path. WireGuard exports verify the selected private key on the router.",
    inputSchema: vpnFileInput,
    async handler(input, ctx) {
      const { request: r, confirm_target } = z.object(vpnFileInput).parse(input);
      if (r.action === "wg-import") {
        try {
          return await wireGuardImport(r, confirm_target, ctx);
        } catch {
          return "Error: WireGuard import unconfirmed. Verify the file, interfaces and peers before retrying.";
        }
      }
      if (r.action === "ovpn-import" && r.skip_cert_import && r.key_passphrase !== undefined)
        return "Error: Omit key_passphrase when skipping certificate import.";
      const who = "id" in r ? r.id : "server" in r ? r.server : undefined;
      const ovpn = r.action === "ovpn-import" || r.action === "ovpn-export" ? r : undefined;
      const sensitive = r.action === "peer-export" && r.show_sensitive;
      if (ovpn?.append !== undefined && !ovpn.progress_file)
        return "Error: append requires progress_file.";
      if (
        confirm_target !==
        [
          r.action,
          who,
          r.file,
          ovpn?.progress_file,
          ovpn?.append && "append",
          sensitive && "show-sensitive",
        ]
          .filter(Boolean)
          .join(" ")
      )
        return "Error: Confirm the exact VPN transfer.";
      if (sensitive) {
        const fields = await inspectArguments(
          "/interface/wireguard/peers/show-client-config",
          ctx,
          true,
        ).catch(() => undefined);
        if (!fields?.has("show-sensitive") || !fields.has("as-value") || !fields.has("file"))
          return "Error: Cannot confirm show-sensitive support. No profile exported.";
      }
      let cmd: Cmd;
      switch (r.action) {
        case "wg-export":
          cmd = new Cmd("/interface wireguard wg-export").set("number", r.id).set("file", r.file);
          break;
        case "peer-export":
          cmd = new Cmd("/interface wireguard peers show-client-config")
            .set("number", r.id)
            .set("file", r.file)
            .raw(sensitive ? "show-sensitive" : undefined);
          break;
        case "ovpn-import":
          cmd = new Cmd("/interface ovpn-client import-ovpn-configuration")
            .set("file-name", r.file)
            .set("ovpn-user", r.username)
            .set("ovpn-password", r.password)
            .bool("skip-cert-import", r.skip_cert_import)
            .opt("key-passphrase", r.key_passphrase);
          break;
        case "ovpn-export":
          cmd = new Cmd("/interface ovpn-server server export-client-configuration")
            .set("server", r.server)
            .set("server-address", r.address)
            .set("ca-certificate", r.ca)
            .set("client-certificate", r.certificate)
            .set("client-cert-key", r.client_key);
          break;
      }
      if (ovpn) {
        const path =
          ovpn.action === "ovpn-import"
            ? "/interface/ovpn-client/import-ovpn-configuration"
            : "/interface/ovpn-server/server/export-client-configuration";
        const invalid = await applyFileProgress(
          cmd,
          ovpn.progress_file ? { ...ovpn, as_value: undefined } : ovpn,
          path,
          ctx,
        );
        if (invalid) return invalid;
      }
      const count = async (cmd: Cmd) => (await executeMikrotikCommand(cmd.build(), ctx)).trim();
      const check = (name: string) =>
        count(new Cmd("/file print count-only where").set("name", name));
      const importing = r.action.endsWith("-import");
      if ((await check(r.file)) !== (importing ? "1" : "0"))
        return "Error: Check local file existence or destination conflict.";
      let keySource: Cmd | undefined;
      if ("id" in r) {
        const menu =
          r.action === "wg-export" ? "/interface wireguard" : "/interface wireguard peers";
        if ((await count(new Cmd(`${menu} print count-only where`).set(".id", r.id))) !== "1")
          return "Error: Verify the selected interface or peer.";
        keySource = new Cmd(`${menu} get`).raw(r.id).raw("private-key");
        const length = new Cmd(":put [:len [").raw(keySource.build()).raw("]]");
        if ((await count(length)) !== "44")
          return "Error: Selected interface or peer has no accessible private key.";
      }
      if (r.action === "ovpn-export") {
        if (
          (await count(
            new Cmd("/interface ovpn-server server print count-only where").set("name", r.server),
          )) !== "1"
        )
          return "Error: Verify OpenVPN server.";
        for (const f of [r.ca, r.certificate, r.client_key])
          if ((await count(openVpnPemCheck(f, f === r.client_key)).catch(() => "")) !== "1")
            return "Error: Check local PEM certificates and the client key before exporting.";
      }
      const uncertain =
        r.action === "ovpn-export"
          ? "Error: OpenVPN export unconfirmed. Protect and inspect client*.ovpn files and the destination before retrying."
          : "Error: VPN transfer outcome unknown. Check router state before retrying.";
      try {
        const before = importing ? await listItemIds("/interface ovpn-client", ctx) : [];
        const write = ovpn
          ? openVpnCommand(cmd, ovpn)
          : new Cmd(":if ([:len [/file find where")
              .set("name", r.file)
              .raw(']] != 0) do={ :error "destination exists" };')
              .raw(r.as_value || sensitive ? cmd.receiptShape() : cmd.build())
              .build();
        const result = (await executeMikrotikCommand(write, ctx, { maxMs: 30000 })).trim();
        if (result === "occupied")
          return "Error: RouterOS automatic OpenVPN name already in use. No transfer started.";
        if (/finish in background/i.test(result)) return uncertain;
        if (looksLikeError(result))
          return "Error: VPN transfer rejected. Check local files and router support.";
        let progress = result;
        if (ovpn?.progress_file) {
          const receipt = /^(guard|saved:\d+)\r?\nstamp:(\d+)$/.exec(result);
          if (!receipt) return uncertain;
          if (receipt[1] === "guard")
            return "Error: Check the progress file directory and mode. No transfer started.";
          progress = await readFileProgress(ovpn.progress_file, receipt[1]!, ctx);
          // A log entry cannot authorize renaming a profile outside the checked auto-name window.
          const stamp = Number(receipt[2]);
          const created = Number(/'(?:client|ovpn-import)(\d+)/.exec(progress)?.[1]);
          if (
            !progress ||
            (progress !== "progress: configuration error" &&
              (!Number.isSafeInteger(stamp) ||
                !Number.isSafeInteger(created) ||
                created < stamp ||
                created > stamp + 30))
          )
            return uncertain;
        }
        const last =
          ovpn?.as_value && !ovpn.progress_file
            ? z.string().parse(JSON.parse(result)?.progress)
            : (/^progress:\s+(.+)$/i.exec(
                progress
                  .split(/[\r\n]+/)
                  .at(-1)
                  ?.trim() ?? "",
              )?.[1] ?? "");
        if (r.action === "ovpn-export") {
          const generated =
            /^ovpn client configuration '(client\d{1,20}\.ovpn)' file exported$/.exec(last)?.[1];
          if (!generated) return uncertain;
          const pending = `Error: OpenVPN export not verified. Protect and inspect ${generated} and the destination before retrying.`;
          if (
            !(await waitForFile(() => check(generated))) ||
            !(await saveOpenVpnProfile(generated, r, ctx).catch(() => false))
          )
            return pending;
          return r.as_value
            ? JSON.stringify({ file: r.file, verified: true })
            : "OpenVPN export file verified. Keep the profile private.";
        }
        if (r.action === "ovpn-import") {
          // RouterOS reports both rejection and completion as progress, even on exit code zero.
          if (/^(?:configuration error|invalid protocol value)\b/i.test(last))
            return "Error: OpenVPN import rejected. Check profile settings and local certificates.";
          const done =
            /^config '([A-Za-z0-9._-]{1,63})' (was imported successfully|import completed with warnings(?:, please see system log)?)$/i.exec(
              last,
            );
          const id =
            done &&
            (await count(
              new Cmd(":put [/interface ovpn-client find where").set("name", done[1]!).raw("]"),
            ));
          if (!done || !id || !vpnId.safeParse(id).success || before.includes(id))
            return "Error: OpenVPN import not verified. Check clients and the router log before retrying.";
          const warnings = /warnings/i.test(done[2]!);
          if (r.as_value) return JSON.stringify({ id, warnings });
          return warnings
            ? "OpenVPN client present. Import completed with warnings. Review the router log and routes before enabling."
            : "OpenVPN client present. Verify settings and routes before enabling.";
        }
        if (!(await waitForFile(() => check(r.file))))
          return "Error: Export not yet verified. Check files before retrying.";
        if (keySource) {
          const peers = await wireGuardFilePeers(r.file, ctx, keySource);
          // Peer export returns conf and sometimes qr. Only their count leaves RouterOS.
          const validReceipt =
            r.action === "peer-export" ? /^array:[12]$/.test(result) : result === "array:0";
          if (
            peers === undefined ||
            (r.action === "peer-export" && peers !== 1) ||
            ((r.as_value || sensitive) && !validReceipt)
          )
            return "Error: WireGuard export unconfirmed. Protect and inspect the file before retrying.";
          if (r.as_value) return JSON.stringify({ file: r.file, peers });
          return `WireGuard file verified against the selected key, ${peers} peer section(s). Keep the profile private.`;
        }
        return "Export file present. Keep the profile private.";
      } catch {
        return uncertain;
      }
    },
  }),
  defineTool({
    name: "save_back_to_home_profile",

    title: "Save one private Back To Home client profile on the router",
    annotations: DANGEROUS,
    description:
      "Save the WireGuard text of a reviewed Back To Home user to a new local .conf. Requires supported cloud VPN firmware. The file may contain private keys and a file access token. Protect router storage and remove the file after secure collection. No profile or QR content returned.",
    inputSchema: {
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      user: z.string().regex(/^[A-Za-z0-9_.-]{1,63}$/),
      file: z.string().regex(/^[A-Za-z0-9_-]{1,60}\.conf$/),
      confirm_target: z
        .string()
        .describe("Repeat user ID, username and filename separated by spaces."),
      sensitive_file_approved: z.literal(true),
    },
    async handler(a, ctx) {
      if (!a.sensitive_file_approved || a.confirm_target !== [a.id, a.user, a.file].join(" "))
        return "Error: Confirm the user and private destination.";
      const user = new Cmd("/ip cloud back-to-home-user print count-only where")
        .set(".id", a.id)
        .raw("and")
        .set("name", a.user);
      const file = new Cmd("/file print count-only where").set("name", a.file);
      if (
        (await executeMikrotikCommand(user.build(), ctx)).trim() !== "1" ||
        (await executeMikrotikCommand(file.build(), ctx)).trim() !== "0"
      )
        return "Error: Verify account and unused filename.";
      const read = new Cmd("/ip cloud back-to-home-user show-client-config")
        .raw(a.id)
        .raw("as-value");
      const save = new Cmd("/file add")
        .set("name", a.file)
        .set("type", "file")
        .raw("contents=$profile");
      const cmd = new Cmd(
        `:local cfg [${read.build()}]; :local profile ($cfg->"conf"); :if (([:typeof $profile]="str") && ([:len $profile]>0)) do={ ${save.build()} }`,
      );
      try {
        const raw = await executeMikrotikCommand(cmd.build(), ctx);
        if (
          !looksLikeError(raw) &&
          (await executeMikrotikCommand(file.build(), ctx)).trim() === "1"
        )
          return "Local profile file present. Protect it as a credential.";
      } catch {
        /* Suppress untrusted profile output. */
      }
      return "Error: Profile creation unconfirmed. Verify local storage and command support.";
    },
  }),
];
