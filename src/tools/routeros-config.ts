import { rowAddFields, rowSetFields, globalSetFields } from "../core/routeros-config-fields";
import type { ToolContext } from "../core/context";
import { z } from "zod";
import { Cmd, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { DANGEROUS, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import type { FieldMap, FieldList } from "../core/routeros-config-fields";

function menuOf(map: FieldMap) {
  return z.enum(Object.keys(map) as [string, ...string[]]);
}
const properties = z
  .record(
    z.string().regex(/^[a-z0-9][a-z0-9.-]*$/),
    z.union([z.string().max(4096), z.number().finite(), z.boolean()]),
  )
  .optional()
  .describe(
    "RouterOS field names and scalar values. Omit to inspect available fields. Use booleans for switches.",
  );
function fieldsOf(spec: FieldList) {
  return { values: spec.values?.split(" ") ?? [], switches: spec.switches?.split(" ") ?? [] };
}
function preview(menu: string, spec: FieldList) {
  return JSON.stringify({
    menu,
    ...fieldsOf(spec),
    note: "Field names only. Check the target RouterOS version for required combinations and valid values. No command executed.",
  });
}
function applyFields(cmd: Cmd, spec: FieldList, changes: NonNullable<z.infer<typeof properties>>) {
  const { values, switches } = fieldsOf(spec);
  const entries = Object.entries(changes);
  if (!entries.length) return "Error: Supply at least one property.";
  for (const [key, value] of entries) {
    if (switches.includes(key)) {
      if (typeof value !== "boolean") return `Error: Expected a boolean for ${key}.`;
      cmd.bool(key, value);
    } else if (values.includes(key)) {
      if (typeof value === "boolean") return `Error: Expected a string or number for ${key}.`;
      cmd.set(key, value);
    } else
      return "Error: Property is unavailable for this menu. Omit properties to inspect accepted fields.";
  }
  return null;
}
function cli(menu: string) {
  return `/${menu.slice(1).replaceAll("/", " ")}`;
}
const settingsInput = {
  menu: menuOf(globalSetFields),
  properties,
  confirm_menu: z
    .string()
    .optional()
    .describe("Repeat the exact menu path to confirm this operation."),
};

const stableId = z.string().regex(/^\*[0-9A-Fa-f]+$/);
const rowInput = {
  menu: menuOf(rowSetFields),
  id: stableId.optional().describe("Stable .id, required for changes."),
  properties,
  confirm_target: z
    .string()
    .optional()
    .describe("Confirm by repeating the menu, a space and the stable ID."),
};
async function exists(path: string, id: string, ctx: ToolContext) {
  const count = new Cmd(`${path} print count-only where`).set(".id", id);
  return (await executeMikrotikCommand(count.build(), ctx)).trim() === "1";
}

const createInput = {
  menu: menuOf(rowAddFields),
  properties,
  confirm_menu: z.string().optional().describe("Repeat the selected menu to confirm creation."),
};
export const routerConfigTools: ToolModule = [
  defineTool({
    name: "configure_routeros_settings",

    title: "Configure a RouterOS singleton",
    annotations: DANGEROUS,
    description:
      "Change supported global settings, e.g. /user/settings, DHCP server defaults, SNMP, IPv6 ND, Wi-Fi CAP or bridge settings. First supply only menu to see the allowed properties without device I/O. Confirm the exact menu after operator review. May affect management access. Never put secrets in these fields.",
    inputSchema: settingsInput,
    async handler(input, ctx) {
      const { menu, properties: changes, confirm_menu } = z.object(settingsInput).parse(input);
      const spec = globalSetFields[menu]!;
      if (changes === undefined) return preview(menu, spec);
      if (confirm_menu !== menu) return "Error: Confirm the exact settings menu.";
      const cmd = new Cmd(`${cli(menu)} set`);
      const problem = applyFields(cmd, spec, changes);
      if (problem) return problem;
      const result = await executeMikrotikCommand(cmd.build(), ctx);
      return looksLikeError(result)
        ? "Error: RouterOS rejected the settings."
        : "Settings accepted. Read the menu again to verify effective values.";
    },
  }),
  defineTool({
    name: "edit_routeros_item",

    title: "Edit one existing RouterOS configuration row",
    annotations: DANGEROUS,
    description:
      "Edit only selected properties of one row in a supported menu. Supply only menu for the accepted field names. Check the router and stable .id, then confirm the exact pair. Can disrupt forwarding, services and management access. Excludes free-form scripts and credentials.",
    inputSchema: rowInput,
    async handler(input, ctx) {
      const { menu, id, properties: changes, confirm_target } = z.object(rowInput).parse(input);
      const spec = rowSetFields[menu]!;
      if (changes === undefined) return preview(menu, spec);
      if (!id || confirm_target !== `${menu} ${id}`)
        return "Error: Confirm the exact menu and row ID.";
      const path = cli(menu);
      const cmd = new Cmd(`${path} set`).set("numbers", id);
      const problem = applyFields(cmd, spec, changes);
      if (problem) return problem;
      if (!(await exists(path, id, ctx))) return "Error: Expected a single accessible row.";
      const raw = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(raw)) return "Error: RouterOS rejected the edit.";
      if (!(await exists(path, id, ctx)))
        return "Error: Row unavailable after edit. Refresh before retrying.";
      return "Edit accepted. Row still present. Read the row to check effective values.";
    },
  }),
  defineTool({
    name: "add_routeros_item",

    title: "Create a single RouterOS configuration row",
    annotations: DANGEROUS,
    description:
      "Create one record in a supported menu such as a DNS forwarder, DHCP option, bridge VLAN or routing table entry. Supply only menu for the allowed fields. Check required fields and avoid duplicates before confirming. Does not accept command text, copy-from or arbitrary selectors.",
    inputSchema: createInput,
    async handler(input, ctx) {
      const { menu, properties: changes, confirm_menu } = z.object(createInput).parse(input);
      const spec = rowAddFields[menu]!;
      if (changes === undefined) return preview(menu, spec);
      if (confirm_menu !== menu) return "Error: Confirm the exact menu before adding a row.";
      const path = cli(menu);
      const cmd = new Cmd(`${path} add`);
      const problem = applyFields(cmd, spec, changes);
      if (problem) return problem;
      const reply = (
        await executeMikrotikCommand(new Cmd(":put").raw(`[${cmd.build()}]`).build(), ctx)
      ).trim();
      if (looksLikeError(reply))
        return "Error: RouterOS rejected creation. Check the table before retrying.";
      const id = stableId.safeParse(reply);
      if (!id.success || !(await exists(path, id.data, ctx)))
        return "Error: Creation unconfirmed. Check the table before retrying to avoid duplicates.";
      return `Created and verified ${id.data} in ${menu}.`;
    },
  }),
];
