import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../src/server";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { utils } from "ssh2";
import { expect, vi } from "vite-plus/test";
import { invalidateCapabilities } from "../src/core/capability-cache";
import { closeDevice } from "../src/core/connection-pool";
import { executeMikrotikCommand, uploadFileToDevice } from "../src/core/connector";
import { createContext } from "../src/core/context";
import { Cmd } from "../src/core/routeros";
import { getConfig, setConfig } from "../src/core/runtime";
import { MikroTikSSHClient } from "../src/ssh/client";
import { workspaceStore } from "../src/workspaces/store";
import { beginRollout } from "../src/rollout/model";
import { createDeviceExecutor, runRollout } from "../src/rollout/runner";
import { newRolloutId, putRollout } from "../src/rollout/session";
import { observeCalls } from "./chr-extended";
import { uuid } from "./chr-remaining";
import { isV6 as v6, version } from "./chr-version";

type Query = (command: string) => Promise<string>;
type Call = ReturnType<typeof observeCalls>["call"];
const wait = { timeout: 45000, interval: 1000 };
const mac = "52:54:00:12:34:02";

async function setup(run: Query, ...commands: string[]) {
  for (const command of commands) expect(await run(command), command.split(" ")[0]).toBe("");
}

export async function checkPair(q: Query, port: number) {
  const original = getConfig();
  const workspace = mkdtempSync(join(tmpdir(), "chr-pair-"));
  const password = randomUUID().replaceAll("-", "");
  const names = new Set<string>();
  // The registry adds the explicit device selector only in multi-router mode.
  const chr = original.devices.chr!;
  setConfig({ ...original, devices: { chr, peer: { ...chr, port } } });
  const { server } = createServer();
  const client = new Client({ name: "chr-pair", version: "1" });
  const { call, ssh } = observeCalls(client, names, new Set());
  const p: Query = async (command) =>
    (await executeMikrotikCommand(command, createContext(undefined, "peer"))).trim();
  try {
    vi.stubEnv("MIKROTIK_BACKUP_DIR", workspace);
    vi.stubEnv("CHR_TEST_PEER_PASSWORD", password);
    invalidateCapabilities();
    const [ct, st] = InMemoryTransport.createLinkedPair();
    await server.connect(st);
    await client.connect(ct);
    const user = new Cmd("/user add")
      .set("name", "pairuser")
      .set("group", "full")
      .set("password", password)
      .build();
    for (const run of [q, p]) {
      await expect
        .poll(() => run(":put [/system resource get version]"), { timeout: 120000, interval: 2000 })
        .toContain(version);
      await setup(run, user);
    }
    const management = { ...chr, username: "pairuser+ct", password };
    setConfig({ ...original, devices: { chr: management, peer: { ...management, port } } });
    await setup(q, "/system identity set name=beforecanary");
    await setup(p, "/system identity set name=labpeer");
    // Park after the first real apply so abort cannot race a running rollout.
    const devices = ["chr", "peer"];
    const commands = ["/system identity set name=canary"];
    const rollout_id = newRolloutId();
    const paused = await runRollout({
      state: beginRollout({
        id: rollout_id,
        devices,
        strategy: { canary: 1 },
        baseline: { chr: true, peer: true },
      }),
      commands,
      executor: createDeviceExecutor(createContext(undefined, "chr"), rollout_id),
      stopWhen: (action) => action.kind === "gate",
    });
    expect(await q(":put [/system identity get name]")).toBe("canary");
    putRollout({ state: paused.state, commands, ts: Date.now() });
    await call("abort_rollout", { rollout_id }, /ABORTED — every device/);
    expect(await q(":put [/system identity get name]")).toBe("beforecanary");
    expect(await p(":put [/system identity get name]")).toBe("labpeer");
    await setup(p, "/ip address add interface=ether2 address=192.0.2.2/24");
    await setup(q, "/ip address add interface=ether2 address=192.0.2.1/24");
    await expect.poll(() => q("/ping 192.0.2.2 count=1"), wait).toContain("received=1");
    setConfig({ ...original, devices: { chr: management } });
    closeDevice("peer");
    await expect
      .poll(() => q("/ip neighbor print detail"), { timeout: 90000, interval: 2000 })
      .toContain("labpeer");
    await call("discover_unmanaged_devices", { devices: ["chr"] }, /labpeer/);
    await call(
      "enrol_device",
      {
        name: "peer",
        host: "127.0.0.1",
        port,
        username: "pairuser+ct",
        password_from: "env:CHR_TEST_PEER_PASSWORD",
        apply: true,
      },
      /Added 'peer'/,
    );
    expect(await p(":put [/system identity get name]")).toBe("labpeer");
    await call("set_safe_mode_timeout", { commandTimeoutMs: 30000, idleTimeoutMs: 10000 });
    if (!v6) await migrate(q, p, call);
    await setup(
      q,
      "/ip dhcp-server network add address=192.0.2.0/24 gateway=192.0.2.1",
      "/ip dhcp-server add interface=ether2 name=lab disabled=no address-pool=static-only",
      "/ip dhcp-server lease add address=192.0.2.3 mac-address=52:54:00:12:34:02 server=lab",
    );
    await setup(
      p,
      "/ip dhcp-client add interface=ether2 add-default-route=no use-peer-dns=no disabled=no",
    );
    await expect
      .poll(() => q("/ip dhcp-server lease print count-only where status=bound"), wait)
      .toBe("1");
    if (!v6) {
      await setup(q, "/ipv6 settings set forward=no");
      const id = uuid(
        await call("preview_home_policy", { mac, action: "pause", minutes: 15 }, /192\.0\.2\.3/),
      );
      const filters = "/ip firewall filter print count-only where chain=forward and action=drop";
      await call("apply_home_policy", { id, confirm: true }, /status: active/);
      expect(await q(filters)).toBe("2");
      await call("undo_home_policy", { id, confirm: true }, /status: undone/);
      expect(await q(filters)).toBe("0");
      expect(await q("/system scheduler print count-only")).toBe("0");
      await routing(q, p, call);
    }
    await setup(
      q,
      "/ip firewall connection tracking set enabled=yes",
      "/ip firewall service-port enable pptp",
    );
    await call("audit_connection_tracking_helpers", {}, /helper:pptp/);
    await call(
      "harden_connection_tracking_helpers",
      { finding_ids: ["helper:pptp"], confirm: true },
      /Applied 1, failed 0/,
    );
    expect(
      await q("/ip firewall service-port print count-only where name=pptp and disabled=yes"),
    ).toBe("1");
    await tunnels(q, p, call, password);
    await outbound(q, p, call, password);
    const target = { address: "192.0.2.2", user: "pairuser", password };
    if (v6)
      await call(
        "ping_speed",
        { address: target.address, duration: "2s", size: 64, interval: "200ms" },
        /average:.*bps/,
      );
    await call("bandwidth_test", { ...target, duration: 2 }, /status:\s*done testing/);
    await call(
      "speed_test",
      { ...target, duration: 5, connection_count: 1 },
      /tcp-download:[\s\S]*udp-upload:/,
    );
    await hotspot(q, p, call);
    return names;
  } finally {
    await client.close();
    await server.close();
    ssh.mockRestore();
    closeDevice("peer");
    closeDevice("chr");
    invalidateCapabilities();
    setConfig(original);
    vi.unstubAllEnvs();
    rmSync(workspace, { recursive: true, force: true });
  }
}

