// @vitest-environment happy-dom
import { act, createElement as h } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vite-plus/test";
import { api, postJson } from "../../ui/observability/services/api";
import { Atlas, atlasRoutes } from "../../ui/observability/pages/atlas/atlas";
import { videoSource } from "../../ui/observability/pages/atlas/video";
import { buildQuery } from "../../ui/observability/pages/atlas/fleet";
import { atlasPages } from "../../ui/observability/routing/atlas-pages";
import { parseViewHash, viewGroup } from "../../ui/observability/routing/navigation";

vi.mock("../../ui/observability/services/api", () => ({ api: vi.fn(), postJson: vi.fn() }));
vi.hoisted(() => Reflect.deleteProperty(Element.prototype, "animate"));
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const status = {
  library: true,
  enabled: true,
  devices: [{ name: "sample", requirements: [] }],
  tools: [{ name: "list_interfaces", title: "Interfaces" }],
};
const settings = {
  revision: "one",
  fromFile: true,
  path: "",
  files: [],
  policy: { enabled: false, notify: [], minRisk: "WRITE", ttlMinutes: 30 },
  targets: [],
  jwt: false,
};
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.mocked(api).mockImplementation(async (path) => (path.endsWith("status") ? status : settings));
  vi.mocked(postJson).mockResolvedValue({ section: "manual", rows: [], offset: 0, more: false });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});
const renderPage = async (id: keyof typeof atlasRoutes) =>
  act(async () => root.render(h(atlasRoutes[id])));
const choose = async (selector: string, index = 0) =>
  act(async () => host.querySelectorAll<HTMLButtonElement>(selector)[index].click());

async function click(text: string) {
  const button = Array.from(host.querySelectorAll("button")).find(
    (el) => el.textContent?.trim() === text,
  );
  expect(button, text).toBeDefined();
  await act(async () => button!.click());
}
test("Atlas directory links every registered page, including disabled governance controls", async () => {
  await act(async () => root.render(h(Atlas, {})));
  const links = [...host.querySelectorAll(".ax-directory a")].map((a) => a.getAttribute("href"));
  expect(links).toHaveLength(14);
  for (const view of atlasPages) {
    expect(links).toContain(`#/${view.id}`);
    expect(parseViewHash(`#/${view.id}`)).toBe(view.id);
    expect(viewGroup(view.id).id).toBe(view.group);
    await act(async () => root.render(h(atlasRoutes[view.id])));
    expect(host.querySelector(".ax-title h2")?.textContent).toBe(view.label);
    if (view.group === "governance") expect(host.textContent).toContain("Review changes");
  }
  expect(vi.mocked(postJson).mock.calls.every(([path]) => path === "/api/atlas/library")).toBe(
    true,
  );
});

test.each(["knowledge-base", "version-intelligence"] as const)(
  "%s enables its submit button when the first Rosetta installation completes",
  async (id) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let ready = false;
    vi.mocked(api).mockImplementation(async (path) =>
      path.endsWith("status") ? { ...status, library: ready, installing: !ready } : settings,
    );
    vi.mocked(postJson).mockResolvedValue({
      rows: [{ version: "7.25.3" }, { version: "7.25.2" }],
      offset: 0,
      more: false,
    });
    await renderPage(id);
    expect(host.textContent).toContain("Installing and verifying Rosetta");
    expect(host.textContent).not.toContain("Open Connections");
    expect(postJson).not.toHaveBeenCalled();
    ready = true;
    await act(async () => vi.advanceTimersByTime(2000));
    const submit = host.querySelector<HTMLButtonElement>(".at-controls button[type=submit]");
    expect(submit?.disabled).toBe(false);
    expect(submit?.textContent?.trim()).toBe(id === "knowledge-base" ? "Search" : "Compare");
    await act(async () => submit!.click());
    expect(postJson).toHaveBeenLastCalledWith(
      "/api/atlas/library",
      expect.objectContaining({ section: id === "knowledge-base" ? "manual" : "diff" }),
      expect.anything(),
    );
    const calls = vi.mocked(api).mock.calls.length;
    await act(async () => vi.advanceTimersByTime(4000));
    expect(api).toHaveBeenCalledTimes(calls);
  },
);

