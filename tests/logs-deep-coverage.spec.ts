import { logSince } from "../src/core/routeros";
import { beforeEach, describe, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import type { ToolContext } from "../src/core/context";
import { logTools } from "../src/tools/logs";

const command = vi.hoisted(() => vi.fn<(cmd: string, ctx: ToolContext) => Promise<string>>());
vi.mock("../src/core/connector", () => ({ executeMikrotikCommand: command }));
const ctx: ToolContext = { device: "fixture", info: vi.fn(), error: vi.fn() };
async function run(name: string, args: Record<string, unknown> = {}) {
  const tool = logTools.find((item) => item.name === name);
  if (!tool) throw new Error(name);
  return tool.handler(z.object(tool.inputSchema ?? {}).parse(args) as never, ctx);
}
beforeEach(() => {
  command.mockReset();
  command.mockResolvedValue("");
});

describe("log handlers", () => {
  test.each(["info", "warning", "error", "debug"])(
    "writes one literal %s event and does not promise storage",
    async (level) => {
      const message = 'some "$build"; /quit';
      expect(await run("write_log_message", { level, message })).toContain("retention");
      expect(command.mock.calls[0]?.[0]).toBe(
        String.raw`/log ${level} message="some \"\$build\"; /quit"`,
      );
      command.mockRejectedValueOnce(new Error("lost reply"));
      expect(await run("write_log_message", { level, message })).toMatch(/^Error:/);
      expect(command).toHaveBeenCalledTimes(2);
    },
  );
  test("does not allow log record or level injection", async () => {
    for (const message of ["  ", "a\nb", "a\rb", "a\u202Eb", "a\u2028b", "x".repeat(1025)]) {
      await expect(run("write_log_message", { level: "info", message })).rejects.toThrow();
    }
    await expect(
      run("write_log_message", { level: "info; /quit", message: "x" }),
    ).rejects.toThrow();
    expect(command).not.toHaveBeenCalled();
  });
  test("uses a bounded SSH sample and places log flags before filters", async () => {
    await run("get_logs", {
      buffer: "lab log",
      follow_only: true,
      follow_seconds: 3,
      with_extra_info: true,
    });
    expect(command).toHaveBeenCalledWith(
      '/log print with-extra-info follow-only where buffer="lab log"',
      ctx,
      { follow: true, maxMs: 3000 },
    );
    await run("get_logs", { print_as: "detail", with_extra_info: true, follow: true });
    expect(command).toHaveBeenCalledWith("/log print detail follow", ctx, {
      follow: true,
      maxMs: 5000,
    });
  });
  test("rejects ambiguous buffer, streaming and export inputs before I/O", async () => {
    for (const args of [
      { follow: true, follow_only: true },
      { follow_only: true, count_only: true },
      { follow_seconds: 1 },
      { buffer: "a", action: "b" },
      { count_only: true, with_extra_info: true },
    ]) {
      expect(await run("get_logs", args)).toMatch(/^Error:/);
    }
    expect(await run("monitor_logs", { action: "a", buffer: "b" })).toMatch(/^Error:/);
    for (const args of [
      { append: true },
      { append: true, format: "csv", filename: "f" },
      { format: "csv", with_extra_info: true },
    ])
      expect(await run("export_logs", args)).toMatch(/^Error:/);
    expect(command).not.toHaveBeenCalled();
  });
  test("exports plain log text with append and an exact filename", async () => {
    expect(
      await run("export_logs", {
        filename: "audit.txt",
        buffer: "memory",
        append: true,
        with_extra_info: true,
      }),
    ).toBe("Logs exported to file: audit.txt");
    expect(command.mock.calls[0]?.[0]).toBe(
      '/log print file=audit.txt append with-extra-info where buffer="memory"',
    );
  });
  test("CSV is serialized on the router with quoting, a formula guard and no overwrite", async () => {
    command
      .mockResolvedValueOnce("saved\r\n")
      .mockResolvedValueOnce("exists")
      .mockResolvedValueOnce("empty")
      .mockResolvedValueOnce("failure: no space");
    const args = { filename: "lab audit", format: "csv", buffer: "memory" };
    expect(await run("export_logs", args)).toBe("Logs exported to file: lab audit.csv");
    const script = command.mock.calls[0]?.[0] ?? "";
    expect(script).toContain('/file find where name="lab audit.csv"');
    expect(script).toContain('/log print as-value where buffer="memory"');
    expect(script).toContain(
      'order=("time","topics","message") options=dsv.remap file-name="lab audit.csv"',
    );
    expect(script).toContain("[=+@-]");
    expect(script).toContain(String.raw`[:find $msg "\""]`);
    expect(await run("export_logs", args)).toContain("already exists");
    expect(await run("export_logs", args)).toContain("No CSV file");
    expect(await run("export_logs", args)).toMatch(/^Error:/);
  });

  test.each(["\r\n", "\r\n\r\n"])(
    "limits complete detail records with separator %j",
    async (separator) => {
      const header = " time=2026-12-12 18:57:57 topics=system,info";
      const latest = [header, ' message="new time=12:00:00"', ' extra-info="app=ssh"'];
      command.mockResolvedValueOnce(
        `${header}\r\n message="old"${separator}${latest.join("\r\n")}`,
      );
      expect(await run("get_logs", { print_as: "detail", follow: true, limit: 1 })).toBe(
        `LOG ENTRIES:\n\n${latest.join("\n")}`,
      );
    },
  );

  test("combined query constructs every filter and returns the newest lines", async () => {
    command.mockResolvedValueOnce(
      " time=1 message=old\r\n\r\n time=2\r\n message=middle\r\n \r\n time=3 message=new\r\n\r\n",
    );
    const result = await run("get_logs", {
      topics: "system, firewall",
      action: "drop",
      message_filter: "denied",
      prefix_filter: "blocked",
      time_filter: "1h",
      limit: 2,
      follow: true,
      print_as: "detail",
    });
    expect(command.mock.calls[0]?.[0]).toBe(
      `/log print detail follow where (topics~"system" or topics~"firewall") and buffer="drop" and message~"denied" and message~"^blocked" and ${logSince("1h")}`,
    );
    // limit counts entries: a detail entry of two lines stays whole.
    expect(result).toBe("LOG ENTRIES:\n\n time=2\n message=middle\n\n time=3 message=new");
    expect(result).not.toContain("old");
    expect(command.mock.calls[0]?.[1]).toBe(ctx);
  });

  test("empty result returns a clear message", async () => {
    expect(await run("get_logs")).toBe("No log entries found matching the criteria.");
    expect(command.mock.calls[0]?.[0]).toBe("/log print");
  });

  test("value form is one line for each entry, and limit drops blank lines", async () => {
    // RouterOS `print value` lays every entry side by side in columns. It is never sent.
    command.mockResolvedValueOnce(
      "t1 system,info a\r\nt2 system,info b\r\nt3 dhcp,info c\r\n\r\n\r\n",
    );
    expect(await run("get_logs", { print_as: "value", limit: 2 })).toBe(
      "LOG ENTRIES:\n\nt2 system,info b\nt3 dhcp,info c",
    );
    expect(command.mock.calls[0]?.[0]).toBe("/log print");
    command.mockResolvedValueOnce("t1 a");
    await run("get_logs", { print_as: "terse" });
    expect(command.mock.calls[1]?.[0]).toBe("/log print terse");
  });

  test("severity error maps to two topics; topic view selects one", async () => {
    command.mockResolvedValue("entry");
    await run("get_logs_by_severity", { severity: "error", time_filter: "2h" });
    expect(command.mock.calls[0]?.[0]).toContain(
      `(topics~"error" or topics~"critical") and ${logSince("2h")}`,
    );
    await run("get_logs_by_topic", { topic: "dhcp" });
    expect(command.mock.calls[1]?.[0]).toBe('/log print where topics~"dhcp"');
  });

  test("search and system event aliases produce message filters", async () => {
    command.mockResolvedValue("entry");
    await run("search_logs", { search_term: "timeout", case_sensitive: true });
    expect(command.mock.calls[0]?.[0]).toContain('message~"timeout"');
    await run("get_system_events", { event_type: "config-change" });
    expect(command.mock.calls[1]?.[0]).toContain('message~"config changed"');
    await run("get_system_events", { event_type: "custom event" });
    expect(command.mock.calls[2]?.[0]).toContain('message~"custom event"');
  });

  test("security query groups topics, keywords and time; limits output", async () => {
    command.mockResolvedValueOnce("old\nnew");
    const result = await run("get_security_logs", { time_filter: "30m", limit: 1 });
    expect(command.mock.calls[0]?.[0]).toContain('topics~"firewall"');
    expect(command.mock.calls[0]?.[0]).toContain(
      'message~"(login|logout|failed|denied|blocked|attack|invalid|unauthorized)"',
    );
    expect(command.mock.calls[0]?.[0]).toContain(`${logSince("30m")}`);
    expect(result).toContain("new");
    expect(result).not.toContain("old");
    command.mockResolvedValueOnce("");
    expect(await run("get_security_logs")).toContain("No security-related");
  });

  test("log statistics skip zero or nonnumeric topic counts", async () => {
    command
      .mockResolvedValueOnce("9")
      .mockResolvedValueOnce("2")
      .mockResolvedValueOnce("0")
      .mockResolvedValueOnce("oops");
    const result = await run("get_log_statistics");
    expect(result).toContain("Total log entries: 9");
    expect(result).toContain("Info: 2");
    expect(result).not.toContain("Warning:");
    expect(result).not.toContain("Error:");
    expect(command).toHaveBeenCalledTimes(10);
    expect(command.mock.calls.at(-2)?.[0]).toContain("- 1h");
    expect(command.mock.calls.at(-1)?.[0]).toContain("- 1d");
  });

  test("export builds file and filters; nonempty result is reported", async () => {
    expect(
      await run("export_logs", { filename: "audit", topics: "system", time_filter: "1d" }),
    ).toContain("audit.txt");
    expect(command.mock.calls[0]?.[0]).toBe(
      `/log print file=audit where topics~"system" and ${logSince("1d")}`,
    );
    command.mockResolvedValueOnce("failure: denied");
    expect(await run("export_logs", { filename: "audit" })).toContain(
      "Error: Log export unconfirmed",
    );
  });

  test("monitor caps the window and returns only the newest hundred lines", async () => {
    command.mockResolvedValueOnce(Array.from({ length: 105 }, (_, i) => `line-${i}`).join("\n"));
    const result = await run("monitor_logs", { duration: 120, topics: "system", action: "accept" });
    expect(command.mock.calls[0]?.[0]).toBe(
      `/log print where topics~"system" and buffer="accept" and ${logSince("60s")}`,
    );
    expect(result).toContain("line-104");
    expect(result).not.toContain("line-0\n");
    command.mockResolvedValueOnce("");
    expect(await run("monitor_logs", { duration: 5 })).toContain("No log entries in this window");
  });

  test("reports the count without opening a follow stream or claiming deletion", async () => {
    command.mockResolvedValueOnce("12");
    expect(await run("clear_logs")).toContain("No logs were cleared. Current entries: 12.");
    expect(command.mock.calls[0]?.[0]).toBe("/log print count-only");
    command.mockResolvedValueOnce("failure: denied");
    expect(await run("clear_logs")).toContain("Error: Cannot verify log count");
  });
});
test("issuer-specific TLS selection excludes other issuers and DNS", async () => {
  const events = [
    ["certificate", "TLS issuer=Example CA"],
    ["certificate", "TLS issuer=Example CA 2"],
    ["dns", "query example.test"],
    ["dns", "TLS issuer=Example CA"],
  ];
  command.mockImplementationOnce(async (cmd) => {
    const [, topic, pattern] = cmd.match(/where topics~"([^"]+)" and message~"([^"]+)"/) ?? [];
    if (!topic || !pattern) throw new Error("Missing router filters");
    return events
      .filter(([t, m]) => t === topic && new RegExp(pattern.replace("\\$", "$")).test(m!))
      .map((row) => row.join(" "))
      .join("\n");
  });
  expect(
    await run("get_logs", { topics: "certificate", message_filter: "TLS.*issuer=Example CA$" }),
  ).toBe("LOG ENTRIES:\n\ncertificate TLS issuer=Example CA");
});