async function hotspot(q: Query, p: Query, call: Call) {
  // A separate VLAN keeps captive-portal rules off the management and tunnel paths.
  const vlan = "/interface vlan add name=guest interface=ether2 vlan-id=80";
  await setup(
    q,
    vlan,
    "/ip address add interface=guest address=198.51.100.1/24",
    "/ip hotspot add name=labguest interface=guest disabled=no",
  );
  await setup(p, vlan, "/ip address add interface=guest address=198.51.100.2/24");
  await p("/ping 198.51.100.1 count=3");
  const ip = "198.51.100.2";
  const waiting = new Cmd("/ip hotspot host print count-only where")
    .set("address", ip)
    .raw("and")
    .set("mac-address", mac)
    .raw("and authorized=no and bypassed=no")
    .build();
  await expect.poll(() => q(waiting), wait).toBe("1");
  const batch = "lab80";
  const issued = await call(
    "generate_hotspot_vouchers",
    { count: 1, batch, apply: true, profile: "default" },
    /Created 1 hotspot voucher/,
  );
  const voucher_password = issued.trim().split("\n").at(-1);
  await call(
    "redeem_hotspot_voucher",
    { ip, mac, batch, voucher_password, confirm_guest: `${ip} ${mac}` },
    /Confirmed the guest's active HotSpot session/,
  );
  expect(await q("/ip hotspot active print count-only where server=labguest")).toBe("1");
}