test("disconnected catalog shows the connection wizard without dispatching a search", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith("status") ? { ...status, library: false } : settings,
  );
  await act(async () => root.render(h(atlasRoutes["knowledge-base"])));
  expect(host.textContent).toContain("Rosetta database");
  expect(host.querySelector(".ax-settings")).toBeNull();
  expect(host.textContent).toContain("Open Connections");
  expect(host.querySelector<HTMLButtonElement>(".at-controls button[type=submit]")?.disabled).toBe(
    true,
  );
  await act(async () => host.querySelector<HTMLButtonElement>(".at-examples button")!.click());
  await click("Connections");
  expect(host.querySelector(".ax-settings")).not.toBeNull();
  await click("Close settings");
  expect(host.querySelector(".ax-settings")).toBeNull();
  expect(postJson).not.toHaveBeenCalled();
});
test("the changelog distinguishes pending releases from installed article changes", async () => {
  vi.useFakeTimers();
  const updates = {
    managed: true,
    syncing: true,
    available: 2,
    version: "0.12.1",
    checkedAt: Date.now(),
    releases: [
      {
        version: "0.13.0",
        publishedAt: "2026-12-01T10:00:00Z",
        notes: "**Queues** updated\n\n<img src=x>",
      },
    ],
  };
  const empty = { count: 0, titles: [] };
  let updated = false;
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.endsWith("status")) return status;
    if (!path.endsWith("updates")) return settings;
    if (!updated) return updates;
    return {
      ...updates,
      syncing: false,
      available: 0,
      version: "0.13.0",
      installed: {
        from: "0.12.1",
        count: 2,
        at: Date.now(),
        added: empty,
        edited: { count: 1, titles: ["Simple queue"] },
        removed: empty,
      },
    };
  });
  await renderPage("knowledge-base");
  expect(host.querySelector(".kb-sync")?.textContent).toContain("2 updates available");
  await click("Changelog");
  expect(document.querySelector(".kb-releases strong")?.textContent).toBe("v0.13.0");
  expect(document.querySelector(".kb-releases .sc-markdown strong")?.textContent).toBe("Queues");
  expect(document.querySelector(".kb-releases img")).toBeNull();
  updated = true;
  await act(async () => vi.advanceTimersByTimeAsync(2500));
  expect(host.querySelector(".kb-sync")?.textContent).toContain("Up to date");
  expect(host.querySelector(".kb-sync")?.textContent).toContain("2 updates installed");
  expect(document.querySelector(".kb-delta li")?.textContent).toBe("Simple queue");
  expect(document.querySelector(".kb-releases b")?.textContent).toBe("Installed");
});

async function showReleases(notes: string[], extra = {}) {
  const releases = notes.map((text, i) => ({
    version: `0.12.${notes.length - i}`,
    notes: text,
    publishedAt: "2026-12-01T10:00:00Z",
  }));
  vi.mocked(api).mockImplementation(async (path) => {
    if (path.endsWith("status")) return status;
    if (!path.endsWith("updates")) return settings;
    return {
      managed: true,
      version: releases[0]?.version ?? "0.12.1",
      available: 0,
      checkedAt: Date.now(),
      syncing: false,
      nextCheck: Date.now() + 86400000,
      releases,
      ...extra,
    };
  });
  await renderPage("knowledge-base");
  vi.mocked(postJson).mockClear(); // The reader searches for WireGuard on mount.
  await click("Changelog");
}

const drawerClick = (selector: string) =>
  act(async () =>
    document.querySelector<HTMLButtonElement>(`[role="dialog"] ${selector}`)!.click(),
  );

