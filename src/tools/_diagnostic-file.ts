import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import { DANGEROUS, defineTool } from "../core/registry";
import { Cmd, quoted, commandUnsupported } from "../core/routeros";
import { diagnosticFileActions } from "../core/routeros-menus";
import { isRouterOS6 } from "../core/routeros-v6";
import { dataPath } from "../core/schema";
import { monitorOptions, trafficTargets } from "./_monitor";
import { rowId } from "./_row-operation";
import { inspectArguments } from "./_checked-write";

const unconfirmed =
  "Error: Diagnostic file contents unconfirmed. Inspect the router file before retrying.";

/** Check for a measurement beyond the RouterOS header without returning file contents. */
function verifySample(file: string, offset: number, legacy: boolean) {
  const rows = new Cmd("/file find where").set("name", file).raw("and").set("type", ".txt file");
  const read = new Cmd("/file read")
    .set("file", file)
    .set("offset", offset)
    .set("chunk-size", 2048)
    .raw("as-value");
  const data = legacy
    ? `[:pick [/file get $rows contents] ${offset} (${offset}+2048)]`
    : `([${read.build()}]->"data")`;
  return new Cmd(`:local rows [${rows.build()}];`)
    .raw(`:if ([:len $rows]=1) do={ :local sz [/file get $rows size]; :if ($sz>${offset}) do={`)
    .raw(`:local body ${data};`)
    .raw(':if ([:tostr $body]~"\\n[ ]*[A-Za-z0-9.-]+:") do={ :put $sz } } }')
    .build();
}