async function migrate(q: Query, p: Query, call: Call) {
  await setup(p, "/interface bridge add name=labcopy");
  const id = uuid(
    await call(
      "preview_router_migration",
      {
        source: "peer",
        target: "chr",
        managementInterface: "ether1",
        mapping: {},
        sections: ["/interface/bridge"],
      },
      /labcopy/,
    ),
  );
  const store = await workspaceStore();
  try {
    const count = "/interface bridge print count-only where name=labcopy";
    await call(
      "apply_router_migration",
      { id, mode: "stage", confirm: true, acknowledgeManual: true },
      /status: staged/,
    );
    expect(await q(count)).toBe("1");
    await call("undo_router_migration", { id, confirm: true }, /status: undone/);
    expect(await q(count)).toBe("0");
    expect(await p(count)).toBe("1");
  } finally {
    // Undo retains the plan, but the next single-router fixture has no peer profile.
    store.delete("migration", id, "chr");
  }
}

async function routing(q: Query, p: Query, call: Call) {
  await setup(
    p,
    "/routing bgp connection add name=link as=65002 local.role=ebgp remote.address=192.0.2.1 remote.as=65001 local.address=192.0.2.2",
  );
  await setup(
    q,
    "/routing bgp connection add name=link as=65001 local.role=ebgp remote.address=192.0.2.2 remote.as=65002 local.address=192.0.2.1",
  );
  const established = "/routing bgp session print count-only where established";
  await expect.poll(() => q(established), wait).toBe("1");
  const id = await q(":put [/routing bgp session find]");
  expect(id).toMatch(/^\*[0-9a-f]+$/i);
  const sessions = await call(
    "list_bgp_sessions",
    { established_only: true, show_ids: true },
    /BGP SESSIONS/,
  );
  expect(sessions).toContain(id);
  const diagnosis = await call(
    "diagnose",
    { target: "192.0.2.2", dimensions: ["routing"] },
    /Routing Table/,
  );
  expect(diagnosis).not.toMatch(/not Established|BGP session failure/);
  await call(
    "manage_bgp_session",
    { id, action: "refresh", afi: "ip", confirm_target: `refresh ${id} ip` },
    /Request accepted/,
  );
  expect(await p(established)).toBe("1");
  await call(
    "build_wireguard_mesh",
    { devices: ["chr", "peer"], endpoints: { chr: "192.0.2.1", peer: "192.0.2.2" }, apply: true },
    /2 interfaces, 2 peers/,
  );
  await expect.poll(() => q("/ping 10.20.0.2 count=1"), wait).toContain("received=1");
}

