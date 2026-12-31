import { z } from "zod";
import { exactByteCount } from "../core/routeros-parse";
import { isRouterOS7172 } from "../core/routeros-v6";
import { peekCapabilities } from "../core/capability-cache";
import type { ToolContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { Cmd, commandUnsupported, looksLikeError, parseItemId } from "../core/routeros";
import { redactContainerText } from "../utils/container-redaction";

// RouterOS stores named-list mount paths with a leading slash and no trailing slash.
export function mountPath(path: string) {
  return `/${path.split("/").filter(Boolean).join("/")}`;
}

const textValue = z.string().trim().min(1);
export const mountDirectory = textValue
  .regex(/^[^\\\p{Cc}]+$/u)
  .refine(
    (path) =>
      mountPath(path) !== "/" && !path.split("/").some((part) => part === "." || part === ".."),
    "Use a dedicated directory without dot segments or root access.",
  );
export const mountList = textValue.regex(/^[^\p{Cc}]+$/u);
export const restartPolicy = z.enum(["no", "on-failure", "always"]);
export const mountMode = z.enum(["ro", "rw", "ro,noexec", "rw,noexec"]);

/** RouterOS silently truncates 1.5M to 1M. Its unqualified K/M/G are binary. */
export function containerBytes(value: string | number, swap = false) {
  if (value === "unlimited") return "0";
  const raw = String(value);
  if (!/^\d+(?:\.\d+)?(?:[KMGT](?:iB)?|B)?$/i.test(raw)) return;
  const bytes = exactByteCount(raw.replace(/([KMGT])$/i, "$1iB"));
  if (
    !bytes ||
    !Number.isSafeInteger(Number(bytes)) ||
    (!swap && bytes !== "0" && Number(bytes) < 1048576)
  )
    return;
  return bytes;
}

export function containerLimit(value: string | number | undefined, swap = false) {
  if (value === undefined) return;
  const bytes = containerBytes(value, swap);
  if (!bytes)
    throw new Error(
      "Use unlimited, zero or an exact byte size such as 32MiB. Nonzero memory limits must be at least 1MiB.",
    );
  return /^\d+[KMGT]$/.test(String(value)) || value === "unlimited" ? String(value) : bytes;
}

// Raw detail and terse include unquoted multi-word commands and healthcheck output.
export function containerColumns(ctx: ToolContext) {
  const version = peekCapabilities(ctx.device)?.version;
  if (version?.major === 7 && version.minor < 25) {
    const base = "name,tag,interface,arch,root-dir,hostname,dns,logging,start-on-boot,comment";
    if (isRouterOS7172(version)) return `${base},status,envlist,mounts`;
    return version.minor >= 21 ? `${base},mountlists,envlists` : `${base},mounts`;
  }
  return "name,tag,interface,arch,os,root-dir,layer-dir,file,image-id,remote-image,mountlists,envlists,hostname,domain-name,dns,default-dns,logging,start-on-boot,stop-on-unhealthy,check-certificate,privileged,stop-time,stop-signal,restart-policy,restart-interval,restart-max-count,restart-count,cpu-list,cpu-usage,memory-high,memory-max,memory-current,swap-max,swap-current,shm-size,container-size,data-size,healthcheck-interval,healthcheck-timeout,healthcheck-retries,healthcheck-start-period,healthcheck-start-interval,comment";
}

export async function containerRunning(id: string, ctx: ToolContext) {
  const probe = new Cmd("{ :local c [/container get")
    .raw(id)
    .raw(
      ']; :if ((($c->"status")="running") || (($c->"running")=true) || (($c->".running")=true) || (($c->"healthy")=true) || (($c->"unhealthy")=true)) do={:put 1} else={:put 0} }',
    );
  return (await containerRead(probe.build(), ctx)).trim() === "1";
}

/** RouterOS can infer always from a positive restart interval on unrelated comment and unset operations. */
export function preserveRestart(id: string, write: Cmd, legacy: Cmd) {
  const row = new Cmd("/container get").set("number", id);
  const set = write.raw('restart-policy=($row->"restart-policy")').build();
  return `:local row [${row.build()}]; :if ([:typeof ($row->"restart-policy")]="nothing") do={ ${legacy.build()} } else={ ${set} }`;
}

/** Restore image defaults on a stopped row without returning private command values. */
export async function unsetContainerOverrides(id: string, keys: string[], ctx: ToolContext) {
  const find = new Cmd("/container find where").set(".id", id).raw("and stopped=yes");
  const target = find.build();
  const set = new Cmd("/container set").set("numbers", id);
  for (const key of keys) {
    find.raw("and");
    // On CHR 7.25.3 and 7.26rc4, !dns brings back the old servers on the next unrelated set.
    if (key === "dns") {
      set.set(key, "");
      find.set(key, "");
    } else {
      set.switch(key, false);
      find.switch(key, false);
    }
  }
  const legacy =
    keys.length === 1 && keys[0] !== "dns"
      ? new Cmd("/container unset").set("numbers", id).set("value-name", keys[0]!)
      : new Cmd(set.build());
  const write = preserveRestart(id, set, legacy);
  const after = new Cmd("/container get").set("number", id).build();
  const verified = `([:len [${find.build()}]]=1) && (([${after}]->"restart-policy")=($row->"restart-policy"))`;
  const cmd = new Cmd(
    `:if ([:len [${target}]]=1) do={ ${write}; :if (${verified}) do={ :put "accepted" } }`,
  );
  const raw = await executeMikrotikCommand(cmd.build(), ctx).catch(() => "");
  return raw.trim() === "accepted"
    ? "Unset accepted. Stopped container, cleared overrides and restart policy verified. Review image defaults before starting."
    : "Error: Container unset unconfirmed. Verify the stopped row, overrides and restart policy before retrying.";
}

export const CONTAINER_UNAVAILABLE =
  "Container command unavailable. Inspect the target's version, package, device-mode and supported fields before planning changes; no automatic install/reboot.";
type Scope = "/interface veth" | "/container" | "/container envs" | "/container mounts";

/** Errors omit raw replies, which may echo env values or command arguments. */
export async function containerRead(command: string, ctx: ToolContext): Promise<string> {
  try {
    const result = await executeMikrotikCommand(command, ctx);
    if (commandUnsupported(result)) throw new Error(CONTAINER_UNAVAILABLE);
    if (looksLikeError(result))
      throw new Error(
        "Container read failed; check target syntax and permissions. State is unknown.",
      );
    return result;
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === CONTAINER_UNAVAILABLE ||
        error.message.startsWith("Container read failed;"))
    )
      throw error;
    throw new Error(
      "Container read failed; check device connectivity. State is unknown; no write was authorized by this read.",
    );
  }
}

