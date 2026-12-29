/** 802.1X supplicant — `/interface dot1x client`. */
import { addSelectors, addVerifiedRow } from "./_create-rule";
import { routerOSVersion } from "../core/routeros-v6";
import type { ToolContext } from "../core/context";
import { dot1xId, checkDot1x, resolveDot1x, removeDot1x } from "./_dot1x";
import { rowId } from "./_row-operation";
import { redactSecrets } from "../utils/redact-secrets";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { WRITE_IDEMPOTENT, WRITE, READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { yesno, whereClause, looksLikeError, isEmpty, Cmd, quoted } from "../core/routeros";

async function checkCertificateVersion(device?: string) {
  const v = await routerOSVersion(device);
  if (v && (v.major < 7 || (v.major === 7 && v.minor < 26)))
    return "Error: check_certificate requires RouterOS 7.26 or later.";
}

const path = "/interface dot1x client";
const methods = z
  .string()
  .regex(/^eap-(?:tls|ttls|peap|mschapv2)(?:,\s*eap-(?:tls|ttls|peap|mschapv2))*$/)
  .describe("Comma-separated EAP methods in order: eap-tls, eap-ttls, eap-peap, eap-mschapv2.");
const fields = {
  interface: z.string().trim().min(1).optional(),
  eap_methods: methods.optional(),
  identity: z.string().optional(),
  anonymous_identity: z.string().optional(),
  certificate: z
    .string()
    .optional()
    .describe("Client certificate name for EAP-TLS or none to clear."),
  check_certificate: z.enum(["no", "yes", "yes-without-crl"]).optional(),
  password: z.string().optional().describe("EAP password for password methods. Never read back."),
  comment: z.string().optional(),
  disabled: z.boolean().optional(),
};
const reset = z.enum([
  "comment",
  "anonymous_identity",
  "anon_identity",
  "anon-identity",
  "certificate",
  "password",
]);
type ClientFields = z.infer<z.ZodObject<typeof fields>> & { unset?: z.infer<typeof reset>[] };

function clientOptions(a: ClientFields) {
  const values = { ...a };
  for (const field of a.unset ?? []) {
    const key =
      field === "anon-identity" || field === "anon_identity" ? "anonymous_identity" : field;
    if (a[key] !== undefined) return `Error: Do not set and unset ${key} together.`;
    values[key] = key === "certificate" ? "none" : "";
  }
  const options = new Cmd("");
  const verify = new Cmd("");
  for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
    const value = values[key];
    if (value === undefined) continue;
    const field = key === "anonymous_identity" ? "anon-identity" : key.replaceAll("_", "-");
    const normalized =
      typeof value === "boolean"
        ? yesno(value)
        : key === "eap_methods"
          ? [...new Set(value.split(/,\s*/))].join(",")
          : key === "certificate" && value === ""
            ? "none"
            : value;
    options.set(field, normalized);
    if (key === "password") continue;
    if (key === "comment" && value === "") verify.raw("and !comment");
    else verify.raw("and").set(field, normalized);
  }
  return { args: options.build().trim(), check: verify.build().trim() };
}

async function writeClient(cmd: Cmd, id: string | undefined, check: string, ctx: ToolContext) {
  const command = id ? cmd.build() : `:put [${cmd.build()}]`;
  const result = await executeMikrotikCommand(command, ctx).catch(() => undefined);
  const target = id ?? rowId.safeParse(result?.trim()).data;
  if (!target || result === undefined || looksLikeError(result))
    return "Error: 802.1X client write unconfirmed. Check the entry before retrying.";
  const issue = await checkDot1x(path, target, check, ctx);
  if (issue) return issue;
  const details = await executeMikrotikCommand(
    new Cmd(`${path} print detail show-ids where`).set(".id", target).build(),
    ctx,
  ).catch(() => "");
  if (isEmpty(details) || looksLikeError(details))
    return "Error: 802.1X client details unavailable. Check the entry before retrying.";
  return `Dot1x client ${id ? "updated" : "added"} successfully:\n\n${redactSecrets(details)}`;
}