async function tunnels(q: Query, p: Query, call: Call, password: string) {
  const credentials = (path: string) => new Cmd(path).set("password", password).build();
  await setup(
    q,
    credentials("/ppp secret add name=labppp local-address=10.30.0.1 remote-address=10.30.0.2"),
    "/interface pppoe-server server add interface=ether2 service-name=labpppoe disabled=no",
  );
  await setup(
    p,
    credentials(
      "/interface pppoe-client add name=labpppoe interface=ether2 user=labppp disabled=no",
    ),
  );
  const sessions = "/ppp active print count-only where name=labppp";
  await expect.poll(() => q(sessions), wait).toBe("1");
  await setup(q, "/ppp secret disable [find where name=labppp]");
  await call("disconnect_ppp_active", { name: "labppp" }, /disconnected/);
  await expect.poll(() => q(sessions), wait).toBe("0");
  await setup(p, "/interface pppoe-client disable labpppoe");

  await call(
    "manage_ipsec_key_material",
    {
      request: { action: "generate", name: "labkey", bits: "2048" },
      confirm_target: "generate labkey",
    },
    /Request submitted/,
  );
  expect(await q("/ip ipsec key print count-only where name=labkey")).toBe("1");
  for (const [run, local, remote] of [
    [p, 2, 1],
    [q, 1, 2],
  ] as const) {
    await setup(
      run,
      new Cmd("/ip ipsec peer add name=pair exchange-mode=ike2")
        .set("address", `192.0.2.${remote}/32`)
        .bool("passive", local === 2)
        .build(),
      new Cmd("/ip ipsec identity add peer=pair").set("secret", password).build(),
      new Cmd("/ip ipsec policy add peer=pair tunnel=yes action=encrypt")
        .set("src-address", `10.70.${local}.0/24`)
        .set("dst-address", `10.70.${remote}.0/24`)
        .build(),
    );
  }
  const peers = "/ip ipsec active-peers print count-only where state=established";
  await expect.poll(() => q(peers), wait).toBe("1");
  if (!v6) {
    const peersText = await call(
      "get_ipsec_active_peers",
      { remote_address: "192.0.2.2", stats: true },
      /state=established/,
    );
    const numbers = /\.id=(\*[0-9a-f]+);/i.exec(peersText)?.[1];
    const expected_spii = /;spii=([0-9a-f]{16});/i.exec(peersText)?.[1];
    await call(
      "disconnect_ipsec_peer",
      { numbers, expected_remote_address: "192.0.2.2", expected_spii, confirm: true },
      /session disconnected/,
    );
    await expect.poll(() => q(peers), wait).toBe("1");
  }
  const old = await q(":put [/ip ipsec active-peers find]");
  expect(old).toMatch(/^\*[0-9a-f]+$/i);
  await call(
    "disconnect_all_ipsec_peers",
    { expected_count: 1, confirm_all: true },
    /Disconnection requested/,
  );
  await expect.poll(() => q(":put [/ip ipsec active-peers find]"), wait).not.toBe(old);

  await setup(
    q,
    "/certificate add name=labca common-name=labca key-size=2048 key-usage=key-cert-sign,crl-sign",
    "/certificate add name=labcert common-name=labpeer key-size=2048 key-usage=tls-server,digital-signature,key-encipherment",
  );
  for (const name of ["labca", "labcert"]) {
    expect(
      await q(name === "labca" ? "/certificate sign labca" : "/certificate sign labcert ca=labca"),
    ).toContain("done");
    await expect
      .poll(() => q(`/certificate print terse where name=${name}`), wait)
      .toContain("fingerprint=");
  }
  await setup(
    q,
    credentials("/ppp secret add name=labovpn local-address=10.31.0.1 remote-address=10.31.0.2"),
    v6
      ? "/interface ovpn-server server set enabled=yes certificate=labcert cipher=aes256 auth=sha1"
      : "/interface ovpn-server server add name=labserver disabled=no certificate=labcert cipher=aes256-cbc auth=sha256",
  );
  await setup(
    p,
    credentials(
      `/interface ovpn-client add name=labovpn connect-to=192.0.2.1 user=labovpn disabled=no ${
        v6 ? "cipher=aes256 auth=sha1" : "cipher=aes256-cbc auth=sha256"
      }`,
    ),
  );
  await expect.poll(() => q("/ppp active print count-only where service=ovpn"), wait).toBe("1");
  const token = uuid(await call("list_ovpn_sessions", { device: "chr" }, /labovpn/));
  await call(
    "disconnect_ovpn_session",
    { device: "chr", token, confirm: true },
    /status: disconnected/,
  );
  expect(await q("/ppp secret print count-only where name=labovpn")).toBe("1");
}

