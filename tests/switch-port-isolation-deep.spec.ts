import { z } from "zod";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { ToolContext } from "../src/core/context";
import { switchPortIsolationTools } from "../src/tools/switch-port-isolation";

const command = vi.hoisted(() => vi.fn<(text: string) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx = { device: "offline", info: vi.fn(), error: vi.fn() } as ToolContext;
const run = (name: string, args: Record<string, unknown>) => {
  const tool = switchPortIsolationTools.find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema!).parse(args) as never, ctx);
};
const sent = () => command.mock.calls[0]![0];
beforeEach(() => {
  command.mockReset().mockResolvedValue("accepted");
});
describe("fixed switch port isolation rows", () => {
  it("sets a previously absent override on a single port and preserves the legacy alias", async () => {
    const args = { port: "ether2", forwarding_override_ports: "ether1,LAN" };
    expect(await run("add_switch_port_isolation", args)).toContain("override set");
    expect(sent()).toContain('port-isolation find where name="ether2"');
    expect(sent()).toContain("[:len $ports]=1");
    expect(sent()).toContain(
      '[:typeof [/interface ethernet switch port-isolation get number=[:pick $ports 0] value-name=forwarding-override]]="nil"',
    );
    expect(sent()).toContain("set numbers=$ports forwarding-override=");
    expect(sent()).toContain("ether1,LAN");
    expect(sent()).not.toMatch(/port-isolation (add|remove)|forwarding-override-ports/);
    command.mockResolvedValueOnce("configured");
    expect(await run("add_switch_port_isolation", args)).toContain("already has an override");
  });
  it("lists and reads by source name or stable ID", async () => {
    command.mockResolvedValueOnce("").mockResolvedValueOnce("entry");
    expect(await run("list_switch_port_isolation", { port_filter: "ether" })).toContain(
      "No switch port-isolation",
    );
    expect(sent()).toContain('show-ids without-paging where name~"ether"');
    expect(await run("get_switch_port_isolation", { isolation_id: "*A" })).toContain("entry");
    expect(command.mock.calls[1]![0]).toContain('where .id="*A"');
  });
  it("keeps an explicit empty override distinct from restoring forwarding", async () => {
    const args = { isolation_id: "*A" };
    await run("update_switch_port_isolation", { ...args, forwarding_override: "" });
    expect(sent()).toContain('set numbers=$ports forwarding-override=""');
    expect(sent()).not.toContain(" unset ");
    for (const name of ["update_switch_port_isolation", "remove_switch_port_isolation"]) {
      command.mockClear();
      expect(await run(name, { ...args, unset: ["forwarding-override"] })).toContain(
        "override cleared",
      );
      expect(sent()).toContain("unset numbers=$ports value-name=forwarding-override");
      expect(sent()).not.toContain(" remove ");
    }
  });
  it("rejects unsupported arguments and ambiguous changes before writing", async () => {
    const update = (args: Record<string, unknown>) =>
      run("update_switch_port_isolation", { isolation_id: "ether2", ...args });
    expect(await update({})).toBe("No updates specified.");
    for (const args of [
      { comment: "guest" },
      { forwarding_override: "ether1", forwarding_override_ports: "ether3" },
      { forwarding_override: "", unset: ["forwarding-override"] },
    ])
      expect(await update(args)).toMatch(/^Error:/);
    for (const args of [
      { unset: ["name"] },
      { isolation_id: "*BAD!" },
      { forwarding_override: "a,,b" },
      { forwarding_override: " " },
    ])
      expect(() => update(args)).toThrow();
    expect(command).not.toHaveBeenCalled();
  });
  it("does not claim success or retry on missing rows and uncertain replies", async () => {
    command
      .mockResolvedValueOnce("missing")
      .mockResolvedValueOnce("failure: busy")
      .mockRejectedValueOnce(new Error("lost reply"));
    for (let i = 0; i < 3; i++)
      expect(await run("remove_switch_port_isolation", { isolation_id: "*A" })).toMatch(/^Error:/);
    expect(command).toHaveBeenCalledTimes(3);
  });
});
