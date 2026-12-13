import { z } from "zod";
import { Cmd, looksLikeError } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import { DANGEROUS, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { globalSetFields } from "../core/routeros-config-fields";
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
];
