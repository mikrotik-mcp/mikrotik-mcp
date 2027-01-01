import { createSocket } from "node:dgram";
import { createHash } from "node:crypto";
import { createContext } from "../core/context";
import { executeMikrotikCommand } from "../core/connector";
import { parseRecords } from "../core/routeros-parse";
import { getConfig, listDevices } from "../core/runtime";
import { decodeTzsp } from "../core/tzsp";
import { getFlowCollector } from "../flows/collector";
import { logger } from "../logger";
import { fetchDevices } from "../tools/connected-devices";
import { dnsAnswers, proxyVisit } from "./site-activity";
import type { SiteActivityStore } from "./site-activity";
import type { OpenVpnHistoryStore } from "./openvpn-history";

import { vpnIdentityCommand, vpnSiteSampleCommand, parseVpnSiteSample } from "./site-vpn-sample";

export const SITE_DNS_PORT = 37009;
const PROXY_INTERVAL = 30_000;
const MAX_LOG_BYTES = 250_000;

export function parseProxyLogRows(
  output: string,
  device: string,
): { id: string; client: string; host: string }[] {
  if (output.length > MAX_LOG_BYTES) throw new Error("Proxy log response exceeds limit");
  const rows: unknown = JSON.parse(output);
  if (!Array.isArray(rows)) throw new TypeError("Invalid proxy log response");
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const r = row as Record<string, unknown>;
    if (typeof r.message !== "string" || typeof r[".id"] !== "string") return [];
    const visit = proxyVisit(r.message);
    return visit
      ? [
          {
            id: createHash("sha256")
              .update(
                `${device}:${r[".id"]}:${typeof r.time === "string" ? r.time : ""}:${r.message}`,
              )
              .digest("hex"),
            ...visit,
          },
        ]
      : [];
  });
}

export function parseProxyConnections(
  output: string,
): { client: string; destination: string; bytes: number }[] {
  if (output.length > MAX_LOG_BYTES) throw new Error("Proxy connection response exceeds limit");
  const rows: unknown = JSON.parse(output);
  if (!Array.isArray(rows)) throw new TypeError("Invalid proxy connections response");
  return rows.flatMap((row) => {
    if (!row || typeof row !== "object") return [];
    const r = row as Record<string, unknown>;
    if (typeof r["src-address"] !== "string" || typeof r["dst-address"] !== "string") return [];
    const bytes = Number(r["rx-bytes"] ?? 0);
    return [
      {
        client: r["src-address"],
        destination: r["dst-address"],
        bytes: Number.isSafeInteger(bytes) && bytes >= 0 ? bytes : 0,
      },
    ];
  });
}

