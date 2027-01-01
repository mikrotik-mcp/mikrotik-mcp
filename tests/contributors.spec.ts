import { afterEach, expect, test, vi } from "vite-plus/test";
import { renderContributors } from "../scripts/contributors";

afterEach(() => vi.unstubAllGlobals());

test("only fetches eligible contributors and wraps circular avatars after twelve", async () => {
  const fetchAvatar = vi.fn(
    async () => new Response("avatar", { headers: { "content-type": "image/png" } }),
  );
  vi.stubGlobal("fetch", fetchAvatar);
  const people = Array.from({ length: 13 }, (_, i) => ({
    id: i + 1,
    login: `user-${i}`,
    type: "User",
  }));
  const svg = await renderContributors([
    ...["Claude", "OPENBOT", "claude[bot]", "open-bot", "claude-code"].map((login) => ({
      id: 99,
      login,
      type: "User",
    })),
    { id: 98, login: "automation", type: "Bot" },
    ...people,
  ]);
  expect(fetchAvatar).toHaveBeenCalledTimes(13);
  expect(svg).not.toMatch(/claude|open-?bot|automation/i);
  expect(svg.match(/clip-path="url\(#avatar\)"/g)).toHaveLength(13);
  expect(svg).toContain('viewBox="0 0 812 132"');
  expect(svg).toContain("translate(0 68)");
  expect(svg).toContain("<title>user-12</title>");
});

test("does not replace the published image with an empty list or a failed download", async () => {
  vi.stubGlobal("fetch", async () => new Response(null, { status: 503 }));
  await expect(renderContributors([])).rejects.toThrow("empty contributor list");
  await expect(renderContributors([{ id: 1, login: "alice", type: "User" }])).rejects.toThrow(
    "503",
  );
});