test("the release timeline follows every version, keeps technical-only builds readable and handles empty notes", async () => {
  await showReleases([
    "### Changed\n- **A.** New docs",
    "## Database Stats\n- **Pages:** 393",
    "v3",
    "v4",
    "v5",
    "v6",
    "",
  ]);
  const version = () => document.querySelector(".kb-releases strong")?.textContent;
  expect(version()).toBe("v0.12.7");
  expect(document.querySelectorAll(".kb-stop")).toHaveLength(5);
  expect(document.querySelector<HTMLButtonElement>('[aria-label="Newer release"]')?.disabled).toBe(
    true,
  );
  await drawerClick('[aria-label="Older release"]');
  expect(version()).toBe("v0.12.6");
  expect(document.querySelector(".kb-log-group")?.textContent).toContain("393");
  expect(document.querySelector('.kb-releases [role="tablist"]')).toBeNull();
  expect(document.querySelector(".kb-releases b")).toBeNull();
  await drawerClick('[aria-label^="View v0.12.3,"]');
  await drawerClick('[aria-label^="View v0.12.1,"]');
  expect(version()).toBe("v0.12.1");
  expect(document.querySelector(".kb-log-empty")?.textContent).toContain("No notes");
  expect(document.querySelector<HTMLButtonElement>('[aria-label="Older release"]')?.disabled).toBe(
    true,
  );
  expect(document.querySelector(".kb-releases a")?.getAttribute("href")).toBe(
    "https://github.com/tikoci/rosetta/releases/tag/v0.12.1",
  );
  expect(postJson).not.toHaveBeenCalled();
});

test("changelog splits top-level changes, preserves code and nested lists, and switches to technical tables", async () => {
  await showReleases([
    [
      "## Changes in 0.12.1",
      "### Changed",
      "- **New manual.** Details",
      "  - Inner bullet",
      "- The `/ip/route` path moved. Follow the new path.",
      "",
      "~~~text",
      "### Fixed",
      "- **Example.** Not a release",
      "~~~",
      "",
      "### Fixed",
      "- **New fix.** Fixed body",
      "",
      "## Database Stats",
      "",
      "| Name | Value |",
      "| --- | --- |",
      "| Pages | 393 |",
      "",
      "## Build Info",
      "- **Version:** 7.25.3",
    ].join("\n"),
  ]);
  const root = document.querySelector(".kb-releases")!;
  expect(root.querySelectorAll("h3")).toHaveLength(2);
  expect(root.querySelectorAll(".kb-log-entry button[aria-expanded]")).toHaveLength(3);
  expect(root.querySelectorAll(".kb-log-entry button[aria-expanded=true]")).toHaveLength(1);
  expect(root.textContent).toContain("Inner bullet");
  expect(root.textContent).not.toContain("Follow the new path.");
  expect(root.querySelector("pre")?.textContent).toContain("### Fixed");
  await drawerClick(".kb-log-tools .monitor-btn");
  expect(root.textContent).toContain("Follow the new path.");
  expect(root.textContent).toContain("Fixed body");
  await drawerClick(".kb-log-tools .monitor-btn");
  expect(root.querySelectorAll(".kb-log-entry button[aria-expanded=true]")).toHaveLength(0);
  await drawerClick(".kb-log-entry button");
  await drawerClick(".kb-log-tools [role=tab]:last-child");
  expect(root.querySelector("table")?.textContent).toContain("393");
  expect(root.textContent).toContain("7.25.3");
  await drawerClick(".kb-log-tools [role=tab]:first-child");
  expect(root.textContent).toContain("Inner bullet");
});

test("a failed initial sync still shows the retry schedule and an empty state", async () => {
  await showReleases([], { error: "Offline" });
  expect(document.querySelector(".kb-log-state")?.textContent).toContain("Retry");
  expect(document.querySelector(".kb-changelog [role=alert]")?.textContent).toContain("Offline");
  expect(document.querySelector(".kb-log-empty")?.textContent).toContain("first successful check");
  expect(document.querySelector(".kb-rail")).toBeNull();
});

