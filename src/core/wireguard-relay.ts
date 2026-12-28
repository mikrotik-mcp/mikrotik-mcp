import { z } from "zod";
import { readVpnJson } from "./wan-report";
import { join } from "node:path";
import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { planVpn, vpnInput } from "./vpn-resilience";

const stateSchema = z.object({
  protocols: z.array(z.string()).length(1),
  users: z.array(z.object({ name: z.string().regex(/^[A-Za-z0-9_-]+$/) })).length(1),
  tls_cert: z.string().min(1),
  tls_key: z.string().min(1),
});
const stream = z.looseObject({
  security: z.string().optional(),
  tlsSettings: z.looseObject({ serverName: z.string().min(1).optional() }).optional(),
  sockopt: z.unknown().optional(),
});
const endpoint = z.object({
  tag: z.string(),
  protocol: z.string(),
  settings: z.record(z.string(), z.unknown()),
  streamSettings: stream.optional(),
});
const xrayClient = z.object({
  outbounds: z.array(endpoint.extend({ settings: endpoint.shape.settings.optional() })),
});
const xrayServer = z.object({
  inbounds: z.array(endpoint.extend({ port: z.number().int().positive() })).length(1),
});
const singClient = z.object({ outbounds: z.array(z.looseObject({ type: z.string() })) });
const quic = z.object({
  type: z.enum(["hysteria2", "tuic"]),
  server: z.string().min(1),
  server_port: z.number().int().positive(),
  uuid: z.uuid().optional(),
  password: z.string().min(1),
  obfs: z.object({ type: z.literal("salamander"), password: z.string().min(1) }).optional(),
  tls: z.object({ server_name: z.string().min(1) }),
});

// CLI only. Import a fresh, trusted, single-user proxy bundle. Never log parse
// exceptions from secret-bearing files or return these configs through MCP.
export function exportWireGuardRelay(inputPath: string, bundle: string, destination: string) {
  const input = z.strictObject(vpnInput).parse(readVpnJson(inputPath));
  const plan = planVpn(input);
  const fragments = plan.external.relay;
  if (!input.relay || !fragments) throw new Error("Missing relay");
  const { transport, server_router, port } = input.relay;
  const state = stateSchema.parse(readVpnJson(join(bundle, "state.json")));
  const user = state.users[0].name;
  if (state.protocols[0] !== transport || readdirSync(join(bundle, "clients")).length !== 1)
    throw new Error("Bundle mismatch");
  const clientDir = join(bundle, "clients", user);
  const cert = { certificate_path: state.tls_cert, key_path: state.tls_key };
  let client, server;
  if ("server" in fragments) {
    const a = xrayClient.parse(readVpnJson(join(clientDir, "xray-client.json")));
    const b = xrayServer.parse(readVpnJson(join(bundle, "server/xray/config.json")));
    const proxy = a.outbounds.find((ob) => ob.tag === `proxy-${transport}`);
    const inbound = b.inbounds[0];
    if (
      !proxy?.settings ||
      !proxy.streamSettings ||
      inbound.tag !== transport ||
      inbound.protocol !== proxy.protocol
    )
      throw new Error("Invalid Xray pair");
    const dial = proxy.streamSettings;
    const security = dial.security;
    if (transport.startsWith("vless-reality-") && security !== "reality")
      throw new Error("Expected Reality");
    if (transport !== "ss2022" && security !== "reality" && security !== "tls")
      throw new Error("Verified TLS required");
    if (security === "tls") {
      if (!dial.tlsSettings?.serverName) throw new Error("Missing TLS identity");
      dial.tlsSettings = { serverName: dial.tlsSettings.serverName };
      // Upstream VMess WS may terminate TLS at a CDN. Require TLS on the origin too.
      inbound.streamSettings = {
        ...inbound.streamSettings,
        security: "tls",
        tlsSettings: {
          certificates: [{ certificateFile: state.tls_cert, keyFile: state.tls_key }],
        },
      };
    }
    const fragment = security && plan.site_a.external_client.xray_outbound;
    delete dial.sockopt;
    if (fragment) dial.sockopt = { dialerProxy: "fragment" };
    const block = { protocol: "blackhole", tag: "block" };
    client = { ...fragments.client, outbounds: [block, proxy, ...(fragment ? [fragment] : [])] };
    server = {
      ...fragments.server,
      inbounds: [inbound],
      outbounds: [block, { protocol: "freedom", tag: "direct" }],
    };
  } else {
    const a = singClient.parse(readVpnJson(join(clientDir, "singbox-client.json")));
    const proxy = quic.parse(a.outbounds.find((ob) => ob.type === transport));
    if (proxy.type === "tuic" && !proxy.uuid) throw new Error("Missing TUIC user");
    const tls = { enabled: true, alpn: ["h3"] };
    client = {
      ...fragments.client,
      outbounds: [{ ...proxy, tag: "wg-proxy", tls: { ...tls, ...proxy.tls } }],
    };
    server = {
      inbounds: [
        {
          type: transport,
          tag: "relay",
          listen: "0.0.0.0",
          listen_port: proxy.server_port,
          obfs: proxy.obfs,
          users: [{ name: user, uuid: proxy.uuid, password: proxy.password }],
          tls: { ...tls, ...cert },
        },
      ],
      outbounds: [{ type: "direct", tag: "direct" }],
      route: {
        rules: [
          {
            inbound: ["relay"],
            network: "udp",
            ip_cidr: [`${server_router}/32`],
            port,
            action: "route",
            outbound: "direct",
          },
          { action: "reject" },
        ],
      },
    };
  }
  mkdirSync(destination, { mode: 0o700 });
  for (const [file, config] of [
    ["client.json", client],
    ["server.json", server],
  ] as const)
    writeFileSync(join(destination, file), `${JSON.stringify(config, null, 2)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
  return fragments.engine;
}
