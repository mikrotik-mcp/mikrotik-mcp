/**
 * Container tools: exact, bounded target resolution; no implicit package/network
 * changes. Current CLI fields and explicit legacy aliases, never write-and-retry.
 */
import { peerHost, tlsProbe, tlsReport } from "./_container-tls";
import { dependencyProbe, dependencyReport } from "./_container-dependency";
import { diagnosticPath, fileProbe, fileReport } from "./_container-file";
import { memoryProbe, memoryReport } from "./_container-memory";
import { routerOSVersion, isRouterOS7172 } from "../core/routeros-v6";
import { containerFields7172 } from "../core/routeros-menus";
import { terse, tersePrint } from "./_terse";
import { wholeSecondTimer, wholeMillisecondTimer, interfaceName } from "../core/schema";
import { z } from "zod";
import { addSelectors } from "./_create-rule";
import { Cmd, quoted } from "../core/routeros";
import {
  DANGEROUS,
  READ,
  WRITE,
  WRITE_IDEMPOTENT,
  DESTRUCTIVE,
  defineTool,
  withRequires,
} from "../core/registry";
import type { ToolModule } from "../core/registry";
import { CONTAINER_GUIDE_TOPICS, getRouterosContainerGuide } from "../core/container-guidance";
import { redactContainerText } from "../utils/container-redaction";
import {
  archive,
  remoteImage,
  copyContainer,
  changeContainerSource,
  containerRead,
  containerColumns,
  mountDirectory,
  mountList,
  mountPath,
  mountMode,
  restartPolicy,
  containerBytes,
  containerLimit,
  containerRunning,
  containerReadBack,
  containerWrite,
  requireStopped,
  resolveContainerItem,
} from "./_container-safety";
import type { ToolContext } from "../core/context";

const textValue = z.string().trim().min(1);
const IDENTITY = {
  id: z
    .string()
    .regex(/^\*[\da-fA-F]+$/)
    .optional()
    .describe("Stable .id from fresh discovery; never a row number"),
  name: textValue.optional().describe("Exact unique container name"),
  tag: textValue
    .optional()
    .describe("Exact unique image tag, not a regex; prefer id when images are shared"),
};
type Identity = { id?: string; name?: string; tag?: string };
async function target(
  a: Identity,
  ctx: ToolContext,
  policy?: (value: z.infer<typeof restartPolicy>) => void,
): Promise<string> {
  if ([a.id, a.name, a.tag].filter((v) => v !== undefined).length !== 1)
    throw new Error("Provide exactly one of id, name or tag.");
  return resolveContainerItem(
    "/container",
    a.id ? { ".id": a.id } : a.name ? { name: a.name } : { tag: a.tag },
    ctx,
    policy,
  );
}

async function requireFreeContainerName(name: string, ctx: ToolContext) {
  const count = await containerRead(
    new Cmd("/container print count-only where").set("name", name).build(),
    ctx,
  );
  if (count.trim() !== "0")
    throw new Error(
      "Container name already exists or uniqueness could not be verified; no mutation performed.",
    );
}
const dnsAddress = z.union([z.ipv4(), z.ipv6()]);
// Both 7.25.3 and 7.26rc4 can silently misparse the manual's host=ip and size@dir shorthand.
const compositeList = z
  .string()
  .regex(/^[^\p{Cc}]*$/u)
  .refine((value) => value === "" || value.trim() !== "", "Use an empty string to clear a list.");
const hostEntries = compositeList
  .overwrite((value) =>
    value
      .split(",")
      .map((entry) => entry.trim().replace(/^([\w.-]+)=/, "$1:"))
      .join(","),
  )
  .refine(
    (value) =>
      !value ||
      value.split(",").every((entry) => {
        const colon = entry.indexOf(":");
        return (
          colon > 0 &&
          /^[\w.-]+$/.test(entry.slice(0, colon)) &&
          dnsAddress.safeParse(entry.slice(colon + 1)).success
        );
      }),
    "Use a comma-separated list of host=IPv4 or host=IPv6 entries.",
  );
const temporaryMounts = compositeList
  .overwrite((value) =>
    value
      .split(",")
      .map((entry) => {
        const match = /^([^:@]+)@(\/[^:]*)$/.exec(entry.trim());
        if (!match) return entry.trim();
        const [, size, path] = match;
        const mode = path === "/tmp" || path === "/var/tmp" ? "01777" : "0755";
        return `${path}:${size}:${mode}`;
      })
      .join(","),
  )
  .refine(
    (value) =>
      !value ||
      value.split(",").every((entry) => {
        const [path, size, mode, extra] = entry.split(":");
        if (
          extra !== undefined ||
          !path?.startsWith("/") ||
          path.includes(";") ||
          !mountDirectory.safeParse(path).success ||
          !/^0[0-7]{3,4}$/.test(mode ?? "")
        )
          return false;
        if (size === "unlimited" || size === "0") return true;
        const match = /^([1-9]\d{0,18})(?:\.0+)?(?:([KMGTPE])(?:iB?)?)?$/.exec(size ?? "");
        return (
          !!match &&
          BigInt(match[1]!) * 1024n ** BigInt("KMGTPE".indexOf(match[2] ?? "-") + 1) <=
            9223372036854775807n
        );
      }),
    "Use 64M@/tmp or /tmp:64M:01777 with a whole size and leading-zero octal mode.",
  );

const scheduleTimer = wholeSecondTimer("0s");
function byteLimit(small = false) {
  return z
    .string()
    .trim()
    .refine((v) => containerBytes(v, small) !== undefined, {
      abort: true,
      message:
        "Use unlimited, zero or a whole byte count. Nonzero memory limits require at least 1 MiB.",
    })
    .overwrite((v) => containerLimit(v, small)!);
}
const runtimeSettings = {
  privileged: z
    .literal(false)
    .optional()
    .describe("Explicitly disable privileged mode. This tool cannot grant host privileges."),
  domain_name: textValue.optional(),
  hosts: hostEntries
    .optional()
    .describe(
      "Comma-separated host=ip or host:ip entries. Supports IPv4 and IPv6. Empty clears the list.",
    ),
  tmpfs: temporaryMounts
    .optional()
    .describe(
      "Comma-separated size@/dir or /dir:size:mode. Use whole sizes such as 64M and octal modes such as 0700. Shorthand uses 01777 for /tmp and /var/tmp, 0755 elsewhere. Zero or unlimited removes the size limit. Empty clears the list.",
    ),
  ignore_remote_image_change: z.boolean().optional(),
  healthcheck_cmd: textValue
    .optional()
    .describe("Override the image healthcheck command. Use only a trusted command."),
  shell: textValue.optional().describe("Container shell override used when running commands"),

  labels: textValue.optional().describe("RouterOS key=value container labels, without secrets"),
  restart_policy: restartPolicy.optional(),
  restart_interval: scheduleTimer.optional(),
  restart_max_count: z.number().int().min(0).max(4294967295).optional(),
  healthcheck_interval: wholeMillisecondTimer(1000).optional(),
  healthcheck_retries: z.int().min(1).max(4294967295).optional(),
  healthcheck_timeout: wholeMillisecondTimer(1000).optional(),
  healthcheck_start_interval: wholeMillisecondTimer(1000).optional(),
  healthcheck_start_period: wholeMillisecondTimer(0).optional(),
  stop_on_unhealthy: z.boolean().optional(),
  shm_size: byteLimit(true).optional(),
  swap_max: byteLimit(true).optional(),
  check_certificate: z.boolean().optional(),
  stop_time: scheduleTimer.optional(),
};
// RouterOS spells signal 6 SIGABTR in its completion list.
const containerSignal = z.enum([
  "1-SIGHUP",
  "2-SIGINT",
  "3-SIGQUIT",
  "4-SIGILL",
  "5-SIGTRAP",
  "6-SIGABTR",
  "7-SIGBUS",
  "8-SIGFPE",
  "9-SIGKILL",
  "10-SIGUSR1",
  "11-SIGSEGV",
  "12-SIGUSR2",
  "13-SIGPIPE",
  "14-SIGALRM",
  "15-SIGTERM",
  "16-SIGSTKFLT",
  "17-SIGCHLD",
  "18-SIGCONT",
  "19-SIGSTOP",
  "20-SIGTSTP",
  "21-SIGTTIN",
  "22-SIGTTOU",
  "23-SIGURG",
  "24-SIGXCPU",
  "25-SIGXFSZ",
  "26-SIGVTALRM",
  "27-SIGPROF",
  "28-SIGWINCH",
  "29-SIGIO",
  "30-SIGPWR",
  "31-SIGSYS",
]);

