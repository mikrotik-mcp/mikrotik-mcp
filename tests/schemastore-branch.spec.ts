/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { prepareSchemaBranch, pushSchemaBranch, schemaPath } from "../scripts/schemastore-branch";

const ref = "refs/heads/schema-release";
let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "schemastore-branch-"));
});
afterEach(() => rmSync(root, { force: true, recursive: true }));

function git(cwd: string, ...args: string[]) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: join(root, "isolated-gitconfig"),
      GIT_AUTHOR_NAME: "SchemaStore test",
      GIT_COMMITTER_NAME: "SchemaStore test",
      GIT_AUTHOR_EMAIL: "test@example.org",
      GIT_COMMITTER_EMAIL: "test@example.org",
    },
  }).trimEnd();
}

function commitFile(cwd: string, path: string, content: string) {
  mkdirSync(dirname(join(cwd, path)), { recursive: true });
  writeFileSync(join(cwd, path), content);
  git(cwd, "add", "--", path);
  git(cwd, "commit", "-m", content);
}

function fixture(diverged: boolean) {
  const upstream = join(root, "upstream");
  const fork = join(root, "fork.git");
  const candidate = join(root, "candidate");
  git(root, "init", "--initial-branch=master", upstream);
  commitFile(upstream, "README", "before the schema was published");
  const base = git(upstream, "rev-parse", "HEAD");
  git(root, "clone", "--bare", pathToFileURL(upstream).href, fork);
  if (diverged) {
    git(upstream, "switch", "-c", "fork-only");
    commitFile(upstream, "fork.txt", "fork-only change");
    git(upstream, "push", pathToFileURL(fork).href, "HEAD:master");
    git(upstream, "switch", "master");
  }
  commitFile(upstream, schemaPath, "initial published schema");
  commitFile(upstream, schemaPath, "current published schema");
  const schemaBase = git(upstream, "rev-parse", "HEAD");
  commitFile(upstream, ".github/workflows/auto-update.yml", "upstream workflow");
  git(
    root,
    "clone",
    "--single-branch",
    "--branch",
    "master",
    pathToFileURL(upstream).href,
    candidate,
  );
  const work = (...args: string[]) => git(candidate, ...args);
  work("remote", "add", "fork", pathToFileURL(fork).href);
  writeFileSync(join(candidate, schemaPath), "validated schema");
  const blob = work("hash-object", "-w", "--", schemaPath);
  function publish() {
    work("update-index", "--add", "--cacheinfo", `100644,${blob},${schemaPath}`);
    expect(work("diff", "--cached", "--name-only")).toBe(schemaPath);
    work("commit", "-m", "update schema");
    work("push", "fork", `HEAD:${ref}`);
  }
  return { upstream, fork, work, publish, base, schemaBase };
}

test.each([false, true])(
  "a new PR contains only the validated schema (fork diverged: %s)",
  (diverged) => {
    const { fork, schemaBase, work, publish } = fixture(diverged);
    const forkHead = git(fork, "rev-parse", "HEAD");
    prepareSchemaBranch(work, work, ref);
    publish();
    expect(git(fork, "rev-parse", `${ref}^`)).toBe(schemaBase);
    expect(git(fork, "rev-parse", "HEAD")).toBe(forkHead);
    expect(work("diff", "--name-only", "origin/master...HEAD")).toBe(schemaPath);
    const merged = work("merge-tree", "--write-tree", "origin/master", "HEAD");
    expect(work("show", `${merged}:${schemaPath}`)).toBe("validated schema");
    expect(work("show", `${merged}:.github/workflows/auto-update.yml`)).toBe("upstream workflow");
  },
);

test("reuses the reviewed branch head and rejects a moved or deleted PR head", () => {
  const { fork, upstream, work, publish, base } = fixture(true);
  git(upstream, "switch", "fork-only");
  commitFile(upstream, "review.txt", "reviewed content");
  git(upstream, "push", pathToFileURL(fork).href, `HEAD:${ref}`);
  const reviewedHead = git(fork, "rev-parse", ref);
  expect(() => prepareSchemaBranch(work, work, ref, base)).toThrow();
  prepareSchemaBranch(work, work, ref, reviewedHead);
  publish();
  expect(git(fork, "rev-parse", `${ref}^`)).toBe(reviewedHead);
  expect(git(fork, "show", `${ref}:review.txt`)).toBe("reviewed content");
  git(fork, "update-ref", "-d", ref);
  expect(() => prepareSchemaBranch(work, work, ref, reviewedHead)).toThrow();
});

test("pushSchemaBranch falls back to SSH on workflow scope rejection and rethrows other errors", () => {
  const calls: string[][] = [];
  const work = (...args: string[]) => {
    calls.push(args);
    return "";
  };

  // Non-workflow error must rethrow immediately without touching remote URL
  const failNonWorkflow = () => {
    throw new Error("remote: Permission denied");
  };
  expect(() => pushSchemaBranch(work, failNonWorkflow, "ali-master/schemastore", ref)).toThrow(
    "Permission denied",
  );
  expect(calls).toEqual([]);

  // Workflow scope rejection switches remote to SSH and retries
  const failWorkflow = () => {
    throw new Error(
      "refusing to allow an OAuth App to create or update workflow `.github/workflows/auto-update.yml` without `workflow` scope",
    );
  };
  expect(pushSchemaBranch(work, failWorkflow, "ali-master/schemastore", ref)).toBe("ssh");
  expect(calls).toEqual([
    ["remote", "set-url", "fork", "git@github.com:ali-master/schemastore.git"],
    ["push", "fork", `HEAD:${ref}`],
  ]);

  // Happy path returns https without fallback
  calls.length = 0;
  expect(pushSchemaBranch(work, () => "", "ali-master/schemastore", ref)).toBe("https");
  expect(calls).toEqual([]);
});
