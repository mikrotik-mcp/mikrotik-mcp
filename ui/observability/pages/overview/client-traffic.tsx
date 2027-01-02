import { Activity, ArrowLeftRight, Network, Package, Route } from "lucide-react";
import {
  formatBytes,
  Metric,
  Ticker,
  MetricStrip,
  MonitorPanel,
  MonitorEmpty,
} from "../../components/monitoring-ui";
import { num } from "../../lib/format";
import { CallsLine } from "./overview-charts";
import type { DeviceReport } from "./use-device-report";

type Report = Extract<DeviceReport, { kind: "client" }>;

function totals(report: Report) {
  return report.line.buckets.map((b) => Object.values(b.series).reduce((a, v) => a + v, 0));
}

export function ClientMetrics({ report }: { report: Report }) {
  const { bytes, packets, flows } = report.top.totals;
  const values = totals(report);
  const peak = Math.max(0, ...values);
  return (
    <MetricStrip label="Address traffic" className="overview-kpis">
      <Metric
        icon={<ArrowLeftRight />}
        label="Traffic"
        value={<Ticker value={bytes} format={formatBytes} />}
        hint="Both directions"
        spark={values}
        sparkFormat={formatBytes}
      />
      <Metric
        icon={<Package />}
        label="Packets"
        value={<Ticker value={packets} format={(n) => num(Math.round(n))} />}
        hint="Observed packets"
      />
      <Metric
        icon={<Route />}
        label="Flows"
        value={<Ticker value={flows} format={(n) => num(Math.round(n))} />}
        hint="Exported records"
      />
      <Metric
        icon={<Activity />}
        label="Peak rate"
        value={
          report.line.bucketMs ? (
            <Ticker value={(peak * 1000) / report.line.bucketMs} format={formatBytes} />
          ) : (
            "—"
          )
        }
        hint="Per second · bucket average"
      />
    </MetricStrip>
  );
}

export function ClientTraffic({
  report,
  address,
  cursorAt,
  onCursor,
}: {
  report: Report;
  address: string;
  cursorAt?: number | null;
  onCursor?: (at: number) => void;
}) {
  const { buckets, bucketMs } = report.line;
  const values = totals(report);
  const times = buckets.map((b) => b.ts);
  const labels = times
    .filter((_, i) => i % Math.ceil(times.length / 5) === 0)
    .map((at) => ({
      at,
      text: new Date(at).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      }),
    }));
  return (
    <div className="overview-row overview-row-chart">
      <MonitorPanel
        title="Traffic over time"
        description={`Traffic to and from ${address}. This IP may have changed owners.`}
      >
        {values.length && report.top.totals.flows ? (
          <CallsLine
            cursorAt={cursorAt}
            onCursor={onCursor}
            values={values}
            times={times}
            failed={[]}
            bucketMs={bucketMs}
            labels={labels}
            formatValue={formatBytes}
          />
        ) : (
          <MonitorEmpty compact icon={<Activity />} title="No traffic recorded">
            Try a longer interval or check the flow collector.
          </MonitorEmpty>
        )}
      </MonitorPanel>
      <MonitorPanel title="Connections" description="Other addresses in the busiest conversations.">
        {report.pairs.length ? (
          <ul className="network-pairs">
            {report.pairs.slice(0, 5).map((pair, i) => (
              <li key={i}>
                <ArrowLeftRight aria-hidden="true" size={14} />
                <code>{pair.src === address ? pair.dst : pair.src}</code>
                <strong>{formatBytes(pair.bytes)}</strong>
              </li>
            ))}
          </ul>
        ) : (
          <MonitorEmpty compact icon={<Network />} title="No conversations">
            No endpoints appeared in this interval.
          </MonitorEmpty>
        )}
      </MonitorPanel>
    </div>
  );
}
