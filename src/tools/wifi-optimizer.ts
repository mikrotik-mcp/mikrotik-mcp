/**
 * Wi-Fi Optimizer — "fix my Wi-Fi" as a scan-and-tune workflow. Runs a RouterOS
 * frequency usage survey on a (legacy `/interface wireless`) radio, finds the
 * least-congested channel, and optionally applies it — with a before/after note.
 *
 * The pure `pickBestFrequency` is unit-tested; the tool wires survey + apply.
 */
import { z } from "zod";
import { routerOSDurationNanos } from "../core/routeros-time";
import { executeMikrotikCommand } from "../core/connector";
import { projectedRows } from "./_projected-rows";
import type { ToolContext } from "../core/context";
import { DANGEROUS, READ, WRITE, defineTool } from "../core/registry";
import type { ToolModule } from "../core/registry";
import { Cmd, looksLikeError, quoted, quoteValue } from "../core/routeros";

/** The least-congested (freq, usage%) from `/interface wireless frequency-monitor`. */
export function pickBestFrequency(monitor: string): { frequency: number; usePct: number } | null {
  const cands: { frequency: number; usePct: number }[] = [];
  for (const line of monitor.split("\n")) {
    const f = line.match(/\b(2[34]\d{2}|5\d{3}|6\d{3})\b/); // 2.4 / 5 / 6 GHz
    const u = line.match(/(?:^|[\s=])(\d{1,3}(?:\.\d+)?)\s*%/);
    if (f && u && Number(u[1]) <= 100)
      cands.push({ frequency: Number(f[1]), usePct: Number(u[1]) });
  }
  if (cands.length === 0) return null;
  return cands.reduce((best, c) => (c.usePct < best.usePct ? c : best));
}

async function channelConfig(name: string, ctx: ToolContext) {
  const rows = await projectedRows(
    new Cmd("/interface wifi print config"),
    [".id", "name", "channel"],
    ctx,
    new Cmd("where").set("name", name),
  );
  const row = rows?.[0];
  return rows?.length === 1 && row?.name === name && /^\*[a-f\d]+$/i.test(row[".id"])
    ? row
    : undefined;
}

async function latency(target: string, ctx: ToolContext) {
  const ping = new Cmd("/ping")
    .set("address", target)
    .set("count", 4)
    .set("interval", "500ms")
    .raw("as-value");
  try {
    const rows = z
      .array(z.object({ time: z.union([z.number(), z.string()]).optional() }))
      .max(4)
      .parse(JSON.parse(await executeMikrotikCommand(ping.jsonResult(true), ctx, { maxMs: 6500 })));
    return rows.map((row) => row.time ?? "timeout");
  } catch {
    return "unavailable";
  }
}

