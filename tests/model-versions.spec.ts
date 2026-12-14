import { afterEach, expect, test, vi } from "vite-plus/test";
import models from "../src/embeddings/models.json";
import { checkRevision, revisionCheck } from "../src/embeddings/versions";

afterEach(() => {
  vi.unstubAllGlobals();
});

test("revision checks are explicit, coalesce concurrent requests and never change the install pin", async () => {
  const { repo, revision } = models.mini;
  const latest = "a".repeat(40);
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ sha: revision, lastModified: "2026-10-05T00:00:00.000Z" }),
    )
    .mockResolvedValueOnce(Response.json({ sha: latest }));
  vi.stubGlobal("fetch", fetcher);
  expect(revisionCheck("mini")).toBeUndefined();
  expect(fetcher).not.toHaveBeenCalled();
  const check = checkRevision("mini");
  expect(revisionCheck("mini")?.status).toBe("checking");
  await Promise.all([check, checkRevision("mini")]);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher).toHaveBeenCalledWith(
    `https://huggingface.co/api/models/${repo}?expand[]=sha&expand[]=lastModified`,
    expect.objectContaining({ redirect: "error" }),
  );
  expect(revisionCheck("mini")).toMatchObject({
    status: "current",
    revision,
    modifiedAt: "2026-10-05T00:00:00.000Z",
  });
  await checkRevision("mini");
  expect(revisionCheck("mini")).toMatchObject({ status: "changed", revision: latest });
  expect(models.mini.revision).toBe(revision);
});

test("invalid upstream data, rate limits and connection errors stay distinct from up to date", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ sha: "bad" }))
    .mockResolvedValueOnce(new Response("", { status: 429 }))
    .mockRejectedValueOnce(new Error("network details"));
  vi.stubGlobal("fetch", fetcher);
  await Promise.all([checkRevision("clip"), checkRevision("mpnet"), checkRevision("bge")]);
  expect(revisionCheck("clip")?.status).toBe("failed");
  expect(revisionCheck("mpnet")).toMatchObject({
    status: "failed",
    message: expect.stringMatching(/Rate limited/),
  });
  expect(revisionCheck("bge")).toMatchObject({
    status: "failed",
    message: expect.not.stringContaining("network details"),
  });
});
