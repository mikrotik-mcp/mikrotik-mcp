// @vitest-environment happy-dom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { LearningLab } from "../../ui/observability/pages/learning-lab";
import { postOperation } from "../../ui/observability/services/api";
import { sandbox, practiceInput, study, studyInput } from "../../src/learning/lab";

const config = vi.hoisted(() => ({ readOnly: false }));
vi.mock("../../src/core/runtime", () => ({ getConfig: () => config }));
vi.mock("../../src/learning/progress", () => ({
  workspaceStore: () => ({ progress: async () => ({}) }),
}));

vi.hoisted(() => Reflect.deleteProperty(Element.prototype, "animate"));
vi.mock("../../ui/observability/services/api", () => ({ postOperation: vi.fn() }));

afterEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
});
test.each([true, false])("hint, example and checks respect readOnly=%s", async (readOnly) => {
  config.readOnly = readOnly;
  vi.mocked(postOperation).mockImplementation(async (path, body) => {
    if (path.endsWith("/packet")) return sandbox(practiceInput.parse(body));
    if (path.endsWith("/submit")) throw new Error("Refresh the lesson");
    return study(studyInput.parse(body));
  });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const click = async (label: string) => {
    const button = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(label));
    expect(button?.disabled, label).toBe(false);
    await act(async () => button!.click());
  };
  try {
    await act(async () => root.render(createElement(LearningLab)));
    expect(host.querySelector(".ll-settings")).toBeNull();
    await click("RouterOS");
    expect(host.querySelector(".ll-settings")).not.toBeNull();
    await click("RouterOS");
    await click("Walk through");
    expect(host.querySelector(".ll-explain")?.textContent).toContain("Claude or Codex");
    await click("Next node");
    expect(host.querySelector(".ll-node[aria-pressed=true]")?.textContent).toBe("MCP server");
    await click("Next node");
    expect(host.querySelector(".ll-explain")?.textContent).toContain("Tool catalog");
    await click("Finish");
    expect(host.querySelector(".ll-explain")).toBeNull();
    expect(postOperation).toHaveBeenCalledTimes(1);
    await click("Hint");
    expect(host.textContent).toContain("A stdio client starts");
    await click("Worked example");
    expect(host.textContent).toContain("progress unchanged");
    expect(vi.mocked(postOperation).mock.calls.every(([url]) => url.endsWith("/study"))).toBe(true);
    await click("mikrotik-mcp --version");
    await click(readOnly ? "Check preview" : "Check & save");
    expect(postOperation).toHaveBeenLastCalledWith(
      readOnly ? "/api/learning-lab/study" : "/api/learning-lab/submit",
      expect.objectContaining({ lesson: "connect", step: "transport", answer: "version" }),
    );
    if (readOnly) {
      expect(host.textContent).toContain("Try again");
      expect(host.textContent).toContain("0 attempts");
      await click("Next step");
      expect(host.textContent).toContain("Find a tool");
    } else {
      expect(host.querySelector('[role="alert"]')?.textContent).toContain("Refresh the lesson");
      await click("Reload track");
      expect(host.querySelector('[role="alert"]')).toBeNull();
    }
    await click("Test a firewall change");
    expect(host.querySelector(".ll-stop")).toBeNull();
    await click("Trace packet");
    expect(host.querySelector(".ll-stop")).not.toBeNull();
    expect(host.querySelector(".ll-scene")?.getAttribute("data-verdict")).toBe("drop");
    await click("West");
    expect(host.querySelector(".ll-explain")?.textContent).toContain("West");
    await click("Budget a tunnel test");
    expect(host.querySelector(".ll-explain")).toBeNull();
    expect(host.querySelector(".ll-node")?.textContent).toBe("Backup");
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});