test("the knowledge reader follows the selected article and keeps its list when changing parts", async () => {
  const page = (excerpt: string) => ({
    section: "page",
    rows: [{ excerpt, characters: 12600 }],
    more: true,
    offset: 0,
  });
  vi.mocked(postJson)
    .mockResolvedValueOnce({
      section: "manual",
      offset: 12,
      more: true,
      rows: [
        { id: 21, title: "First", excerpt: "Overview" },
        { id: 22, title: "Second", excerpt: "Another overview", url: "javascript:alert(1)" },
      ],
    })
    .mockResolvedValueOnce(page("# First\n\n## Setup\n\nSample\n\n~~~\n# comment\n~~~"))
    .mockResolvedValueOnce(page("# Second\n\nFull article\n\n**Last para"))
    .mockResolvedValueOnce({ ...page("graph**"), more: false, offset: 12000 });
  await renderPage("knowledge-base");
  expect(host.querySelectorAll(".kb-chapters button")).toHaveLength(2);
  expect(host.querySelector('[aria-label="Jump to Setup"]')).not.toBeNull();
  await choose(".ax-shelf button", 1);
  expect(host.textContent).toContain("Full article");
  expect(host.querySelector(".kb-document a")).toBeNull();
  await choose('[aria-label="Focus on article"]');
  expect(host.querySelector(".kb-index")?.hasAttribute("hidden")).toBe(true);
  await click("Continue reading");
  expect(postJson).toHaveBeenLastCalledWith(
    "/api/atlas/library",
    { section: "page", query: "22", offset: 12000 },
    expect.anything(),
  );
  expect(host.textContent).toContain("Full article");
  expect(host.querySelector(".kb-paper strong")?.textContent).toBe("Last paragraph");
  await choose('[aria-label="Show results"]');
  expect(host.querySelector('.ax-shelf [aria-pressed="true"]')?.textContent).toContain("Second");
  expect(host.textContent).toContain("13–14");
});

test("a missing article keeps the excerpt available and supports a local retry", async () => {
  vi.mocked(postJson)
    .mockResolvedValueOnce({
      section: "manual",
      rows: [{ id: 5, title: "Bridge", excerpt: "Short preview" }],
      more: false,
      offset: 0,
    })
    .mockRejectedValueOnce(new Error("not available"))
    .mockResolvedValueOnce({
      section: "page",
      rows: [{ excerpt: "Complete article" }],
      more: false,
      offset: 0,
    });
  await renderPage("knowledge-base");
  expect(host.textContent).toContain("Short preview");
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Could not load");
  await click("Try again");
  expect(host.textContent).toContain("Complete article");
  expect(host.textContent).not.toContain("Short preview");
});

test("WireGuard highlights INI files and the configuration inside wg-import without changing the source", async () => {
  const ini =
    "[Interface]  \nAddress =192.168.88.3/24  \nListenPort = 13533\nPrivateKey = sample=\n\n[Peer]\nEndpoint = 192.0.2.10:51820";
  const command = `/interface/wireguard/wg-import config-string="\n${ini}"\n/ip/address print`;
  const excerpt = `~~~ini\n${ini}\n~~~\n\n~~~ros\n${command}\n~~~`;
  vi.mocked(postJson)
    .mockResolvedValueOnce({ section: "manual", rows: [{ id: 1, title: "WireGuard" }] })
    .mockResolvedValueOnce({ section: "page", rows: [{ excerpt }] })
    .mockResolvedValueOnce({
      section: "examples",
      rows: [{ id: 1, title: "WireGuard", excerpt: `${ini}\n\n${command}` }],
    });
  await renderPage("knowledge-base");
  function check(block: Element, source: string) {
    expect(block.textContent).toBe(source);
    const tokens = (name: string) =>
      Array.from(
        block.querySelectorAll(`span[style*="--term-syn-${name}"]`),
        (el) => el.textContent,
      ).join("");
    expect(tokens("path")).toContain("Interface");
    expect(tokens("path")).toContain("Peer");
    expect(tokens("argument")).toContain("ListenPort");
    expect(tokens("number")).toContain("192.168.88.3/24");
    expect(tokens("string")).toContain("sample=");
    if (source.includes("wg-import")) expect(tokens("path")).toContain("/ip/address");
  }
  const blocks = host.querySelectorAll(".kb-paper pre code");
  check(blocks[0], `${ini}\n`);
  check(blocks[1], `${command}\n`);
  await click("Examples");
  check(host.querySelector(".kb-code pre")!, `${ini}\n\n${command}`);
});