/** Bounded selection: return count and only the single exact .id, never all matches. */
export async function resolveContainerItem(
  scope: Scope,
  selector: Record<string, string | undefined>,
  ctx: ToolContext,
  policy?: (value: z.infer<typeof restartPolicy>) => void,
): Promise<string> {
  const where = new Cmd("");
  const entries = Object.entries(selector).filter(([, value]) => value !== undefined);
  if (!entries.length)
    throw new Error("Provide one exact selector or stable .id; no mutation performed.");
  for (const [key, value] of entries) where.set(key, value!);
  const readPolicy = policy
    ? '; :local row [/container get [:pick $ids 0]]; :put [:tostr ($row->"restart-policy")]'
    : "";
  const reply = await containerRead(
    `:local ids [${scope} find where ${where.build().trim()}]; :put [:len $ids]; :if ([:len $ids]=1) do={:put [:pick $ids 0]${readPolicy}}`,
    ctx,
  );
  const lines = reply
    .trim()
    .split(/\r?\n/)
    .map((line) => line.trim());
  if (lines[0] === "0" && lines.length === 1)
    throw new Error("Container item not found; no mutation performed.");
  if (policy && lines[0] === "1" && lines.length === 3) {
    const value = restartPolicy.safeParse(lines.pop());
    if (!value.success) throw new Error("Cannot verify current restart policy.");
    policy(value.data);
  }
  if (lines[0] === "1" && lines.length === 2) {
    const id = parseItemId(lines[1]);
    if (id?.startsWith("*")) return id;
  }
  throw new Error(
    "Ambiguous or unreadable container selection; use a fresh stable .id. No mutation performed.",
  );
}

