import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { executeMikrotikCommand } from "../core/connector";
import type { ToolContext } from "../core/context";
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
function verifySample(file: string, offset: number, legacy: boolean, action: string) {
  const rows = new Cmd("/file find where").set("name", file).raw("and").set("type", ".txt file");
  const read = new Cmd("/file read")
    .set("file", file)
    .set("offset", offset)
    .set("chunk-size", 2048)
    .raw("as-value");
  const data = legacy
    ? `[:pick [/file get $rows contents] ${offset} (${offset}+2048)]`
    : `([${read.build()}]->"data")`;
  // Blink has no measurement fields. Its header only proves that RouterOS wrote the file.
  const transfer = action.endsWith("/download") || action.endsWith("/install");
  const evidence = transfer
    ? "\\n[ ]*status:[ ]*[^ \\t\\n\\r]"
    : action === "/disk/blink"
      ? "^# .* by RouterOS "
      : "\\n[ ]*[A-Za-z0-9.-]+:[ ]*[^ \\t\\n\\r]";
  const checkStatus = transfer || action.endsWith("/firmware-upgrade");
  return new Cmd(`:local rows [${rows.build()}];`)
    .raw(`:if ([:len $rows]=1) do={ :local sz [/file get $rows size]; :if ($sz>${offset}) do={`)
    .raw(`:local body ${data};`)
    .raw(
      checkStatus
        ? ':if ([:tostr $body]~"\\n[ ]*status:[ ]*(ERROR|[Ff]ailed|[Ff]ailure|[Ee]rror|[Ii]nterrupted|could not|Could not|not supported|[Uu]nable to|[Nn]ot enough|[Dd]enied|[Rr]ejected|[Uu]navailable|[Cc]ancell?ed)") do={ :put "failed" } else={'
        : undefined,
    )
    .raw(`:if ([:tostr $body]~"${evidence}") do={ :put $sz }`)
    .raw(checkStatus ? "}" : undefined)
    .raw("} }")
    .build();
}

export const diagnosticPath = dataPath
  .refine((v) => v.endsWith(".txt"), "Use a relative .txt path.")
  .describe(
    "New .txt file inside an existing router directory, or an existing .txt file for append.",
  );

export const saveDiagnosticFile = defineTool({
  name: "save_routeros_diagnostic",
  title: "Save one RouterOS diagnostic sample",
  annotations: DANGEROUS,
  description:
    "Write one native monitor, traffic, dashboard, PPP modem, IPv4 route or system check snapshot to a private .txt file on the router. PPP info waits up to three seconds for a populated sample. Use file_output.columns from describe_routeros_fields for PPP. Use append only for an existing text file. A saved route result can have failed status. System checks can show initial progress and do not establish installation integrity or update availability. Native output may contain comments and device identifiers. No upload.",
  inputSchema: {
    action: z.enum([...diagnosticFileActions.keys()]),
    file: diagnosticPath,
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
    const ppp = action === "/interface/ppp-client/info";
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
      (ppp || action === "/interface/pwr-line/monitor" || action === "/user-manager/user/monitor"
        ? allowed
        : undefined);
    if (
      fields &&
      (new Set(fields).size !== fields.length || fields.some((k) => !allowed.includes(k)))
    )
      return "Error: Choose distinct public columns supported by this diagnostic.";
    const legacy = await isRouterOS6(ctx);
    if (fields) {
      const args = legacy
        ? undefined
        : await inspectArguments(action, ctx, true).catch(() => undefined);
      if (!args?.has("proplist"))
        return "Error: Column selection is unavailable on this router. Nothing written.";
      if (
        ppp &&
        ![
          "number",
          "duration",
          "interval",
          "do",
          "once",
          "file",
          ...(append ? ["append"] : []),
        ].every((k) => args.has(k))
      )
        return "Error: PPP file sampling is unavailable on this router. Nothing written.";
    }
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
    const cmd = new Cmd(path)
      .raw(interfaces ? `${wifi ? "interface=" : ""}${trafficTargets(interfaces)}` : undefined)
      .opt("dst-ip", a.dst_ip)
      .opt("src-ip", a.src_ip)
      .opt(ppp ? "number" : "numbers", id)
      .raw("once")
      .opt("proplist", fields?.join(","))
      .set("file", file)
      .raw(append ? "append" : undefined);
    const waitFor =
      ppp && id && fields
        ? {
            command: new Cmd(path)
              .set("number", id)
              .set("duration", "3s")
              .set("interval", "1s")
              .set("proplist", fields.join(",")),
            // After a find, unreported RSRQ and SINR can be booleans in the RouterOS callback.
            ready: fields
              .map((k) =>
                ["rsrp", "rsrq", "sinr"].includes(k)
                  ? `([:typeof $"${k}"]="num")`
                  : `(([:typeof $"${k}"]="str") and ([:len [:tostr $"${k}"]]>0))`,
              )
              .join(" or "),
          }
        : undefined;
    return writeDiagnosticFile(cmd, ctx, { action, file, append, legacy, checks, waitFor });
  },
});

