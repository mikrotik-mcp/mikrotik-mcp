import { Cmd, looksLikeError } from "../../core/routeros";
import { executeMikrotikCommand } from "../../core/connector";
import { parseKeyValues, parseRecords } from "../../core/routeros-parse";
import type { ToolContext } from "../../core/context";

const counters = [
  "rx-fcs-error",
  "rx-align-error",
  "rx-drop",
  "tx-drop",
  "tx-queue-drop",
  "link-downs",
];

export async function linkSample(ctx: ToolContext, port: string) {
  const monitor = new Cmd("/interface ethernet monitor").set("numbers", port).raw("once");
  const stats = new Cmd("/interface ethernet print stats detail without-paging where").set(
    "name",
    port,
  );
  const read = async (cmd: Cmd) => {
    try {
      const raw = await executeMikrotikCommand(cmd.build(), ctx, { maxMs: 5000 });
      return looksLikeError(raw) ? "" : raw;
    } catch {
      return "";
    }
  };
  const [m, s] = await Promise.all([read(monitor), read(stats)]);
  const detail = parseKeyValues(m),
    row = parseRecords(s).rows.find((r) => r.name === port) ?? parseKeyValues(s);
  const values: Record<string, number> = {};
  if (row.name === port)
    for (const k of counters) {
      const n = row[k]?.replaceAll(" ", "");
      if (n && /^\d+$/.test(n)) values[k] = Number(n);
    }
  return {
    device: ctx.device,
    port,
    status: detail.status,
    rate: detail.rate,
    duplex: detail["full-duplex"],
    rx: detail["sfp-rx-power"],
    tx: detail["sfp-tx-power"],
    optical_loss: detail["sfp-rx-loss"],
    counters: values,
    at: Date.now(),
  };
}