export const wifiOptimizerTools: ToolModule = [
  defineTool({
    name: "get_wifi_channel_trial_status",
    title: "Check WiFi channel rollback",
    annotations: READ,
    description:
      "Read the current direct channel override (null means inherited) and optionally check a rollback job ID from trial_wifi_channel. A finished job alone does not prove restoration. Compare the override to the previous value.",
    inputSchema: {
      interface: z.string().trim().min(1),
      job_id: z
        .string()
        .regex(/^\*[0-9a-fA-F]+$/)
        .optional(),
    },
    async handler(a, ctx) {
      const current = await channelConfig(a.interface, ctx);
      if (!current) return "Error: Direct WiFi channel configuration unavailable.";
      let job;
      if (a.job_id) {
        const count = (
          await executeMikrotikCommand(
            new Cmd("/system script job print count-only where").set(".id", a.job_id).build(),
            ctx,
          )
        ).trim();
        job = count === "1" ? "running" : count === "0" ? "absent" : "unavailable";
      }
      return JSON.stringify({ interface: a.interface, channel: current.channel || null, job });
    },
  }),
  defineTool({
    name: "trial_wifi_channel",
    title: "Temporarily switch a WiFi channel profile",
    annotations: DANGEROUS,
    description:
      "RouterOS 7.15+ wifi. Preview a temporary channel profile change. With confirm=true, sample latency, arm a background rollback on the router before switching, and sample again. Clients may disconnect. Use wired management. Do not overlap trials. Rollback survives SSH loss, but not a router reboot or job cancellation. Check get_wifi_channel_trial_status after expiry.",
    inputSchema: {
      interface: z.string().trim().min(1),
      profile: z.string().trim().min(1).max(128),
      seconds: z.number().int().min(30).max(300).default(60),
      ping_target: z.union([z.ipv4(), z.ipv6()]).describe("A host reached over the tested radio"),
      confirm: z.boolean().default(false),
    },
    async handler(a, ctx) {
      const current = await channelConfig(a.interface, ctx);
      if (!current) return "Error: Cannot capture the previous WiFi configuration.";
      if (current.channel === a.profile) return "Error: This channel profile is already assigned.";
      const exists = new Cmd("/interface wifi channel print count-only where").set(
        "name",
        a.profile,
      );
      if ((await executeMikrotikCommand(exists.build(), ctx)).trim() !== "1")
        return "Error: Channel profile missing or ambiguous.";
      const plan = {
        interface: a.interface,
        previous: current.channel || null,
        trial: a.profile,
        seconds: a.seconds,
      };
      if (!a.confirm) return JSON.stringify({ preview: true, ...plan });
      const before = await latency(a.ping_target, ctx);
      const selector = new Cmd("where")
        .set(".id", current[".id"])
        .raw("and")
        .set("name", a.interface);
      const read = new Cmd("/interface wifi print config as-value proplist=name,channel").raw(
        selector.build(),
      );
      const set = () => new Cmd("/interface wifi set").set("numbers", current[".id"]);
      const restore = current.channel
        ? set().set("channel", current.channel)
        : set().unset(["channel"]);
      // Background jobs do not share the launcher's local variables. Encode the entire rollback script as data.
      const channel = '[:tostr (($rows->0)->"channel")]';
      const rollback = new Cmd(`:delay ${a.seconds}s; :local rows [${read.build()}];`).raw(
        `:if (([:len $rows]=1) && (${channel}=${quoted(a.profile)})) do={ ${restore.build()} }`,
      );
      const launch = new Cmd(`:local rows [${read.build()}];`)
        .raw(
          `:if (([:len $rows]!=1) || (${channel}!=${quoted(current.channel || "")})) do={ :error "configuration changed" };`,
        )
        .raw(`:local job [:execute ${quoted(rollback.build())}];`)
        .raw(
          ':if ([:len [/system script job find where .id=$job]]!=1) do={ :error "rollback unavailable" };',
        )
        .raw(`${set().set("channel", a.profile).build()}; :put $job`);
      const job = (await executeMikrotikCommand(launch.build(), ctx).catch(() => "")).trim();
      if (!/^\*[a-f\d]+$/i.test(job))
        return `Error: Trial launch unconfirmed. Do not retry. Check get_wifi_channel_trial_status after the rollback deadline. ${JSON.stringify(
          plan,
        )}`;
      return JSON.stringify({
        ...plan,
        job_id: job,
        before,
        trial_latency: await latency(a.ping_target, ctx),
      });
    },
  }),
  defineTool({
    name: "tune_wifi_channel",
    title: "Survey & Tune Legacy Wi-Fi Channel (Disruptive)",
    annotations: WRITE,
    description:
      "Runs an RF survey on a wireless radio (`/interface wireless frequency-monitor`, blocking for " +
      "`duration`), finds the least-congested channel. Even a survey can disconnect clients. Obtain approval and set confirm=true. DEFAULTS TO A DRY " +
      "RUN (`apply=false`) — it surveys and recommends; set `apply=true` to set the radio to the best " +
      "frequency (`/interface wireless set`). Targets ONLY the LEGACY wireless stack, including legacy drivers on v7; " +
      "for modern wifi/wifiwave2 use get_wireless_interface_status for a non-disruptive current-channel read or " +
      "scan_wifi_channels for an explicitly approved, disruptive channel-load survey (no auto-tuning). Returns the per-channel usage finding and the chosen " +
      "frequency.",
    inputSchema: {
      interface: z.string().trim().min(1).describe("Wireless interface, e.g. 'wlan1'"),
      duration: z
        .string()
        .max(32)
        .refine((value) => {
          const ns = routerOSDurationNanos(value);
          return ns !== null && ns >= 1000000000n && ns <= 30000000000n;
        })
        .default("5")
        .describe("1 to 30 seconds, e.g. 5 or 5s."),
      confirm: z
        .boolean()
        .default(false)
        .describe("Explicit approval for a potentially disruptive survey, even with apply=false."),
      freeze_frame_interval_ms: z
        .number()
        .int()
        .min(20)
        .max(30000)
        .optional()
        .describe("Display refresh in milliseconds, at most the survey duration."),
      proplist: z
        .array(z.enum(["freq", "use", "nf"]))
        .min(2)
        .max(3)
        .refine((v) => v.includes("freq") && v.includes("use") && new Set(v).size === v.length)
        .optional()
        .describe("Unique output columns including freq and use, optionally nf."),
      apply: z
        .boolean()
        .default(false)
        .describe("false = survey & recommend (default); true = set it"),
    },
    async handler(a, ctx) {
      if (!a.confirm)
        return "Error: Obtain explicit user approval for a disruptive survey and set confirm=true.";
      if (BigInt(a.freeze_frame_interval_ms ?? 0) * 1000000n > routerOSDurationNanos(a.duration)!)
        return "Error: Refresh interval exceeds the survey duration.";
      ctx.info(`Wi-Fi survey on ${a.interface} for ${a.duration}`);
      const cmd = new Cmd("/interface wireless frequency-monitor")
        .raw(quoteValue(a.interface))
        .set("duration", a.duration)
        .opt(
          "freeze-frame-interval",
          a.freeze_frame_interval_ms && `${a.freeze_frame_interval_ms}ms`,
        )
        .opt("proplist", a.proplist?.join(","));
      const monitor = await executeMikrotikCommand(cmd.build(), ctx);
      if (looksLikeError(monitor)) return `Error: Survey failed on ${a.interface}: ${monitor}`;
      const best = pickBestFrequency(monitor);
      if (!best) {
        return `Error: Could not read channel usage from the survey of ${a.interface}. Raw output:\n\n${monitor.trim() || "(empty)"}`;
      }

      if (!a.apply) {
        return `RF SURVEY — best channel on ${a.interface} is ${best.frequency} MHz (${best.usePct}% busy). Set apply=true to tune the radio to it.\n\n${monitor.trim()}`;
      }
      const set = await executeMikrotikCommand(
        new Cmd("/interface wireless set")
          .raw(`[find name=${quoted(a.interface)}]`)
          .set("frequency", best.frequency)
          .build(),
        ctx,
      );
      if (looksLikeError(set))
        return `Error: Found best ${best.frequency} MHz but FAILED to apply: ${set}`;
      return `Tuned ${a.interface} to ${best.frequency} MHz (${best.usePct}% busy — the least-congested channel surveyed).`;
    },
  }),
];
