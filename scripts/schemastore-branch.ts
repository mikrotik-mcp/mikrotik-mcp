type Git = (...args: string[]) => string;

export const schemaPath = "src/schemas/json/mikrotik-mcp.json";

/**
 * Push `HEAD` to `fork` at `ref` over HTTPS first; if GitHub rejects the push
 * because the OAuth token lacks the `workflow` scope (common when upstream
 * history between the fork and `parent` modified `.github/workflows/*`), switch
 * the `fork` remote to SSH and retry once.
 */
export function pushSchemaBranch(
  work: Git,
  forkGit: Git,
  fork: string,
  ref: string,
): "https" | "ssh" {
  try {
    forkGit("push", "fork", `HEAD:${ref}`);
    return "https";
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/workflow/i.test(msg)) throw err;
    work("remote", "set-url", "fork", `git@github.com:${fork}.git`);
    work("push", "fork", `HEAD:${ref}`);
    return "ssh";
  }
}

/** Use the upstream schema revision for new proposals and preserve the parent of reviewed updates. */
export function prepareSchemaBranch(work: Git, forkGit: Git, ref: string, expectedHead?: string) {
  let parent: string;
  if (forkGit("ls-remote", "--heads", "fork", ref)) {
    forkGit("fetch", "--no-tags", "fork", ref);
    parent = work("rev-parse", "FETCH_HEAD");
    if (expectedHead && parent !== expectedHead)
      throw new Error("SchemaStore PR changed during sync. Rerun the sync to compare again.");
  } else {
    if (expectedHead) throw new Error("The open SchemaStore PR lost its head branch.");
    // The fork can predate the schema itself. Start from the published schema
    // without importing unrelated workflow changes made later on upstream master.
    parent = work("rev-list", "-1", "HEAD", "--", schemaPath);
    if (!parent) throw new Error("Cannot locate the upstream SchemaStore schema revision.");
  }
  // Keep the upstream working files used for validation. Only HEAD and the index move.
  work("reset", "--soft", parent);
  work("read-tree", "HEAD");
}
