/**
 * Container lifecycle — the steps around the basic container tools: read the
 * logs, upgrade an image without losing data, and deploy a set of containers
 * from one description (as a compose file does).
 *
 * RouterOS renamed two container settings between releases (`envlist` to
 * `envlists`, `mounts` to `mountlists`). These tools ask the router's own
 * parser which names it knows before they write anything.
 */
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { READ, WRITE, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, looksLikeError, quoted } from "../core/routeros";
import { parseRecords } from "../core/routeros-parse";
import { checkSyntax, describeProblem } from "../core/syntax-check";

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,40}$/;
const ENV_KEY = /^[A-Za-z_][A-Za-z0-9_]{0,80}$/;
const read = (ctx: ToolContext): ToolContext => ({ ...ctx, risk: "READ" });

const archive = z
  .string()
  .max(240)
  .regex(
    /^(?:[\w-][\w.-]*\/)*[\w-][\w.-]*\.(?:[tT][aA][rR](?:\.[gG][zZ]|\.[xX][zZ]|\.[zZ][sS][tT])?|[tT][gG][zZ])$/,
  );
const serviceSchema = z
  .object({
    name: z.string().regex(NAME).describe("Container name; also names its env list and mounts"),
    image: z
      .string()
      .min(1)
      .optional()
      .describe("Registry image to pull. Supply exactly one of image or file."),
    file: archive
      .optional()
      .describe("Local image archive already on the router, instead of image."),
    veth: z
      .object({
        name: z.string().regex(NAME),
        address: z.string().describe("Address with prefix, e.g. '172.20.0.2/24'"),
        gateway: z.string().describe("Gateway, e.g. '172.20.0.1'"),
        bridge: z.string().optional().describe("Add the veth as a port of this existing bridge"),
      })
      .describe("The container's network interface, created when it does not exist"),
    env: z.record(z.string().regex(ENV_KEY), z.string()).default({}),
    mounts: z
      .array(
        z.object({
          name: z.string().regex(NAME).describe("Mount name (used by older RouterOS versions)"),
          src: z.string().min(1).describe("Path on the router, e.g. '/usb1/pihole/etc'"),
          dst: z.string().min(1).describe("Path in the container, e.g. '/etc/pihole'"),
        }),
      )
      .default([]),
    root_dir: z
      .string()
      .optional()
      .describe("Where the image is unpacked, e.g. 'usb1/pihole/root'"),
    cmd: z.string().optional(),
    logging: z.boolean().default(true),
    start_on_boot: z.boolean().default(true),
  })
  .refine(
    (s) => (s.image === undefined) !== (s.file === undefined),
    "Choose exactly one image or file.",
  );
export type StackService = z.infer<typeof serviceSchema>;

/** The commands for one service. `legacy` uses the setting names of older RouterOS. */
export function serviceCommands(
  service: StackService,
  legacy: boolean,
  legacyMounts = legacy,
): string[] {
  const commands = [
    new Cmd("/interface veth add")
      .set("name", service.veth.name)
      .set("address", service.veth.address)
      .set("gateway", service.veth.gateway)
      .set("comment", `stack: ${service.name}`)
      .build(),
  ];
  if (service.veth.bridge)
    commands.push(
      new Cmd("/interface bridge port add")
        .set("bridge", service.veth.bridge)
        .set("interface", service.veth.name)
        .set("comment", `stack: ${service.name}`)
        .build(),
    );
  for (const [key, value] of Object.entries(service.env))
    commands.push(
      new Cmd("/container envs add")
        .set(legacy ? "name" : "list", service.name)
        .set("key", key)
        .set("value", value)
        .build(),
    );
  for (const mount of service.mounts)
    commands.push(
      // Newer RouterOS groups mounts in a list named after the service; older names each mount.
      new Cmd("/container mounts add")
        .set(legacyMounts ? "name" : "list", legacyMounts ? mount.name : service.name)
        .set("src", mount.src)
        .set("dst", mount.dst)
        .build(),
    );
  const add = new Cmd("/container add")
    .set("name", service.name)
    .opt("remote-image", service.image)
    .opt("file", service.file)
    .set("interface", service.veth.name);
  if (Object.keys(service.env).length > 0) add.set(legacy ? "envlist" : "envlists", service.name);
  if (service.mounts.length > 0)
    add.set(
      legacyMounts ? "mounts" : "mountlists",
      legacyMounts ? service.mounts.map((m) => m.name).join(",") : service.name,
    );
  add.opt("root-dir", service.root_dir).opt("cmd", service.cmd);
  commands.push(
    add
      .bool("logging", service.logging)
      .bool("start-on-boot", service.start_on_boot)
      .set("comment", `stack: ${service.name}`)
      .build(),
  );
  return commands;
}