/** Starts host-side collection only. Router export/logging must be configured separately. */
export async function startSiteActivityCollector(
  store: SiteActivityStore,
  history?: OpenVpnHistoryStore,
  dnsStatus = { listening: false },
): Promise<() => void> {
  function senderDevice(address?: string) {
    if (!address) return "";
    const matches = Object.entries(getConfig().devices).filter(
      ([, d]) => !d.mac && (d.host === address || d.fallbackHosts?.includes(address)),
    );
    return matches.length === 1 && !matches[0][1].disabled ? matches[0][0] : "";
  }
  const unsubscribe = getFlowCollector().subscribe((records) => {
    const { device } = store.policy();
    for (const [exporter, group] of Map.groupBy(records, (r) => r.exporter)) {
      const router = senderDevice(exporter);
      if (!device || device === router) store.flows(group, router);
    }
  });
  let socket: ReturnType<typeof createSocket> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let dnsPackets = 0;
  let stopped = false;
  let polling = false;
  const proxyEnabled = new Map<string, { enabled: boolean; expires: number }>();
  let lastLanRead = 0;
  let lastLanDevice = "";
  async function identifyClients() {
    const selected = store.policy().device;
    const at = Date.now();
    if (history) {
      const owners = history
        .activeTunnelOwners(at)
        .filter((o) => !selected || o.device === selected);
      const unique = owners.filter(
        (owner) => owners.filter((other) => other.ip === owner.ip).length === 1,
      );
      store.identify(
        unique.map((owner) => ({
          client: owner.ip,
          kind: "openvpn",
          owner: owner.user,
          device: owner.device,
          mac: "",
          observed: at,
        })),
      );
    }

    const cfg = getConfig();
    const defaultDc = cfg.devices[cfg.defaultDevice];
    const device =
      selected ??
      (defaultDc && !defaultDc.disabled && !defaultDc.mac
        ? cfg.defaultDevice
        : listDevices().names.find((n) => !cfg.devices[n]?.mac));
    if (!device || !cfg.devices[device] || cfg.devices[device].disabled || cfg.devices[device].mac)
      return;
    if (lastLanDevice === device && at - lastLanRead < 300_000) return;
    lastLanDevice = device;
    lastLanRead = at;
    const ctx = createContext(undefined, device);
    if (selected) {
      try {
        const output = await executeMikrotikCommand(vpnIdentityCommand, ctx, { maxMs: 10000 });
        const rows: unknown = JSON.parse(output);
        if (Array.isArray(rows) && !stopped && store.policy().device === selected) {
          store.identify(
            rows
              .filter((row) => row?.kind === "wireguard" && typeof row.client === "string")
              .map((row) => ({
                client: row.client,
                kind: "wireguard",
                owner: (typeof row.owner === "string" && row.owner) || row.client,
                device,
                mac: "",
                observed: at,
              })),
          );
        }
      } catch (error) {
        logger.warn(`Site VPN identity sample failed: ${String(error)}`);
      }
    }
    try {
      const clients = await fetchDevices(ctx);
      let wifi = "";
      try {
        wifi = await executeMikrotikCommand(
          "/interface wifi registration-table print detail",
          ctx,
          { maxMs: 10_000 },
        );
      } catch {
        /* A wired-only router can have no Wi-Fi package. */
      }
      const associated = new Set(
        parseRecords(wifi)
          .rows.map((row) => row["mac-address"]?.toUpperCase())
          .filter(Boolean),
      );
      store.identify(
        clients
          .filter((c) => c.ip && c.mac)
          .map((c) => ({
            client: c.ip,
            kind: associated.has(c.mac.toUpperCase())
              ? "wifi"
              : /^ether/i.test(c.iface)
                ? "lan"
                : "lan-wifi",
            owner: c.host || c.comment || c.mac,
            device,
            mac: c.mac,
            observed: at,
          })),
      );
    } catch (error) {
      logger.warn(`Site client identity read failed: ${String(error)}`);
    }
  }
  function listenDns() {
    const receiver = createSocket("udp4");
    socket = receiver;
    receiver.on("message", (packet, sender) => {
      const { device } = store.policy();
      const router = senderDevice(sender.address);
      if (device && device !== router) return;
      const decoded = decodeTzsp(new Uint8Array(packet));
      if (decoded?.encap !== 1 || !decoded.frame) return;
      dnsPackets++;
      const at = Date.now();
      try {
        for (const answer of dnsAnswers(decoded.frame, at))
          store.answer(
            answer.client,
            answer.destination,
            answer.domain,
            answer.expires,
            answer.seen,
            router,
          );
      } catch (e) {
        logger.warn(`Site DNS evidence could not be saved: ${String(e)}`);
      }
    });
    receiver.once("error", (error) => {
      dnsStatus.listening = false;
      receiver.close();
      socket = undefined;
      logger.warn(
        `Site DNS receiver unavailable on UDP ${SITE_DNS_PORT}: ${error.message}; retrying in 30s`,
      );
      if (!stopped) retry = setTimeout(listenDns, PROXY_INTERVAL);
    });
    receiver.bind(SITE_DNS_PORT, () => {
      dnsStatus.listening = true;
      logger.info(`Site activity DNS receiver listening on UDP ${SITE_DNS_PORT}`);
    });
  }
  listenDns();
  async function poll() {
    if (polling || stopped) return;
    polling = true;
    try {
      const policy = store.policy();
      if (!policy.enabled || (policy.until !== null && Date.now() >= policy.until)) return;
      try {
        await identifyClients();
      } catch (e) {
        logger.warn(`Site identity sample failed: ${String(e)}`);
      }
      const selected = policy.device;
      if (
        selected &&
        !getFlowCollector()
          .stats()
          .exporterHealth.some(
            (sender) => !sender.stale && senderDevice(sender.exporter) === selected,
          ) &&
        getConfig().devices[selected] &&
        !getConfig().devices[selected].disabled &&
        !getConfig().devices[selected].mac
      ) {
        try {
          const output = await executeMikrotikCommand(
            vpnSiteSampleCommand,
            createContext(undefined, selected),
            { maxMs: 10000 },
          );
          const at = Date.now();
          if (!stopped && store.policy().device === selected && store.policy().enabled) {
            for (const row of parseVpnSiteSample(output)) {
              store.identify([{ ...row, device: selected, mac: "", observed: at }]);
              store.sampleDestination(row.client, row.destination, at, 0, selected, "vpn-sample");
            }
          }
        } catch (error) {
          logger.warn(`Site VPN connection sample failed for ${selected}: ${String(error)}`);
        }
      }
      for (const [device, config] of Object.entries(getConfig().devices)) {
        if (stopped) break;
        if ((policy.device && policy.device !== device) || config.disabled || config.mac) continue;
        let enabled = proxyEnabled.get(device);
        if (!enabled || enabled.expires < Date.now()) {
          try {
            const settings = await executeMikrotikCommand(
              "/ip proxy print",
              createContext(undefined, device),
              { maxMs: 10_000 },
            );
            enabled = {
              enabled: /^\s*enabled:\s*yes\b/im.test(settings),
              expires: Date.now() + 600_000,
            };
            proxyEnabled.set(device, enabled);
          } catch {
            continue;
          }
        }
        if (!enabled.enabled) continue;
        try {
          const connections = await executeMikrotikCommand(
            // The server row reverses the endpoints of the same request.
            ":put [:serialize to=json value=[/ip proxy connections print as-value proplist=src-address,dst-address,rx-bytes where client] options=json.no-string-conversion]",
            createContext(undefined, device),
            { maxMs: 10_000 },
          );
          if (store.policy().device !== policy.device) continue;
          for (const connection of parseProxyConnections(connections))
            store.sampleDestination(
              connection.client,
              connection.destination,
              Date.now(),
              connection.bytes,
              device,
              "proxy",
            );
        } catch {
          // Proxy disabled or router unreachable; the next pass will retry.
        }
        try {
          const output = await executeMikrotikCommand(
            ':put [:serialize to=json value=[/log print as-value where topics~"web-proxy"] options=json.no-string-conversion]',
            createContext(undefined, device),
            { maxMs: 10_000 },
          );
          if (store.policy().device !== policy.device) continue;
          for (const visit of parseProxyLogRows(output, device))
            store.proxy(visit.id, visit.client, visit.host, Date.now(), device);
        } catch {
          // Router offline, logging disabled, or Safe Mode busy: retry next pass.
        }
      }
      if (!stopped) {
        try {
          store.prune(Date.now());
        } catch (e) {
          logger.warn(`Site activity pruning failed: ${String(e)}`);
        }
      }
    } finally {
      polling = false;
    }
  }
  void poll();
  let lastPoll = Date.now();
  const timer = setInterval(() => {
    const interval = store.policy().device ? 5000 : PROXY_INTERVAL;
    if (Date.now() - lastPoll >= interval && !polling) {
      lastPoll = Date.now();
      void poll();
    }
  }, 5000);
  return () => {
    stopped = true;
    clearInterval(timer);
    unsubscribe();
    clearTimeout(retry);
    dnsStatus.listening = false;
    socket?.close();
    logger.info(`Site activity stopped after ${dnsPackets} DNS mirror packet(s)`);
  };
}