/** Use the same path and file mode checks before maintenance and at the write. */
function diagnosticTarget(file: string, append: boolean, checks: string[]) {
  const slash = file.lastIndexOf("/");
  if (slash >= 0) {
    const parent = new Cmd("/file find where")
      .set("name", file.slice(0, slash))
      .raw("and (type=directory or type=disk)");
    checks.push(`([:len [${parent.build()}]]=1)`);
  }
  const dest = new Cmd("/file find where").set("name", file);
  const guard = (rows: string) => [...checks, `([:len ${rows}]=${append ? 1 : 0})`].join(" and ");
  return { dest, guard };
}

/** Reject an unusable file before changing the update channel or queuing board firmware. */
export async function canWriteDiagnostic(file: string, append: boolean, ctx: ToolContext) {
  const { dest, guard } = diagnosticTarget(file, append, []);
  if (append) dest.raw("and").set("type", ".txt file");
  const check = new Cmd(`:put (${guard(`[${dest.build()}]`)})`);
  return (await executeMikrotikCommand(check.build(), ctx)).trim() === "true";
}

/** Bind the original size to the same guarded write that produces new output. */
function diagnosticWrite(cmd: Cmd, file: string, append: boolean, checks: string[]) {
  const { dest, guard } = diagnosticTarget(file, append, checks);
  const write = new Cmd(`:local rows [${dest.build()}];`)
    .raw(`:if (${guard("$rows")}) do={`)
    .raw(
      append
        ? ':if ([/file get $rows type]!=".txt file") do={ :set receipt "guard" } else={ :local prev [/file get $rows size];'
        : ":local prev 0;",
    )
    .raw(cmd.build())
    .raw('; :set receipt ("saved:" . $prev)')
    .raw(append ? "}" : undefined)
    .raw('} else={ :set receipt "guard" }')
    .build();
  return { dest, guard, write };
}

export const progressFileOptions = {
  progress_file: diagnosticPath
    .optional()
    .describe(
      "Private .txt progress log on the router. Repeat its name at the end of confirm_target. Can interrupt a disk copy.",
    ),
  append: z
    .boolean()
    .optional()
    .describe("Append to an existing progress_file. Add a space and append to confirm_target."),
};

/** Redirect only native progress and keep the original offset for verification. */
export function progressFileCommand(cmd: Cmd, file: string, append = false) {
  cmd.set("file", file).raw(append ? "append" : undefined);
  const { write } = diagnosticWrite(cmd, file, append, []);
  return new Cmd(':local receipt "empty";').raw(write).raw("; :put $receipt");
}

export const confirmedLogOptions = {
  progress_file: diagnosticPath
    .optional()
    .describe("Private .txt progress log on the router. A log alone does not establish issuance."),
  append: z.boolean().optional().describe("Append to an existing progress_file."),
  confirm_file: z
    .string()
    .optional()
    .describe("Repeat progress_file exactly. For append add a space and append."),
};

