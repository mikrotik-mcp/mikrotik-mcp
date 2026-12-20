import { tunnel } from "../../../../src/network-lab/tunnel";

interface Rates {
  startMbps: number | null;
  sustainedMbps: number | null;
  sustainedMBps: number | null;
  decayPct: number | null;
  samples: number;
  dropSample: number | null;
}

/** Isolate one validated path so other tunnels' timestamps never create false gaps. */
export function inspectPath(data: Record<string, unknown>, index: number, tx: boolean) {
  const path = (data.paths as { name: string; txMbps?: unknown[] }[])[index];
  const canSend = !!path.txMbps?.length;
  const upload = tx && canSend;
  const report = tunnel.run({ paths: [path], direction: upload ? "Upload" : "Download" });
  const [detail] = report.details as {
    rx: Rates;
    tx: Rates;
    dropSeconds: number | null;
    delay: number | null;
    notes: string[];
  }[];
  const rates = upload ? detail.tx : detail.rx;
  return {
    path,
    canSend,
    upload,
    detail,
    rates,
    change: rates.decayPct === null ? null : -rates.decayPct,
    values: report.chart!.series[0].values,
    seconds: report.chart!.labels.map((t) => Number.parseFloat(t)),
  };
}

/** Split traces at missing counter reads. A measured zero still belongs on the line. */
export function tracePoints(seconds: number[], values: (number | null)[]) {
  const peak = Math.max(0, ...values.map((v) => v ?? 0));
  const span = seconds.at(-1)! - seconds[0];
  const points = values.map((value, i) => ({
    x: span > 0 ? (100 * (seconds[i] - seconds[0])) / span : 50,
    y: value === null ? null : 100 - (92 * value) / (peak || 1),
  }));
  const lines: { start: number; end: number; d: string }[] = [];
  points.forEach(({ x, y }, i) => {
    if (y === null) return;
    if (points[i - 1]?.y == null) lines.push({ start: x, end: x, d: `M${x},${y}` });
    else {
      const line = lines[lines.length - 1];
      line.end = x;
      line.d += ` L${x},${y}`;
    }
  });
  return { peak, points, lines };
}