test("knowledge articles highlight RouterOS fences without interpreting output or inline code", async () => {
  const command = '/queue/simple\nadd name="<test>" target=192.168.88.10/32';
  const excerpt = [
    "Use `/queue/simple`.",
    "~~~ros",
    command,
    "~~~",
    "~~~routeros",
    "/ip/firewall/filter print",
    "~~~",
    "~~~text",
    "/queue print",
    "~~~",
  ].join("\n");
  vi.mocked(postJson)
    .mockResolvedValueOnce({ section: "manual", rows: [{ id: 1, title: "Queues" }] })
    .mockResolvedValueOnce({ section: "page", rows: [{ excerpt }] });
  await renderPage("knowledge-base");
  const blocks = host.querySelectorAll(".kb-paper pre code");
  expect(blocks[0].textContent).toBe(`${command}\n`);
  expect(blocks[0].querySelector("test")).toBeNull();
  for (const block of [blocks[0], blocks[1]]) {
    expect(block.querySelector('span[style*="--term-syn-path"]')).not.toBeNull();
  }
  expect(blocks[2].innerHTML).toBe("/queue print\n");
  expect(host.querySelector(".kb-paper p code")?.innerHTML).toBe("/queue/simple");
});

test("knowledge collections share a topic and late page responses cannot replace a different result", async () => {
  const stale = Promise.withResolvers<unknown>();
  const example = "/queue/simple\n  print bytes where name=tv\n";
  const row = { id: 42, title: "Queues", excerpt: "Short preview" };
  vi.mocked(postJson)
    .mockResolvedValueOnce({ section: "manual", rows: [row], more: false, offset: 0 })
    .mockReturnValueOnce(stale.promise)
    .mockResolvedValueOnce({
      section: "examples",
      rows: [{ ...row, excerpt: example }],
      more: false,
      offset: 0,
    })
    .mockResolvedValueOnce({
      section: "page",
      rows: [{ excerpt: "Example context" }],
      more: false,
      offset: 0,
    })
    .mockResolvedValueOnce({
      section: "warnings",
      rows: [{ title: "Caution", excerpt: "Review the limits." }],
      more: false,
      offset: 0,
    });
  await renderPage("knowledge-base");
  const signal = vi.mocked(postJson).mock.calls[1][2];
  await click("Examples");
  expect(signal?.aborted).toBe(true);
  await act(async () => stale.resolve({ rows: [{ excerpt: "Old answer" }] }));
  expect(host.querySelector(".kb-code pre")?.textContent).toBe(example);
  expect(host.querySelector('.kb-code pre span[style*="--term-syn-path"]')).not.toBeNull();
  await click("Read page");
  expect(host.textContent).toContain("Example context");
  await click("Show example");
  const copy = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  await choose('[aria-label="Copy example"]');
  expect(copy).toHaveBeenCalledWith(example);
  copy.mockRestore();
  await click("Warnings");
  expect(host.textContent).toContain("Review the limits.");
  expect(postJson).toHaveBeenLastCalledWith(
    "/api/atlas/library",
    expect.objectContaining({ section: "warnings", query: "WireGuard" }),
    expect.anything(),
  );
});

test("the path builder transfers a property to command history without executing a command", async () => {
  await act(async () => root.render(h(atlasRoutes["command-explorer"])));
  await click("/ip");
  await click("address/add");
  await click("Trace history");
  const calls = vi.mocked(postJson).mock.calls;
  expect(calls.at(-1)?.[1]).toMatchObject({ section: "history", query: "/ip/address/add/address" });
  expect(calls.every(([url]) => url === "/api/atlas/library")).toBe(true);
});

test("disabled Atlas still shows the query builder and blocks reads", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith("status") ? { ...status, enabled: false } : settings,
  );
  await act(async () => root.render(h(atlasRoutes["query-builder"])));
  const read = Array.from(host.querySelectorAll("button")).find(
    (el) => el.textContent?.trim() === "Read 1",
  );
  expect(read?.disabled).toBe(true);
  expect(postJson).not.toHaveBeenCalled();
});
test("policy changes require separate review and save actions on the same revision", async () => {
  vi.mocked(postJson).mockResolvedValue({ message: "Reviewed", fromFile: true });
  await act(async () => root.render(h(atlasRoutes["approval-center"])));
  await act(async () => host.querySelector<HTMLElement>('[role="switch"]')!.click());
  await click("Review changes");
  expect(postJson).toHaveBeenCalledTimes(1);
  expect(vi.mocked(postJson).mock.calls[0][1]).toMatchObject({
    revision: "one",
    preview: true,
    action: { kind: "approvals", policy: { enabled: true } },
  });
  await click("Save changes");
  expect(vi.mocked(postJson).mock.calls[1][1]).toMatchObject({ revision: "one", preview: false });
});

