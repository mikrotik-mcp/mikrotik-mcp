import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isDeepStrictEqual } from "node:util";
import { isAbsolute, join } from "node:path";
import { z } from "zod";
import type { MikrotikConfig } from "../config";
import {
  ApprovalsConfigSchema,
  getConfigSource,
  ToolFilterSchema,
  VaultSourceSchema,
} from "../config";
import { getConfig } from "../core/runtime";
import { closeApprovals, listApprovals, prepareApprovalQueue } from "../core/approvals";
import {
  prepareInventory,
  rotationPlans,
  validateRotation,
  vaultSource,
} from "../atlas/credentials";
import { libraryPath, libraryVersions, withLibrary } from "../atlas/library";
import { getConfigAdmin } from "./config-admin";
import type { ConfigPatch } from "./config-admin";
import { applyModuleToggle } from "./modules";
import { DashboardInputError, readOperationBody } from "./bounded-request";

const actions = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("library"),
    path: z.string().trim().min(1).max(2048).nullable(),
  }),
  z.strictObject({ kind: z.literal("module"), enabled: z.boolean() }),
  z.strictObject({ kind: z.literal("vault"), vault: VaultSourceSchema.nullable() }),
  z.strictObject({ kind: z.literal("approvals"), policy: ApprovalsConfigSchema.strict() }),
  z.strictObject({
    kind: z.literal("rotation"),
    targets: z
      .array(
        z.strictObject({
          device: z.string().min(1),
          username: z.string().regex(/^[A-Za-z][\w.-]{0,63}$/),
        }),
      )
      .max(64),
  }),
]);
const input = z.strictObject({
  revision: z.string().min(1),
  action: actions,
  preview: z.boolean(),
  confirm: z.string().optional(),
});
export type AtlasAction = z.input<typeof actions>;

function requireSetting(test: unknown, message: string): asserts test {
  if (!test) throw new DashboardInputError(400, message);
}

function jwtReady(cfg: MikrotikConfig, running: MikrotikConfig["mcp"]) {
  const { transport, auth } = cfg.mcp;
  return !!(
    transport !== "stdio" &&
    transport === running.transport &&
    auth?.enabled &&
    auth.issuer &&
    auth.audience &&
    (auth.jwksUri || auth.hs256Secret) &&
    isDeepStrictEqual(auth, running.auth)
  );
}

function settings(revision: string, running: MikrotikConfig["mcp"]) {
  const cfg = getConfig();
  const dir = join(homedir(), ".mikrotik-mcp");
  const source = vaultSource(cfg);
  return {
    revision,
    fromFile: getConfigSource().fromFile,
    path: libraryPath() ?? "",
    files: existsSync(dir)
      ? readdirSync(dir, { withFileTypes: true })
          .filter((f) => f.isFile() && /^ros-help[\w.-]*\.db$/.test(f.name))
          .map((f) => join(dir, f.name))
          .sort()
          .reverse()
      : [],
    vault: source ? VaultSourceSchema.parse(source) : null,
    policy: ApprovalsConfigSchema.parse(cfg.approvals ?? {}),
    jwt: jwtReady(cfg, running),
    key: cfg.atlas?.localApprovalKey
      ? "Local private file"
      : process.env.MIKROTIK_APPROVAL_KEY
        ? "Host environment"
        : "Generate on activation",
    targets: Object.entries(rotationPlans(cfg)).map(([device, p]) => ({
      device,
      username: p.username,
    })),
    owner: cfg.atlas?.rotation ? cfg.atlas.rotationDashboardPort : undefined,
    port: cfg.dashboard.port,
    readOnly: cfg.readOnly,
  };
}

export type AtlasSettings = ReturnType<typeof settings>;

function checkFile(path: string, extension: RegExp) {
  requireSetting(
    isAbsolute(path) && extension.test(path) && statSync(path, { throwIfNoEntry: false })?.isFile(),
    "Choose an existing file on this server using its absolute path.",
  );
}

async function librarySummary(path: string) {
  checkFile(path, /\.(db|sqlite3?)$/i);
  return withLibrary((db) => {
    const names = db.query("SELECT name FROM sqlite_master WHERE type='table'").values().flat();
    requireSetting(
      ["ros_versions", "command_versions", "changelogs", "schema_nodes"].every((t) =>
        names.includes(t),
      ),
      "Choose the extracted Rosetta database.",
    );
    const versions = libraryVersions(db);
    requireSetting(versions.length, "No RouterOS releases in this library.");
    return `${versions.length} releases available. Latest in this file is ${versions[0]}.`;
  }, path);
}