export const saveDiagnosticFile = defineTool({
  name: "save_routeros_diagnostic",
  title: "Save one RouterOS diagnostic sample",
  annotations: DANGEROUS,
  description:
    "Write one native monitor, traffic, dashboard, IPv4 route or system check snapshot to a private .txt file on the router. Use append only for an existing text file. A saved route result can have failed status. System checks can show initial progress and do not establish installation integrity or update availability. Native output may contain comments and device identifiers. No upload.",
  inputSchema: {
    action: z.enum([...diagnosticFileActions.keys()]),
    file: dataPath
      .refine((v) => v.endsWith(".txt"), "Use a relative .txt path.")
      .describe(
        "New .txt file inside an existing router directory, or an existing .txt file for append.",
      ),
    append: z.boolean().default(false),
    confirm_target: z
      .string()
      .describe(
        "Repeat the exact action, a space, and the filename. For append add a space and append.",
      ),
    id: rowId
      .optional()
      .describe(
        "One stable .id for a row monitor, including disk traffic. Omit for global checks.",
      ),
    interfaces: z
      .array(z.string().trim().min(1).max(128))
      .min(1)
      .max(10)
      .optional()
      .describe(
        "Exact names or stable .ids. Required for /interface/monitor-traffic. Omit for all Wi-Fi interfaces on /interface/wifi/dashboard/show.",
      ),
    dst_ip: z.ipv4().optional().describe("Destination required only for /ip/route/check."),
    src_ip: z.ipv4().optional().describe("Optional source only for /ip/route/check."),
    proplist: monitorOptions.proplist,
  },
  async handler(a, ctx) {
    const { action, id, interfaces, file, append } = a;
    if (a.confirm_target !== `${action} ${file}${append ? " append" : ""}`)
      return "Error: Confirm the exact diagnostic action, file and append mode.";
    const spec = diagnosticFileActions.get(action)!;
    const wifi = action === "/interface/wifi/dashboard/show";
    if (action === "/ip/route/check" ? !a.dst_ip : a.dst_ip || a.src_ip)
      return "Error: Supply dst_ip and optional src_ip only for /ip/route/check.";
    if (spec.selector === "interfaces") {
      if (
        id ||
        (!interfaces && !wifi) ||
        (interfaces && new Set(interfaces).size !== interfaces.length)
      )
        return "Error: Supply distinct interface names or IDs only.";
    } else if (interfaces || (spec.singleton ? id : !id))
      return "Error: Supply one .id only for row monitors.";
    const allowed = spec.values.split(" ");
    // Omitted fields can expose PLC keys or per-user RADIUS attributes in native output.
    const fields: string[] | undefined =
      a.proplist ??
      (action === "/interface/pwr-line/monitor" || action === "/user-manager/user/monitor"
        ? allowed
        : undefined);
    if (
      fields &&
      (new Set(fields).size !== fields.length || fields.some((k) => !allowed.includes(k)))
    )
      return "Error: Choose distinct public columns supported by this diagnostic.";
    const legacy = await isRouterOS6(ctx);
    if (
      fields &&
      (legacy ||
        !(await inspectArguments(action, ctx, true).catch(() => undefined))?.has("proplist"))
    )
      return "Error: Column selection is unavailable on this router. Nothing written.";
    const path = `/${action.slice(1).replaceAll("/", " ")}`;
    const base = wifi ? "/interface wifi" : path.slice(0, path.lastIndexOf(" "));
    const checks: string[] = [];
    if (wifi && !interfaces) checks.push("([:len [/interface wifi find]]>0)");
    for (const target of interfaces ?? (id ? [id] : [])) {
      const match = new Cmd(`${base} find where`);
      if (rowId.safeParse(target).success) match.set(".id", target);
      else match.raw(`name=${quoted(target)}`);
      checks.push(`([:len [${match.build()}]]=1)`);
    }
    const slash = file.lastIndexOf("/");
    if (slash >= 0) {
      const parent = new Cmd("/file find where")
        .set("name", file.slice(0, slash))
        .raw("and (type=directory or type=disk)");
      checks.push(`([:len [${parent.build()}]]=1)`);
    }
    const dest = new Cmd("/file find where").set("name", file);
    checks.push(`([:len $rows]=${append ? 1 : 0})`);
    const cmd = new Cmd(path)
      .raw(interfaces ? `${wifi ? "interface=" : ""}${trafficTargets(interfaces)}` : undefined)
      .opt("dst-ip", a.dst_ip)
      .opt("src-ip", a.src_ip)
      .opt("numbers", id)
      .raw("once")
      .opt("proplist", fields?.join(","))
      .set("file", file)
      .raw(append ? "append" : undefined);
    const script = new Cmd(`:local rows [${dest.build()}];`)
      .raw(`:if (${checks.join(" and ")}) do={`)
      .raw(
        append
          ? ':if ([/file get $rows type]!=".txt file") do={ :put "guard" } else={ :local prev [/file get $rows size];'
          : ":local prev 0;",
      )
      .raw(cmd.build())
      .raw('; :put ("saved:" . $prev)')
      .raw(append ? "}" : undefined)
      .raw('} else={ :put "guard" }')
      .build();
    try {
      const receipt = (await executeMikrotikCommand(script, ctx, { maxMs: 15000 })).trim();
      if (commandUnsupported(receipt))
        return "Error: Diagnostic command unavailable on this router.";
      if (receipt === "guard")
        return "Error: Check the target, parent directory and file mode. Nothing written.";
      const saved = /^saved:(\d+)$/.exec(receipt);
      if (!saved) return unconfirmed;
      const before = Number(saved[1]);
      if (!Number.isSafeInteger(before)) return unconfirmed;
      const verify = verifySample(file, before, legacy);
      // CHR 7.17 publishes new files and appended bytes late. Never resubmit the write.
      for (let attempt = 0; attempt < 7; attempt++) {
        if (attempt) await delay(250);
        const size = Number((await executeMikrotikCommand(verify, ctx)).trim());
        if (Number.isSafeInteger(size) && size > before)
          return `${append ? "Appended" : "Saved"} one sample to ${file} (${size - before} new bytes).${action.includes("/check-") ? " A progress sample does not confirm check completion." : ""}`;
      }
    } catch {
      return unconfirmed;
    }
    return unconfirmed;
  },
});