test("the visual builder emits the group and sum query for a fleet read", () => {
  const query = buildQuery({
    where: [{ field: "type", op: "eq", value: "ether" }],
    aggregate: "sum",
    field: "bytes",
    select: "group, sum",
    groupBy: "port",
    direction: "desc",
    orderBy: "sum",
    limit: "1",
  });
  expect(query).toEqual({
    where: [{ field: "type", op: "eq", value: "ether" }],
    aggregate: "sum",
    field: "bytes",
    select: ["group", "sum"],
    groupBy: "port",
    direction: "desc",
    orderBy: "sum",
    limit: 1,
  });
});

test("directory filters preserve the exact links for each family", async () => {
  await act(async () => root.render(h(Atlas, {})));
  await click("Fleet Operations");
  expect(
    [...host.querySelectorAll(".ax-directory a")].map((el) => el.getAttribute("href")),
  ).toEqual(["#/parallel-execution", "#/query-builder", "#/result-explorer"]);
  await click("All tools");
  expect(host.querySelectorAll(".ax-directory a")).toHaveLength(14);
});

test("offline comparison swaps the draft without dispatching it", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith("status") ? { ...status, library: false } : settings,
  );
  await renderPage("version-intelligence");
  const draft = () => JSON.parse(host.querySelector(".ax-draft pre")!.textContent!);
  expect(draft()).toMatchObject({ from: "7.25.2", to: "7.25.3", section: "diff" });
  await choose('[aria-label="Swap versions"]');
  expect(draft()).toMatchObject({ to: "7.25.2", from: "7.25.3" });
  expect(postJson).not.toHaveBeenCalled();
});
test("transcript matches pair timestamps with safe source links", async () => {
  vi.mocked(postJson).mockResolvedValue({
    section: "videos",
    rows: [
      { title: "First", seconds: 75, url: "https://example.test/a?t=75", excerpt: "**Network**" },
      {
        title: "Other",
        seconds: 123,
        url: "javascript:alert(1)",
        excerpt: "![no fetch](https://example.test/image.png)",
      },
    ],
    more: false,
    offset: 0,
  });
  await renderPage("video-library");
  expect(host.querySelector(".ax-reader a")?.textContent).toContain("1:15");
  expect(host.querySelector(".ax-reader strong")?.textContent).toBe("Network");
  await choose(".ax-reel button", 1);
  expect(host.querySelector(".ax-reader h3")?.textContent).toBe("Other");
  expect(host.querySelector(".ax-reader a, .ax-reader img")).toBeNull();
});
test("each Atlas tool has an independent touch illustration and keeps its direct link", async () => {
  await act(async () => root.render(h(Atlas, {})));
  const drawings = host.querySelectorAll(".ax-directory a .ax-touch-scene svg.ax-art");
  expect([...drawings].map((el) => el.getAttribute("data-scene"))).toEqual(
    atlasPages.map((page) => page.id),
  );
  for (const drawing of drawings) {
    expect(drawing.getAttribute("aria-hidden")).toBe("true");
    expect(drawing.closest("a")?.getAttribute("href")).toBe(
      `#/${drawing.getAttribute("data-scene")}`,
    );
  }
});

