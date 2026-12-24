import type { CountryCounts } from "./ip-db-counts";
import figlet from "figlet";

const output = process.stderr;
const interactive = Boolean(output.isTTY && !process.env.CI && process.env.TERM !== "dumb");
const color = interactive && process.env.NO_COLOR === undefined;
const palette = {
  source: "38;2;242;101;61",
  merge: "38;2;255;143;102",
  check: "38;2;255;198;153",
  done: "38;2;52;211;153",
  retry: "38;2;245;166;35",
  error: "38;2;248;113;113",
};
type Status = keyof typeof palette;
const paint = (value: string, code: string) => (color ? `\x1B[${code}m${value}\x1B[0m` : value);

let current: ReturnType<typeof progressLine> | undefined;
let panelVisible = false;
function clearLine() {
  if (panelVisible) output.write("\r\x1B[2K\x1B[1A\r\x1B[2K");
  panelVisible = false;
}

function formatDuration(seconds: number) {
  const parts: string[] = [];
  let remaining = Math.floor(seconds);
  for (const [unit, size] of [
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60],
    ["second", 1],
  ] as const) {
    const value = Math.floor(remaining / size);
    if (value) parts.push(`${value} ${unit}${value === 1 ? "" : "s"}`);
    remaining %= size;
    if (parts.length === 2) break;
  }
  return parts.join(" ") || "0 seconds";
}

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
function progressLine(label: string, unit: string, total?: number) {
  const started = performance.now();
  let count = 0,
    detail = "",
    lastDraw = started - 1000;
  function draw(final = false) {
    const now = performance.now();
    if (!final && now - lastDraw < (interactive ? 150 : 30000)) return;
    lastDraw = now;
    const seconds = (now - started) / 1000;
    const rate = seconds > 0 ? count / seconds : 0;
    const fraction = total === undefined ? undefined : total ? count / total : 1;
    const room = Math.max(1, (output.columns || 100) - 1);
    const width = room >= 75 ? 12 : 5;
    const filled = Math.min(width, Math.floor((fraction ?? 0) * width));
    const graph =
      fraction === undefined
        ? final
          ? "◆"
          : "◐◓◑◒"[Math.floor(now / 250) % 4]
        : "━".repeat(filled) + "┄".repeat(width - filled);
    const amount =
      total === undefined
        ? number.format(count)
        : `${number.format(count)}/${number.format(total)}`;
    const percent = fraction === undefined ? "" : ` · ${Math.floor(fraction * 100)}%`;
    const heading = `${graph}  ${label}  ${amount} ${unit}${percent}`;
    const metrics = [
      `${formatDuration(seconds)} elapsed`,
      detail,
      `${number.format(rate)} ${unit}/s`,
    ];
    if (!final && total !== undefined && count > 0 && count < total && rate > 0)
      metrics.unshift(`About ${formatDuration(Math.ceil((total - count) / rate))} left`);
    const summary = metrics.filter(Boolean).join(" · ");
    if (interactive) {
      clearLine();
      output.write(
        `${paint(heading.slice(0, room), final ? palette.done : palette.check)}\n${`  ${summary}`.slice(0, room)}${final ? "\n" : ""}`,
      );
      panelVisible = !final;
    } else output.write(`${heading} · ${summary}\n`);
  }
  const timer = interactive ? setInterval(() => draw(), 250).unref() : undefined;
  return {
    update(n: number, info = "") {
      count = n;
      detail = info;
      draw();
    },
    draw,
    stop() {
      clearInterval(timer);
    },
  };
}

export function startProgress(label: string, unit: string, total?: number) {
  endProgress();
  const line = progressLine(label, unit, total);
  current = line;
  line.draw();
  return (count: number, info = "") => {
    if (current === line) line.update(count, info);
  };
}
export function endProgress() {
  if (!current) return;
  current.stop();
  current.draw(true);
  current = undefined;
}

export function buildBanner(scope?: string) {
  const title = "IP Atlas";
  let heading = title;
  if (interactive) {
    try {
      const lines = figlet.textSync(title, { font: "Small" }).trimEnd().split("\n");
      if (lines.every((line) => line.length <= (output.columns || 80))) {
        // Matches assets/logo.svg (#F2653D vermilion → #FF8F66 coral → #FFC699 apricot → #FFFCF5 cream)
        const tones = [
          "38;2;242;101;61",
          "38;2;255;143;102",
          "38;2;255;198;153",
          "38;2;255;252;245",
        ];
        heading = lines
          .map((line, i) => paint(line, tones[Math.min(i, tones.length - 1)]))
          .join("\n");
      }
    } catch {
      /* The build also works without the font file. */
    }
  }
  output.write(`${heading}\nMikroTik MCP · City + ASN · ${scope ?? "all country conflicts"}\n`);
}

export function buildStage(step: number, title: string) {
  endProgress();
  output.write(`\n${paint(`[${step}/4]`, "1;38;2;242;101;61")} ${paint(title, "1")}\n`);
}

export function buildLog(status: Status, message: string) {
  clearLine();
  const label = status.toUpperCase().padEnd(6);
  output.write(`  ${paint(label, palette[status])}  ${message}\n`);
}

export function formatIpCounts(counts: Map<string, CountryCounts>, width = output.columns || 140) {
  const rows = [...counts]
    .filter(([, row]) => row.new4 > 0n || row.new6 > 0n)
    .sort(([a], [b]) => a.localeCompare(b));
  const total = { ipv4: 0n, new4: 0n, ipv6: 0n, new6: 0n };
  for (const row of counts.values()) {
    total.ipv4 += row.ipv4;
    total.new4 += row.new4;
    total.ipv6 += row.ipv6;
    total.new6 += row.new6;
  }
  rows.push(["ALL", total]);
  const number = (n: bigint) => n.toLocaleString("en-US");
  const values = rows.map(([code, r]) => [
    code,
    number(r.ipv4),
    number(r.new4),
    number(r.ipv6),
    number(r.new6),
  ]);
  const compact = width < 87;
  const gap = compact ? " " : "  ";
  const header = [
    "CC",
    "IPv4 total",
    compact ? "New" : "New v4",
    "IPv6 total",
    compact ? "New" : "New v6",
  ];
  const widths = header.map((label, i) =>
    Math.max(label.length, ...values.map((row) => row[i].length)),
  );
  const line = (row: string[]) =>
    row
      .map((cell, i) => {
        if (!i) return paint(cell.padEnd(widths[i]), "1");
        const tint = i % 2 ? palette.check : cell === "0" ? "2" : palette.done;
        return paint(cell.padStart(widths[i]), tint);
      })
      .join(gap);
  const length = widths.reduce((a, b) => a + b) + 4 * gap.length;
  if (length > width) {
    const pair = (label: string, v4: string, v6: string) =>
      `${label.padEnd(10)}${v4.padStart(widths[1])}  ${v6.padStart(widths[3])}`;
    return [
      paint(pair("CC", "IPv4", "IPv6"), "1"),
      ...values.map(
        ([code, v4, n4, v6, n6]) =>
          `${pair(`${code.padEnd(4)}Total`, v4, v6)}\n${paint(pair("    New", n4, n6), n4 === "0" && n6 === "0" ? "2" : palette.done)}`,
      ),
    ].join("\n");
  }
  const divider = paint("─".repeat(length), "2");
  return [
    line(header),
    divider,
    ...values.slice(0, -1).map(line),
    ...(values.length > 1 ? [divider] : []),
    line(values.at(-1)!),
  ].join("\n");
}