export const privateSampleOptions = {
  ...confirmedLogOptions,
  progress_file: diagnosticPath
    .optional()
    .describe(
      "Private .txt progress sample on this router. Confirm with confirm_file. The receipt cannot verify completion.",
    ),
};

/** Require a distinct acknowledgement before writing a private progress log. */
export function progressLogError(a: z.infer<z.ZodObject<typeof confirmedLogOptions>>) {
  if (!a.progress_file) {
    if (a.append !== undefined || a.confirm_file !== undefined)
      return "Error: append and confirm_file require progress_file.";
  } else if (a.confirm_file !== `${a.progress_file}${a.append ? " append" : ""}`)
    return "Error: Confirm the progress filename and append mode.";
}

/** Preserve the original offset when RouterOS raises a background-work error after the first frame. */
export async function certificateLog(
  cmd: Cmd,
  ctx: ToolContext,
  file: string,
  append = false,
  checks: string[] = [],
) {
  cmd.set("file", file).raw(append ? "append" : undefined);
  const request = new Cmd(":do {").raw(cmd.build()).raw('} on-error={ :put "interrupted" }');
  const { write } = diagnosticWrite(request, file, append, checks);
  const script = new Cmd(':local receipt "empty";').raw(write).raw("; :put $receipt");
  const result = (await executeMikrotikCommand(script.build(), ctx, { maxMs: 60000 })).trim();
  if (result === "guard")
    return "Error: Verify the certificate target, directory and file mode. Nothing requested.";
  const receipt = /^(?:interrupted\r?\n)?(saved:\d+)$/.exec(result)?.[1];
  if (!receipt) return "";
  const progress = await readFileProgress(file, receipt, ctx, "certificate");
  if (result.startsWith("interrupted") && progress !== "pending") return "";
  return ["done", "pending", "working", "failed", "migration"].includes(progress) ? progress : "";
}

/** Confirm a new pairing, provisioning or renewal sample without returning account or subscriber data. */
export async function privateSample(
  request: Cmd,
  ctx: ToolContext,
  file: string,
  kind: "pairing" | "provision" | "renew",
  asValue?: boolean,
) {
  try {
    const receipt = (
      await executeMikrotikCommand(request.build(), ctx, {
        maxMs: kind === "pairing" ? 30000 : 60000,
      })
    ).trim();
    if (receipt === "guard")
      return "Error: Check the log directory and append mode. No operation requested.";
    if ((await readFileProgress(file, receipt, ctx, kind)) === "sample")
      return asValue
        ? JSON.stringify({ file, sample_only: true, verified: false })
        : "Private progress sample saved. Verify the operation separately before retrying.";
  } catch {
    // Transport errors can echo the command, including a one-time code or account credentials.
  }
  return "Error: Progress unconfirmed. Verify the operation and private log before retrying.";
}