/** A missing running flag is NOT proof of stopped, especially during extraction. */
export async function requireStopped(
  id: string,
  ctx: ToolContext,
  allowFailedExtraction = false,
): Promise<void> {
  const otherwise = allowFailedExtraction
    ? new Cmd("/container print detail proplist=name where").set(".id", id).build()
    : ':put "not-confirmed-stopped"';
  const reply = await containerRead(
    `:local c [/container get ${id}]; :if ((($c->"status")="stopped") || (($c->"stopped")=true) || (($c->".stopped")=true)) do={:put "confirmed-stopped"} else={${otherwise}}`,
    ctx,
  );
  // Match only the leading CLI header and row flag, ahead of any user data.
  if (
    allowFailedExtraction &&
    /^Flags: F - DOWNLOAD\/EXTRACT FAILED\s*\n\s*\d+\s+F(?:\s|$)/.test(reply.trim())
  )
    return;
  if (reply.trim() !== "confirmed-stopped")
    throw new Error(
      "Container is not confirmed fully stopped. Inspect status/flags and wait before this operation; no mutation performed.",
    );
}

/** Only a stable row ID may leave the write path. Replies and transport errors can embed secrets. */
export async function containerWrite(
  command: string,
  ctx: ToolContext,
): Promise<string | undefined> {
  let result: string;
  try {
    result = await executeMikrotikCommand(command, ctx);
  } catch {
    throw new Error(
      "Container write outcome UNKNOWN after transport failure. Inspect the exact target before retrying; it may have applied. Command details omitted to protect credentials.",
    );
  }
  if (commandUnsupported(result)) throw new Error(CONTAINER_UNAVAILABLE);
  if (looksLikeError(result))
    throw new Error(
      "Container write rejected by RouterOS. Inspect supported fields and permissions before retrying. Raw reply omitted to protect credentials.",
    );
  const id = parseItemId(result);
  return id?.startsWith("*") ? id : undefined;
}

/** A read-back failure after a write must not invite an automatic replay. */
export async function containerReadBack(command: string, ctx: ToolContext): Promise<string> {
  try {
    return redactContainerText(await containerRead(command, ctx));
  } catch {
    return "Read-back unavailable; outcome UNVERIFIED. Inspect before retrying the write.";
  }
}

export const archive = z
  .string()
  .max(240)
  .regex(
    /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:[tT][aA][rR](?:\.[gG][zZ]|\.[xX][zZ]|\.[zZ][sS][tT])?|[tT][gG][zZ])$/,
  );
export const remoteImage = z
  .string()
  .max(512)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*(?:@sha256:[a-fA-F0-9]{64})?$/);
const copySafe =
  'privileged=no and !mount and !mountlists and !devices and !env and !envlists and !labels and !tmpfs and layer-dir="" and !user and !cmd and !entrypoint and !shell and !healthcheck-cmd and !workdir and !hosts and !dns';

async function containerCount(cmd: Cmd, expected: string, ctx: ToolContext) {
  return (await containerRead(cmd.build(), ctx)).trim() === expected;
}
async function archivePresent(file: string, ctx: ToolContext) {
  return containerCount(
    new Cmd("/file print count-only where").set("name", file).raw("and type!=directory and size>0"),
    "1",
    ctx,
  );
}

