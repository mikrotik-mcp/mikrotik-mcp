import { z } from "zod";
import models from "./models.json";
import type { LocalProfile } from "./settings";
import { notifyIndex } from "./events";

export type RevisionCheck =
  | { status: "checking" }
  | { status: "failed"; checkedAt: number; message: string }
  | { status: "current" | "changed"; checkedAt: number; revision: string; modifiedAt?: string };

const revisions = new Map<LocalProfile, RevisionCheck>();
const upstream = z.object({
  sha: z.string().regex(/^[0-9a-f]{40}$/i),
  lastModified: z.string().datetime({ offset: true }).optional(),
});

export const revisionCheck = (key: LocalProfile) => revisions.get(key);

/** Compare the repository head to the trusted manifest. A check never changes what we run. */
export async function checkRevision(key: LocalProfile) {
  if (revisions.get(key)?.status === "checking") return;
  const { repo, revision } = models[key];
  revisions.set(key, { status: "checking" });
  notifyIndex();
  try {
    const response = await fetch(
      `https://huggingface.co/api/models/${repo}?expand[]=sha&expand[]=lastModified`,
      {
        redirect: "error",
        signal: AbortSignal.timeout(10000),
        headers: { Accept: "application/json" },
      },
    );
    if (!response.ok) {
      revisions.set(key, {
        status: "failed",
        checkedAt: Date.now(),
        message:
          response.status === 429
            ? "Rate limited. Try again later."
            : `Hugging Face returned HTTP ${response.status}.`,
      });
      return;
    }
    const head = upstream.parse(await response.json());
    const latest = head.sha.toLowerCase();
    revisions.set(key, {
      status: latest === revision ? "current" : "changed",
      revision: latest,
      modifiedAt: head.lastModified,
      checkedAt: Date.now(),
    });
  } catch {
    revisions.set(key, {
      status: "failed",
      checkedAt: Date.now(),
      message: "Could not verify the latest revision. Try again.",
    });
  } finally {
    notifyIndex();
  }
}