/** Read the final progress line only from this request, without exposing profile data or earlier entries. */
export async function readFileProgress(
  file: string,
  receipt: string,
  ctx: ToolContext,
  kind:
    | "transfer"
    | "certificate"
    | "device-mode"
    | "cloud"
    | "pairing"
    | "provision"
    | "renew"
    | "throughput"
    | "ping-speed" = "transfer",
) {
  const before = Number(/^saved:(\d+)$/.exec(receipt)?.[1]);
  if (!Number.isSafeInteger(before)) return "";
  const rows = new Cmd("/file find where").set("name", file).raw("and").set("type", ".txt file");
  const read = new Cmd("/file read")
    .set("file", file)
    .raw("offset=$start chunk-size=2048 as-value");
  const safe = quoted(
    "^ *(status: [0-9]+ / [0-9]+ [(][0-9]+%[)]|progress: (config 'ovpn-import[0-9]+' (was imported successfully|import completed with warnings(, please see system log)?)|ovpn client configuration 'client[0-9]+[.]ovpn' file exported)) *$",
  );
  const sample = kind === "throughput" || kind === "ping-speed";
  const privateStatus = kind === "pairing" || kind === "provision" || kind === "renew";
  const data =
    (sample || kind === "certificate" || kind === "cloud" || kind === "renew") &&
    (await isRouterOS6(ctx))
      ? "[:pick [/file get $rows contents] $start $sz]"
      : `([${read.build()}]->"data")`;
  const cloudStatus = quoted("^ *status: (working[.][.][.]|finished) *$");
  const metric =
    kind === "ping-speed"
      ? "^ *(current|average):"
      : kind === "pairing"
        ? "^ *state:"
        : "^ *status:";
  const accepted = quoted(
    kind === "pairing"
      ? "^ *state: (server discovery|client discovery|pairing|paired|waiting for confirmation) *$"
      : "^ *status: (connecting|contacting|downloading|provisioning|installing|working[.][.][.]|in progress|completed|finished|done) *$",
  );
  const verify = new Cmd(`:local rows [${rows.build()}];`)
    .raw(`:if ([:len $rows]=1) do={ :local sz [/file get $rows size]; :local start ${before};`)
    // A truncated private sample can hide a rejection before the last status.
    .raw(
      privateStatus
        ? ":if (($sz>$start) and (($sz-$start)<=2048)) do={"
        : ":if ($sz>$start) do={ :if (($sz-$start)>2048) do={ :set start ($sz-2048) };",
    )
    .raw(`:local body ${data}; :local last "";`)
    .raw(kind === "cloud" || privateStatus ? ":local rejected false;" : undefined)
    .raw(sample || privateStatus ? ':local metric "";' : undefined)
    .raw(
      ':local pos [:find $body "\\n"]; :while ([:typeof $pos]="num") do={ :if ($pos>0) do={ :set last [:pick $body 0 $pos];',
    )
    .raw(
      kind === "cloud"
        ? `:if (($last~"^ *status:") and !($last~${cloudStatus})) do={ :set rejected true }`
        : undefined,
    )
    .raw(
      privateStatus
        ? `:if (($last~"^ *error: *[^ ]") or (($last~${quoted(metric)}) and !($last~${accepted}))) do={ :set rejected true };`
        : undefined,
    )
    .raw(
      sample || privateStatus
        ? `:if ($last~${quoted(metric)}) do={ :set metric $last }`
        : undefined,
    )
    .raw('}; :set body [:pick $body ($pos+1) [:len $body]]; :set pos [:find $body "\\n"] };')
    .raw(":if ([:len $body]=0) do={");
  if (privateStatus) {
    verify.raw(
      ':if ($rejected) do={ :put "rejected" } else={ :if ([:len $metric]>0) do={ :put "sample" } }',
    );
  } else if (sample) {
    const allowed =
      kind === "ping-speed"
        ? "^ *(current|average): [0-9.]+[kKMGT]?bps *$"
        : "^ *status: (connecting|running|done testing|ping|tcp download|tcp upload|udp download|udp upload|done) *$";
    verify.raw(`:if ($metric~${quoted(allowed)}) do={ :put $metric }`);
  } else if (kind === "cloud") {
    // Keep cloud error details and any download keys on the router.
    verify.raw(
      `:if ($rejected) do={ :put "rejected" } else={ :if ($last~${cloudStatus}) do={ :put $last } }`,
    );
  } else if (kind === "device-mode") {
    verify.raw(
      `:if ($last~${quoted("^ *update: turn off power in [0-9wdhms:]+ to activate changes *$")}) do={ :put $last };`,
    );
    verify.raw(':if ($last~"^ *update: too many unsuccessful attempts") do={ :put "limit" }');
  } else if (kind === "certificate") {
    // Keep domains, challenges and external account details on the router.
    verify
      .raw(`:if ($last~${quoted("^ *progress: done *$")}) do={ :put "done" };`)
      .raw(`:if ($last~${quoted("^ *progress: [-|/\\\\] *$")}) do={ :put "pending" };`)
      .raw(
        ':if ($last~"^ *progress: .error. ACME certificates have moved.*use /certificate/add-acme") do={ :put "migration" } else={ :if ($last~"^ *progress: .error.") do={ :put "failed" } };',
      )
      .raw(':if ($last~"^ *progress: .working.") do={ :put "working" }');
  } else {
    verify
      .raw(`:if ($last~${safe}) do={ :put $last };`)
      .raw(
        ':if ($last~"^ *progress: (invalid protocol value|configuration error)") do={ :put "progress: configuration error" }',
      );
  }
  const query = verify.raw("} } }").build();
  for (let attempt = 0; attempt < 7; attempt++) {
    if (attempt) await delay(250);
    const line = (await executeMikrotikCommand(query, ctx)).trim();
    if (line) return line;
  }
  return "";
}