export const dot1xClientTools: ToolModule = [
  defineTool({
    name: "add_dot1x_client",
    title: "Add 802.1X Supplicant Client",
    annotations: WRITE,
    description:
      "Adds an 802.1X supplicant client entry on a specific interface (`/interface dot1x client add`) " +
      "so the router authenticates itself to an upstream 802.1X authenticator (e.g. a managed switch " +
      "or wireless AP). Use this when the MikroTik device is the *supplicant* (client) side of 802.1X " +
      "— not the server/authenticator side. " +
      "`eap_methods` is a comma-separated list, e.g. `'eap-tls'`, `'eap-peap'`, `'eap-mschapv2'`, " +
      "`'eap-ttls'`; `certificate` is required for eap-tls; `identity` is required for every method, and `password` for " +
      "password-based EAP methods. Supply replacement credentials when copying. check_certificate requires RouterOS 7.26 or later. Copies return a verified ID. " +
      "Standard creation returns the entry's full detail (including its `.id`) used by " +
      "update_dot1x_client, get_dot1x_client, and remove_dot1x_client.",
    inputSchema: {
      copy_from: addSelectors.copy_from.describe(
        "Copy a stable row to an unused interface with disabled=true. Review inherited settings before enabling.",
      ),
      ...fields,
      interface: z.string().trim().min(1),
      eap_methods: methods,
      identity: z.string().min(1).describe("Required EAP identity (username)"),
      disabled: z.boolean().default(false),
    },
    async handler(a, ctx) {
      if (a.copy_from && !a.disabled) return "Error: Stage 802.1X copies with disabled=true.";
      if (a.check_certificate !== undefined) {
        const error = await checkCertificateVersion(ctx.device);
        if (error) return error;
      }
      if (a.copy_from) {
        const methods = a.eap_methods.split(/,\s*/);
        if (methods.includes("eap-tls") && (!a.certificate?.trim() || a.certificate === "none"))
          return "Error: Supply the EAP-TLS client certificate for the copy.";
        if (methods.some((method: string) => method !== "eap-tls") && !a.password)
          return "Error: Supply a new password for password-based EAP on the copy.";
      }
      const options = clientOptions(a);
      if (typeof options === "string") return options;
      const cmd = new Cmd(`${path} add`).raw(options.args);
      if (a.copy_from) {
        if (a.password === undefined) cmd.set("password", "");
        const findCreated = new Cmd(`${path} find where`).set("interface", a.interface);
        return addVerifiedRow(path, cmd, ctx, { copy_from: a.copy_from, findCreated }, (id) =>
          checkDot1x(path, id, options.check, ctx),
        ).catch(() => "Error: 802.1X copy unconfirmed. Verify state before retrying.");
      }
      return writeClient(cmd, undefined, options.check, ctx);
    },
  }),

  defineTool({
    name: "list_dot1x_clients",
    title: "List 802.1X Supplicant Clients",
    annotations: READ,
    description:
      "Lists all 802.1X supplicant client entries configured on the device (`/interface dot1x client print`). " +
      "Optionally filters by interface name (`interface_filter`), authentication status string " +
      "(`status_filter`, e.g. `'authenticated'`, `'authenticating'`), or disabled state (`disabled_only`). " +
      "Returns a table of all matching supplicant entries with their interface, EAP method, and status; " +
      "for full detail on a single entry use get_dot1x_client.",
    inputSchema: {
      interface_filter: z.string().optional(),
      status_filter: z
        .string()
        .optional()
        .describe("Match status, e.g. 'authenticated', 'authenticating'"),
      disabled_only: z.boolean().default(false),
    },
    async handler(a, ctx) {
      ctx.info("Listing dot1x clients");
      const filters: string[] = [];
      if (a.interface_filter) filters.push(`interface=${quoted(a.interface_filter)}`);
      if (a.status_filter) filters.push(`status~${quoted(a.status_filter)}`);
      if (a.disabled_only) filters.push("disabled=yes");

      const result = await executeMikrotikCommand(
        `/interface dot1x client print show-ids${whereClause(filters)}`,
        ctx,
      );
      return isEmpty(result)
        ? "No dot1x clients found matching the criteria."
        : `DOT1X CLIENTS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "get_dot1x_client",
    title: "Get 802.1X Supplicant Client Detail",
    annotations: READ,
    description:
      "Fetches full detail for a single 802.1X supplicant client entry (`/interface dot1x client print detail`). " +
      "Accepts either an interface name (e.g. `'ether3'`) or a RouterOS `.id` string (e.g. `'*1'`) from " +
      "list_dot1x_clients as `client_id`. " +
      "Returns the complete supplicant configuration including EAP method, identity, certificate, and current " +
      "authentication status. For a bulk view of all entries use list_dot1x_clients.",
    inputSchema: {
      client_id: dot1xId,
    },
    async handler(a, ctx) {
      const probe = new Cmd(`${path} print detail show-ids where`).set(
        a.client_id.startsWith("*") ? ".id" : "interface",
        a.client_id,
      );
      const result = await executeMikrotikCommand(probe.build(), ctx);
      return isEmpty(result)
        ? `Dot1x client '${a.client_id}' not found.`
        : `DOT1X CLIENT DETAILS:\n\n${redactSecrets(result)}`;
    },
  }),

  defineTool({
    name: "update_dot1x_client",
    title: "Update 802.1X Supplicant Client",
    annotations: WRITE_IDEMPOTENT,
    description:
      "Modifies an existing 802.1X supplicant client entry (`/interface dot1x client set`) identified by " +
      "interface name or RouterOS `.id` from list_dot1x_clients. `client_id` accepts an interface name " +
      "(e.g. `'ether3'`) or a `.id` string starting with `'*'`. Only supplied fields are changed; " +
      'pass `comment=""` to clear the comment. ' +
      "Returns the updated entry's full detail after the change. To add a new supplicant entry use add_dot1x_client; " +
      "to delete one use remove_dot1x_client.",
    inputSchema: {
      ...fields,
      client_id: dot1xId,
      unset: z
        .array(reset)
        .optional()
        .describe("Clear comment, anonymous_identity, certificate or password."),
    },
    async handler(a, ctx) {
      if (a.check_certificate !== undefined) {
        const error = await checkCertificateVersion(ctx.device);
        if (error) return error;
      }
      const options = clientOptions(a);
      if (typeof options === "string") return options;
      if (!options.args) return "No updates specified.";
      const id = await resolveDot1x(path, a.client_id, ctx);
      if (!id) return "Error: 802.1X client not found or ambiguous. Refresh the listing.";
      return writeClient(
        new Cmd(`${path} set`).set("numbers", id).raw(options.args),
        id,
        options.check,
        ctx,
      );
    },
  }),

  defineTool({
    name: "remove_dot1x_client",
    title: "Remove 802.1X Supplicant Client",
    annotations: DESTRUCTIVE,
    description:
      "Removes an 802.1X supplicant client entry (`/interface dot1x client remove`) identified by interface " +
      "name or RouterOS `.id` from list_dot1x_clients. `client_id` accepts an interface name (e.g. `'ether3'`) " +
      "or a `.id` string starting with `'*'`. Resolves one stable ID before deletion and verifies its absence afterwards. Permanently stops 802.1X authentication on that interface; " +
      "to temporarily halt authentication without deleting the entry use update_dot1x_client with `disabled=true`.",
    inputSchema: {
      client_id: dot1xId,
    },
    async handler(a, ctx) {
      return removeDot1x(path, a.client_id, ctx);
    },
  }),
];
