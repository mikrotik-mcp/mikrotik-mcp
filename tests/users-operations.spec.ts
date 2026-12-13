import { beforeEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { moduleCatalog } from "../src/tools";

const command = vi.hoisted(() => vi.fn<(text: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "test", info: vi.fn(), error: vi.fn() };
const run = async (name: string, input: Record<string, unknown> = {}) => {
  const tool = moduleCatalog.flatMap((m) => m.tools).find((t) => t.name === name)!;
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(input) as never, ctx);
};
beforeEach(() => command.mockReset());

test.each(["expire-password", "import-private-key"])(
  "account %s requires matching user and ID",
  async (action) => {
    const importing = action === "import-private-key";
    const input = {
      action,
      id: "*A",
      user: "lab",
      confirm_target: `${action} *A lab${importing ? " lab.pem" : ""}`,
      file: importing ? "lab.pem" : undefined,
      passphrase: importing ? "private" : undefined,
    };
    expect(await run("maintain_router_user", { ...input, user: "other" })).toMatch(/^Error/);
    expect(command).not.toHaveBeenCalled();
    command.mockResolvedValueOnce("0").mockResolvedValueOnce("1");
    if (importing) command.mockResolvedValueOnce("1");
    command.mockResolvedValueOnce("private");
    expect(await run("maintain_router_user", input)).toMatch(/^Error/);
    expect(await run("maintain_router_user", input)).toContain("accepted");
    expect(command.mock.calls.at(-1)?.[0]).toBe(
      importing
        ? "/user ssh-keys private import user=lab private-key-file=lab.pem passphrase=private"
        : "/user expire-password numbers=*A",
    );
  },
);
