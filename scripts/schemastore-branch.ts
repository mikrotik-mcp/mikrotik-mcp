type Git = (...args: string[]) => string;

export const schemaPath = "src/schemas/json/mikrotik-mcp.json";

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