const defaultDnsHelp =
  "Read-only router defaults. Use dns to override or an empty string to inherit.";
const healthStatusHelp =
  "Read-only probe result. Inspect healthcheck-status with read_routeros_table.";
const storagePathHelp =
  "Select root_dir and layer_dir when creating the container. Updating these paths does not relocate an extracted image.";
const derivedFields = {
  default_dns: z.never({ error: defaultDnsHelp }).optional().describe(defaultDnsHelp),
  healthcheck_status: z.never({ error: healthStatusHelp }).optional().describe(healthStatusHelp),
};
const memoryLimit = byteLimit();
const SETTINGS = {
  interface: textValue
    .optional()
    .describe(
      "VETH interface(s). To release a VETH, assign a nonempty replacement to the stopped container.",
    ),
  layer_dir: textValue.optional().describe("Layer directory for this container only"),
  root_dir: textValue
    .optional()
    .describe("Dedicated root path on appropriate storage, not internal flash"),
  env: z.string().optional().describe("Sensitive inline environment; verify support on the target"),
  envlists: z.string().optional().describe("Current CLI named environment lists"),
  envlist: z.string().optional().describe("Legacy singular envlist; exclusive with envlists"),
  mount: z
    .string()
    .optional()
    .describe("Inline mount expression supported by the target; not Docker syntax"),
  mountlists: z.string().optional().describe("Current CLI named mount lists"),
  mounts: z.string().optional().describe("Legacy mounts reference; exclusive with mountlists"),
  cmd: z.string().optional().describe("Command override; may contain secrets"),
  entrypoint: z.string().optional().describe("Entrypoint override; may contain secrets"),
  workdir: z.string().optional(),
  hostname: z.string().optional(),
  dns: z
    .string()
    .refine(
      (value) =>
        value === "" ||
        (!/[\r\n]/.test(value) &&
          value.split(",").every((ip) => dnsAddress.safeParse(ip.trim()).success)),
      "Expected a comma-separated list of IPv4 or IPv6 addresses, or an empty string.",
    )
    .optional()
    .describe(
      "Comma-separated DNS addresses. Set an empty string to inherit default-dns from /ip dns.",
    ),
  user: z.string().optional(),
  stop_signal: containerSignal.optional(),
  devices: z
    .string()
    .optional()
    .describe("Device passthrough; extra privilege requires explicit review"),
  cpu_list: z.string().optional(),
  memory_high: memoryLimit
    .optional()
    .describe(
      "Per-container soft memory threshold in bytes, e.g. 134217728. Requires a stopped container.",
    ),
  memory_max: memoryLimit
    .optional()
    .describe(
      "Per-container hard memory limit in bytes (minimum 1 MiB or zero for unlimited). Requires a stopped container. Exceeding it can terminate processes.",
    ),
  logging: z.boolean().optional(),
  start_on_boot: z.boolean().optional(),
  comment: z.string().optional(),
};
export const containerResetSchema = z.strictObject({
  ...SETTINGS,
  ...runtimeSettings,
  layer_dir: z.union([z.literal(""), SETTINGS.layer_dir]),
  name: textValue,
  file: archive.optional(),
  remote_image: remoteImage.optional(),
});
const fields = {
  interface: "interface",
  layer_dir: "layer-dir",
  root_dir: "root-dir",
  env: "env",
  envlists: "envlists",
  envlist: "envlist",
  mount: "mount",
  mountlists: "mountlists",
  mounts: "mounts",
  cmd: "cmd",
  entrypoint: "entrypoint",
  workdir: "workdir",
  hostname: "hostname",
  dns: "dns",
  user: "user",
  stop_signal: "stop-signal",
  devices: "devices",
  cpu_list: "cpu-list",
  memory_high: "memory-high",
  memory_max: "memory-max",
  comment: "comment",
} as const;
function validateSettings(a: Record<string, unknown>): void {
  for (const [current, legacy] of [
    ["envlists", "envlist"],
    ["mountlists", "mounts"],
  ]) {
    if (a[current] !== undefined && a[legacy] !== undefined)
      throw new Error(`Choose either ${current} or ${legacy}, not both.`);
  }
}
// Settings shared by add and set on 7.17.2. Creation also takes a source and root path.
const containerSettings7172 = new Set([
  "cmd",
  "comment",
  "dns",
  "domain_name",
  "entrypoint",
  "envlist",
  "hostname",
  "interface",
  "logging",
  "mounts",
  "start_on_boot",
  "stop_signal",
  "user",
  "workdir",
]);
function unsupportedSetting7172(keys: string[]) {
  const key = keys.find((k) => !containerSettings7172.has(k));
  if (!key) return;
  const alternative =
    key === "envlists" ? " Use envlist." : key === "mountlists" ? " Use mounts." : "";
  return `Error: RouterOS 7.17.2 does not support ${key}.${alternative}`;
}
function settings(cmd: Cmd, a: Record<string, unknown>): string {
  for (const [input, property] of Object.entries(fields))
    if (a[input] !== undefined) cmd.set(property, a[input] as string);
  for (const key of Object.keys(runtimeSettings)) {
    const value = a[key],
      property = key.replaceAll("_", "-");
    if (typeof value === "boolean") cmd.bool(property, value);
    else if (typeof value === "number" || typeof value === "string") cmd.set(property, value);
  }
  return cmd
    .bool("logging", a.logging as boolean | undefined)
    .bool("start-on-boot", a.start_on_boot as boolean | undefined)
    .build();
}
async function verifyContainerSettings(
  a: {
    name?: string;
    new_name?: string;
    interface?: string;
    root_dir?: string;
    privileged?: boolean;
    dns?: string;
    hosts?: string;
    tmpfs?: string;
    memory_high?: string;
    memory_max?: string;
    shm_size?: string;
    swap_max?: string;
    restart_policy?: string;
    restart_interval?: string;
    restart_max_count?: number;
    stop_time?: string;
    healthcheck_interval?: string;
    healthcheck_start_interval?: string;
    healthcheck_start_period?: string;
    healthcheck_timeout?: string;
    healthcheck_retries?: number;
  },
  ctx: ToolContext,
  id?: string,
) {
  const keys = [
    "dns",
    "hosts",
    "tmpfs",
    "memory_high",
    "memory_max",
    "shm_size",
    "swap_max",
    "restart_policy",
    "restart_interval",
    "restart_max_count",
    "stop_time",
    "healthcheck_interval",
    "healthcheck_start_interval",
    "healthcheck_start_period",
    "healthcheck_timeout",
    "healthcheck_retries",
  ] as const;
  if (
    !(id && (a.root_dir || a.interface)) &&
    a.new_name === undefined &&
    a.privileged !== false &&
    keys.every((key) => a[key] === undefined)
  )
    return true;
  const verify = new Cmd("/container print count-only where").set(
    id ? ".id" : "name",
    id ?? a.name!,
  );
  if (id && a.root_dir && a.interface) {
    // The old package keeps the supplied root. Current versions prepend a slash.
    const root = mountPath(a.root_dir);
    verify
      .raw("and")
      .set("interface", a.interface)
      .raw("and (")
      .set("root-dir", a.root_dir)
      .raw("or")
      .set("root-dir", root)
      .raw(")");
  }
  if (id && a.interface && !a.root_dir) verify.raw("and").set("interface", a.interface);
  if (a.new_name !== undefined) verify.raw("and").set("name", a.new_name);
  if (a.privileged === false) verify.raw("and privileged=no");
  for (const key of keys) {
    const value = a[key];
    if (value !== undefined) verify.raw("and").set(key.replaceAll("_", "-"), value);
  }
  return (await containerReadBack(verify.build(), ctx)).trim() === "1";
}