test("video chapters stay within one source, preview is opt-in and missing text has guidance", async () => {
  vi.mocked(postJson).mockResolvedValue({
    section: "videos",
    offset: 0,
    more: false,
    rows: [
      {
        title: "Clip",
        chapter: "WiFi",
        seconds: 27,
        url: "https://www.youtube.com/watch?v=abc12345678&t=27s",
        excerpt: "Use /interface/wifi here.",
      },
      {
        title: "Clip",
        chapter: "Intro",
        seconds: 0,
        url: "https://youtu.be/abc12345678",
        excerpt: null,
      },
      {
        title: "Other",
        chapter: "Other",
        seconds: 2,
        url: "https://example.test/movie?t=2",
        excerpt: "Other",
      },
    ],
  });
  await renderPage("video-library");
  expect(host.querySelector(".ax-screen iframe")).toBeNull();
  expect(host.querySelector(".ax-chapters code")?.textContent).toBe("/interface/wifi");
  expect(host.querySelectorAll(".ax-chapters button")).toHaveLength(2);
  expect(host.querySelector(".ax-poster")?.getAttribute("aria-label")).toContain("0:27");
  expect(videoSource({ url: "https://youtu.be/abc12345678&t=27s", seconds: 27 })?.embed).toContain(
    "youtube-nocookie.com/embed/abc12345678?start=27&autoplay=1&mute=1",
  );
  await choose(".ax-chapters button");
  expect(host.querySelector("iframe")).toBeNull();
  expect(host.textContent).toContain("No transcript is available");
  expect(host.querySelector(".ax-sources a")?.getAttribute("href")).toContain("t=0s");
});

test("native player can float and retains a source link if playback fails", async () => {
  vi.mocked(postJson).mockResolvedValue({
    section: "videos",
    offset: 0,
    more: false,
    rows: [
      {
        title: "Archive",
        seconds: 61,
        url: "https://example.test/archive.mp4?t=61s",
        excerpt: "Recorded excerpt",
      },
    ],
  });
  await renderPage("video-library");
  await choose(".ax-poster");
  await click("Float player");
  const video = host.querySelector<HTMLVideoElement>(".ax-screen[data-floating] video")!;
  expect(video).toBeTruthy();
  await act(async () => {
    video.dispatchEvent(new Event("error"));
  });
  expect(host.querySelector("video")).toBeNull();
  expect(host.querySelector(".ax-sources a")?.getAttribute("href")).toBe(
    "https://example.test/archive.mp4#t=61",
  );
  expect(host.textContent).toContain("Recorded excerpt");
});
test("sample interface preview applies the actual query without network reads", async () => {
  await renderPage("query-builder");
  await click("Count by type");
  expect(host.querySelector(".ax-preview code")?.textContent).toContain('"aggregate":"count"');
  expect(host.querySelector(".ax-preview")?.textContent).toContain("wireguard");
  await click("Smallest MTU");
  expect(host.querySelector(".ax-preview")?.textContent).toContain("wg-home");
  expect(host.querySelector(".ax-preview")?.textContent).not.toContain("ether1");
  expect(postJson).not.toHaveBeenCalled();
});
test("five selected routers use two batches and a cleared selection cannot run", async () => {
  vi.mocked(api).mockImplementation(async (path) =>
    path.endsWith("status")
      ? { ...status, devices: Array.from({ length: 5 }, (_, i) => ({ name: `router${i}` })) }
      : settings,
  );
  await renderPage("parallel-execution");
  await click("Select all");
  expect(host.querySelectorAll(".ax-lane[aria-pressed=true]")).toHaveLength(5);
  expect(host.textContent).toContain("Batch 2 / port 1");
  await click("Clear selection");
  expect(host.querySelectorAll(".ax-lane[aria-pressed=true]")).toHaveLength(0);
  await click("Read 0");
  expect(postJson).not.toHaveBeenCalled();
});
test("the results preview filters failed samples and clears locally", async () => {
  await renderPage("result-explorer");
  await click("Explore sample results");
  await choose(".ax-counts button", 2);
  expect(host.querySelectorAll(".at-fleet article")).toHaveLength(1);
  expect(host.textContent).toContain("Sample C");
  await click("Clear results");
  expect(host.textContent).toContain("No fleet read in this tab");
  expect(postJson).not.toHaveBeenCalled();
});
test("policy coverage and example reviewers stay local", async () => {
  await renderPage("approval-center");
  const gates = () => host.querySelectorAll(".ax-scale [data-gated=true]").length;
  expect(gates()).toBe(0);
  await choose('[role="switch"]');
  expect(gates()).toBe(4);
  await renderPage("four-eyes-review");
  await click("Same admin");
  expect(host.textContent).toContain("cannot approve their own request");
  expect(postJson).not.toHaveBeenCalled();
});