export async function copyContainer(
  a: {
    copy_from?: string;
    name: string;
    interface: string;
    root_dir: string;
    file?: string;
    remote_image?: string;
    comment?: string;
  },
  ctx: ToolContext,
) {
  if (
    Object.keys(a).some(
      (key) =>
        !["copy_from", "name", "interface", "root_dir", "file", "remote_image", "comment"].includes(
          key,
        ),
    )
  )
    return "Error: Supply only a new name, disabled VETH, unused root_dir, reviewed image source and optional comment with copy_from.";
  if (
    a.root_dir.length > 240 ||
    a.root_dir.split("/").length > 12 ||
    !/^[\w.-]+$/.test(a.interface) ||
    !/^[\w.-]+$/.test(a.name) ||
    !/^[\w-][\w.-]*(?:\/[\w-][\w.-]*)*$/.test(a.root_dir)
  )
    return "Error: Use simple names, one VETH and a relative dedicated storage path.";
  if (a.file ? !archive.safeParse(a.file).success : !remoteImage.safeParse(a.remote_image).success)
    return "Error: Supply a valid archive path or registry image.";
  const source = new Cmd("/container print count-only where")
    .set(".id", a.copy_from!)
    .raw(`and stopped=yes and ${copySafe}`);
  if (a.remote_image) source.raw('and file=""');
  if (!(await containerCount(source, "1", ctx)))
    return "Error: Expected a stopped, unprivileged source without custom resources, command overrides or a conflicting local file.";
  if (a.file && !(await archivePresent(a.file, ctx)))
    return "Error: Cannot verify a nonempty image archive.";
  const veth = new Cmd("/interface veth print count-only where")
    .set("name", a.interface)
    .raw("and disabled=yes");
  const path = new Cmd("/file print count-only where").set("name", a.root_dir);
  const used = new Cmd("/container print count-only where").set("interface", a.interface);
  let prefix = "";
  for (const segment of a.root_dir.split("/")) {
    prefix += `/${segment}`;
    used.raw("or").set("root-dir", prefix);
  }
  if (
    !(await containerCount(veth, "1", ctx)) ||
    !(await containerCount(path, "0", ctx)) ||
    !(await containerCount(used, "0", ctx))
  )
    return "Error: Require an unused disabled VETH and a new root outside other container roots.";
  const cmd = new Cmd("/container add")
    .set("copy-from", a.copy_from!)
    .set("name", a.name)
    .set("interface", a.interface)
    .set("root-dir", a.root_dir)
    .opt("file", a.file)
    .set("remote-image", a.remote_image ?? "")
    .bool("privileged", false)
    .bool("check-certificate", true)
    .bool("start-on-boot", false)
    .set("restart-policy", "no")
    .set("comment", a.comment ?? "");
  await containerWrite(cmd.build(), ctx);
  const check = new Cmd("/container print count-only where")
    .set("name", a.name)
    .raw("and")
    .set("interface", a.interface)
    .raw("and")
    .set("root-dir", prefix)
    .raw("and")
    .set("file", a.file ?? "")
    .raw("and")
    .set("remote-image", a.remote_image ?? "")
    .raw(`and start-on-boot=no and restart-policy=no and check-certificate=yes and ${copySafe}`);
  if ((await containerReadBack(check.build(), ctx)).trim() !== "1")
    return "Error: Copy settings unconfirmed. Inspect the new name and storage before retrying.";
  const stopped = await containerReadBack(check.raw("and stopped=yes").build(), ctx);
  return stopped.trim() === "1"
    ? "Copied configuration verified. Container is stopped. Verify the extracted image before starting."
    : "Copy settings verified. Extraction is pending or failed. Check get_container before starting. Do not repeat add.";
}

export async function changeContainerSource(
  id: string,
  a: { file?: string; remote_image?: string },
  ctx: ToolContext,
) {
  if (a.file && !(await archivePresent(a.file, ctx)))
    return "Error: Cannot verify a nonempty image archive.";
  const guard = "and stopped=yes and privileged=no and start-on-boot=no and restart-policy=no";
  const match = () => new Cmd("/container print count-only where").set(".id", id).raw(guard);
  if (!(await containerCount(match(), "1", ctx)))
    return "Error: Require a stopped unprivileged container with start-on-boot=no and restart-policy=no.";
  const cmd = new Cmd("/container set").set("numbers", id);
  const check = match();
  if (a.file) {
    cmd.set("file", a.file).set("remote-image", "");
    check.raw("and").set("file", a.file).raw('and remote-image=""');
  } else {
    // RouterOS can retain a previous file. Neither file="" nor unset file clears it on 7.26rc4.
    cmd
      .set("remote-image", a.remote_image!)
      .bool("check-certificate", true)
      .bool("ignore-remote-image-change", true);
    check
      .raw("and")
      .set("remote-image", a.remote_image!)
      .raw("and check-certificate=yes and ignore-remote-image-change=yes");
  }
  await containerWrite(cmd.set("restart-policy", "no").build(), ctx);
  if ((await containerReadBack(check.build(), ctx)).trim() !== "1")
    return "Error: Image source unconfirmed. Inspect the same ID before retrying.";
  const local =
    a.remote_image &&
    (await containerReadBack(match().raw('and file=""').build(), ctx)).trim() !== "1";
  return `Source setting verified. No repull or start requested. The installed image may differ.${
    local
      ? " A local archive may still be configured. Specify the intended source explicitly when upgrading."
      : ""
  }`;
}
