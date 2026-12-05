import type { FileEntryWithStats, SFTPWrapper } from "ssh2";
import { z } from "zod";
import type { ToolContext } from "./context";
import { executeMikrotikCommand } from "./connector";
import { Cmd } from "./routeros";

export class ProxyFileError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
const rows = z.array(z.record(z.string(), z.unknown()));
type ProxyQuery =
  | { kind: "accounts"; name?: string; includeId?: boolean }
  | { kind: "containerMounts"; name: string }
  | { kind: "mounts" }
  | { kind: "managedContainer"; name: string }
  | { kind: "accessMode" };

function metadataCommand(query: ProxyQuery): Cmd {
  switch (query.kind) {
    case "accounts": {
      const cmd = new Cmd(
        query.includeId
          ? "/user-manager user print as-value proplist=name,disabled,.id"
          : "/user-manager user print as-value proplist=name,disabled",
      );
      return query.name === undefined ? cmd : cmd.raw("where").set("name", query.name);
    }
    case "containerMounts":
      return new Cmd("/container print as-value proplist=name,mountlists where").set(
        "name",
        query.name,
      );
    case "mounts":
      return new Cmd("/container mounts print as-value proplist=list,src,dst,mode");
    case "managedContainer":
      return new Cmd(
        "/container print as-value proplist=name,envlists,tag,image-id,entrypoint,cmd,root-dir where",
      ).set("name", query.name);
    case "accessMode":
      return new Cmd("/container envs print as-value proplist=list,value where").set(
        "key",
        "WA_ACCESS_MODE",
      );
  }
}

export async function readProxyRows(query: ProxyQuery, ctx: ToolContext) {
  try {
    const raw = await executeMikrotikCommand(metadataCommand(query).jsonResult(true), {
      ...ctx,
      risk: "READ",
    });
    return rows.parse(JSON.parse(raw.trim()));
  } catch {
    throw new ProxyFileError(502, "The router did not return verifiable proxy metadata.");
  }
}
export async function verifyProxyMount(
  containerName: string,
  ctx: ToolContext,
  mountPoint: string,
  mode: "ro" | "rw",
  source: string,
) {
  const [containers, mounts] = await Promise.all([
    readProxyRows({ kind: "containerMounts", name: containerName }, ctx),
    readProxyRows({ kind: "mounts" }, ctx),
  ]);
  if (containers.length !== 1 || containers[0].name !== containerName)
    throw new ProxyFileError(409, "The configured proxy container was not found uniquely.");
  const refs = containers[0].mountlists;
  const lists = typeof refs === "string" ? refs.split(",") : Array.isArray(refs) ? refs : [];
  const relevant = mounts.filter(
    (m) =>
      lists.includes(m.list) &&
      typeof m.dst === "string" &&
      (m.dst === mountPoint ||
        m.dst.startsWith(`${mountPoint}/`) ||
        mountPoint.startsWith(`${m.dst}/`) ||
        m.dst === "/"),
  );
  const mount = relevant[0];
  if (
    relevant.length !== 1 ||
    mount.dst !== mountPoint ||
    mount.mode !== mode ||
    typeof mount.src !== "string" ||
    `/${mount.src.replace(/^\//, "")}` !== source
  )
    throw new ProxyFileError(
      409,
      `The proxy container must mount its configured directory at ${mountPoint} in ${mode} mode.`,
    );
}

const directoryEntries = (sftp: SFTPWrapper, path: string) =>
  new Promise<FileEntryWithStats[]>((resolve, reject) => {
    sftp.readdir(path, (err, items) => (err ? reject(err) : resolve(items)));
  });

export async function verifiedDirectoryEntries(sftp: SFTPWrapper, dir: string) {
  // Check each path component in its parent's listing so an unexpected symlink
  // cannot redirect policy writes into an unrelated directory.
  let parent = "/";
  for (const component of dir.slice(1).split("/")) {
    const entries = await directoryEntries(sftp, parent);
    const matches = entries.filter((item) => item.filename === component);
    if (matches.length !== 1 || !matches[0].attrs.isDirectory())
      throw new ProxyFileError(
        409,
        "The configured proxy directory is missing or is not a real directory.",
      );
    parent = parent === "/" ? `/${component}` : `${parent}/${component}`;
  }
  return directoryEntries(sftp, dir);
}

/** Bound the actual stream as well as the directory entry: atomic snapshot replacement can race a listing. */
export async function readUsageFile(
  sftp: SFTPWrapper,
  dir: string,
  entries: FileEntryWithStats[],
  maxBytes: number,
  name: "usage-v1.json" | "accounts.json" | "sessions-v1.json" = "usage-v1.json",
) {
  const matches = entries.filter((entry) => entry.filename === name);
  if (matches.length !== 1 || !matches[0].attrs.isFile() || matches[0].attrs.size > maxBytes)
    throw new ProxyFileError(409, "A valid accounting snapshot is not available.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of sftp.createReadStream(`${dir}/${name}`, { end: maxBytes })) {
    size += chunk.length;
    if (size > maxBytes) throw new ProxyFileError(502, "Accounting snapshot is too large.");
    chunks.push(Buffer.from(chunk));
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}