async function outbound(q: Query, p: Query, call: Call, password: string) {
  const { privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    privateKeyEncoding: { format: "pem", type: "pkcs1" },
  });
  const key = utils.parseKey(privateKey);
  if (key instanceof Error || Array.isArray(key))
    throw new TypeError("Cannot encode lab public key");
  const pub = Buffer.from(`ssh-rsa ${key.getPublicSSH().toString("base64")} lab\n`);
  await uploadFileToDevice("chr", "pair.pem", Buffer.from(privateKey));
  if (v6) await uploadFileToDevice("chr", "pair.pub", pub);
  await uploadFileToDevice("peer", "pair.pub", pub);
  const written = (run: Query, file: string, size: number) =>
    expect
      .poll(
        () =>
          run(
            new Cmd("/file print count-only where")
              .set("name", file)
              .raw("and")
              .set("size", size)
              .build(),
          ),
        wait,
      )
      .toBe("1");
  await written(q, "pair.pem", Buffer.byteLength(privateKey));
  if (v6) await written(q, "pair.pub", pub.length);
  await written(p, "pair.pub", pub.length);
  await setup(
    q,
    `/user ssh-keys private import user=pairuser private-key-file=pair.pem ${
      v6 ? "public-key-file=pair.pub " : ""
    }passphrase=""`,
  );
  await setup(
    p,
    new Cmd("/user add name=guestssh group=read").set("password", password).build(),
    "/user ssh-keys import user=guestssh public-key-file=pair.pub",
  );
  await expect.poll(() => q("/user ssh-keys private print count-only"), wait).toBe("1");
  await call("test_ssh_from_device", { host: "192.0.2.2", user: "guestssh" }, /name: labpeer/);
  const manager = v6 ? "/caps-man manager" : "/interface wifi capsman";
  await setup(p, `${manager} set enabled=yes`);
  await setup(q, `${manager} set enabled=yes ca-certificate=auto certificate=auto`);
  await expect
    .poll(() => q(`${manager} print`), { timeout: 90000, interval: 1000 })
    .toMatch(/generated-certificate:\s+(?:WiFi-)?CAPsMAN-/);
  await call(
    "setup_capsman_ha",
    { backup_manager_address: "192.0.2.2", confirm: true },
    /safe-mode=committed/,
  );
  expect(await q(`${manager} print`)).toMatch(/require-peer-certificate:\s+yes/);
  await setup(q, `${manager} set require-peer-certificate=no`);
  await call(
    "apply_capsman_fixes",
    { finding_ids: ["ha-no-cert"], confirm: true },
    /safe-mode=committed/,
  );
  expect(await q(`${manager} print`)).toMatch(/require-peer-certificate:\s+yes/);
  if (!v6) {
    await setup(q, "/interface wifi security add name=labsec ft=no");
    await call(
      "enable_capsman_ft",
      { config_names: ["labsec"], mobility_domain: "1234", confirm: true },
      /safe-mode=committed/,
    );
    expect(await q("/interface wifi security print detail where name=labsec")).toContain("ft=yes");
    const { host, port } = getConfig().devices.chr!;
    const session = new MikroTikSSHClient({ host: host!, port, username: "admin", password: "" });
    try {
      expect(await session.connect()).toBe(true);
      await session.run("/system identity print");
      const users = await call("get_active_users", {}, /name=admin/);
      const match = users.match(/\.id=(\*\w+) name=admin address=(\S+) via=ssh when=([^\r\n]+)/);
      expect(match).toBeTruthy();
      await call(
        "disconnect_user",
        { user_id: match![1], expected_address: match![2], expected_when: match![3].trim() },
        /Logout requested|no longer active/,
      );
      await expect.poll(() => q("/user active print count-only where name=admin"), wait).toBe("0");
    } finally {
      session.disconnect();
    }
  }
}
