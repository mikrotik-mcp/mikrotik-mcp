import { useState } from "react";
import type { WireguardHistory } from "../../../../src/observability/wireguard-history";
import { Segmented, MonitorEmpty } from "../../components/monitoring-ui";
import { useProxyRead } from "../proxies/proxy-board";
import { ProxyHistoryBars } from "../proxies/proxy-usage";
import { bytes } from "../../lib/format";
import type { Peer } from "./wireguard-traffic";

export function PeerHistory({
  device,
  peer,
  revision,
}: {
  device: string;
  peer: Peer;
  revision: number;
}) {
  const [days, setDays] = useState<1 | 7 | 30>(1);
  const params = new URLSearchParams({ device, peer: peer.id, days: String(days) });
  const { data, error } = useProxyRead<ReturnType<WireguardHistory["read"]>>(
    `/api/wireguard/history?${params}`,
    revision,
    60000,
  );
  const series =
    data?.series.map(({ bucket, rx, tx }) => ({
      ts: bucket,
      downloadBytes: tx,
      uploadBytes: rx,
    })) ?? [];
  const downloadBytes = series.reduce((n, p) => n + p.downloadBytes, 0);
  const uploadBytes = series.reduce((n, p) => n + p.uploadBytes, 0);
  return (
    <section className="wgu-history" aria-label={`Usage history for ${peer.user}`}>
      <header>
        <h3>Usage history · {peer.user}</h3>
        <Segmented
          label="History period"
          value={days}
          onChange={setDays}
          options={[
            { value: 1, label: "24h" },
            { value: 7, label: "7d" },
            { value: 30, label: "30d" },
          ]}
        />
      </header>
      {error && (
        <p role="alert">Could not refresh usage history. Retry with Refresh peer statistics.</p>
      )}
      {data && series.length > 0 ? (
        <>
          <div className="wgu-readout">
            <strong>{bytes(downloadBytes + uploadBytes)}</strong>
            <span>
              Download <b>{bytes(downloadBytes)}</b>
            </span>
            <span>
              Upload <b>{bytes(uploadBytes)}</b>
            </span>
          </div>
          <ProxyHistoryBars
            view="traffic"
            data={{ ...data, series, totals: { downloadBytes, uploadBytes, connections: null } }}
          />
          <footer>
            Peer perspective · {days === 1 ? "Hourly" : "Daily (UTC)"} · {series.length} of{" "}
            {days === 1 ? 24 : days} {days === 1 ? "hours" : "days"} sampled. Missing intervals are
            excluded.
          </footer>
        </>
      ) : data ? (
        <MonitorEmpty compact title="Waiting for two consecutive counter readings">
          The dashboard samples peers about once a minute. Earlier traffic cannot be reconstructed.
        </MonitorEmpty>
      ) : (
        !error && <p role="status">Reading peer history…</p>
      )}
    </section>
  );
}