/** A command for a person to read: an environment value may be a secret. */
export const hideEnvValue = (command: string): string =>
  command.startsWith("/container envs add")
    ? command.replace(/ value=(?:"(?:[^"\\]|\\.)*"|\S+)/, " value=«hidden»")
    : command;

function lifecycle(row?: Record<string, string>) {
  if (!row) return "unknown";
  if (row.status) return row.status;
  const stopped = row.flags === "S" || /^(yes|true)$/.test(row.stopped ?? row[".stopped"]);
  const running = row.flags === "R" || /^(yes|true)$/.test(row.running ?? row[".running"]);
  return stopped === running ? "unknown" : stopped ? "stopped" : "running";
}
export const containerStackTools: ToolModule = [
  defineTool({
    name: "cleanup_migration_resource",
    title: "Check or remove one temporary container migration resource",
    annotations: DESTRUCTIVE,
    description:
      "RouterOS 7.21+ with mountlists. Preview by default. Remove one mount definition, VETH or empty tmpfs by stable ID, exact name and matching mcp-migration:<tag> comment. Check consumers again during removal. Stop and remove the helper first. Disable selected schedules with disable_scheduler. Literal checks cannot detect computed script references. Never formats storage or removes host files.",
    inputSchema: {
      kind: z.enum(["mount", "veth", "tmpfs"]),
      id: z.string().regex(/^\*[0-9A-Fa-f]+$/),
      name: z.string().regex(NAME).describe("Exact mount list, VETH name or tmpfs slot"),
      tag: z
        .string()
        .regex(NAME)
        .describe("The suffix of the mcp-migration:<tag> comment set at creation"),
      confirm_target: z
        .string()
        .optional()
        .describe("Omit to preview. To remove repeat the exact confirmation from the preview."),
    },
    async handler(a, ctx) {
      const disk = a.kind === "tmpfs",
        mount = a.kind === "mount";
      const menu = disk ? "/disk" : mount ? "/container mounts" : "/interface veth";
      const confirm = `remove ${a.kind} ${a.id} ${a.name} ${a.tag}`;
      const apply = a.confirm_target !== undefined;
      if (apply && a.confirm_target !== confirm)
        return "Error: Confirmation does not match the resource.";
      const selector = new Cmd("where")
        .set(".id", a.id)
        .raw("and")
        .set(disk ? "slot" : mount ? "list" : "name", a.name)
        .raw("and")
        .set("comment", `mcp-migration:${a.tag}`);
      if (disk)
        selector
          .raw("and type=tmpfs and")
          .set("mount-point", a.name)
          .raw("and smb-sharing=no and nfs-sharing=no and media-sharing=no");
      const checks = new Cmd(':do { :local blockers "";').raw(
        `:if ([:len [${menu} find ${selector.build()}]]!=1) do={ :error "target changed" };`,
      );
      // Keep scheduler and script bodies on the router. A failed check aborts the same block before remove.
      function check(path: string, fields: string[], singleton = false) {
        const body = fields
          .map((field) => {
            const get = `[${path} get ${singleton ? "" : "$i "}${field}]`;
            return `:if ([:typeof [:find [:tostr ${get}] ${quoted(a.name)}]]="num") do={ :set blockers ($blockers . " ${path}/${field}") };`;
          })
          .join(" ");
        checks.raw(
          singleton
            ? body
            : `:foreach i in=[${path} find${path === "/system scheduler" ? " where disabled=no" : ""}] do={ ${body} };`,
        );
      }
      check("/system scheduler", ["on-event"]);
      check("/system script", ["source"]);
      if (mount) check("/container", ["mountlists"]);
      else if (disk) {
        check("/container", ["root-dir", "layer-dir", "file", "mount"]);
        check("/container config", ["layer-dir", "tmpdir"], true);
        check("/container mounts", ["src"]);
        check("/system logging action", ["disk-file-name"]);
        checks.raw(
          `:foreach f in=[/file find] do={ :if ([:typeof [:find [/file get $f name] ${quoted(`${a.name}/`)}]]="num") do={ :set blockers "disk contents" } };`,
        );
      } else {
        check("/container", ["interface"]);
        for (const path of [
          "/interface bridge port",
          "/interface list member",
          "/ip address",
          "/ipv6 address",
        ])
          check(path, ["interface"]);
      }
      checks.raw(':if ([:len $blockers]>0) do={ :put ("blocked:" . $blockers) } else={');
      if (apply) checks.raw(new Cmd(`${menu} remove`).raw(`[find ${selector.build()}];`).build());
      checks.raw(':put "verified" } }');
      const reply = (
        await executeMikrotikCommand(checks.build(), ctx, { maxMs: 15000 }).catch(() => "")
      ).trim();
      if (reply.startsWith("blocked:"))
        return "Error: Resource has consumers or stored files. Check preview_container_cleanup.";
      if (reply !== "verified")
        return "Error: Target or dependency checks unconfirmed. Inspect the resource before retrying.";
      if (!apply) return JSON.stringify({ previewOnly: true, confirm_target: confirm });
      const verify = new Cmd(`${menu} print count-only where`).set(".id", a.id);
      if ((await executeMikrotikCommand(verify.build(), ctx).catch(() => "")).trim() !== "0")
        return "Error: Removal unconfirmed. Refresh the inventory before retrying.";
      return `Removal verified for ${a.kind} ${a.id}.`;
    },
  }),
  defineTool({
    name: "preview_container_cleanup",
    title: "Preview container cleanup dependencies",
    annotations: READ,
    description:
      "Before start_container or cleanup, inspect one exact helper name, storage, VETH, explicit mount lists and possible script, scheduler and logging references. Use add_container with mountlists and start_on_boot=false. Compare expected_mount_ids before starting. Use cleanup_migration_resource for tagged temporary resources. Show stop, per-container and separately approved global layer changes and archive removal scope. No writes. References are literal hints, not proof of exclusive use.",
    inputSchema: {
      name: z.string().regex(NAME),
      expected_mount_ids: z
        .array(z.string().regex(/^\*[0-9A-Fa-f]+$/))
        .min(1)
        .max(100)
        .optional()
        .describe("All expected named mount IDs, including every entry of each list"),
      file: archive.optional(),
      layer_dir: z.string().min(1).optional(),
      global_layer_dir: z.string().min(1).optional(),
    },
    async handler(a, ctx) {
      const timings: Record<string, number> = {};
      const started = performance.now();
      const incomplete: string[] = [];
      async function probe(label: string, cmd: string, fields: string[]) {
        const begin = performance.now();
        try {
          const remaining = Math.floor(25000 - (begin - started));
          if (remaining < 100) return fail();
          const response = await executeMikrotikCommand(cmd, ctx, {
            maxMs: Math.min(3500, remaining),
          });
          const rows: unknown = JSON.parse(response);
          if (!Array.isArray(rows) || rows.length > 100) return fail();
          return rows.map((row: Record<string, unknown>) =>
            Object.fromEntries(
              fields.map((key) => {
                const value = row[key] ?? "";
                if (typeof value !== "string") throw new TypeError("Unexpected inventory field");
                return [key, value];
              }),
            ),
          );
        } catch {
          return fail();
        } finally {
          timings[label] = Math.round(performance.now() - begin);
        }
        function fail() {
          incomplete.push(label);
          return [];
        }
      }
      // Project on the device. Never transfer environment values, script source or registry credentials.
      function inspect(
        menu: string,
        fields: string[],
        selector = "",
        source?: string,
        terms: string[] = [],
      ) {
        const filter = source
          ? `:local body [:tostr [${menu} get $i ${source}]]; :if (${terms.map((t) => `([:typeof [:find $body ${quoted(t)}]]="num")`).join(" || ")}) do=`
          : "";
        const values = fields
          .map((k) =>
            k === ".id" ? '".id"=[:tostr $i]' : `${quoted(k)}=[:tostr [${menu} get $i ${k}]]`,
          )
          .join(";");
        return probe(
          menu,
          `:do { :local rows [:toarray ""]; :local ids [${menu} find ${selector}]; :if ([:len $ids]>100) do={:error "inventory limit"}; :foreach i in=$ids do={ ${filter || ":do "}{ :set ($rows->[:len $rows]) {${values}} } }; :put [:serialize to=json options=json.no-string-conversion value=$rows] }`,
          fields,
        );
      }
      const containers = await inspect("/container", [
        ".id",
        "name",
        "interface",
        "root-dir",
        "layer-dir",
        "mountlists",
        "file",
      ]);
      const selected = containers.filter((row) => row.name === a.name);
      const item = selected[0];
      if (selected.length !== 1 || !item?.[".id"]?.match(/^\*[\da-f]+$/i))
        return {
          isError: true,
          text: JSON.stringify({ error: "Expected one exact container", timings, incomplete }),
        };
      const config = await probe(
        "/container config",
        `:put [:serialize to=json options=json.no-string-conversion value={{"layer-dir"=[:tostr [/container config get layer-dir]];"tmpdir"=[:tostr [/container config get tmpdir]]}}]`,
        ["layer-dir", "tmpdir"],
      );
      const paths = [
        item["root-dir"],
        item["layer-dir"],
        a.file,
        item.file,
        config[0]?.["layer-dir"],
      ].filter((v): v is string => !!v);
      const lists = item.mountlists
        .split(/[,;]/)
        .map((name) => name.trim())
        .filter(Boolean);
      const mounts = await inspect("/container mounts", [
        ".id",
        "list",
        "src",
        "dst",
        "mode",
        "disabled",
      ]);
      const attached = mounts.filter((row) => lists.includes(row.list));
      const expected = new Set(a.expected_mount_ids?.map((id: string) => id.toUpperCase()));
      const actual = new Set(attached.map((row) => row[".id"]?.toUpperCase()));
      const terms = [
        ...new Set(
          [item.name, item.interface, ...lists, ...attached.map((row) => row.src), ...paths].filter(
            Boolean,
          ),
        ),
      ];
      const shared = containers.filter(
        (c) =>
          c !== item &&
          [
            c.interface,
            ...c.mountlists.split(/[,;]/).map((name) => name.trim()),
            c.file,
            c["root-dir"],
            c["layer-dir"],
          ].some((v) => v && terms.includes(v)),
      );
      const files = [];
      for (const path of new Set(paths))
        files.push(
          ...(await inspect(
            "/file",
            [".id", "name", "type", "size"],
            `where name=${quoted(path)}`,
          )),
        );
      const disks = await inspect("/disk", [".id", "slot", "mount-point", "free", "type"]);
      const veth = await inspect(
        "/interface veth",
        [".id", "name", "address"],
        `where name=${quoted(item.interface)}`,
      );
      const addresses = await inspect(
        "/ip address",
        [".id", "address", "interface"],
        `where interface=${quoted(item.interface)}`,
      );
      const references: Record<string, unknown> = {};
      for (const [menu, key] of [
        ["/system script", "source"],
        ["/system scheduler", "on-event"],
        ["/system logging", "prefix"],
      ]) {
        references[menu] = await inspect(
          menu,
          menu === "/system scheduler" ? [".id", "name", "disabled"] : [".id"],
          "",
          key,
          terms,
        );
      }
      return JSON.stringify({
        previewOnly: true,
        attached,
        expectedMountsMatch: a.expected_mount_ids
          ? incomplete.length === 0 &&
            expected.size === a.expected_mount_ids.length &&
            actual.size === attached.length &&
            actual.size === expected.size &&
            lists.every((list) => attached.some((row) => row.list === list)) &&
            attached.every(
              (row) =>
                ["false", "no"].includes(row.disabled) && expected.has(row[".id"]?.toUpperCase()),
            )
          : undefined,
        item,
        config,
        shared,
        files,
        disks,
        veth,
        addresses,
        mounts,
        references,
        scope: {
          stop: item[".id"],
          set: a.layer_dir ? { id: item[".id"], "layer-dir": a.layer_dir } : null,
          globalSet: a.global_layer_dir
            ? {
                "layer-dir": a.global_layer_dir,
                requiresSeparateApproval: true,
                affects: "all containers",
              }
            : null,
          fileRemoval: a.file ?? null,
        },
        warning:
          "Keep shared dependencies. Verify references manually before removal. No changes made.",
        incomplete,
        timingsMs: timings,
      });
    },
  }),
  defineTool({
    name: "checksum_container_archive",
    title: "Checksum a staged container archive range",
    annotations: READ,
    description:
      "Read only a SHA-512 checksum and byte count for a bounded binary range on RouterOS. No file contents transferred. A sampled range does not verify the whole image.",
    inputSchema: {
      file: archive,
      offset: z.number().int().min(0).max(2147483647).default(0),
      bytes: z.number().int().min(1).max(32768).default(32768),
    },
    async handler(a, ctx) {
      const readRange = new Cmd("/file read")
        .set("file", a.file)
        .set("offset", a.offset)
        .set("chunk-size", a.bytes)
        .raw("as-value")
        .build();
      const reply = await executeMikrotikCommand(
        `:do { :local data ([${readRange}]->"data"); :put ([:len $data] . " " . [:convert $data from=raw to=hex transform=sha512]) }`,
        ctx,
        { maxMs: 10000 },
      );
      const m = /^([1-9]\d*) ([a-f0-9]{128})$/i.exec(reply.trim());
      if (!m || Number(m[1]) > a.bytes)
        return {
          isError: true,
          text: "No valid checksum. Check archive path, offset and RouterOS support.",
        };
      return `offset=${a.offset} bytes=${m[1]} sha512=${m[2]}`;
    },
  }),
  defineTool({
    name: "get_container_logs",
    title: "Read Container Logs",
    annotations: READ,
    description:
      "Reads what containers wrote to the RouterOS log. A container's output reaches the log only " +
      "when it was created or updated with `logging=yes`; the lines carry the `container` topic. " +
      "Use it to see why a container stops, restarts or fails to start. `contains` keeps only the " +
      "lines with that text (for example an error word or a process name), and `lines` limits the " +
      "answer to the newest lines. RouterOS does not tag a line with the container's name, so " +
      "with several logging containers the lines are mixed; filter with `contains`. Returns the " +
      "newest matching lines, or says that there are none and why that may be.",
    inputSchema: {
      contains: z.string().max(80).optional().describe("Keep only lines with this text"),
      lines: z.number().int().min(1).max(500).default(50),
    },
    async handler(a, ctx) {
      const where = [
        'topics~"container"',
        ...(a.contains ? [`message~${quoted(a.contains)}`] : []),
      ];
      const out = await executeMikrotikCommand(`/log print where ${where.join(" ")}`, ctx);
      if (looksLikeError(out)) return `Could not read the log: ${out}`;
      const rows = out.split(/\r?\n/).filter((line) => line.trim() !== "");
      if (rows.length === 0)
        return "No container line is in the log. A container logs only with logging=yes (update_container logging=true), and the log keeps a limited number of lines.";
      return rows.slice(-a.lines).join("\n");
    },
  }),

  defineTool({
    name: "upgrade_container_image",
    title: "Upgrade a Container's Image",
    annotations: WRITE,
    description:
      "Pulls the newest image for an existing container and keeps its settings (`/container " +
      "repull`). The container must be stopped; pass `stop=true` to stop it first. What survives: " +
      "everything in the container's MOUNTS, its env list and its settings. What is LOST: files " +
      "the container wrote inside its own root directory, because the image is unpacked again. " +
      "So a container with no mount is refused unless you pass `accept_data_loss=true`. DEFAULTS " +
      "TO A DRY RUN (`apply=false`) that shows the image, the mounts that protect data, and the " +
      "steps. The pull runs in the background: check `get_container` until the status is " +
      "`stopped`, then `start_container`. On a RouterOS version without `repull`, the tool says " +
      "so and changes nothing.",
    inputSchema: {
      name: z.string().regex(NAME).describe("Container name"),
      remote_image: z
        .string()
        .max(512)
        .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*(?:@sha256:[a-fA-F0-9]{64})?$/)
        .optional()
        .describe(
          "Trusted registry image with optional tag or SHA-256 digest. Omit to use the configured source. Cannot be combined with file.",
        ),
      file: archive
        .optional()
        .describe("Repull a staged local image archive instead of the remote image"),
      stop: z.boolean().default(false).describe("Stop the container first when it runs"),
      accept_data_loss: z
        .boolean()
        .default(false)
        .describe("Allow the upgrade of a container that has no mount"),
      apply: z.boolean().default(false).describe("false = show the plan; true = upgrade"),
    },
    async handler(a, ctx) {
      if (a.file && a.remote_image) return "Error: Choose either file or remote_image.";
      const find = `[find name=${quoted(a.name)}]`;
      const rows = parseRecords(
        await executeMikrotikCommand(
          `/container print detail where name=${quoted(a.name)}`,
          read(ctx),
        ),
      ).rows;
      if (rows.length > 1) return "Not upgraded: ambiguous container name.";
      const row = rows[0];
      if (!row) return `No container named '${a.name}' is on this router.`;
      const image = a.file ?? a.remote_image ?? row.tag ?? row["remote-image"] ?? "?";
      const mounts = row.mountlists ?? row.mounts ?? "";
      const status = lifecycle(row);
      const lines = [
        `Container '${a.name}': image ${image}, status ${status}.`,
        mounts
          ? `Mounts that keep data across the upgrade: ${mounts}`
          : "This container has NO mount: every file it wrote is in its root directory and will be lost.",
      ];
      if (!mounts && !a.accept_data_loss)
        return [
          ...lines,
          "Not upgraded. Add a mount for the data first, or pass accept_data_loss=true.",
        ].join("\n");
      if (status !== "running" && status !== "stopped")
        return [...lines, "Not upgraded: lifecycle state is not confirmed."].join("\n");
      const repull = new Cmd("/container repull")
        .raw(find)
        .opt("file", a.file)
        .opt("remote-image", a.remote_image)
        .build();
      if (
        a.file &&
        (
          await executeMikrotikCommand(
            new Cmd("/file print count-only where")
              .set("name", a.file)
              .raw("and type!=directory and size>0")
              .build(),
            read(ctx),
          )
        ).trim() !== "1"
      )
        return "Not upgraded: expected one staged non-empty archive.";
      const supported = await checkSyntax(repull, ctx);
      if (supported === undefined) return "Not upgraded: could not check repull support.";
      if (supported)
        return [
          ...lines,
          `Not upgraded: this RouterOS version has no /container repull (${describeProblem(supported)}).`,
          "Upgrade by hand: remove the container and add it again with the same settings (get_container shows them).",
        ].join("\n");
      if (status !== "stopped" && !a.stop)
        return [...lines, "Not upgraded: the container must be stopped. Pass stop=true."].join(
          "\n",
        );
      if (!a.apply)
        return [
          ...lines,
          `DRY RUN — would ${status === "stopped" ? "" : "stop it, then "}pull ${image}${a.remote_image || a.file ? "" : " again"}. Set apply=true.`,
        ].join("\n");

      if (status !== "stopped") {
        const stopped = await executeMikrotikCommand(`/container stop ${find}`, ctx);
        if (looksLikeError(stopped)) return [...lines, `Failed to stop: ${stopped}`].join("\n");
        // A container takes a moment to stop; a pull on a running one is refused.
        for (let attempt = 0; attempt < 15; attempt += 1) {
          const now = lifecycle(
            parseRecords(
              await executeMikrotikCommand(
                `/container print detail where name=${quoted(a.name)}`,
                read(ctx),
              ),
            ).rows[0],
          );
          if (now === "stopped") break;
          if (attempt === 14)
            return [...lines, `Not upgraded: the container did not stop (status ${now}).`].join(
              "\n",
            );
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
      const pulled = await executeMikrotikCommand(repull, ctx);
      if (looksLikeError(pulled)) return [...lines, `Failed to pull: ${pulled}`].join("\n");
      return [
        ...lines,
        "The new image is being pulled. Check get_container until the status is 'stopped', then start_container.",
      ].join("\n");
    },
  }),

  defineTool({
    name: "deploy_container_stack",
    title: "Deploy Containers From One Description",
    annotations: WRITE,
    description:
      "Creates one or more containers from a single description, as a compose file does. For " +
      "each service it creates the veth interface (and adds it to a bridge when you name one), " +
      "an env list, the mounts, and the container itself with the image, in the right order. " +
      "DEFAULTS TO A DRY RUN (`apply=false`) that returns every command, with env values hidden. " +
      "Before it writes anything, every command is parsed on the router; if one is not valid for " +
      "that RouterOS version, nothing is written. It picks the setting names the router knows " +
      "(`envlists`/`mountlists`, 7.20 `envlists`/`mounts`, or older `envlist`/`mounts`). A service whose container name " +
      "already exists is skipped, so the tool can be run again after a failure. It does NOT start " +
      "the containers: the image is pulled in the background, so wait until `get_container` shows " +
      "`stopped`, then `start_container`. The router must have the container package and " +
      "container mode enabled (`get_routeros_container_guide`). It does not add firewall or NAT " +
      "rules for the containers.",
    inputSchema: {
      services: z.array(serviceSchema).min(1).max(12),
      apply: z.boolean().default(false).describe("false = show the commands; true = create"),
    },
    async handler(a, ctx) {
      const services = a.services as StackService[];
      const existing = new Set(
        parseRecords(await executeMikrotikCommand("/container print detail", read(ctx))).rows.map(
          (row) => row.name,
        ),
      );
      const veths = new Set(
        parseRecords(
          await executeMikrotikCommand("/interface veth print detail", read(ctx)),
        ).rows.map((row) => row.name),
      );
      const todo = services.filter((service) => !existing.has(service.name));
      const skipped = services.filter((service) => existing.has(service.name));
      if (todo.length === 0)
        return `Nothing to do: every container already exists (${skipped.map((s) => s.name).join(", ")}).`;

      // Which generation of setting names does this router take?
      const probe = await checkSyntax(
        "/container add name=x remote-image=x interface=x envlists=x mountlists=x",
        ctx,
      );
      // RouterOS 7.20 accepts envlists but still uses named mounts.
      const legacyMounts = !!probe;
      const legacy =
        legacyMounts &&
        (await checkSyntax(
          "/container add name=x remote-image=x interface=x envlists=x mounts=x",
          ctx,
        )) !== null;
      const plan = todo.map((service) => ({
        service,
        // A veth that is already there is used, not created again.
        commands: serviceCommands(service, legacy, legacyMounts).filter(
          (command) =>
            !veths.has(service.veth.name) ||
            !(
              command.startsWith("/interface veth add") ||
              command.startsWith("/interface bridge port add")
            ),
        ),
      }));
      const preview = plan
        .map(
          ({ service, commands }) =>
            `# ${service.name}\n${commands.map((c) => `  ${hideEnvValue(c)}`).join("\n")}`,
        )
        .join("\n");
      const head = skipped.length
        ? `Skipped (already exist): ${skipped.map((s) => s.name).join(", ")}\n`
        : "";

      for (const { commands } of plan)
        for (const command of commands) {
          const problem = await checkSyntax(command, ctx);
          if (problem)
            return {
              text: `${head}Nothing was written: this router does not accept "${hideEnvValue(command)}": ${describeProblem(problem)}.`,
              isError: true,
            };
        }
      const count = plan.reduce((sum, item) => sum + item.commands.length, 0);
      if (!a.apply)
        return `${head}DRY RUN — ${count} command(s) for ${todo.length} container(s). Every command is valid on this router. Set apply=true to create.\n\n${preview}`;

      let ran = 0;
      for (const { service, commands } of plan)
        for (const command of commands) {
          const result = await executeMikrotikCommand(command, ctx);
          if (looksLikeError(result))
            return {
              text:
                `${head}Ran ${ran} of ${count} command(s), then FAILED at "${hideEnvValue(command)}" ` +
                `(${service.name}): ${result.trim()}\nFix the cause and run the same call again: finished containers are skipped. ` +
                "Items of the failed service that were already created (veth, envs, mounts) must be removed by hand first.",
              isError: true,
            };
          ran += 1;
        }
      return [
        `${head}Created ${todo.length} container(s) with ${ran} command(s).`,
        "The images are being pulled. Wait until get_container shows 'stopped', then start_container.",
        "",
        preview,
      ].join("\n");
    },
  }),
];
