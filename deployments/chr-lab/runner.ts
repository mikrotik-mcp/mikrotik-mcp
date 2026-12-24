/** Standalone hypervisor sidecar. Never imported by the MCP server. */
import * as Bun from "bun";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { labGraph, labPorts } from "../../src/automation/chr";
import type { LabGraph, LabReport } from "../../src/automation/chr";
import { MikrotikConfigSchema } from "../../src/config";
import { setConfig } from "../../src/core/runtime";
import { closeAll } from "../../src/core/connection-pool";
import { createContext } from "../../src/core/context";
import { Cmd, looksLikeError } from "../../src/core/routeros";
import { executeMikrotikCommand } from "../../src/core/connector";

const token = process.env.MIKROTIK_CHR_RUNNER_TOKEN;
if (!token || !/^\S{32,256}$/.test(token)) throw new Error("Set a dedicated lab bearer token.");
const auth = Buffer.from(`Bearer ${token}`);
const image = "/chr.img";
if (!(await Bun.file(image).exists()))
  throw new Error("Mount a trusted raw CHR disk read-only at /chr.img.");
let active: LabReport | undefined;
let cancel: AbortController | undefined;
const reports = new Map<string, LabReport>();
async function rehearse(g: LabGraph, r: LabReport, abort: AbortController) {
  const { signal } = abort;
  const children: Bun.Subprocess[] = [];
  const timer = setTimeout(() => abort.abort("expired"), Math.max(1, r.expires - Date.now()));
  const stop = () => {
    for (const child of children) if (child.exitCode === null) child.kill("SIGKILL");
  };
  signal.addEventListener("abort", stop, { once: true });
  let stage = "boot";
  const links = labPorts(g);
  async function run(node: string, cmd: Cmd) {
    signal.throwIfAborted();
    const raw = await executeMikrotikCommand(cmd.build(), createContext(undefined, node), {
      maxMs: 12000,
    });
    signal.throwIfAborted();
    if (looksLikeError(raw)) throw new Error("Router rejected a lab command");
    return raw;
  }
  try {
    setConfig(
      MikrotikConfigSchema.parse({
        devices: Object.fromEntries(
          g.nodes.map((node, i) => [
            node,
            { host: "127.0.0.1", port: 2200 + i, username: "admin", password: "" },
          ]),
        ),
      }),
    );
    for (const [i, node] of g.nodes.entries()) {
      const params = [
        "/usr/bin/qemu-system-x86_64",
        "-M",
        "pc",
        "-cpu",
        "qemu64",
        "-m",
        "384",
        "-drive",
        `file=${image},if=virtio,format=raw,snapshot=on`,
        "-display",
        "none",
        "-monitor",
        "none",
        "-no-reboot",
        "-serial",
        `file:/tmp/${r.id}-${i}`,
      ];
      function nic(port: number, backend: string) {
        const id = `n${port}`;
        params.push(
          "-netdev",
          `${backend},id=${id}`,
          "-device",
          `virtio-net-pci,netdev=${id},mac=52:54:00:00:0${i}:${port.toString(16).padStart(2, "0")}`,
        );
      }
      nic(0, `user,restrict=on,hostfwd=tcp:127.0.0.1:${2200 + i}-:22`);
      let port = 1;
      for (const pair of links)
        for (const [j, end] of pair.entries())
          if (end.node === node)
            nic(port++, `socket,udp=127.0.0.1:${pair[1 - j].udp},localaddr=127.0.0.1:${end.udp}`);
      // Direct, fixed hypervisor binary. No shell, guest-controlled options or inherited credentials.
      const child = Bun.spawn(params, {
        env: { PATH: "/usr/bin:/bin", HOME: "/tmp", TMPDIR: "/tmp" },
        stdin: "ignore",
        stdout: "ignore",
        stderr: "inherit",
      });
      children.push(child);
      void child.exited.then(() => {
        if (!signal.aborted && active === r && r.state !== "passed") abort.abort("guest exited");
      });
    }
    while (r.ready.length < g.nodes.length) {
      await Bun.sleep(3000);
      signal.throwIfAborted();
      await Promise.all(
        g.nodes.map(async (node, i) => {
          if (r.ready.includes(node)) return;
          const consoleText = await Bun.file(`/tmp/${r.id}-${i}`)
            .text()
            .catch(() => "");
          if (!consoleText.includes("Login:")) return;
          try {
            if ((await run(node, new Cmd("/system identity print"))).includes("name:"))
              r.ready.push(node);
          } catch {
            /* SSH may lag the login prompt. */
          }
        }),
      );
    }
    r.state = "wiring";
    stage = "link addressing";
    for (const pair of links)
      for (const end of pair) {
        await run(
          end.node,
          new Cmd("/ip address add")
            .set("address", `${end.address}/30`)
            .set("interface", end.iface),
        );
      }
    r.state = "testing";
    for (const phase of ["baseline", "outage"] as const) {
      if (phase === "outage") {
        if (!g.failed.length) break;
        stage = "outage";
        for (const pair of links)
          for (const end of pair)
            if (g.failed.includes(end.node))
              await run(end.node, new Cmd("/interface disable").set("numbers", end.iface));
      }
      await Bun.sleep(1500);
      for (const [a, b] of links)
        for (const [from, to] of [
          [a, b],
          [b, a],
        ]) {
          stage = `${phase} ${from.node} to ${to.node}`;
          const expected =
            phase === "baseline" || ![from, to].some((e) => g.failed.includes(e.node));
          const result = await run(
            from.node,
            new Cmd("/ping").set("address", to.address).set("count", 3).set("interval", "300ms"),
          );
          const received = Number(/\breceived=(\d+)/.exec(result)?.[1]);
          if (!Number.isInteger(received) || received < 0 || received > 3)
            throw new Error("Missing ping evidence");
          r.checks.push({ from: from.node, to: to.node, phase, expected, received });
        }
    }
    signal.throwIfAborted();
    r.state = r.checks.every((c) => c.expected === c.received > 0) ? "passed" : "failed";
  } catch {
    r.state =
      signal.reason === "stopped" ? "stopped" : signal.reason === "expired" ? "expired" : "failed";
    r.error = `Lab interrupted during ${stage}.`;
  } finally {
    clearTimeout(timer);
    active = undefined;
    closeAll();
    stop();
    await Promise.all(children.map((child) => child.exited));
    await Promise.all(
      g.nodes.map((_, i) =>
        Bun.file(`/tmp/${r.id}-${i}`)
          .delete()
          .catch(() => {}),
      ),
    );
    r.cleaned = true;
  }
}
Bun.serve({
  port: 8787,
  maxRequestBodySize: 16384,
  async fetch(req) {
    const supplied = Buffer.from(req.headers.get("authorization") ?? "");
    if (auth.length !== supplied.length || !timingSafeEqual(auth, supplied))
      return new Response(null, { status: 401 });
    const id = new URL(req.url).pathname.match(/^\/v1\/labs\/([a-f0-9-]{36})$/)?.[1];
    if (!id || !z.uuid().safeParse(id).success) return new Response(null, { status: 404 });
    let report = reports.get(id);
    if (req.method === "PUT") {
      const parsed = labGraph.safeParse(await req.json().catch(() => null));
      if (!parsed.success) return new Response(null, { status: 400 });
      if (active || report || [...reports.values()].some((v) => !v.cleaned))
        return new Response(null, { status: 409 });
      if (reports.size >= 50) reports.delete([...reports.keys()][0]);
      report = {
        id,
        state: "booting",
        expires: Date.now() + 600000,
        ready: [],
        checks: [],
        cleaned: false,
      };
      reports.set(id, report);
      active = report;
      cancel = new AbortController();
      void rehearse(parsed.data, report, cancel);
    } else if (req.method === "DELETE" && report && report === active) cancel?.abort("stopped");
    else if (!["GET", "DELETE"].includes(req.method)) return new Response(null, { status: 405 });
    return report ? Response.json(report) : new Response(null, { status: 404 });
  },
});
