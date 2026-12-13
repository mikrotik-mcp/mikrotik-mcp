import { stateMenus, moveMenus, monitorMenus } from "../core/routeros-menus";
import { redactSecrets } from "../utils";
import { listItemIds } from "./_resolve-rule-id";
/** Fixed RouterOS table operations. No arbitrary menus, selectors or CLI fragments. */
import { z } from "zod";
import { Cmd, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { READ, DESTRUCTIVE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import type { ToolContext } from "../core/context";

const stableId = z
  .string()
  .regex(/^\*[0-9A-Fa-f]+$/)
  .describe("Stable .id from a fresh device listing, never a row number");
function cliMenu(menu: string) {
  return `/${menu.slice(1).replaceAll("/", " ")}`;
}
async function countById(path: string, id: string, ctx: ToolContext, disabled?: boolean) {
  const check = new Cmd(`${path} print count-only where`).set(".id", id);
  if (disabled !== undefined) check.raw("and").bool("disabled", disabled);
  const result = (await executeMikrotikCommand(check.build(), ctx)).trim();
  return result === "1" ? 1 : result === "0" ? 0 : null;
}

const stateInput = {
  menu: z.enum(stateMenus),
  id: stableId,
  enabled: z.boolean(),
  confirm: z.boolean(),
};
const moveInput = {
  menu: z.enum(moveMenus),
  id: stableId,
  before_id: stableId,
  confirm: z.boolean(),
};
const monitorInput = {
  menu: z.enum(monitorMenus),
  id: stableId.optional(),
};
const singletonMenus = new Set<string>([
  "/ip/traffic-flow",
  "/queue",
  "/radius/incoming",
  "/system/resource",
  "/user-manager",
]);
export const itemTools: ToolModule = [
  defineTool({
    name: "set_routeros_item_enabled",

    title: "Enable or Disable a RouterOS Table Entry",
    annotations: DESTRUCTIVE,
    description:
      "Toggle one entry in a supported menu, including interface lists, Wi-Fi access rules, DNS adlists, DHCP servers, routing and IP services. Confirm the ID, device and menu first. Changes can interrupt connectivity. Checks disabled state before and after the operation.",
    inputSchema: stateInput,
    async handler(input, ctx) {
      const a = z.object(stateInput).parse(input);
      if (!a.confirm) return "Error: Explicit confirmation required.";
      const path = cliMenu(a.menu);
      if ((await countById(path, a.id, ctx)) !== 1) return "Error: Target missing or inaccessible.";
      const previous = await countById(path, a.id, ctx, !a.enabled);
      if (previous === null) return "Error: Could not determine current state.";
      if (previous === 1) return "Entry already in requested state.";
      const write = new Cmd(path + (a.enabled ? " enable" : " disable")).set("numbers", a.id);
      if (looksLikeError(await executeMikrotikCommand(write.build(), ctx)))
        return "Error: RouterOS rejected the state change.";
      return (await countById(path, a.id, ctx, !a.enabled)) === 1
        ? "Entry state verified."
        : "Error: State change unconfirmed. Refresh before retrying.";
    },
  }),
  defineTool({
    name: "move_routeros_item",

    title: "Move a RouterOS Entry Before Another",
    annotations: DESTRUCTIVE,
    description:
      "Reorder one item using two stable IDs from the same supported ordered table. Covers simple queues, DNS static, bridge ports, VRFs, routing rules and filters, IPsec policies, Wi-Fi access lists and more. Can change policy precedence. Verifies adjacency after moving.",
    inputSchema: moveInput,
    async handler(input, ctx) {
      const a = z.object(moveInput).parse(input);
      if (!a.confirm || a.id.toUpperCase() === a.before_id.toUpperCase())
        return "Error: Confirm two distinct IDs.";
      const path = cliMenu(a.menu);
      const position = async () => {
        const ids = (await listItemIds(path, ctx)).map((s) => s.toUpperCase());
        const from = ids.indexOf(a.id.toUpperCase()),
          to = ids.indexOf(a.before_id.toUpperCase());
        if (from < 0 || to < 0) return "missing";
        return from + 1 === to ? "adjacent" : "different";
      };
      const initial = await position();
      if (initial === "missing") return "Error: An ID is missing. Refresh the table.";
      if (initial === "adjacent") return "Order already correct.";
      const cmd = new Cmd(`${path} move`).set("numbers", a.id).set("destination", a.before_id);
      if (looksLikeError(await executeMikrotikCommand(cmd.build(), ctx)))
        return "Error: RouterOS rejected the move.";
      return (await position()) === "adjacent"
        ? "New order verified."
        : "Error: Order not confirmed. Inspect before retrying.";
    },
  }),
  defineTool({
    name: "monitor_routeros_item",

    title: "Read one RouterOS monitor snapshot",
    annotations: READ,
    description:
      "Read one bounded monitor once sample. Omit id for /ip/traffic-flow, /queue, /radius/incoming, /system/resource, /user-manager. For all other supported menus provide exactly one .id. For an OpenVPN client use monitor_ovpn_client.",
    inputSchema: monitorInput,
    async handler({ menu, id }, ctx) {
      const path = cliMenu(menu);
      const cmd = new Cmd(`${path} monitor`);
      if (singletonMenus.has(menu)) {
        if (id !== undefined) return "Error: This menu takes no item ID.";
      } else {
        if (!id || (await countById(path, id, ctx)) !== 1)
          return "Error: A unique item ID is required.";
        cmd.set("numbers", id);
      }
      const result = await executeMikrotikCommand(cmd.raw("once").build(), ctx, { maxMs: 10000 });
      return looksLikeError(result) || !result.trim()
        ? "Error: RouterOS returned no usable monitor sample."
        : redactSecrets(result);
    },
  }),
];
