import { z } from "zod";
import { defineTool, READ } from "../../core/registry";
import { label } from "./read";
import { at, recent, windowMs } from "./timeline";

const input = z.object({
  interface: label,
  carrier_filter: label.optional(),
  window_ms: windowMs,
  samples: z
    .array(
      z.object({
        at,
        interface: label,
        carrier: label.optional(),
        cell: label.optional(),
        band: label.optional(),
        rsrp: z.number().optional(),
        rsrq: z.number().optional(),
        sinr: z.number().optional(),
        loss_pct: z.number().min(0).max(100).optional(),
        reconnected: z.boolean().optional(),
      }),
    )
    .min(2)
    .max(4096),
});
export const analyzeLteHandover = defineTool({
  name: "analyze_lte_handover",
  title: "Analyze LTE handovers",
  description:
    "Correlate retained LTE cell and band transitions with changes in RSRP, RSRQ, SINR, loss and reconnection events on one interface. Time-aligned observations do not prove causation. Omit measurements the modem lacks.",
  annotations: READ,
  noDevice: true,
  inputSchema: input.shape,
  async handler(a: z.infer<typeof input>, _ctx) {
    const series = recent(
      a.samples.filter(
        (s) => s.interface === a.interface && (!a.carrier_filter || s.carrier === a.carrier_filter),
      ),
      a.window_ms,
    );
    const transitions = series.flatMap((s, i) => {
      const p = series[i - 1];
      if (!p) return [];
      const cell_changed = !!(p.cell && s.cell && p.cell !== s.cell),
        band_changed = !!(p.band && s.band && p.band !== s.band);
      if (!cell_changed && !band_changed && !s.reconnected) return [];
      const delta = (key: "rsrp" | "rsrq" | "sinr" | "loss_pct") =>
        s[key] !== undefined && p[key] !== undefined ? s[key]! - p[key]! : null;
      return [
        {
          at: s.at,
          gap_ms: s.at - p.at,
          cell_changed,
          band_changed,
          cells: [p.cell, s.cell],
          bands: [p.band, s.band],
          reconnected: s.reconnected,
          delta: {
            rsrp: delta("rsrp"),
            rsrq: delta("rsrq"),
            sinr: delta("sinr"),
            loss_pct: delta("loss_pct"),
          },
        },
      ];
    });
    return JSON.stringify({
      samples: series.length,
      transitions,
      cell_samples: series.filter((s) => s.cell).length,
    });
  },
});