/** Guard the destination on the router and verify only the bytes added by this command. */
export async function writeDiagnosticFile(
  cmd: Cmd,
  ctx: ToolContext,
  options: {
    action: string;
    file: string;
    append: boolean;
    legacy: boolean;
    checks: string[];
    waitFor?: { command: Cmd; ready: string };
  },
) {
  const { action, file, append, legacy, checks } = options;
  const { dest, guard, write } = diagnosticWrite(cmd, file, append, checks);
  // PPP writes the first frame even when it contains only empty labels. Save once while the modem is responding.
  const script = new Cmd(':local receipt "empty";');
  if (options.waitFor) {
    const { command, ready } = options.waitFor;
    // A missing modem can stall info. Check before polling and again at the actual write.
    if (append) dest.raw("and").set("type", ".txt file");
    script
      .raw(`:if (${guard(`[${dest.build()}]`)}) do={`)
      .raw(command.build())
      .raw(`do={ :if (($receipt="empty") and (${ready})) do={ :set receipt "pending"; ${write} } }`)
      .raw('} else={ :set receipt "guard" };')
      .raw(':put ("ppp-file=" . $receipt)');
  } else script.raw(write).raw("; :put $receipt");
  try {
    const output = (await executeMikrotikCommand(script.build(), ctx, { maxMs: 15000 })).trim();
    if (commandUnsupported(output)) return "Error: Diagnostic command unavailable on this router.";
    const receipt = options.waitFor ? /(?:^|\n)ppp-file=(\S+)$/.exec(output)?.[1] : output;
    if (!receipt) return unconfirmed;
    if (receipt === "empty") return "Error: No populated PPP modem sample. Nothing written.";
    if (receipt === "guard")
      return "Error: Check the target, parent directory and file mode. Nothing written.";
    const saved = /^saved:(\d+)$/.exec(receipt);
    if (!saved) return unconfirmed;
    const before = Number(saved[1]);
    if (!Number.isSafeInteger(before)) return unconfirmed;
    const verify = verifySample(file, before, legacy, action);
    // CHR 7.17 publishes new files and appended bytes late. Never resubmit the write.
    for (let attempt = 0; attempt < 7; attempt++) {
      if (attempt) await delay(250);
      const result = (await executeMikrotikCommand(verify, ctx)).trim();
      if (result === "failed")
        return action.startsWith("/system/package/update/")
          ? "Error: RouterOS reported a package update failure in the progress file."
          : "Error: Modem version check failed. Inspect the router file before retrying.";
      const size = Number(result);
      if (!Number.isSafeInteger(size) || size <= before) continue;
      if (action === "/disk/blink")
        return `Blink requested. RouterOS wrote a header to ${file}. Verify the physical LED separately.`;
      return `${append ? "Appended" : "Saved"} one sample to ${file} (${size - before} new bytes).${action.includes("/check-") || action.endsWith("/firmware-upgrade") ? " A progress sample does not confirm check completion." : ""}`;
    }
  } catch {
    return unconfirmed;
  }
  return unconfirmed;
}