export async function atlasSettings(
  req: Request,
  admin = getConfigAdmin(),
  running = getConfig().mcp,
) {
  const cfg = getConfig();
  const error = (message: string, status = 400) => Response.json({ error: message }, { status });
  if (
    !cfg.dashboard.token &&
    !["localhost", "127.0.0.1", "::1", "[::1]"].includes(cfg.dashboard.host)
  )
    return error("Protect a network dashboard with a token to manage settings.", 403);
  let queue: Awaited<ReturnType<typeof prepareApprovalQueue>> | undefined;
  let failure = "Unable to load Atlas settings.";
  try {
    if (req.method === "GET")
      return Response.json(settings(admin.revision(), running), {
        headers: { "Cache-Control": "no-store" },
      });
    if (req.method !== "POST") return error("Use POST to change settings.", 405);
    if (
      req.headers.get("origin") !== new URL(req.url).origin ||
      req.headers.get("sec-fetch-site") === "cross-site" ||
      req.headers.get("content-type")?.split(";", 1)[0]?.trim() !== "application/json"
    )
      return error("Use the same dashboard origin and a JSON request.", 403);
    const parsed = input.safeParse(JSON.parse(await readOperationBody(req, 32768)));
    if (!parsed.success) return error("Review the form fields, paths and secret reference.");
    const { action, revision, preview, confirm } = parsed.data;
    const stale = () => admin.pendingId() || admin.revision() !== revision;
    if (stale())
      return error("Configuration changed or awaits confirmation. Refresh before saving.", 409);
    const patch: ConfigPatch = {};
    let next = cfg;
    let message = "";
    let bind: (() => void) | undefined;
    let changeStore = false;
    switch (action.kind) {
      case "library":
        failure = "Unable to read the Rosetta file. Verify its format and permissions.";
        message = action.path
          ? await librarySummary(action.path)
          : "Reference and upgrade checks will be offline.";
        patch.atlas = { library: action.path };
        break;
      case "module": {
        const tools = ToolFilterSchema.parse(applyModuleToggle(cfg.tools, "atlas", action.enabled));
        requireSetting(
          !action.enabled || !tools.disabledGroups?.some((g) => g.toLowerCase() === "diagnostics"),
          "Enable the Diagnostics group in Tool Modules first.",
        );
        requireSetting(
          action.enabled ||
            !cfg.tools.enabledModules?.length ||
            tools.enabledModules?.length ||
            tools.enabledGroups?.length,
          "Keep at least one other module in the allowlist.",
        );
        patch.tools = tools;
        message = "Reconnect existing MCP sessions to refresh their tool list.";
        break;
      }
      case "vault": {
        failure =
          "Unable to open the vault. Check the key reference, group and unique device names.";
        if (action.vault) checkFile(action.vault.path, /\.kdbx$/i);
        patch.atlas = { vault: action.vault };
        const inventory = await prepareInventory({
          ...cfg,
          atlas: { ...cfg.atlas, ...patch.atlas },
        });
        next = inventory.config;
        bind = inventory.bind;
        const count = Object.values(next.devices).filter((d) => d.vaultEntry).length;
        message = `${count} vault devices. Reconnect MCP clients after inventory changes.`;
        break;
      }
      case "approvals": {
        const p = action.policy;
        requireSetting(
          !p.fourEyes || (p.enabled && jwtReady(cfg, running)),
          "Configure authenticated HTTP MCP with a trusted issuer and audience first.",
        );
        requireSetting(
          !p.enabled || !Object.keys(cfg.atlas?.rotation ?? rotationPlans(cfg)).length,
          "Disable startup rotation before enabling approvals.",
        );
        const persistent = !!(p.enabled && p.persist);
        changeStore = persistent !== !!(cfg.approvals?.enabled && cfg.approvals.persist);
        patch.approvals = p;
        if (persistent && changeStore) {
          const local = cfg.atlas?.localApprovalKey ?? !process.env.MIKROTIK_APPROVAL_KEY;
          patch.atlas = { localApprovalKey: local };
          failure =
            "Cannot open the saved queue. Restore the original private approval key and verify file permissions.";
          if (!preview) queue = await prepareApprovalQueue(local);
        }
        message = p.enabled
          ? "Policy applies to new requests immediately."
          : "New operations will no longer wait for a reviewer.";
        break;
      }
      case "rotation": {
        failure =
          "Rotation requires write access, trusted REST TLS, pinned key-based SSH and a separate non-admin REST user. Check the device access policy.";
        const owner = cfg.atlas?.rotationDashboardPort;
        requireSetting(
          !owner || owner === cfg.dashboard.port,
          "Manage this rotation plan on its original dashboard port.",
        );
        const entries = action.targets.map(({ device, username }) => {
          const d = Object.hasOwn(cfg.devices, device) ? cfg.devices[device] : undefined;
          requireSetting(
            d?.hostKeySha256 && d.host,
            "Each device needs a host and pinned SSH key.",
          );
          return [device, { username, host: d.host, hostKeySha256: d.hostKeySha256 }] as const;
        });
        const plans = Object.fromEntries(entries);
        requireSetting(
          Object.keys(plans).length === entries.length,
          "Choose each router only once.",
        );
        if (entries.length) {
          await validateRotation(cfg, plans);
          requireSetting(
            preview || confirm === "ROTATE ON START",
            "Type ROTATE ON START to confirm.",
          );
        }
        patch.atlas = {
          rotation: entries.length ? plans : null,
          rotationDashboardPort: entries.length ? cfg.dashboard.port : undefined,
        };
        message = entries.length
          ? "Passwords change at each subsequent server start. Saving does not contact routers."
          : "Rotation disabled for future starts.";
        break;
      }
    }
    if (stale()) return error("Configuration changed. Refresh and retry.", 409);
    if (
      action.kind === "approvals" &&
      (changeStore || cfg.approvals?.fourEyes !== action.policy.fourEyes || !action.policy.enabled)
    )
      requireSetting(
        !listApprovals().some((r) => r.status === "pending" || r.status === "approved"),
        "Finish or expire pending decisions before changing the queue.",
      );
    if (preview) return Response.json({ message });
    failure = "Could not save settings. Check the config file and backup directory permissions.";
    const updated = { ...next, ...patch, atlas: { ...next.atlas, ...patch.atlas } };
    const saved = admin.applyConfig(updated, 0, patch);
    admin.keepConfig(saved.pendingId);
    if (queue) {
      queue.activate();
      queue = undefined;
    } else if (changeStore) closeApprovals();
    bind?.();
    return Response.json({ message, fromFile: saved.fromFile });
  } catch (e) {
    if (e instanceof DashboardInputError) return error(e.message, e.status);
    return error(e instanceof SyntaxError ? "Invalid JSON request." : failure);
  } finally {
    queue?.discard();
  }
}
