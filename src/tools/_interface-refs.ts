import { z } from "zod";
import { Cmd, quoted } from "../core/routeros";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
import { rowId } from "./_row-operation";

/** Resolve each exact interface or list to its ID for writes and its name for verification. */
export async function resolveInterfaceRefs(ctx: ToolContext, value: string) {
  const wanted = value
    .split(",")
    .map((item) => (rowId.safeParse(item).success ? item.toUpperCase() : item));
  const read = new Cmd(
    `:local wanted {${wanted.map(quoted).join(";")}}; :local found [:toarray ""];`,
  )
    .raw(
      ':foreach row in=([/interface print as-value proplist=name],[/interface list print as-value proplist=name]) do={ :local id [:tostr ($row->".id")]; :local n ($row->"name");',
    )
    .raw(
      ':if (([:typeof [:find $wanted $id]]="num") || ([:typeof [:find $wanted $n]]="num")) do={ :set ($found->$id) $n } }; :put [:serialize to=json options=json.no-string-conversion value=$found]',
    );
  try {
    const found = z
      .record(rowId, z.string().regex(/^[^,]+$/))
      .parse(JSON.parse(await executeMikrotikCommand(read.build(), ctx)));
    const rows = Object.entries(found);
    const ids: string[] = [],
      names: string[] = [];
    for (const entry of wanted) {
      const matches = rows.filter(([id, name]) => id === entry || name === entry);
      if (matches.length !== 1) return;
      ids.push(matches[0]![0]);
      names.push(matches[0]![1]);
    }
    return { ids: ids.join(","), names: names.join(",") };
  } catch {
    return undefined;
  }
}