const detailCommand = (value: string, ctx: ToolContext, selector: ".id" | "name" = ".id"): string =>
  new Cmd("/container print detail")
    .set("proplist", containerColumns(ctx))
    .raw("where")
    .set(selector, value)
    .build();
const vethAddress = z.union([z.cidrv4(), z.cidrv6()]);

const diagnostics = {
  uptime: "uptime",
  architecture: "uname -m",
  utc: "date -u",
  listeners: "netstat -lnt",
  storage: "df -h /",
  memory: memoryProbe,
} as const;
const diagnosticInput = {
  ...IDENTITY,
  diagnostic: z.enum([
    "uptime",
    "architecture",
    "utc",
    "storage",
    "listeners",
    "memory",
    "tls_peer",
    "dns",
    "https",
    "file_metadata",
  ]),
  path: diagnosticPath.optional(),
  host: peerHost
    .optional()
    .describe(
      "One approved hostname for tls_peer, dns (resolve only) or https (verified HEAD / on port 443, no redirects). dns and https require sh, timeout and Python 3. Limit 5 seconds.",
    ),
  confirm: z.boolean(),
};

const deviceTools: ToolModule = [
  defineTool({
    name: "update_container_mount",
    title: "Edit a shared container mount",
    annotations: DANGEROUS,
    description:
      "Edit a mount by stable ID. A change to list, src or dst affects shared consumers and may populate a new source from an image. Review all consumers and any need for restarts. No container is restarted.",
    inputSchema: {
      id: IDENTITY.id.unwrap(),
      list: mountList.optional().describe("Destination mount list on current RouterOS"),
      src: mountDirectory.optional().describe("Dedicated source directory on the router"),
      dst: mountDirectory.optional().describe("Destination directory in the container"),
      confirm_shared_mount: z
        .boolean()
        .optional()
        .describe(
          "Confirm review of the affected mount lists, consumers and data paths before changing list, src or dst.",
        ),
      mode: mountMode.optional(),
      disabled: z.boolean().optional(),
      comment: z.string().max(512).optional(),
      unset: z.array(z.literal("comment")).max(1).optional(),
      confirm_target: z.string().describe("Repeat the selected mount ID."),
    },
    async handler(a, ctx) {
      if (a.id !== a.confirm_target) return "Error: Confirm the exact mount.";
      if (a.comment !== undefined && a.unset?.length)
        return "Error: Cannot set and clear the comment.";
      const changesPath = a.list || a.src || a.dst;
      if (changesPath && !a.confirm_shared_mount)
        return "Error: Review shared consumers and set confirm_shared_mount=true.";
      if (
        !changesPath &&
        !a.mode &&
        a.disabled === undefined &&
        a.comment === undefined &&
        !a.unset?.length
      )
        return "Error: No changes requested.";
      const id = await resolveContainerItem("/container mounts", { ".id": a.id }, ctx);
      const cmd = new Cmd("/container mounts set")
        .set("numbers", id)
        .opt("mode", a.mode)
        .opt("comment", a.comment)
        .unset(a.unset);
      const check = new Cmd("/container mounts print count-only where").set(".id", id);
      for (const key of ["list", "src", "dst"] as const) {
        const value = a[key];
        if (value === undefined) continue;
        cmd.set(key, value);
        check.raw("and").set(key, key === "list" ? value : mountPath(value));
      }
      if (a.disabled !== undefined) {
        cmd.bool("disabled", a.disabled);
        check.raw("and").bool("disabled", a.disabled);
      }
      if (a.mode) check.raw("and").set("mode", a.mode);
      if (a.comment !== undefined || a.unset?.length)
        check.raw("and").set("comment", a.comment ?? "");
      await containerWrite(cmd.build(), ctx);
      if ((await containerReadBack(check.build(), ctx)).trim() !== "1")
        return "Error: Mount update unconfirmed. Verify consumers before retrying.";
      return "Mount update verified. No restart requested.";
    },
  }),

  defineTool({
    name: "maintain_container",
    title: "Run, signal, update or archive an existing container",
    annotations: DANGEROUS,
    description:
      "Operate on a trusted container by fresh ID. Run starts a stopped container with existing image settings detached. Kill signals a running container (default 15-SIGTERM). Other signals can suspend it, terminate it immediately or cause a core dump. Update uses the configured source. Save writes a new root .tar archive without root changes by default. Explicit commit includes root files, settings and potentially sensitive environment values. Keep archives private. Verify storage, image trust and recovery. No command, entrypoint, TTY or user overrides.",
    inputSchema: {
      id: IDENTITY.id.unwrap(),
      action: z.enum(["run", "kill", "update", "save"]),
      signal: containerSignal
        .optional()
        .describe("For kill only. Append this exact signal to confirm_target when supplied."),
      archive: z
        .string()
        .regex(/^[A-Za-z0-9_-]{1,60}\.tar$/)
        .optional(),
      image_name: textValue
        .max(255)
        .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/)
        .optional()
        .describe("Image name for save, optionally including a tag."),
      commit: z
        .boolean()
        .optional()
        .describe(
          "For save, include the root filesystem and settings. May expose secrets in the archive.",
        ),
      confirm_target: z
        .string()
        .describe(
          "Repeat action and ID, append any explicit kill signal. For save append the archive, optional image name and the word commit if true. Separate with spaces.",
        ),
    },
    async handler(a, ctx) {
      const action = z.enum(["run", "kill", "update", "save"]).parse(a.action);
      if (action !== "kill" && a.signal !== undefined) return "Error: Only kill accepts signal.";
      if (action !== "save" && (a.image_name !== undefined || a.commit !== undefined))
        return "Error: Only save accepts image_name and commit.";
      if ((action === "save") !== (a.archive !== undefined))
        return "Error: Supply an archive only for save.";
      if (
        a.confirm_target !==
        [action, a.id, a.signal, a.archive, a.image_name, a.commit && "commit"]
          .filter(Boolean)
          .join(" ")
      )
        return "Error: Confirm the exact container operation.";
      const id = await target({ id: a.id }, ctx);
      const cmd = new Cmd(`/container ${action}`).set("number", id);
      if (action === "kill") {
        if (!(await containerRunning(id, ctx))) return "Error: Require one running container.";
        cmd.set("signal", a.signal ?? "15-SIGTERM");
      } else {
        await requireStopped(id, ctx);
        if (action === "run") cmd.raw("detach");
        if (action === "save") {
          const exists = new Cmd("/file print count-only where").set("name", a.archive);
          if ((await containerRead(exists.build(), ctx)).trim() !== "0")
            return "Error: Cannot verify an unused archive name.";
          cmd.set("file", a.archive).opt("name", a.image_name).switch("commit", a.commit);
        }
      }
      await containerWrite(cmd.build(), ctx);
      return "Request accepted. Check the container or archive before retrying.";
    },
  }),

  defineTool({
    name: "exec_container_command",
    title: "Run a fixed diagnostic inside a container",
    annotations: DANGEROUS,
    description:
      "Run one fixed diagnostic inside one confirmed running container by exact ID, name or tag. Use trusted images only. The memory diagnostic requires sh and awk. It reads cgroup usage, limit, anonymous and file bytes plus up to 32 procfs PID/RSS pairs, excluding command lines, environment and raw file contents. Missing counters are unavailable. tls_peer checks one approved HTTPS host in 5 seconds using sh, timeout, awk and OpenSSL with hostname and chain verification. Returns public subject, issuer and validity only. dns and https check one approved dependency without returning addresses, headers or bodies. file_metadata uses sh, timeout and Python 3 to return UID, GID, octal mode, size and whole-file SHA-256 within 5 seconds. Other choices use no-sh for uptime, architecture, UTC, TCP listeners or disk space. No caller-supplied shell commands.",
    inputSchema: diagnosticInput,
    async handler(input, ctx) {
      const a = z.object(diagnosticInput).strict().parse(input);
      if (!a.confirm) return "Error: Confirm the container and diagnostic.";
      const { diagnostic } = a;
      if ((diagnostic === "file_metadata") !== (a.path !== undefined))
        return "Error: Supply one approved path only for file_metadata.";
      const dependency = diagnostic === "dns" || diagnostic === "https";
      if ((dependency || diagnostic === "tls_peer") !== (a.host !== undefined))
        return "Error: Specify one approved host only for tls_peer, dns or https.";
      const id = await target(a, ctx);
      if (!(await containerRunning(id, ctx))) return "Error: Select one running container.";
      const probe =
        diagnostic === "file_metadata"
          ? fileProbe(a.path!)
          : dependency
            ? dependencyProbe(diagnostic, a.host!)
            : diagnostic === "tls_peer"
              ? tlsProbe(a.host!)
              : diagnostics[diagnostic];
      const cmd = new Cmd("/container shell")
        .raw(id)
        .raw(diagnostic === "memory" || a.host || a.path ? undefined : "no-sh")
        .set("cmd", probe)
        .set("timeout", 5);
      const result = await containerRead(cmd.build(), ctx);
      if (diagnostic === "file_metadata") return fileReport(result);
      if (dependency) return dependencyReport(diagnostic, result);
      if (diagnostic === "tls_peer") return tlsReport(result);
      if (!result.trim() || result.length > 4096)
        return "Error: Empty or excessive diagnostic output.";
      return diagnostic === "memory" ? memoryReport(result) : redactContainerText(result);
    },
  }),
  defineTool({
    name: "list_veth_interfaces",
    title: "List Container VETH Interfaces",
    annotations: READ,
    description:
      "List virtual Ethernet interfaces for containers (/interface veth), including container-side IP addresses and the IPv4 gateway. Supply an exact name and detail=true for MACs, IPv6 gateway and running state.",
    inputSchema: {
      show_ids: z.boolean().optional().describe("Show stable IDs for cleanup_migration_resource"),
      name: textValue.optional().describe("Exact VETH interface name"),
      detail: z.boolean().default(false),
    },
    async handler(a, ctx) {
      const cmd = new Cmd("/interface veth print");
      if (a.detail) cmd.raw("detail");
      else cmd.set("proplist", "name,address,gateway");
      if (a.show_ids) cmd.raw("show-ids");
      if (a.name) cmd.raw("where").set("name", a.name);
      const result = await containerRead(cmd.build(), ctx);
      return result.trim() ? `VETH INTERFACES:\n\n${result}` : "No matching VETH interfaces.";
    },
  }),
  defineTool({
    name: "create_veth_interface",
    title: "Create a Container VETH Interface",
    annotations: WRITE,
    description:
      "Create a standalone virtual Ethernet interface (/interface veth add) with optional static container-side IP addresses and optional default gateways. Use add_bridge_port to attach it to an existing bridge.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      dhcp: z.boolean().optional(),
      mac_address: z.mac().optional(),
      container_mac_address: z.mac().optional(),

      name: interfaceName("VETH interface name (no whitespace, e.g. 'veth1')"),
      address: z
        .union([vethAddress, z.array(vethAddress).min(1)])
        .optional()
        .describe("Container IP with prefix, or a list of IPv4/IPv6 addresses with prefixes"),
      gateway: z.ipv4().optional().describe("IPv4 gateway inside the container"),
      gateway6: z.ipv6().optional().describe("IPv6 gateway inside the container"),
      comment: z.string().optional(),
      disabled: z.boolean().optional(),
    },
    async handler(a, ctx) {
      if (!a.address && (a.gateway || a.gateway6))
        throw new Error("Provide an address before a gateway.");
      const count = await containerRead(
        new Cmd("/interface print count-only where").set("name", a.name).build(),
        ctx,
      );
      if (count.trim() !== "0")
        throw new Error("Interface name already exists or uniqueness could not be verified.");
      if (a.copy_from) {
        const source = await containerRead(
          new Cmd("/interface veth print count-only where").set(".id", a.copy_from).build(),
          ctx,
        );
        if (source.trim() !== "1") throw new Error("Source VETH missing. Refresh the table.");
      }
      const cmd = new Cmd("/interface veth add")
        .opt("copy-from", a.copy_from)
        .set("name", a.name)
        .bool("dhcp", a.dhcp)
        .opt("mac-address", a.mac_address)
        .opt("container-mac-address", a.container_mac_address)
        .opt("address", Array.isArray(a.address) ? a.address.join(",") : a.address)
        .opt("gateway", a.gateway)
        .opt("gateway6", a.gateway6)
        .opt("comment", a.comment)
        .bool("disabled", a.disabled);
      await containerWrite(cmd.build(), ctx);
      const details = await containerReadBack(
        new Cmd("/interface veth print detail where").set("name", a.name).build(),
        ctx,
      );
      return details.trim()
        ? `VETH creation accepted.\n\n${details}`
        : "VETH add accepted; read-back UNVERIFIED.";
    },
  }),
  defineTool({
    name: "remove_veth_interface",
    title: "Remove Container VETH Interface",
    annotations: DESTRUCTIVE,
    description:
      "Remove one VETH interface by exact name after its container has been removed. Verifies that no container uses the interface and checks its absence after removal.",
    inputSchema: { name: textValue.describe("Exact VETH interface name") },
    async handler(a, ctx) {
      const id = await resolveContainerItem("/interface veth", { name: a.name }, ctx);
      const consumers = await containerRead(
        new Cmd("/container print count-only where").set("interface", a.name).build(),
        ctx,
      );
      if (consumers.trim() !== "0") throw new Error("Cannot verify that the VETH is unused.");
      await containerWrite(new Cmd("/interface veth remove").set("numbers", id).build(), ctx);
      const count = await containerReadBack(
        new Cmd("/interface veth print count-only where").set("name", a.name).build(),
        ctx,
      );
      return count.trim() === "0" ? "VETH removal verified." : "VETH removal unverified.";
    },
  }),
  defineTool({
    name: "list_containers",
    title: "List Containers",
    annotations: READ,
    description:
      "Discover container .ids, exact names/tags and lifecycle status/flags. Use memory_only for live memory counters without executing inside images. Pull/start/stop are asynchronous; running is not application health. Sensitive env/command/config fields are masked. Use get_routeros_container_guide before changes.",
    inputSchema: {
      memory_only: z
        .boolean()
        .optional()
        .describe(
          "Return ID, name and memory-current in bytes if available. Cannot combine with detail or terse.",
        ),
      terse,
      exact_name: z.string().min(1).optional().describe("Exact container name. Omit name_filter."),
      name_filter: z
        .string()
        .optional()
        .describe("RouterOS name regex, escaped as a command value"),
      tag_filter: z.string().optional(),
      flag_filter: z
        .enum([
          "running",
          "stopped",
          "starting",
          "stopping",
          "healthy",
          "unhealthy",
          "starting-with-healthcheck",
          "downloading/extracting",
          "download/extract failed",
          "deleting",
          "dynamic",
        ])
        .optional()
        .describe(
          "Exact flag. On 7.17.2 use running, stopped or a status_filter. On newer RouterOS healthy and unhealthy replace running while a healthcheck is active. dynamic requires 7.26.",
        ),
      status_filter: z
        .string()
        .optional()
        .describe("Legacy status regex; newer releases may expose flags instead"),
      detail: z.boolean().default(false),
    },
    async handler(a, ctx) {
      const filters: string[] = [];
      if (a.exact_name !== undefined) {
        if (a.name_filter !== undefined) return "Error: Choose exact_name or name_filter.";
        filters.push(`name=${quoted(a.exact_name)}`);
      }
      if (a.name_filter !== undefined) filters.push(`name~${quoted(a.name_filter)}`);
      if (a.tag_filter !== undefined) filters.push(`tag~${quoted(a.tag_filter)}`);
      if (a.status_filter !== undefined) filters.push(`status~${quoted(a.status_filter)}`);
      const version =
        a.flag_filter || a.detail || a.terse ? await routerOSVersion(ctx.device) : null;
      if (a.flag_filter) {
        if (isRouterOS7172(version)) {
          if (a.flag_filter !== "running" && a.flag_filter !== "stopped")
            return "Error: On RouterOS 7.17.2 use status_filter for other lifecycle states.";
          filters.push(`status=${a.flag_filter}`);
        } else if (a.flag_filter === "download/extract failed")
          filters.push(new Cmd("").switch(a.flag_filter, true).build().trim());
        else filters.push(`${a.flag_filter}=yes`);
      }
      const where = filters.length ? ` where ${filters.join(" and ")}` : "";
      if (a.memory_only) {
        if (a.terse || a.detail) return "Error: Choose memory_only, detail or terse.";
        const find = new Cmd("/container find").raw(where.trim() || undefined);
        const read = new Cmd(`:foreach id in=[${find.build()}] do={`)
          .raw(':local row [/container get $id]; :local usage [:tostr ($row->"memory-current")];')
          .raw(':if ([:len $usage]=0) do={ :set usage "<unavailable>" };')
          .raw(':put ($id." name=".($row->"name")." memory-current=".$usage) }');
        const rows = await containerRead(read.build(), ctx);
        return rows.trim() ? redactContainerText(rows) : "No matching containers.";
      }
      if (a.terse) return tersePrint("/container", where, ctx);
      const cmd = new Cmd("/container print")
        .raw(a.detail ? "detail" : undefined)
        .opt("proplist", a.detail ? containerColumns(ctx) : undefined)
        .raw(where.trim() || undefined);
      const result = await containerRead(cmd.build(), ctx);
      return result.trim()
        ? `CONTAINERS:\n\n${redactContainerText(result)}`
        : "No containers found.";
    },
  }),
  defineTool({
    name: "count_container_file_references",
    title: "Count Container Archive References",
    annotations: READ,
    description:
      "Count containers whose file property exactly matches a RouterOS archive path (/container print count-only where file=...). A zero count does not rule out script or scheduler references.",
    inputSchema: {
      file: textValue.describe("Exact RouterOS archive path including storage prefix"),
    },
    async handler(a, ctx) {
      // Keep file inside the predicate. A top-level print file= would write to disk.
      const cmd = new Cmd("/container print count-only where").raw(`(file=${quoted(a.file)})`);
      const count = (await containerRead(cmd.build(), ctx)).trim();
      if (!/^\d+$/.test(count)) throw new Error("Unknown container reference count.");
      return count;
    },
  }),
  defineTool({
    name: "get_container",
    title: "Get Container Detail",
    annotations: READ,
    description:
      "Read one exact, unique container by stable id, name or exact tag; rejects ambiguity. Sensitive env, command and image-config fields are masked. Missing state is unknown, not stopped.",
    inputSchema: {
      ...IDENTITY,
      runtime_fields: z
        .boolean()
        .default(false)
        .describe(
          "Read lifecycle and health flags, probe timings, image, mounts, resources and network properties. On 7.17.2 read status, envlist and mounts with supported runtime fields. memory-current is usage in bytes where available. For missing counters see exec_container_command with the memory diagnostic on trusted images. dns lists explicit servers. default-dns lists the router defaults.",
        ),
    },
    async handler(a, ctx) {
      const id = await target(a, ctx);
      const version = await routerOSVersion(ctx.device);
      if (a.runtime_fields) {
        const fields = [
          "name",
          "interface",
          "tag",
          "image-id",
          "envlists",
          "mountlists",
          "running",
          "healthy",
          "unhealthy",
          "starting-with-healthcheck",
          "starting",
          "stopping",
          "stopped",
          "start-on-boot",
          "logging",
          "dns",
          "default-dns",
          "healthcheck-interval",
          "healthcheck-retries",
          "healthcheck-timeout",
          "healthcheck-start-period",
          "healthcheck-start-interval",
          "stop-time",
          "file",
          "root-dir",
          "layer-dir",
          "restart-policy",
          "privileged",
          "check-certificate",
          "memory-high",
          "memory-max",
          "memory-current",
          "shm-size",
          "cpu-list",
          "stop-on-unhealthy",
          "domain-name",
          "hostname",
        ];
        const selected = isRouterOS7172(version)
          ? containerFields7172["/container"]!.split(",")
          : [...fields, "deleting"];
        const cmd = new Cmd(`:foreach k in={${selected.map(quoted).join(";")}} do={`).raw(
          `:do { :local v [:tostr [/container get ${id} $k]]; :if (($k="memory-current") && ([:len $v]=0)) do={ :set v "<unavailable>" }; :put ($k."=".$v) } on-error={ :put ($k."=<unavailable>") } }`,
        );
        return redactContainerText(await containerRead(cmd.build(), ctx));
      }
      return `CONTAINER ${id}:\n\n${redactContainerText(await containerRead(detailCommand(id, ctx), ctx))}`;
    },
  }),
  defineTool({
    name: "add_container",
    title: "Add Container",
    annotations: WRITE,
    description:
      "Copy with copy_from only from a stopped, unprivileged container without custom resources or command overrides. Supply a new name, disabled unused VETH, new relative root_dir, trusted archive or registry image and optional comment. Copies disable autostart and automatic restarts. Create one container after approved prerequisite, image/storage and network review. Requires exactly one image source, VETH and dedicated root_dir. Omit name to let RouterOS assign it. This is mandatory on 7.17.2. Follow up by the returned stable ID. No package installation, device-mode, NAT or firewall changes are implicit. Use supported image-save archives; no blanket single-layer restriction. Explicit legacy envlist/mounts aliases are available; inspect target syntax before writing. Returns a pending extraction request, not a healthy deployment; poll before starting.",
    inputSchema: {
      ...derivedFields,
      ...runtimeSettings,

      ...SETTINGS,
      copy_from: addSelectors.copy_from.describe(
        "Stable ID of a reviewed stopped container. Copies settings, not the current filesystem.",
      ),
      name: textValue
        .optional()
        .describe("Unique name. Omit on RouterOS 7.17.2. Required with copy_from."),
      interface: textValue.describe("Previously configured VETH"),
      root_dir: textValue.describe("Dedicated root path on verified storage"),
      remote_image: textValue
        .optional()
        .describe("Reviewed architecture-compatible image with pinned version/digest"),
      file: textValue
        .optional()
        .describe("Uploaded Docker/Podman saved image archive supported by the target"),
    },
    async handler(a, ctx) {
      if (Boolean(a.remote_image) === Boolean(a.file))
        throw new Error("Provide exactly one image source: remote_image OR file.");
      validateSettings(a);
      if (a.copy_from && !a.name) return "Error: Supply a unique name with copy_from.";
      if (isRouterOS7172(await routerOSVersion(ctx.device))) {
        if (a.name || a.copy_from)
          return "Error: RouterOS 7.17.2 assigns the container name. Omit name and copy_from.";
        const unsupported = unsupportedSetting7172(
          Object.keys(a).filter((key) => !["root_dir", "remote_image", "file"].includes(key)),
        );
        if (unsupported) return unsupported;
      }
      if (a.name) {
        await requireFreeContainerName(a.name, ctx);
        if (a.copy_from) return copyContainer({ ...a, name: a.name }, ctx);
      }
      const cmd = new Cmd("/container add")
        .opt("name", a.name)
        .opt("remote-image", a.remote_image)
        .opt("file", a.file);
      const write = settings(cmd, a);
      const receipt = await containerWrite(a.name ? write : `:put [${write}]`, ctx);
      const id = a.name ? undefined : receipt;
      if (!a.name && !id)
        return "Error: Container add returned no stable ID. Inspect the VETH and root path. Do not repeat add.";
      if (!(await verifyContainerSettings(a, ctx, id)))
        return `Error: Container settings unconfirmed${id ? ` for ${id}` : ""}. Inspect identity, runtime settings, restart policy and privileges. Do not repeat add.`;
      const readback = await containerReadBack(
        detailCommand(id ?? a.name!, ctx, id ? ".id" : "name"),
        ctx,
      );
      return `Container add accepted; extraction is asynchronous. Inspect the observed state before start; do not repeat add.\n\n${id ? `id=${id}\n` : ""}${readback}`;
    },
  }),
  defineTool({
    name: "update_container",
    title: "Update Container",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update exactly one container by id, name or tag. Supply file or remote_image alone with confirm_image_source=true to change source metadata on a stopped unprivileged container without autostart or automatic restart. File clears remote-image. Remote sets check-certificate=yes and ignore-remote-image-change=yes and can retain the archive path. Use upgrade_container_image with an explicit source for repull. Use new_name to rename a stopped container. On 7.17.2 use envlist and mounts. Renames, restart policy and guarded image changes are unavailable there. Review references in scripts before renaming. Runtime settings require positive fully-stopped evidence. To release a VETH, set interface to a replacement VETH and verify the update before removing the old one. RouterOS requires a nonempty interface. RouterOS accepts logging, comment and start_on_boot on a running container and may restart it when applying the change. Check lifecycle and application health afterwards. Named env/mount lists can affect other consumers.",
    inputSchema: {
      ...derivedFields,
      ...runtimeSettings,
      ...IDENTITY,
      file: archive
        .optional()
        .describe("Reviewed uploaded image archive. Clears the remote source."),
      remote_image: remoteImage
        .optional()
        .describe("Reviewed registry image. This updates the reference, not the installed root."),
      confirm_image_source: z
        .boolean()
        .optional()
        .describe("Confirm backup, compatible image and source change without repull."),
      new_name: textValue.optional().describe("Unused replacement name"),
      ...SETTINGS,
      layer_dir: z.never({ error: storagePathHelp }).optional().describe(storagePathHelp),
      root_dir: z.never({ error: storagePathHelp }).optional().describe(storagePathHelp),
    },
    async handler(a, ctx) {
      validateSettings(a);
      const changes = Object.keys({ ...SETTINGS, ...runtimeSettings }).filter(
        (key) => a[key] !== undefined,
      );
      if (a.new_name !== undefined) changes.push("new_name");
      const legacy = isRouterOS7172(await routerOSVersion(ctx.device));
      if (legacy) {
        const unsupported = unsupportedSetting7172(changes);
        if (unsupported) return unsupported;
        if (a.file || a.remote_image || a.confirm_image_source)
          return "Error: RouterOS 7.17.2 cannot verify the required image source safeguards.";
      }
      if (a.file || a.remote_image || a.confirm_image_source) {
        if (
          changes.length ||
          !a.confirm_image_source ||
          Boolean(a.file) === Boolean(a.remote_image)
        )
          return "Error: Supply exactly one file or remote_image with confirm_image_source=true separately from runtime settings.";
        const id = await target(a, ctx);
        await requireStopped(id, ctx);
        return changeContainerSource(id, a, ctx);
      }
      if (!changes.length) return "No updates specified.";
      // With a positive interval even editing a comment can silently set restart-policy=always.
      const current = { ...a };
      const id = await target(
        a,
        ctx,
        legacy
          ? undefined
          : (policy) => {
              current.restart_policy ??= policy;
            },
      );
      if (changes.some((key) => !["logging", "comment", "start_on_boot"].includes(key)))
        await requireStopped(id, ctx);
      if (a.new_name !== undefined) await requireFreeContainerName(a.new_name, ctx);
      const cmd = new Cmd("/container set").set("numbers", id).opt("name", a.new_name);
      await containerWrite(settings(cmd, current), ctx);
      if (!(await verifyContainerSettings(current, ctx, id)))
        return "Error: Container settings unverified. Inspect runtime settings, restart policy, name and privileges on the original ID before retrying.";
      return `Container update accepted. Observed read-back:\n\n${await containerReadBack(detailCommand(id, ctx), ctx)}`;
    },
  }),
  ...(["start", "stop", "restart", "remove"] as const).map((operation) =>
    defineTool({
      name: `${operation}_container`,
      title: `${operation[0].toUpperCase()}${operation.slice(1)} Container`,
      annotations: operation === "remove" ? DESTRUCTIVE : WRITE,
      description:
        operation === "remove"
          ? "Remove exactly one container after confirming it is stopped or its image extraction has failed. Back up application data first; do not assume root-dir survives removal. Does not separately delete volumes/layers. Verify absence; never blindly retry an ambiguous write."
          : `${operation} exactly one container by stable id, exact unique name or tag. Start requires positive stopped evidence. Asynchronous: inspect state with bounded polling; accepted does not mean healthy/completed.`,
      inputSchema: IDENTITY,
      async handler(a, ctx) {
        const id = await target(a, ctx);
        if (operation === "start" || operation === "remove")
          await requireStopped(id, ctx, operation === "remove");
        await containerWrite(
          new Cmd(`/container ${operation}`)
            .set(operation === "restart" ? "number" : "numbers", id)
            .build(),
          ctx,
        );
        if (operation === "remove") {
          const count = await containerReadBack(
            new Cmd("/container print count-only where").set(".id", id).build(),
            ctx,
          );
          return count.trim() === "0"
            ? `Container ${id} removal verified. Application-volume contents were not inspected.`
            : "Removal accepted but absence is UNVERIFIED/pending; inspect before retrying.";
        }
        return `Container ${operation} accepted; lifecycle may still be pending.\n\n${await containerReadBack(detailCommand(id, ctx), ctx)}`;
      },
    }),
  ),
  defineTool({
    name: "get_container_config",
    title: "Get Container Global Config",
    annotations: READ,
    description:
      "Read registry, extraction storage and memory settings. Registry credentials are masked. Settings are router-wide and may affect every container.",
    async handler(_a, ctx) {
      return `CONTAINER CONFIG:\n\n${redactContainerText(await containerRead("/container config print", ctx))}`;
    },
  }),
  defineTool({
    name: "set_container_config",
    title: "Set Container Global Config",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Update router-wide registry/extraction/storage/memory settings and read back. Use verified storage and HTTPS registry; may affect other workloads. memory_high is a soft threshold. Use memory_high or ram_high. The tool selects ram-high on RouterOS 7.17.2 and memory-high on current releases.",
    inputSchema: {
      memory_max: z.string().trim().min(1).optional(),
      swap_max: z.string().trim().min(1).optional(),

      registry_url: z.string().optional(),
      tmpdir: z.string().optional(),
      layer_dir: z.string().optional(),
      memory_high: z.string().optional(),
      ram_high: z
        .string()
        .optional()
        .describe("Alias of memory_high. RouterOS 7.17.2 uses ram-high and zero for unlimited."),
      username: z.string().optional(),
      password: z.string().optional(),
    },
    async handler(a, ctx) {
      if (a.memory_high !== undefined && a.ram_high !== undefined)
        throw new Error("Choose memory_high or its ram_high alias, not both.");
      const legacy = isRouterOS7172(await routerOSVersion(ctx.device));
      if (legacy && (a.memory_max !== undefined || a.swap_max !== undefined))
        return "Error: RouterOS 7.17.2 only supports ram-high for container memory.";
      const high = legacy ? "ram-high" : "memory-high";
      const limits = {
        "memory-max": a.memory_max,
        [high]: a.memory_high ?? a.ram_high,
        "swap-max": a.swap_max,
      };
      const cmd = new Cmd("/container config set")
        .opt("registry-url", a.registry_url)
        .opt("tmpdir", a.tmpdir)
        .opt("layer-dir", a.layer_dir)
        .opt("memory-max", containerLimit(limits["memory-max"]))
        .opt("swap-max", containerLimit(limits["swap-max"], true))
        .opt(high, legacy && limits[high] === "unlimited" ? "0" : containerLimit(limits[high]))
        .opt("username", a.username)
        .opt("password", a.password)
        .build();
      if (cmd === "/container config set") return "No updates specified.";
      await containerWrite(cmd, ctx);
      const checks = Object.entries(limits).flatMap(([key, value]) =>
        value === undefined
          ? []
          : [`([/container config get ${key}]=${containerBytes(value, key === "swap-max")})`],
      );
      if (
        checks.length &&
        (await containerReadBack(`:put (${checks.join(" and ")})`, ctx)).trim() !== "true"
      )
        return "Error: Container limits unconfirmed. Verify the saved byte counts before retrying.";
      return `Container config update accepted.\n\n${await containerReadBack("/container config print", ctx)}`;
    },
  }),
  defineTool({
    name: "list_container_envs",
    title: "List Container Env Metadata",
    annotations: READ,
    description:
      "List environment .ids, list names and keys WITHOUT retrieving values. Treat every value as potentially secret. Shared lists may have multiple container consumers.",
    inputSchema: { list_filter: z.string().optional().describe("Exact list name") },
    async handler(a, ctx) {
      const { field, supportsDisabled } = await envDialect(ctx.device);
      const cmd = new Cmd("/container envs print")
        .raw("detail show-ids")
        .set("proplist", supportsDisabled ? "list,key,disabled" : `${field},key`);
      if (a.list_filter !== undefined) cmd.raw("where").set(field, a.list_filter);
      return `CONTAINER ENV METADATA (values omitted):\n\n${redactContainerText(await containerRead(cmd.build(), ctx))}`;
    },
  }),
  defineTool({
    name: "add_container_env",
    title: "Add Container Env Variable",
    annotations: WRITE,
    description:
      "Add a sensitive value to a named env list. Current CLI groups by list; check target syntax. Review all consumers before changing a shared list. Existing running containers may need an approved stop/start; no implicit restart.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      list: textValue,
      key: textValue,
      value: z.string(),
      comment: z.string().optional().describe("Public comment. Do not include the value."),
      disabled: z.boolean().optional().describe("RouterOS 7.21 or later."),
    },
    async handler(a, ctx) {
      const { field, supportsDisabled } = await envDialect(ctx.device);
      if (a.disabled !== undefined && !supportsDisabled)
        return "Error: Container environment disabled requires RouterOS 7.21 or later.";
      const source = a.copy_from
        ? await resolveContainerItem("/container envs", { ".id": a.copy_from }, ctx)
        : undefined;
      const count = await containerRead(
        new Cmd("/container envs print count-only where")
          .set(field, a.list)
          .set("key", a.key)
          .build(),
        ctx,
      );
      if (count.trim() !== "0")
        throw new Error("Env entry exists or uniqueness is unknown; no mutation performed.");
      await containerWrite(
        new Cmd("/container envs add")
          .opt("copy-from", source)
          .set(field, a.list)
          .set("key", a.key)
          .set("value", a.value)
          .opt("comment", a.comment)
          .bool("disabled", a.disabled)
          .build(),
        ctx,
      );
      const check = new Cmd("/container envs print count-only where")
        .set(field, a.list)
        .raw("and")
        .set("key", a.key);
      if (a.disabled !== undefined) check.raw("and").bool("disabled", a.disabled);
      const countAfter = await containerReadBack(check.build(), ctx);
      return countAfter.trim() === "1"
        ? "Env entry creation verified; value omitted."
        : "Env add accepted; read-back UNVERIFIED. Inspect before retrying.";
    },
  }),
  defineTool({
    name: "update_container_env",
    title: "Edit one container environment entry",
    annotations: DESTRUCTIVE,
    description:
      "Edit one environment variable selected by stable ID or unique list and key. Treat values as secrets. Confirm all consumers of the shared list. Optional move or rename requires both new_list and new_key. No implicit restart or value read-back.",
    inputSchema: {
      id: IDENTITY.id,
      list: textValue.optional(),
      key: textValue.optional(),
      new_list: textValue.optional(),
      new_key: textValue.optional(),
      value: z.string().optional(),
      disabled: z.boolean().optional().describe("RouterOS 7.21 or later."),
      comment: z.string().optional(),
      unset: z.array(z.literal("comment")).max(1).optional(),
      confirm: z.boolean(),
    },
    async handler(a, ctx) {
      const { field, supportsDisabled } = await envDialect(ctx.device);
      if (a.disabled !== undefined && !supportsDisabled)
        return "Error: Container environment disabled requires RouterOS 7.21 or later.";
      if (!a.confirm) return "Error: Confirm the change to the shared environment.";
      if (a.id ? a.list !== undefined || a.key !== undefined : !a.list || !a.key)
        return "Error: Select one ID or one list and key.";
      if (Boolean(a.new_list) !== Boolean(a.new_key))
        return "Error: Provide both destination list and key.";
      if (a.unset?.length && a.comment !== undefined)
        return "Error: Cannot set and clear the comment.";
      if (
        !a.new_list &&
        a.value === undefined &&
        a.comment === undefined &&
        a.disabled === undefined &&
        !a.unset?.length
      )
        return "Error: No changes requested.";
      const id = await resolveContainerItem(
        "/container envs",
        a.id ? { ".id": a.id } : { [field]: a.list, key: a.key },
        ctx,
      );
      if (a.new_list) {
        const conflict = new Cmd("/container envs print count-only where")
          .set(field, a.new_list)
          .raw("and")
          .set("key", a.new_key);
        if ((await containerRead(conflict.build(), ctx)).trim() !== "0")
          return "Error: Destination already exists or could not be checked.";
      }
      const cmd = new Cmd("/container envs set")
        .set("numbers", id)
        .opt(field, a.new_list)
        .opt("key", a.new_key)
        .bool("disabled", a.disabled);
      if (a.value !== undefined) cmd.set("value", a.value);
      if (a.comment !== undefined) cmd.set("comment", a.comment);
      cmd.unset(a.unset);
      await containerWrite(cmd.build(), ctx);
      const check = new Cmd("/container envs print count-only where").set(".id", id);
      if (a.new_list) check.raw("and").set(field, a.new_list).raw("and").set("key", a.new_key);
      if (a.disabled !== undefined) check.raw("and").bool("disabled", a.disabled);
      return (await containerReadBack(check.build(), ctx)).trim() === "1"
        ? "Entry present after edit. Value omitted. No restart performed."
        : "Error: Edit unconfirmed. Refresh environment metadata before retrying.";
    },
  }),
  defineTool({
    name: "remove_container_env",
    title: "Remove Container Env Variable",
    annotations: DESTRUCTIVE,
    description:
      "Remove one env entry by stable id OR exact list+key. Reject duplicates/unreadable selection. Review containers consuming this list first; no implicit restart.",
    inputSchema: { id: IDENTITY.id, list: textValue.optional(), key: textValue.optional() },
    async handler(a, ctx) {
      const { field } = await envDialect(ctx.device);
      if (a.id ? a.list !== undefined || a.key !== undefined : !a.list || !a.key)
        throw new Error("Provide id OR both list and key.");
      const id = await resolveContainerItem(
        "/container envs",
        a.id ? { ".id": a.id } : { [field]: a.list, key: a.key },
        ctx,
      );
      await containerWrite(new Cmd("/container envs remove").set("numbers", id).build(), ctx);
      const count = await containerReadBack(
        new Cmd("/container envs print count-only where").set(".id", id).build(),
        ctx,
      );
      return count.trim() === "0"
        ? "Env removal verified."
        : "Env removal accepted; absence UNVERIFIED. Inspect before retrying.";
    },
  }),
  defineTool({
    name: "list_container_mounts",
    title: "List Container Mounts",
    annotations: READ,
    description:
      "Read mount metadata. Current CLI groups by list; legacy CLI may use name. No application files are read. A list can contain several mounts.",
    inputSchema: {
      show_ids: z.boolean().optional().describe("Show stable IDs for cleanup_migration_resource"),
      list_filter: textValue.optional(),
      name_filter: textValue.optional().describe("Legacy exact name filter"),
    },
    async handler(a, ctx) {
      if (a.list_filter !== undefined && a.name_filter !== undefined)
        throw new Error("Choose list_filter or legacy name_filter.");
      const cmd = new Cmd("/container mounts print detail");
      if (a.show_ids) cmd.raw("show-ids");
      if (a.list_filter !== undefined) cmd.raw("where").set("list", a.list_filter);
      if (a.name_filter !== undefined) cmd.raw("where").set("name", a.name_filter);
      return `CONTAINER MOUNTS:\n\n${redactContainerText(await containerRead(cmd.build(), ctx))}`;
    },
  }),
  defineTool({
    name: "add_container_mount",
    title: "Add Container Mount",
    annotations: WRITE,
    description:
      "Add a persistent mount using current list= OR legacy name=, never both. Verify target syntax first. Use appropriate storage; a missing source may be populated from the image. Review consumers; this neither formats storage nor restarts containers.",
    inputSchema: {
      copy_from: addSelectors.copy_from,
      list: mountList.optional().describe("Current CLI mount-list name"),
      disabled: z.boolean().optional().describe("Stage a disabled mount without activating it."),
      name: textValue
        .optional()
        .describe("Legacy CLI mount name; do not use for current list syntax"),
      comment: z
        .string()
        .max(512)
        .optional()
        .describe(
          "Use mcp-migration:<tag> on temporary mounts, VETHs and tmpfs disks for scoped cleanup.",
        ),
      src: mountDirectory.describe(
        "Dedicated directory on the router. Omitting the path can select the router root.",
      ),
      dst: mountDirectory.describe("Destination directory in the container"),
      mode: mountMode
        .optional()
        .describe("Mount access mode on supported RouterOS versions. Use ro for read-only access."),
    },
    async handler(a, ctx) {
      if (Boolean(a.list) === Boolean(a.name)) throw new Error("Provide list OR legacy name.");
      const selector = new Cmd("")
        .opt("list", a.list)
        .opt("name", a.name)
        .set("src", a.list ? mountPath(a.src) : a.src)
        .set("dst", a.list ? mountPath(a.dst) : a.dst)
        .build()
        .trim();
      // Named mount lists reject duplicate destinations even when sources differ.
      const unique = a.list
        ? new Cmd("").set("list", a.list).set("dst", mountPath(a.dst)).build().trim()
        : selector;
      const source = a.copy_from
        ? await resolveContainerItem("/container mounts", { ".id": a.copy_from }, ctx)
        : undefined;
      const count = await containerRead(`/container mounts print count-only where ${unique}`, ctx);
      if (count.trim() !== "0")
        throw new Error("Mount exists or uniqueness is unknown; no mutation performed.");
      await containerWrite(
        new Cmd("/container mounts add")
          .opt("copy-from", source)
          .opt("list", a.list)
          .opt("name", a.name)
          .set("src", a.src)
          .set("dst", a.dst)
          .opt("mode", a.mode)
          .bool("disabled", a.disabled)
          .opt("comment", a.comment)
          .build(),
        ctx,
      );
      const countAfter = await containerReadBack(
        new Cmd(`/container mounts print count-only where ${selector}`)
          .opt("mode", a.mode)
          .bool("disabled", a.disabled)
          .opt("comment", a.comment)
          .build(),
        ctx,
      );
      return countAfter.trim() === "1"
        ? "Mount creation verified; inspect application data separately."
        : "Mount add accepted; read-back UNVERIFIED. Inspect before retrying.";
    },
  }),
  defineTool({
    name: "remove_container_mount",
    title: "Remove Container Mount",
    annotations: DESTRUCTIVE,
    description:
      "Remove one mount definition by stable id or unique list/name, optionally narrowed by src/dst. Rejects multi-entry lists. Review shared consumers first; no host files are deleted by this tool.",
    inputSchema: {
      id: IDENTITY.id,
      list: textValue.optional(),
      name: textValue.optional(),
      src: textValue.optional(),
      dst: textValue.optional(),
    },
    async handler(a, ctx) {
      if (
        [a.id, a.list, a.name].filter((v) => v !== undefined).length !== 1 ||
        (a.id && (a.src || a.dst))
      )
        throw new Error("Provide id OR list/name with optional src/dst.");
      const id = await resolveContainerItem(
        "/container mounts",
        a.id
          ? { ".id": a.id }
          : {
              list: a.list,
              name: a.name,
              src: a.list && a.src ? mountPath(a.src) : a.src,
              dst: a.list && a.dst ? mountPath(a.dst) : a.dst,
            },
        ctx,
      );
      await containerWrite(new Cmd("/container mounts remove").set("numbers", id).build(), ctx);
      const count = await containerReadBack(
        new Cmd("/container mounts print count-only where").set(".id", id).build(),
        ctx,
      );
      return count.trim() === "0"
        ? "Mount definition removal verified; host files were not touched."
        : "Mount removal accepted; absence UNVERIFIED. Inspect before retrying.";
    },
  }),
];

export const containerTools: ToolModule = [
  defineTool({
    name: "get_routeros_container_guide",
    title: "Get RouterOS Container Guide",
    description:
      "Read shared version-aware container knowledge: prerequisites, image compatibility, VETH isolation, lifecycle, secrets and troubleshooting. No device access. Use before auditing, deploying or changing containers.",
    annotations: READ,
    noDevice: true,
    inputSchema: { topic: z.enum(["all", ...CONTAINER_GUIDE_TOPICS]).default("all") },
    async handler(a) {
      return getRouterosContainerGuide(a.topic);
    },
  }),
  ...withRequires(
    { packages: ["container"], deviceMode: "container", minVersion: "7.0" },
    deviceTools,
  ),
];

// Grouping changed in 7.20, one release before env entries gained a disabled flag.
async function envDialect(device?: string) {
  const version = await routerOSVersion(device);
  const minor = version?.major === 7 ? version.minor : Infinity;
  return { field: minor < 20 ? "name" : "list", supportsDisabled: minor >= 21 };
}
