import { execFile as nodeExecFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFakeSandboxConfinement } from "../process/fakeSandboxConfinement";
import { supportsMergeTreeStrategy } from "./gitCheckoutFixture.test-support";
import { GitObservationPort, type GitObservation } from "./gitObservationPort";
import {
  GITHUB_PULL_REQUEST_TEMPLATE_PATHS,
  PULL_REQUEST_TEMPLATE_MAX_BYTES,
} from "./pullRequestTemplate";

const directories: string[] = [];

function confinedOptions() {
  const fake = createFakeSandboxConfinement();
  directories.push(fake.root);
  return {
    confinement: fake.confinement,
    temporaryDirectory: fake.temporaryDirectory,
    gitExecutable: "/usr/bin/git",
  };
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("GitObservationPort", () => {
  it("checks the accumulated order in quarantine, reports ancestry and leaves all real objects and refs alone", async () => {
    const root = createRepository();
    const options = confinedOptions();
    const prepare = vi.spyOn(options.confinement, "prepare");
    const port = new GitObservationPort(options);
    const signal = new AbortController().signal;
    const head = (path: string) => gitOutput(path, "rev-parse", "HEAD").trim();
    const base = head(root);
    const change = (branch: string, from: string, path: string) => {
      const linked = join(dirname(root), branch);
      git(root, "worktree", "add", "-b", branch, linked, from);
      writeFileSync(join(linked, path), branch);
      git(linked, "add", "--", path);
      git(linked, "commit", "-m", branch);
      return head(linked);
    };
    const first = change("parser", "main", "README.md");
    const second = change("formatter", "main", "format.txt");
    const third = change("examples", "parser", "example.txt");
    const conflict = change("other", "main", "README.md");
    const objects = allObjectNames(root);
    const refs = gitOutput(root, "show-ref");
    const linked = join(dirname(root), "parser");
    expect(await port.observeIntegrationSource(linked, "main", "parser", signal)).toMatchObject({
      commonDirectory: realpathSync(join(root, ".git")),
      base,
      commit: first,
      worktree: { status: [] },
    });
    const preview = (...commits: string[]) =>
      port.previewBranchOrder(linked, base, commits, signal);
    const firstTree = gitOutput(root, "rev-parse", `${first}^{tree}`).trim();
    const thirdTree = gitOutput(root, "rev-parse", `${third}^{tree}`).trim();
    expect(await preview(first, second, third, first)).toEqual({
      kind: "checked",
      steps: [
        { state: "clean", commit: first, tree: firstTree, dependsOn: [] },
        {
          state: "clean",
          commit: second,
          tree: expect.stringMatching(/^[a-f0-9]{40}$/),
          dependsOn: [],
        },
        {
          state: "clean",
          commit: third,
          tree: expect.stringMatching(/^[a-f0-9]{40}$/),
          dependsOn: [1],
        },
        { state: "included", commit: first, dependsOn: [] },
      ],
    });
    expect(await preview(base, third, first)).toEqual({
      kind: "checked",
      steps: [
        { state: "included", commit: base, dependsOn: [] },
        { state: "clean", commit: third, tree: thirdTree, dependsOn: [3] },
        { state: "included", commit: first, dependsOn: [] },
      ],
    });
    expect(await preview(first, second, conflict)).toEqual({ kind: "conflict", step: 3 });
    const repair = (step: number, ...commits: string[]) =>
      port.previewBranchOrder(linked, base, commits, signal, { step, favor: "ours" });
    expect(await repair(1, first, conflict)).toBeUndefined();
    expect(await repair(2, first, first, conflict)).toBeUndefined();
    expect(await repair(3, first, conflict, second)).toEqual({ kind: "conflict", step: 2 });
    if (supportsMergeTreeStrategy(options.gitExecutable)) {
      const clean = await preview(first, second, third);
      if (clean?.kind !== "checked") throw new Error("Expected a clean order");
      expect(await repair(2, first, conflict, conflict, second, third)).toEqual({
        kind: "resolved",
        resolution: { step: 2, favor: "ours" },
        steps: [
          clean.steps[0],
          { state: "clean", commit: conflict, tree: firstTree, dependsOn: [] },
          { state: "included", commit: conflict, dependsOn: [] },
          ...clean.steps.slice(1),
        ],
      });
    }
    expect(await preview(first, "0".repeat(40))).toBeUndefined();
    expect(allObjectNames(root)).toEqual(objects);
    expect(gitOutput(root, "show-ref")).toBe(refs);
    expect(head(root)).toBe(base);
    expect(head(linked)).toBe(first);
    expect(prepare).toHaveBeenCalled();
    for (const [launch] of prepare.mock.calls) expect(launch.networkEgress).toBe("none");
    expect(gitOutput(root, "status", "--porcelain")).toBe("");
  });

  it.each(["cancelled", "truncated", "conflict", "unavailable"])(
    "never advances past a %s resolution even when Git prints a tree",
    async (outcome) => {
      const root = createRepository();
      const base = gitOutput(root, "rev-parse", "HEAD").trim();
      const controller = new AbortController();
      const tree = "d".repeat(40);
      const commands: string[] = [];
      const port = recordingPort(
        () => {},
        (args) => {
          if (args.includes("merge-base")) return { exitCode: 0, stdout: base };
          if (args.includes("commit-tree")) commands.push("commit-tree");
          if (!args.includes("merge-tree")) return undefined;
          if (!args.includes("-Xtheirs")) {
            commands.push("conflict");
            return { exitCode: 1, stdout: tree + "\0shared\0" };
          }
          commands.push("resolution");
          if (outcome === "cancelled") controller.abort();
          const stdout = tree + "\0";
          if (outcome === "truncated") return { exitCode: 0, stdout, truncatedStdout: stdout };
          return {
            exitCode: outcome === "conflict" ? 1 : outcome === "unavailable" ? 129 : 0,
            stdout,
          };
        },
      );
      const result = await port.previewBranchOrder(
        root,
        base,
        ["a".repeat(40), "b".repeat(40)],
        controller.signal,
        { step: 1, favor: "theirs" },
      );
      expect(result).toEqual(outcome === "conflict" ? { kind: "conflict", step: 1 } : undefined);
      expect(commands).toEqual(["conflict", "resolution"]);
    },
  );

  it.each(["cancelled", "truncated"])(
    "discards a %s order even when Git has printed a result tree",
    async (interruption) => {
      const root = createRepository();
      const base = gitOutput(root, "rev-parse", "HEAD").trim();
      const source = "a".repeat(40);
      const tree = "b".repeat(40);
      const controller = new AbortController();
      const port = recordingPort(
        () => {},
        (args) => {
          if (args.includes("merge-base")) return { exitCode: 0, stdout: base };
          if (!args.includes("merge-tree")) return undefined;
          if (interruption === "cancelled") {
            controller.abort();
            return { exitCode: 0, stdout: tree };
          }
          return { exitCode: 1, stdout: tree, truncatedStdout: tree };
        },
      );
      const preview = () => port.previewBranchOrder(root, base, [base, source], controller.signal);
      expect(await preview()).toBeUndefined();
      if (controller.signal.aborted) expect(await preview()).toBeUndefined();
    },
  );

  it.each([
    ["termination", 'kill -TERM "$$"'],
    ["stderr overflow", "printf '%2097153s' '' >&2"],
  ])("does not mistake %s after a tree ID for a Git conflict", async (_, failure) => {
    const root = createRepository();
    const options = confinedOptions();
    const gitExecutable = join(options.temporaryDirectory, "preview-git");
    const base = "a".repeat(40);
    const source = "b".repeat(40);
    // Use the live process adapter. Only a numeric Git exit of 1 proves a conflict.
    writeFileSync(
      gitExecutable,
      `#!/bin/sh
case "$4" in
  merge-base) echo ${base} ;;
  merge-tree) echo ${"c".repeat(40)}; ${failure} ;;
  *) exec /usr/bin/git "$@" ;;
esac
`,
      { mode: 0o700 },
    );
    const prepare = vi.spyOn(options.confinement, "prepare");
    const port = new GitObservationPort({ ...options, gitExecutable });
    expect(
      await port.previewBranchOrder(root, base, [base, source], new AbortController().signal),
    ).toBeUndefined();
    expect(prepare.mock.calls.some(([launch]) => launch.args.includes("merge-tree"))).toBe(true);
  });

  it("discards truncated discovery and path lists even at a complete record boundary", async () => {
    const root = createRepository();
    const base = gitOutput(root, "rev-parse", "HEAD").trim();
    const signal = new AbortController().signal;
    const port = recordingPort(
      () => {},
      (args) => {
        if (!args.includes("--git-path") && !args.includes("diff")) return undefined;
        const stdout = args.includes("diff") ? "src/first.ts\0" : join(root, ".git", "objects");
        return { exitCode: 0, stdout, truncatedStdout: stdout };
      },
    );
    expect(await port.branchChangePaths(root, base, base, signal)).toBeUndefined();
    expect(await port.previewBranchOrder(root, base, [base, base], signal)).toBeUndefined();
  });

  it("distinguishes conflicting edits from compatible edits and base-only conflicts without touching the sources", async () => {
    const root = createRepository();
    const port = new GitObservationPort(confinedOptions());
    const signal = new AbortController().signal;
    const file = "shared file.txt";
    const lines = ["one", "two", "three", "four", "five", "six", "seven"];
    const change = (path: string, index: number, value: string) => {
      writeFileSync(join(path, file), lines.with(index, value).join("\n"));
      git(path, "add", "--", file);
      git(path, "commit", "-m", value);
      return gitOutput(path, "rev-parse", "HEAD").trim();
    };
    const base = change(root, 0, "one");
    const trees = [root];
    const branch = (name: string, index: number) => {
      const path = join(dirname(root), name);
      git(root, "worktree", "add", "-b", name, path, base);
      trees.push(path);
      return change(path, index, name);
    };
    const first = branch("first", 0);
    const rival = branch("rival", 0);
    const last = branch("last", 6);
    const advanced = change(root, 6, "advanced");
    const snapshot = () => ({
      objects: allObjectNames(root),
      refs: gitOutput(root, "show-ref"),
      worktrees: gitOutput(root, "worktree", "list", "--porcelain"),
      status: trees.map((path) =>
        gitOutput(path, "status", "--porcelain", "--untracked-files=all"),
      ),
    });
    const before = snapshot();
    const check = (pin: string, a: string, b: string) =>
      port.previewBranchOrder(root, pin, [a, b], signal, "pair");
    for (const commit of [first, rival, last]) {
      expect(await port.branchChangePaths(root, advanced, commit, signal)).toEqual([file]);
    }
    expect(await check(base, first, rival)).toEqual({ kind: "conflict", step: 2, paths: [file] });
    expect(await check(base, first, last)).toMatchObject({ kind: "checked" });
    // The ordinary order fails at step two even though only the base conflicts with last.
    expect(await port.previewBranchOrder(root, advanced, [first, last], signal)).toEqual({
      kind: "conflict",
      step: 2,
    });
    expect(await check(advanced, first, last)).toBeUndefined();
    expect(await check(advanced, last, first)).toBeUndefined();
    expect(snapshot()).toEqual(before);
  });

  it.each(["--assume-unchanged", "--skip-worktree"])("refuses edits hidden by %s", async (flag) => {
    const root = createRepository();
    git(root, "checkout", "-b", "parser");
    git(root, "update-index", flag, "README.md");
    writeFileSync(join(root, "README.md"), "hidden change");
    expect(gitOutput(root, "status", "--porcelain")).toBe("");
    const port = new GitObservationPort(confinedOptions());
    expect(
      await port.observeIntegrationSource(root, "main", "parser", new AbortController().signal),
    ).toBeUndefined();
  });

  it("rejects gitlinks before status can read a nested repository's configuration", async () => {
    const root = createRepository();
    git(root, "checkout", "-b", "parser");
    const commit = gitOutput(root, "rev-parse", "HEAD").trim();
    git(root, "update-index", "--add", "--cacheinfo", "160000", commit, "nested");
    git(root, "commit", "-m", "nested");
    const options = confinedOptions();
    const prepare = vi.spyOn(options.confinement, "prepare");
    const port = new GitObservationPort(options);
    expect(
      await port.observeIntegrationSource(root, "main", "parser", new AbortController().signal),
    ).toBeUndefined();
    const commands = prepare.mock.calls.map(([launch]) => launch.args);
    expect(commands.some((args) => args.includes("ls-files"))).toBe(true);
    expect(commands.some((args) => args.includes("status"))).toBe(false);
    git(root, "update-index", "--remove", "--", "nested");
    const deleted = await port.observeIntegrationSource(
      root,
      "main",
      "parser",
      new AbortController().signal,
    );
    expect(deleted?.worktree.status).toMatchObject([{ path: "nested", index: "D" }]);
  });

  it("reads exact local refs and the worktree separately, including untracked files hidden by config", async () => {
    const root = createRepository();
    const port = new GitObservationPort(confinedOptions());
    const signal = new AbortController().signal;
    const base = gitOutput(root, "rev-parse", "HEAD").trim();
    git(root, "checkout", "-b", "feature/a");
    git(root, "commit", "--allow-empty", "-m", "next");
    const commit = gitOutput(root, "rev-parse", "HEAD").trim();
    git(root, "config", "status.showUntrackedFiles", "no");
    const read = () => port.observeIntegrationSource(root, "main", "feature/a", signal);
    expect(await read()).toMatchObject({
      base,
      commit,
      worktree: { head: { name: "feature/a", oid: commit }, status: [] },
    });
    expect(await port.observeIntegrationSource(root, "missing", "feature", signal)).toMatchObject({
      base: undefined,
      commit: undefined,
    });
    writeFileSync(join(root, "new.txt"), "untracked");
    expect((await read())?.worktree.status).toMatchObject([
      { path: "new.txt", index: "?", worktree: "?" },
    ]);
    git(root, "add", "new.txt");
    writeFileSync(join(root, "new.txt"), "modified");
    expect((await read())?.worktree.status).toMatchObject([
      { path: "new.txt", index: "A", worktree: "M" },
    ]);
    git(root, "checkout", "main");
    expect(await read()).toMatchObject({
      base,
      commit,
      worktree: { head: { name: "main", oid: base } },
    });
    git(root, "config", "merge.custom.driver", "false");
    expect(await read()).toBeUndefined();
  });

  it("never treats a partial status record as a clean integration source", async () => {
    const root = createRepository();
    const port = recordingPort(
      () => {},
      (args) => (args.includes("status") ? { exitCode: 0, stdout: "?? unfinished" } : undefined),
    );
    expect(
      await port.observeIntegrationSource(root, "main", "main", new AbortController().signal),
    ).toBeUndefined();
  });

  it("keeps the reviewed paths and diff on the pinned commit after a branch switch", async () => {
    const checkoutRoot = createRepository();
    const port = new GitObservationPort(confinedOptions());
    git(checkoutRoot, "checkout", "-b", "feature/upper");
    writeFileSync(join(checkoutRoot, "upper.md"), "upper change\n");
    git(checkoutRoot, "add", "upper.md");
    git(checkoutRoot, "commit", "-m", "upper");
    const headOid = gitOutput(checkoutRoot, "rev-parse", "HEAD").trim();
    git(checkoutRoot, "checkout", "main");
    const scope = { kind: "branch", baseRef: "refs/heads/main", headOid } as const;
    await expect(port.readDiff({ checkoutRoot, scope })).resolves.toMatchObject({
      status: "ready",
      paths: ["upper.md"],
      diff: { text: expect.stringContaining("+upper change") },
    });
    await expect(
      port.readDiff({ checkoutRoot, scope: { ...scope, headOid: "HEAD" } }),
    ).resolves.toMatchObject({ status: "unavailable" });
  });

  describe("reading committed text", () => {
    function setup() {
      const checkoutRoot = createRepository();
      const ref = "refs/remotes/origin/main";
      const port = new GitObservationPort(confinedOptions());
      const input = {
        checkoutRoot,
        ref,
        paths: GITHUB_PULL_REQUEST_TEMPLATE_PATHS,
        maxBytes: PULL_REQUEST_TEMPLATE_MAX_BYTES,
      };
      const commit = (path: string, content: string | Buffer) => {
        const file = join(checkoutRoot, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, content);
        git(checkoutRoot, "add", "--", path);
        git(checkoutRoot, "commit", "-m", "template");
        git(checkoutRoot, "update-ref", ref, "HEAD");
      };
      return { checkoutRoot, input, commit, read: () => port.readCommittedTextFile(input) };
    }

    it("reads the base tree case-insensitively and ignores staged and unstaged replacements", async () => {
      const { checkoutRoot, commit, read } = setup();
      const path = ".GitHub/PULL_REQUEST_TEMPLATE.MD";
      const text = "ø".repeat(8192);
      commit(path, text);
      writeFileSync(join(checkoutRoot, path), "index");
      git(checkoutRoot, "add", "--", path);
      writeFileSync(join(checkoutRoot, path), "worktree");
      expect(await read()).toEqual({ status: "found", path, text });
    });

    it("prefers .github, then root, then docs and ignores the multiple-template folder", async () => {
      const { commit, read } = setup();
      commit(".github/PULL_REQUEST_TEMPLATE/one.md", "one");
      expect(await read()).toEqual({ status: "absent" });
      for (const path of [...GITHUB_PULL_REQUEST_TEMPLATE_PATHS].reverse()) {
        commit(path, path);
        expect(await read()).toEqual({ status: "found", path, text: path });
      }
    });

    it("ignores files found only on another branch, in the index or in the worktree", async () => {
      const { checkoutRoot, input, read } = setup();
      git(checkoutRoot, "update-ref", input.ref, "HEAD");
      git(checkoutRoot, "switch", "-c", "feature");
      writeFileSync(join(checkoutRoot, "pull_request_template.md"), "other");
      expect(await read()).toEqual({ status: "absent" });
      git(checkoutRoot, "add", ".");
      expect(await read()).toEqual({ status: "absent" });
      git(checkoutRoot, "commit", "-m", "other");
      expect(await read()).toEqual({ status: "absent" });
    });

    it("does not fall through to a second template for oversize, NUL, invalid UTF-8 or corrupt blobs", async () => {
      const { commit, read, input } = setup();
      commit("pull_request_template.md", "fallback");
      const path = ".github/pull_request_template.md";
      for (const body of ["ø".repeat(8193), "a\0b", Buffer.from([0xff])]) {
        commit(path, body);
        expect(await read()).toEqual({ status: "absent" });
      }
      commit(path, "abc");
      const corrupt = recordingPort(
        () => {},
        (args) => (args.includes("cat-file") ? { exitCode: 0, stdout: "def" } : undefined),
      );
      expect(await corrupt.readCommittedTextFile(input)).toEqual({ status: "absent" });
    });

    it("reports a missing base ref and rejects revision expressions and option names", async () => {
      const { checkoutRoot, input, read } = setup();
      expect(await read()).toEqual({ status: "no-ref" });
      git(checkoutRoot, "tag", input.ref);
      expect(await read()).toEqual({ status: "no-ref" });
      const port = new GitObservationPort(confinedOptions());
      for (const ref of ["--help", "HEAD:README.md", "main~1"])
        expect(await port.readCommittedTextFile({ ...input, ref })).toEqual({
          status: "unavailable",
        });
    });
  });

  it("reads a single saved edit from immutable trees after subsequent changes and rejects links and path patterns", async () => {
    const checkoutRoot = createRepository();
    const from = gitOutput(checkoutRoot, "write-tree").trim();
    writeFileSync(join(checkoutRoot, "README.md"), "captured");
    writeFileSync(join(checkoutRoot, "empty"), "");
    writeFileSync(join(checkoutRoot, "binary"), "a\0b");
    symlinkSync("README.md", join(checkoutRoot, "link"));
    git(checkoutRoot, "add", "-A");
    const to = gitOutput(checkoutRoot, "write-tree").trim();
    writeFileSync(join(checkoutRoot, "README.md"), "later");
    const port = new GitObservationPort(confinedOptions());
    const read = (path: string, reverse = false) =>
      port.readCapturedFile({
        checkoutRoot,
        path,
        from: reverse ? to : from,
        to: reverse ? from : to,
      });
    expect(await read("README.md")).toMatchObject({
      before: "test\n",
      after: "captured",
      change: "modified",
      patch: expect.stringContaining("+captured"),
    });
    expect(await read("empty")).toMatchObject({ before: "", after: "", change: "created" });
    expect(await read("empty", true)).toMatchObject({ change: "deleted" });
    for (const path of ["link", "binary", "*", ":(glob)*", "../README.md"])
      expect(await read(path)).toBeUndefined();
  });

  it("reads only the named patch while keeping the whole checkout's status, paths, token and totals", async () => {
    const repository = createRepository();
    writeFileSync(join(repository, "README.md"), "updated\n");
    writeFileSync(join(repository, "another.md"), "one\ntwo\n");
    git(repository, "add", "--", "another.md");
    const port = new GitObservationPort(confinedOptions());
    const whole = await port.observe(repository);
    expect(whole).toMatchObject({
      status: "ready",
      changedPaths: ["README.md", "another.md"],
      insertions: 3,
      deletions: 1,
    });
    const calls: Array<readonly string[]> = [];
    const windows = recordingPort((args) => calls.push(args), undefined, "win32");
    for (const reader of [port, windows]) {
      const single = await reader.observe(repository, undefined, { diffPaths: ["README.md"] });
      if (single.status !== "ready") throw new Error("Missing observation");
      expect(single.diff.text).toContain("+updated");
      expect(single.diff.text).not.toContain("another.md");
      expect(single).toEqual({ ...whole, diff: single.diff });
    }
    expect(calls.filter((args) => args.includes("diff"))).toEqual([
      expect.arrayContaining(["--literal-pathspecs", "--", "README.md"]),
      expect.arrayContaining(["--numstat", "-z"]),
    ]);
  });

  it("still bounds a patch larger than the Git command buffer and can read a later file", async () => {
    const repository = createRepository();
    writeFileSync(join(repository, "README.md"), "x".repeat(2 * 1024 * 1024));
    writeFileSync(join(repository, "later.md"), "later\n");
    git(repository, "add", "later.md");
    const port = new GitObservationPort(confinedOptions());
    for (const options of [undefined, { diffPaths: ["README.md"] }]) {
      const result = await port.observe(repository, undefined, options);
      expect(result).toMatchObject({
        status: "ready",
        changedPaths: ["README.md", "later.md"],
        diff: { truncated: true, byteLength: 262_144 },
        insertions: 2,
        deletions: 1,
      });
    }
    expect(await port.observe(repository, undefined, { diffPaths: ["later.md"] })).toMatchObject({
      status: "ready",
      diff: { truncated: false, text: expect.stringContaining("+later") },
    });
  });

  it("reads a path with pattern characters as a literal file name", async () => {
    const repository = createRepository();
    writeFileSync(join(repository, "[a].ts"), "literal\n");
    writeFileSync(join(repository, "a.ts"), "other\n");
    git(repository, "add", ".");
    const port = new GitObservationPort(confinedOptions());
    const result = await port.observe(repository, undefined, { diffPaths: ["[a].ts"] });
    if (result.status !== "ready") throw new Error("Missing observation");
    expect(result.diff.text).toContain("+literal");
    expect(result.diff.text).not.toContain("+other");
  });

  it("shows a staged rename read with both its paths as a rename", async () => {
    const repository = createRepository();
    git(repository, "mv", "README.md", "Renamed note.md");
    writeFileSync(join(repository, "other.md"), "other\n");
    git(repository, "add", "other.md");
    const result = await new GitObservationPort(confinedOptions()).observe(repository, undefined, {
      diffPaths: ["README.md", "Renamed note.md"],
    });
    if (result.status !== "ready") throw new Error("Missing observation");
    expect(result.diff.text).toContain("rename from README.md\nrename to Renamed note.md");
    expect(result.diff.text).not.toContain("other.md");
  });

  it("reads the Windows patch and totals together and preserves the observed checkout state", async () => {
    const repository = createRepository();
    git(repository, "mv", "README.md", "Renamed note.md");
    writeFileSync(join(repository, "edited.txt"), "worktree change\n");
    git(repository, "add", "--", "edited.txt");
    const serial = await new GitObservationPort(confinedOptions()).observe(repository);
    expect(serial.status).toBe("ready");

    const calls: Array<readonly string[]> = [];
    const windows = recordingPort((args) => calls.push(args), undefined, "win32");
    expect(await windows.observe(repository)).toEqual(serial);
    expect(calls.filter((args) => args.includes("diff"))).toEqual([
      expect.arrayContaining(["--numstat", "--patch", "-z"]),
    ]);
  });

  it("uses separate Windows reads when combined output cannot fit the command buffer", async () => {
    const repository = createRepository();
    writeFileSync(join(repository, "README.md"), "worktree change\n");
    const expected = await new GitObservationPort(confinedOptions()).observe(repository);
    expect(expected.status).toBe("ready");
    const calls: Array<readonly string[]> = [];
    const windows = recordingPort(
      (args) => calls.push(args),
      (args) =>
        args.includes("--numstat") && args.includes("--patch")
          ? { exitCode: 1, stdout: "" }
          : undefined,
      "win32",
    );
    expect(await windows.observe(repository)).toEqual(expected);
    expect(calls.filter((args) => args.includes("diff"))).toEqual([
      expect.arrayContaining(["--numstat", "--patch"]),
      expect.not.arrayContaining(["--numstat"]),
      expect.arrayContaining(["--numstat"]),
    ]);
  });

  it("observes exact checkout state without mutating the repository", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    const remote = join(root, "remote.git");
    const linked = join(root, "linked worktree");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "tracked.txt"), "before\n");
    git(repository, "add", "--", "tracked.txt");
    git(repository, "commit", "-m", "initial");
    execFileSync("git", ["init", "--bare", remote]);
    git(repository, "remote", "add", "origin", remote);
    git(repository, "push", "--set-upstream", "origin", "main");
    git(repository, "worktree", "add", "-b", "feature/linked", linked);
    writeFileSync(join(repository, "tracked.txt"), "after\n");
    writeFileSync(join(repository, "new file.txt"), "new\n");
    const beforeHead = gitOutput(repository, "rev-parse", "HEAD").trim();

    const result = await new GitObservationPort({ maxDiffBytes: 80, ...confinedOptions() }).observe(
      repository,
    );

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.head).toEqual({ kind: "branch", name: "main", oid: beforeHead });
    expect(result.changedPaths).toEqual(["new file.txt", "tracked.txt"]);
    // Line totals come from numstat against the same baseline, so a truncated
    // unified diff cannot undercount the summary the thread later carries.
    expect(result.insertions).toBe(1);
    expect(result.deletions).toBe(1);
    expect(result.statusEntries).toEqual([
      { path: "new file.txt", index: "?", worktree: "?" },
      { path: "tracked.txt", index: " ", worktree: "M" },
    ]);
    expect(result.diff.byteLength).toBeLessThanOrEqual(80);
    expect(result.diff.truncated).toBe(true);
    expect(result.remotes).toEqual([{ name: "origin", fetchUrl: remote, pushUrl: remote }]);
    expect(result.upstream).toEqual({
      remote: "origin",
      mergeRef: "refs/heads/main",
    });
    expect(result.worktrees.map((entry) => entry.path)).toEqual([
      realpathSync(repository),
      realpathSync(linked),
    ]);
    expect(gitOutput(repository, "rev-parse", "HEAD").trim()).toBe(beforeHead);
    expect(gitOutput(repository, "status", "--porcelain=v1")).toContain("tracked.txt");
  });

  it("reports commits ahead of a tracked upstream locally and ignores up-to-date, untracked, and detached checkouts", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    const remote = join(root, "remote.git");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "tracked.txt"), "one\n");
    git(repository, "add", "--", "tracked.txt");
    git(repository, "commit", "-m", "initial");
    execFileSync("git", ["init", "--bare", remote]);
    git(repository, "remote", "add", "origin", remote);
    git(repository, "push", "--set-upstream", "origin", "main");

    const port = new GitObservationPort(confinedOptions());

    // Up to date with upstream: nothing to push.
    expect(await port.observeBranchAhead(repository)).toEqual({ status: "none" });

    // Local commits ahead of tracked upstream.
    writeFileSync(join(repository, "tracked.txt"), "two\n");
    git(repository, "commit", "-am", "second");
    writeFileSync(join(repository, "tracked.txt"), "three\n");
    git(repository, "commit", "-am", "third");
    expect(await port.observeBranchAhead(repository)).toEqual({
      status: "ahead",
      branch: "main",
      upstream: "origin/main",
      commitsAhead: 2,
    });

    // Named branch without any upstream tracking ref: excluded.
    git(repository, "checkout", "-b", "local-only");
    writeFileSync(join(repository, "tracked.txt"), "four\n");
    git(repository, "commit", "-am", "fourth");
    expect(await port.observeBranchAhead(repository)).toEqual({ status: "none" });

    // Detached HEAD: excluded.
    git(repository, "checkout", "--detach", "HEAD");
    expect(await port.observeBranchAhead(repository)).toEqual({ status: "none" });
  });

  it("leaves whitespace-only edits out of the diff when asked, without changing the state token", async () => {
    const repository = join(temporaryDirectory(), "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "tracked.txt"), "alpha\nbeta\n");
    writeFileSync(join(repository, "spaced.txt"), "one\ntwo\n");
    git(repository, "add", "--", "tracked.txt", "spaced.txt");
    git(repository, "commit", "-m", "initial");
    writeFileSync(join(repository, "tracked.txt"), "alpha\n    beta\ngamma\n");
    writeFileSync(join(repository, "spaced.txt"), "one\n  two\n");
    const port = new GitObservationPort(confinedOptions());

    const shown = await port.observe(repository);
    const ignored = await port.observe(repository, undefined, { ignoreWhitespace: true });

    if (shown.status !== "ready" || ignored.status !== "ready") throw new Error("not ready");
    expect(shown.diff.text).toContain("spaced.txt");
    expect(ignored.diff.text).not.toContain("spaced.txt");
    expect(ignored.diff.text).toContain("+gamma");
    expect(ignored.changedPaths).toEqual(shown.changedPaths);
    expect(ignored.stateToken).toBe(shown.stateToken);
  });

  it("names an untracked directory without the slash git prints after it", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "tracked.txt"), "before\n");
    git(repository, "add", "--", "tracked.txt");
    git(repository, "commit", "-m", "initial");
    mkdirSync(join(repository, "notes"));
    writeFileSync(join(repository, "notes", "draft.md"), "untracked\n");

    const result = await new GitObservationPort(confinedOptions()).observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    // A relative path in the contract never ends in a slash; with git's
    // `notes/` passed through, the whole observation was refused and the
    // Review tool showed only "Code operation failed".
    expect(result.statusEntries).toEqual([{ path: "notes", index: "?", worktree: "?" }]);
    expect(result.changedPaths).toEqual(["notes"]);
  });

  it("reports detached HEAD exactly and redacts credentials embedded in remote URLs", async () => {
    const repository = createRepository();
    git(repository, "checkout", "--detach", "HEAD");
    git(repository, "remote", "add", "origin", "https://user:secret@example.test/owner/repo.git");

    const result = await new GitObservationPort(confinedOptions()).observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.head).toEqual({
      kind: "detached",
      oid: gitOutput(repository, "rev-parse", "HEAD").trim(),
    });
    expect(result.remotes[0]).toEqual({
      name: "origin",
      fetchUrl: "https://example.test/owner/repo.git",
      pushUrl: "https://example.test/owner/repo.git",
      credentialed: true,
    });
  });

  it("reads sanitized remotes without collecting working-tree facts", async () => {
    const repository = createRepository();
    git(repository, "remote", "add", "origin", "https://github.com/acme/example.git");
    writeFileSync(join(repository, "untracked.txt"), "not part of identity\n");

    const remotes = await new GitObservationPort(confinedOptions()).observeRemotes(repository);

    expect(remotes).toEqual([
      {
        name: "origin",
        fetchUrl: "https://github.com/acme/example.git",
        pushUrl: "https://github.com/acme/example.git",
      },
    ]);
  });

  it("finds where a named branch is checked out, matching only that exact branch, and whether it is the default", async () => {
    const repository = createRepository();
    const linked = join(dirname(repository), "linked");
    git(repository, "worktree", "add", "-b", "feature/linked", linked);
    git(repository, "branch", "parked");
    const port = new GitObservationPort(confinedOptions());

    const held = {
      status: "checked-out",
      oid: gitOutput(repository, "rev-parse", "refs/heads/feature/linked").trim(),
      worktreeRoot: realpathSync(linked),
    };
    // No remote has a HEAD, as after `git init` and `git remote add`: which
    // branch is the default cannot be told here.
    expect(await port.branchWorktree(repository, "feature/linked")).toEqual({
      ...held,
      defaultBranch: "unknown",
    });
    expect(await port.branchWorktree(repository, "parked")).toEqual({
      status: "not-checked-out",
    });
    // Git lists `feature/linked` for the pattern `feature`; that is not a
    // branch named `feature`.
    expect(await port.branchWorktree(repository, "feature")).toEqual({ status: "absent" });
    expect(await port.branchWorktree(repository, "--all")).toEqual({ status: "unavailable" });

    // A remote whose HEAD names the branch makes it the repository's default,
    // whatever base a thread started from.
    git(repository, "update-ref", "refs/remotes/origin/feature/linked", "HEAD");
    git(
      repository,
      "symbolic-ref",
      "refs/remotes/origin/HEAD",
      "refs/remotes/origin/feature/linked",
    );
    expect(await port.branchWorktree(repository, "feature/linked")).toEqual({
      ...held,
      defaultBranch: "yes",
    });
    // Only the push remote's HEAD counts when the caller names it.
    expect(await port.branchWorktree(repository, "feature/linked", undefined, "upstream")).toEqual({
      ...held,
      defaultBranch: "unknown",
    });
    git(repository, "update-ref", "refs/remotes/origin/trunk", "HEAD");
    git(repository, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    expect(await port.branchWorktree(repository, "feature/linked")).toEqual({
      ...held,
      defaultBranch: "no",
    });
  });

  it("observes a checkout whose branch has no commits yet", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "staged.txt"), "first\n");
    git(repository, "add", "--", "staged.txt");
    writeFileSync(join(repository, "untracked.txt"), "loose\n");

    const result = await new GitObservationPort(confinedOptions()).observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.head).toEqual({ kind: "unborn", name: "main" });
    expect(result.statusEntries).toEqual([
      { path: "staged.txt", index: "A", worktree: " " },
      { path: "untracked.txt", index: "?", worktree: "?" },
    ]);
    // The empty tree is the only baseline an unborn branch has, so the staged
    // addition is the whole diff.
    expect(result.diff.text).toContain("+++ b/staged.txt");
    expect(result.diff.truncated).toBe(false);
    expect(result.upstream).toBeNull();
    expect(result.stateToken).toMatch(/^[a-f0-9]{64}$/);
  });

  // On any other branch `git diff HEAD` reaches the working tree, so a file
  // staged and then edited again shows its latest text. An unborn branch has to
  // reach just as far, or the pane shows content the file no longer has.
  it("shows the working-tree text of a file edited after staging on an unborn branch", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "staged.txt"), "first\n");
    git(repository, "add", "--", "staged.txt");
    writeFileSync(join(repository, "staged.txt"), "first\nsecond\n");

    const result = await new GitObservationPort(confinedOptions()).observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.statusEntries).toEqual([{ path: "staged.txt", index: "A", worktree: "M" }]);
    expect(result.diff.text).toContain("+second");
  });

  it("reports both sides of a staged rename as explicit changed paths", async () => {
    const repository = createRepository();
    git(repository, "mv", "README.md", "renamed.md");

    const result = await new GitObservationPort(confinedOptions()).observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.statusEntries).toEqual([
      {
        path: "renamed.md",
        originalPath: "README.md",
        index: "R",
        worktree: " ",
      },
    ]);
    expect(result.changedPaths).toEqual(["README.md", "renamed.md"]);
    expect(result.insertions).toBe(0);
    expect(result.deletions).toBe(0);
  });

  it("derives path counts and insertion and deletion totals from one observation", async () => {
    const repository = createRepository();
    writeFileSync(join(repository, "README.md"), "alpha\nbeta\ngamma\n");
    writeFileSync(join(repository, "untracked.txt"), "loose\n");

    const result = await new GitObservationPort(confinedOptions()).observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.changedPaths).toEqual(["README.md", "untracked.txt"]);
    expect(result.insertions).toBe(3);
    expect(result.deletions).toBe(1);
  });

  it("lists what differs between two trees, one row per path with its line counts", async () => {
    const repository = createRepository();
    const before = gitOutput(repository, "rev-parse", "HEAD^{tree}").trim();
    writeFileSync(join(repository, "README.md"), "alpha\nbeta\ngamma\n");
    writeFileSync(join(repository, "notes.txt"), "loose\n");
    writeFileSync(join(repository, "logo.bin"), Buffer.from([0, 1, 2, 0, 255]));
    git(repository, "add", "-A");
    const after = gitOutput(repository, "write-tree").trim();
    const objects = allObjectNames(repository);

    const port = new GitObservationPort(confinedOptions());
    const result = await port.readTreeChanges({
      checkoutRoot: repository,
      from: before,
      to: after,
    });

    expect(result).toEqual({
      status: "ready",
      changes: [
        { path: "README.md", insertions: 3, deletions: 1, binary: false },
        { path: "logo.bin", insertions: 0, deletions: 0, binary: true },
        { path: "notes.txt", insertions: 1, deletions: 0, binary: false },
      ],
    });
    // Reading is only reading: no object is written to answer it.
    expect(allObjectNames(repository)).toEqual(objects);
    expect(
      await port.readTreeChanges({ checkoutRoot: repository, from: before, to: before }),
    ).toEqual({ status: "ready", changes: [] });
  });

  it("lists symlinks, gitlinks and file to directory changes but excludes them from selective restore", async () => {
    const checkoutRoot = createRepository();
    const commit = gitOutput(checkoutRoot, "rev-parse", "HEAD").trim();
    const blob = gitOutput(checkoutRoot, "rev-parse", "HEAD:README.md").trim();
    git(checkoutRoot, "update-index", "--add", "--cacheinfo", "120000", blob, "old-link");
    const from = gitOutput(checkoutRoot, "write-tree").trim();
    git(checkoutRoot, "update-index", "--force-remove", "old-link", "README.md");
    git(checkoutRoot, "update-index", "--add", "--cacheinfo", "120000", blob, "new-link");
    git(checkoutRoot, "update-index", "--add", "--cacheinfo", "160000", commit, "module");
    git(checkoutRoot, "update-index", "--add", "--cacheinfo", "100644", blob, "README.md/child");
    git(checkoutRoot, "update-index", "--add", "--cacheinfo", "100755", blob, "script");
    const to = gitOutput(checkoutRoot, "write-tree").trim();
    const port = new GitObservationPort(confinedOptions());
    const result = await port.readTreeChanges({ checkoutRoot, from, to });
    if (result.status !== "ready") throw new Error("Expected tree comparison");
    const unsupported = ["README.md", "README.md/child", "module", "new-link", "old-link"];
    expect(result.changes.map((file) => file.path).sort()).toEqual([...unsupported, "script"]);
    expect(result.unsupportedPaths).toEqual(new Set(unsupported));
  });

  it("keeps a deleted file recreated as ignored out of the rewind selection without blocking other deletions", async () => {
    const checkoutRoot = createRepository();
    mkdirSync(join(checkoutRoot, "local"));
    writeFileSync(join(checkoutRoot, "local", "config"), "old\n");
    writeFileSync(join(checkoutRoot, "local", "absent"), "old\n");
    git(checkoutRoot, "add", "local");
    const from = gitOutput(checkoutRoot, "write-tree").trim();
    git(checkoutRoot, "rm", "-rf", "local");
    mkdirSync(join(checkoutRoot, "local"));
    writeFileSync(join(checkoutRoot, ".gitignore"), "local/\n");
    writeFileSync(join(checkoutRoot, "local", "config"), "personal\n");
    writeFileSync(join(checkoutRoot, "README.md"), "safe\n");
    git(checkoutRoot, "add", "-A");
    const to = gitOutput(checkoutRoot, "write-tree").trim();
    const port = new GitObservationPort(confinedOptions());
    const comparison = { checkoutRoot, from, to };
    const result = await port.readTreeChanges({ ...comparison, rewindPreview: true });
    if (result.status !== "ready") throw new Error("Expected rewind comparison");
    expect(result.changes.map(({ path }) => path)).toEqual([
      ".gitignore",
      "README.md",
      "local/absent",
      "local/config",
    ]);
    expect(result.unsupportedPaths).toEqual(new Set(["local/config"]));
    // Ordinary historical comparisons never inspect today's ignored files.
    expect(await port.readTreeChanges(comparison)).toEqual({
      status: "ready",
      changes: result.changes,
    });
  });

  it("keeps unverified deletions out of rewind when the ignored listing is incomplete", async () => {
    const port = new GitObservationPort(confinedOptions(), {
      realpath: async (path) => path,
      execFile: async (_, args) =>
        args.includes("diff-tree")
          ? {
              exitCode: 0,
              stdout:
                ":100644 000000 abc 000 D\0gone\0:100644 100644 abc def M\0safe\0" +
                "0\t1\tgone\0" +
                "1\t1\tsafe\0",
            }
          : { exitCode: 0, stdout: "", truncatedStdout: "" },
    });
    const result = await port.readTreeChanges({
      checkoutRoot: realpathSync(tmpdir()),
      from: "a".repeat(40),
      to: "b".repeat(40),
      rewindPreview: true,
    });
    expect(result).toMatchObject({ status: "ready", unsupportedPaths: new Set(["gone"]) });
  });

  it("leaves out the files a merge from upstream brought in and keeps the agent's own commit", async () => {
    const upstream = createRepository();
    const work = join(temporaryDirectory(), "work");
    execFileSync("git", ["clone", "--quiet", upstream, work]);
    git(work, "config", "user.name", "Octant Test");
    git(work, "config", "user.email", "test@octant.local");
    git(work, "checkout", "--quiet", "-b", "feature", "--track", "origin/main");
    const startHead = gitOutput(work, "rev-parse", "HEAD").trim();
    const from = gitOutput(work, "rev-parse", "HEAD^{tree}").trim();

    writeFileSync(join(work, "agent.txt"), "agent\n");
    git(work, "add", "--", "agent.txt");
    git(work, "commit", "-m", "agent change");
    writeFileSync(join(upstream, "incoming.txt"), "from upstream\n");
    git(upstream, "add", "--", "incoming.txt");
    git(upstream, "commit", "-m", "upstream change");
    git(work, "fetch", "--quiet", "origin");
    git(work, "merge", "--quiet", "--no-edit", "origin/main");
    const to = gitOutput(work, "rev-parse", "HEAD^{tree}").trim();

    const port = new GitObservationPort(confinedOptions());
    const incoming = await port.readIncoming({ checkoutRoot: work, startHead, from, to });
    expect(incoming).toMatchObject({ status: "found", commits: 1 });
    if (incoming.status !== "found") return;
    expect([...incoming.exclude]).toEqual(["incoming.txt"]);

    const changes = await port.readTreeChanges({
      checkoutRoot: work,
      from,
      to,
      exclude: incoming.exclude,
    });
    expect(changes).toEqual({
      status: "ready",
      changes: [{ path: "agent.txt", insertions: 1, deletions: 0, binary: false }],
    });
    const patch = await port.readTreeDiff({
      checkoutRoot: work,
      from,
      to,
      exclude: incoming.exclude,
    });
    expect(patch).toMatchObject({ status: "ready", paths: ["agent.txt"] });
    if (patch.status === "ready") {
      expect(patch.diff.text).toContain("agent.txt");
      expect(patch.diff.text).not.toContain("incoming.txt");
    }
  });

  it("leaves out what a pull brought in from the branch the checkout tracks", async () => {
    const upstream = createRepository();
    const work = join(temporaryDirectory(), "work");
    execFileSync("git", ["clone", "--quiet", upstream, work]);
    git(work, "config", "user.name", "Octant Test");
    git(work, "config", "user.email", "test@octant.local");
    git(upstream, "branch", "feature");
    git(work, "fetch", "--quiet", "origin");
    git(work, "checkout", "--quiet", "-b", "feature", "--track", "origin/feature");
    // origin/HEAD would also find this, so it is removed to prove the tracked branch does.
    git(work, "remote", "set-head", "origin", "--delete");
    const startHead = gitOutput(work, "rev-parse", "HEAD").trim();
    const from = gitOutput(work, "rev-parse", "HEAD^{tree}").trim();

    git(upstream, "checkout", "--quiet", "feature");
    writeFileSync(join(upstream, "incoming.txt"), "from a teammate\n");
    git(upstream, "add", "--", "incoming.txt");
    git(upstream, "commit", "-m", "teammate change");
    git(work, "pull", "--quiet", "--no-rebase", "--no-edit");
    const to = gitOutput(work, "rev-parse", "HEAD^{tree}").trim();

    const incoming = await new GitObservationPort(confinedOptions()).readIncoming({
      checkoutRoot: work,
      startHead,
      from,
      to,
    });
    expect(incoming).toMatchObject({ status: "found", commits: 1 });
    if (incoming.status === "found") expect([...incoming.exclude]).toEqual(["incoming.txt"]);
  });

  it("does not leave out the agent's own files after the agent pushed its commit to the tracked branch", async () => {
    const upstream = createRepository();
    const work = join(temporaryDirectory(), "work");
    execFileSync("git", ["clone", "--quiet", upstream, work]);
    git(work, "config", "user.name", "Octant Test");
    git(work, "config", "user.email", "test@octant.local");
    git(work, "checkout", "--quiet", "-b", "feature");
    git(work, "push", "--quiet", "-u", "origin", "feature");
    const startHead = gitOutput(work, "rev-parse", "HEAD").trim();
    const from = gitOutput(work, "rev-parse", "HEAD^{tree}").trim();

    writeFileSync(join(work, "agent.txt"), "agent\n");
    git(work, "add", "--", "agent.txt");
    git(work, "commit", "-m", "agent change");
    git(work, "push", "--quiet");
    const to = gitOutput(work, "rev-parse", "HEAD^{tree}").trim();

    const incoming = await new GitObservationPort(confinedOptions()).readIncoming({
      checkoutRoot: work,
      startHead,
      from,
      to,
    });
    expect(incoming).toEqual({ status: "none" });
  });

  it("keeps the agent's pushed files and leaves out a teammate's commit it pulled later in the turn", async () => {
    const upstream = createRepository();
    const work = join(temporaryDirectory(), "work");
    execFileSync("git", ["clone", "--quiet", upstream, work]);
    git(work, "config", "user.name", "Octant Test");
    git(work, "config", "user.email", "test@octant.local");
    git(work, "checkout", "--quiet", "-b", "feature");
    git(work, "push", "--quiet", "-u", "origin", "feature");
    const startHead = gitOutput(work, "rev-parse", "HEAD").trim();
    const from = gitOutput(work, "rev-parse", "HEAD^{tree}").trim();

    writeFileSync(join(work, "agent.txt"), "agent\n");
    git(work, "add", "--", "agent.txt");
    git(work, "commit", "-m", "agent change");
    git(work, "push", "--quiet");
    git(upstream, "checkout", "--quiet", "feature");
    writeFileSync(join(upstream, "incoming.txt"), "from a teammate\n");
    git(upstream, "add", "--", "incoming.txt");
    git(upstream, "commit", "-m", "teammate change");
    git(work, "pull", "--quiet", "--no-rebase", "--no-edit");
    const to = gitOutput(work, "rev-parse", "HEAD^{tree}").trim();

    const incoming = await new GitObservationPort(confinedOptions()).readIncoming({
      checkoutRoot: work,
      startHead,
      from,
      to,
    });
    expect(incoming).toMatchObject({ status: "found", commits: 1 });
    if (incoming.status === "found") expect([...incoming.exclude]).toEqual(["incoming.txt"]);
  });

  it("reports nothing incoming when HEAD did not move", async () => {
    const repository = createRepository();
    const head = gitOutput(repository, "rev-parse", "HEAD").trim();
    const tree = gitOutput(repository, "rev-parse", "HEAD^{tree}").trim();
    const port = new GitObservationPort(confinedOptions());
    expect(
      await port.readIncoming({ checkoutRoot: repository, startHead: head, from: tree, to: tree }),
    ).toEqual({ status: "none" });
  });

  it("refuses a change list for anything that is not plainly a Git object id", async () => {
    const repository = createRepository();
    const tree = gitOutput(repository, "rev-parse", "HEAD^{tree}").trim();
    const port = new GitObservationPort(confinedOptions());

    // An id reaches a command line, so an option or a ref name is never quoted through.
    for (const from of ["--output=/tmp/owned", "HEAD", "main", ""]) {
      expect(await port.readTreeChanges({ checkoutRoot: repository, from, to: tree })).toEqual({
        status: "unavailable",
      });
    }
  });

  it("refuses observation when a numstat field is not a complete integer", async () => {
    const repository = createRepository();
    writeFileSync(join(repository, "README.md"), "changed\n");
    const result = await observationPortWithNumstat("12invalid\t1\tREADME.md\0").observe(
      repository,
    );
    expect(result).toEqual({ status: "failed" });
  });

  it("refuses observation when insertion or deletion totals overflow a safe integer", async () => {
    const repository = createRepository();
    writeFileSync(join(repository, "README.md"), "changed\n");
    const result = await observationPortWithNumstat(
      `${Number.MAX_SAFE_INTEGER}\t0\tREADME.md\0${1}\t0\tother.txt\0`,
    ).observe(repository);
    expect(result).toEqual({ status: "failed" });
  });

  it("reports unavailable without path or line counts when the checkout cannot be observed", async () => {
    const missing = join(temporaryDirectory(), "missing");
    const result = await new GitObservationPort(confinedOptions()).observe(missing);
    expect(result).toEqual({ status: "unavailable" });
  });

  it("binds the state token to reviewed bytes, untracked bytes, and remote destinations", async () => {
    const repository = createRepository();
    writeFileSync(join(repository, "README.md"), "first change\n");
    writeFileSync(join(repository, "untracked.txt"), "first untracked\n");
    git(repository, "remote", "add", "origin", "https://github.com/octant/one.git");
    const port = new GitObservationPort(confinedOptions());

    const first = await port.observe(repository);
    writeFileSync(join(repository, "README.md"), "second change\n");
    writeFileSync(join(repository, "untracked.txt"), "second untracked\n");
    const second = await port.observe(repository);
    git(repository, "remote", "set-url", "origin", "https://github.com/octant/two.git");
    const third = await port.observe(repository);
    writeFileSync(join(repository, "README.md"), "first staged\n");
    git(repository, "add", "README.md");
    writeFileSync(join(repository, "README.md"), "stable worktree\n");
    const fourth = await port.observe(repository);
    writeFileSync(join(repository, "README.md"), "second staged\n");
    git(repository, "add", "README.md");
    writeFileSync(join(repository, "README.md"), "stable worktree\n");
    const fifth = await port.observe(repository);

    expect(first.status).toBe("ready");
    expect(second.status).toBe("ready");
    expect(third.status).toBe("ready");
    expect(fourth.status).toBe("ready");
    expect(fifth.status).toBe("ready");
    if (
      first.status !== "ready" ||
      second.status !== "ready" ||
      third.status !== "ready" ||
      fourth.status !== "ready" ||
      fifth.status !== "ready"
    )
      return;
    expect(second.statusEntries).toEqual(first.statusEntries);
    expect(second.stateToken).not.toBe(first.stateToken);
    expect(third.stateToken).not.toBe(second.stateToken);
    expect(fifth.statusEntries).toEqual(fourth.statusEntries);
    expect(fifth.stateToken).not.toBe(fourth.stateToken);
  });

  it("answers mergeability from a linked worktree without adding objects to the repository it shares", async () => {
    const repository = createRepository();
    const linked = join(repository, "..", "linked worktree");
    git(repository, "worktree", "add", "-b", "feature/compare", linked);
    // Both sides move, so the merged tree is one the repository has never
    // stored. A merge that resolves to an existing tree would write nothing
    // and could not tell a quarantined object database from a shared one.
    writeFileSync(join(repository, "base.txt"), "base\n");
    git(repository, "add", "--", "base.txt");
    git(repository, "commit", "-m", "base moves");
    writeFileSync(join(linked, "head.txt"), "head\n");
    git(linked, "add", "--", "head.txt");
    git(linked, "commit", "-m", "head moves");
    const before = allObjectNames(repository);

    const result = await new GitObservationPort(confinedOptions()).compareBranch({
      checkoutRoot: linked,
      baseRef: "main",
      headRef: "HEAD",
    });

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.ahead).toBe(1);
    expect(result.behind).toBe(1);
    expect(result.mergeability).toBe("clean");
    expect(allObjectNames(repository)).toEqual(before);
  });

  it("answers mergeability for a checkout whose path contains a newline", async () => {
    // A newline is legal in a macOS path, and the alternates file the merge
    // reads its objects through is newline-separated, so an unquoted entry
    // would name two directories that do not exist.
    const root = join(temporaryDirectory(), "one\ntwo");
    const repository = join(root, "repository");
    mkdirSync(repository, { recursive: true });
    git(repository, "init", "--initial-branch=main");
    git(repository, "config", "user.name", "Octant Test");
    git(repository, "config", "user.email", "test@octant.local");
    writeFileSync(join(repository, "README.md"), "test\n");
    git(repository, "add", "--", "README.md");
    git(repository, "commit", "-m", "initial");
    git(repository, "checkout", "-q", "-b", "feature/newline");
    writeFileSync(join(repository, "head.txt"), "head\n");
    git(repository, "add", "--", "head.txt");
    git(repository, "commit", "-m", "head moves");

    const result = await new GitObservationPort(confinedOptions()).compareBranch({
      checkoutRoot: repository,
      baseRef: "main",
      headRef: "HEAD",
    });

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.mergeability).toBe("clean");
  });

  it("starts a fixed number of Git processes however many paths changed", async () => {
    const repository = createRepository();
    for (let index = 0; index < 10; index += 1) {
      writeFileSync(join(repository, `tracked-${index}.txt`), "before\n");
    }
    git(repository, "add", "--", ".");
    git(repository, "commit", "-m", "tracked files");
    for (let index = 0; index < 10; index += 1) {
      writeFileSync(join(repository, `tracked-${index}.txt`), "after\n");
      writeFileSync(join(repository, `untracked-${index}.txt`), "new\n");
    }
    for (let index = 0; index < 5; index += 1) {
      writeFileSync(join(repository, `staged-${index}.txt`), "staged\n");
    }
    git(repository, "add", "--", "staged-0.txt", "staged-1.txt", "staged-2.txt");
    for (let index = 0; index < 5; index += 1) {
      writeFileSync(join(repository, `extra-${index}.txt`), "extra\n");
    }
    const calls: string[][] = [];
    const port = recordingPort((args) => calls.push([...args]));

    const result = await port.observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.changedPaths).toHaveLength(30);
    expect(calls.length).toBeLessThanOrEqual(12);
  });

  it("keeps the fixed process count when a deleted file and an untracked directory sit among many changes", async () => {
    const repository = createRepository();
    for (let index = 0; index < 20; index += 1) {
      writeFileSync(join(repository, `tracked-${index}.txt`), "before\n");
    }
    writeFileSync(join(repository, "deleted.txt"), "before\n");
    git(repository, "add", "--", ".");
    git(repository, "commit", "-m", "tracked files");
    for (let index = 0; index < 20; index += 1) {
      writeFileSync(join(repository, `tracked-${index}.txt`), "after\n");
    }
    rmSync(join(repository, "deleted.txt"));
    mkdirSync(join(repository, "untracked-directory"));
    writeFileSync(join(repository, "untracked-directory", "inner.txt"), "new\n");
    const calls: string[][] = [];
    const port = recordingPort((args) => calls.push([...args]));

    const result = await port.observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.changedPaths).toEqual(
      expect.arrayContaining(["deleted.txt", "untracked-directory"]),
    );
    expect(calls.length).toBeLessThanOrEqual(12);
    expect(calls.filter((args) => args.includes("hash-object"))).toHaveLength(1);
    expect(result.stateToken).toBe(oracleStateToken(result));
  });

  it("reads the same content ids as one Git call per path for every kind of change", async () => {
    const repository = createRepository();
    const tracked = [
      "modified.txt",
      "staged.txt",
      "deleted.txt",
      "old-name.txt",
      "tracked space.txt",
      "tracked\nnewline.txt",
    ];
    for (const name of tracked) writeFileSync(join(repository, name), "before\n");
    git(repository, "add", "--", ...tracked);
    git(repository, "commit", "-m", "tracked files");
    writeFileSync(join(repository, "modified.txt"), "after\n");
    writeFileSync(join(repository, "staged.txt"), "staged\n");
    git(repository, "add", "--", "staged.txt");
    rmSync(join(repository, "deleted.txt"));
    git(repository, "mv", "old-name.txt", "new-name.txt");
    writeFileSync(join(repository, "tracked space.txt"), "after\n");
    writeFileSync(join(repository, "tracked\nnewline.txt"), "after\n");
    writeFileSync(join(repository, "untracked.txt"), "new\n");
    writeFileSync(join(repository, "new space.txt"), "new\n");
    mkdirSync(join(repository, "untracked-directory"));
    writeFileSync(join(repository, "untracked-directory", "inner.txt"), "new\n");

    const result = await new GitObservationPort(confinedOptions()).observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.changedPaths).toEqual(
      expect.arrayContaining([
        "deleted.txt",
        "old-name.txt",
        "new-name.txt",
        "untracked-directory",
        "tracked\nnewline.txt",
      ]),
    );
    expect(result.stateToken).toBe(oracleStateToken(result));
  });

  it("reads the same content ids as one Git call per path for an unmerged path", async () => {
    const repository = createRepository();
    writeFileSync(join(repository, "conflict.txt"), "base\n");
    git(repository, "add", "--", "conflict.txt");
    git(repository, "commit", "-m", "base");
    git(repository, "checkout", "-q", "-b", "other");
    writeFileSync(join(repository, "conflict.txt"), "other\n");
    git(repository, "commit", "-a", "-m", "other");
    git(repository, "checkout", "-q", "main");
    writeFileSync(join(repository, "conflict.txt"), "main\n");
    git(repository, "commit", "-a", "-m", "main");
    expect(() => git(repository, "merge", "other")).toThrow();

    const result = await new GitObservationPort(confinedOptions()).observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.statusEntries.map((entry) => `${entry.index}${entry.worktree}`)).toEqual(["UU"]);
    expect(result.stateToken).toBe(oracleStateToken(result));
  });

  it("reads the same content ids as one Git call per path on an unborn branch", async () => {
    const root = temporaryDirectory();
    const repository = join(root, "repository");
    mkdirSync(repository);
    git(repository, "init", "--initial-branch=main");
    writeFileSync(join(repository, "staged.txt"), "staged\n");
    git(repository, "add", "--", "staged.txt");
    writeFileSync(join(repository, "untracked.txt"), "new\n");

    const result = await new GitObservationPort(confinedOptions()).observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.head.kind).toBe("unborn");
    expect(result.stateToken).toBe(oracleStateToken(result));
  });

  it("still reads ids for the other paths when one path of a batch was deleted", async () => {
    const repository = createRepository();
    for (const name of ["a.txt", "b.txt", "c.txt"]) writeFileSync(join(repository, name), "x\n");
    git(repository, "add", "--", ".");
    git(repository, "commit", "-m", "files");
    writeFileSync(join(repository, "a.txt"), "changed\n");
    rmSync(join(repository, "b.txt"));
    writeFileSync(join(repository, "c.txt"), "changed\n");
    const port = new GitObservationPort(confinedOptions());

    const first = await port.observe(repository);
    const firstOracle = first.status === "ready" ? oracleStateToken(first) : undefined;
    writeFileSync(join(repository, "c.txt"), "changed again\n");
    const second = await port.observe(repository);

    expect(first.status).toBe("ready");
    expect(second.status).toBe("ready");
    if (first.status !== "ready" || second.status !== "ready") return;
    expect(first.stateToken).toBe(firstOracle);
    // Only a surviving path's id can move the token here, because the status
    // entries are unchanged between the two observations.
    expect(second.statusEntries).toEqual(first.statusEntries);
    expect(second.stateToken).not.toBe(first.stateToken);
  });

  it("reads index ids one path at a time when the batched listing fails", async () => {
    const repository = createRepository();
    writeFileSync(join(repository, "README.md"), "changed\n");
    writeFileSync(join(repository, "untracked.txt"), "new\n");
    git(repository, "add", "--", "README.md");
    const port = recordingPort(
      () => undefined,
      (args) => (args.includes("ls-files") ? { exitCode: 128, stdout: "" } : undefined),
    );

    const result = await port.observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.stateToken).toBe(oracleStateToken(result));
  });

  it.each([
    [
      "a symlink to a regular file",
      "link.txt",
      (root: string) => symlinkSync("target.txt", join(root, "link.txt")),
    ],
    [
      "a dangling symlink",
      "link.txt",
      (root: string) => symlinkSync("missing.txt", join(root, "link.txt")),
    ],
    [
      "a symlink to a directory",
      "link.txt",
      (root: string) => symlinkSync("some-directory", join(root, "link.txt")),
    ],
  ])(
    "reads the same content ids as one Git call per path for %s, with a fixed process count",
    async (_name, _link, makeLink) => {
      const repository = createRepository();
      writeFileSync(join(repository, "target.txt"), "target\n");
      mkdirSync(join(repository, "some-directory"));
      for (let index = 0; index < 10; index += 1) {
        writeFileSync(join(repository, `plain-${index}.txt`), "new\n");
      }
      makeLink(repository);
      const calls: string[][] = [];
      const port = recordingPort((args) => calls.push([...args]));

      const result = await port.observe(repository);

      expect(result.status).toBe("ready");
      if (result.status !== "ready") return;
      expect(result.changedPaths).toContain("link.txt");
      expect(result.stateToken).toBe(oracleStateToken(result));
      expect(calls.length).toBeLessThanOrEqual(12);
    },
  );

  it("keeps bytes a link outside the checkout names out of the state token", async () => {
    const repository = createRepository();
    const outside = join(temporaryDirectory(), "outside.txt");
    writeFileSync(outside, "first outside bytes\n");
    symlinkSync(outside, join(repository, "escape.txt"));
    const port = new GitObservationPort(confinedOptions());

    const first = await port.observe(repository);
    writeFileSync(outside, "second outside bytes\n");
    const second = await port.observe(repository);

    // The link is listed — the person sees it — but hashing it would read
    // outside the checkout, so its changing bytes move nothing.
    expect(first.status).toBe("ready");
    expect(second.status).toBe("ready");
    if (first.status !== "ready" || second.status !== "ready") return;
    expect(first.changedPaths).toContain("escape.txt");
    expect(first.stateToken).toBe(oracleStateToken(first));
    expect(second.stateToken).toBe(first.stateToken);
  });

  it("hashes a link's own name: retargeting moves the token while the target's bytes never do", async () => {
    const repository = createRepository();
    const first = join(temporaryDirectory(), "first-target.txt");
    const second = join(temporaryDirectory(), "second-target.txt");
    // Identical bytes behind two names, so only the name the link carries can
    // move the token.
    writeFileSync(first, "same outside bytes\n");
    writeFileSync(second, "same outside bytes\n");
    symlinkSync(first, join(repository, "link.txt"));
    git(repository, "add", "--", "link.txt");
    git(repository, "commit", "-m", "add link");
    const port = new GitObservationPort(confinedOptions());

    const before = await port.observe(repository);
    expect(before.status).toBe("ready");
    if (before.status !== "ready") return;

    rmSync(join(repository, "link.txt"));
    symlinkSync(second, join(repository, "link.txt"));
    const retargeted = await port.observe(repository);
    expect(retargeted.status).toBe("ready");
    if (retargeted.status !== "ready") return;
    // The link itself changed: a consent taken on the old token is stale.
    expect(retargeted.stateToken).not.toBe(before.stateToken);
    expect(retargeted.stateToken).toBe(oracleStateToken(retargeted));

    // The bytes the link names sit outside the checkout and are never read:
    // mutating them leaves the token — and the consent it carries — untouched.
    writeFileSync(second, "changed outside bytes\n");
    const after = await port.observe(repository);
    expect(after.status).toBe("ready");
    if (after.status !== "ready") return;
    expect(after.stateToken).toBe(retargeted.stateToken);
  });

  it("hashes a dangling link's own name without resolving the target it lacks", async () => {
    const repository = createRepository();
    symlinkSync(join(repository, "does-not-exist.txt"), join(repository, "loose.txt"));
    const port = new GitObservationPort(confinedOptions());

    const result = await port.observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.changedPaths).toContain("loose.txt");
    expect(result.stateToken).toBe(oracleStateToken(result));
  });

  it("changes the state token when a file appears inside an untracked directory", async () => {
    const repository = createRepository();
    mkdirSync(join(repository, "untracked-directory"));
    writeFileSync(join(repository, "untracked-directory", "first.txt"), "one\n");
    const port = new GitObservationPort(confinedOptions());

    const before = await port.observe(repository, undefined, { untrackedFiles: "all" });
    writeFileSync(join(repository, "untracked-directory", "nested.txt"), "two\n");
    const after = await port.observe(repository, undefined, { untrackedFiles: "all" });

    // The token a switch is consented against: a file nested in an untracked
    // directory after the preview must make it stale.
    expect(before.status).toBe("ready");
    expect(after.status).toBe("ready");
    if (before.status !== "ready" || after.status !== "ready") return;
    expect(after.stateToken).not.toBe(before.stateToken);
  });

  it("hashes a server checkout's changed paths through Git and never reads the local filesystem", async () => {
    const repository = createRepository();
    writeFileSync(join(repository, "edited.txt"), "one\n");
    // A local path with the same names must not matter: the checkout is elsewhere.
    const decoyRoot = join(temporaryDirectory(), "server-checkout");
    mkdirSync(join(decoyRoot, "edited.txt"), { recursive: true });
    const calls: string[][] = [];
    const port = new GitObservationPort(
      { ...confinedOptions(), onServer: true },
      {
        realpath: async (path) => path,
        execFile: (file, args, environment, signal) =>
          new Promise((resolve) => {
            calls.push([...args]);
            if (args.includes("--show-toplevel")) {
              resolve({ exitCode: 0, stdout: `${decoyRoot}\n` });
              return;
            }
            const rewritten = args.map((argument) =>
              argument === decoyRoot ? repository : argument,
            );
            nodeExecFile(
              file,
              rewritten,
              {
                encoding: "buffer",
                env: environment,
                shell: false,
                signal,
                maxBuffer: 2 * 1024 * 1024,
              },
              (error, stdoutBytes) => {
                resolve({
                  exitCode: error && typeof error.code === "number" ? error.code : error ? 1 : 0,
                  stdout: stdoutBytes.toString("utf8"),
                });
              },
            );
          }),
      },
    );

    const first = await port.observe(decoyRoot);
    writeFileSync(join(repository, "edited.txt"), "two\n");
    const second = await port.observe(decoyRoot);

    expect(first.status).toBe("ready");
    expect(second.status).toBe("ready");
    if (first.status !== "ready" || second.status !== "ready") return;
    expect(first.changedPaths).toEqual(["edited.txt"]);
    expect(calls.some((args) => args.includes("hash-object"))).toBe(true);
    expect(second.stateToken).not.toBe(first.stateToken);
  });

  it("keeps rewritten remote URLs as git reports them", async () => {
    const repository = createRepository();
    git(repository, "remote", "add", "origin", "gh:octant/one.git");
    git(repository, "config", "url.https://github.com/.insteadOf", "gh:");

    const result = await new GitObservationPort(confinedOptions()).observe(repository);

    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.remotes).toEqual([
      {
        name: "origin",
        fetchUrl: "https://github.com/octant/one.git",
        pushUrl: "https://github.com/octant/one.git",
      },
    ]);
  });
});

function observationPortWithNumstat(stdout: string): GitObservationPort {
  return new GitObservationPort(confinedOptions(), {
    realpath,
    execFile: (file, args, environment, signal) =>
      new Promise((resolve) => {
        if (args.includes("--numstat")) {
          resolve({ exitCode: 0, stdout });
          return;
        }
        nodeExecFile(
          file,
          [...args],
          {
            encoding: "utf8",
            env: environment,
            shell: false,
            signal,
            maxBuffer: 2 * 1024 * 1024,
          },
          (error, stdoutText) => {
            resolve({
              exitCode: error && typeof error.code === "number" ? error.code : error ? 1 : 0,
              stdout: stdoutText,
            });
          },
        );
      }),
  });
}

/**
 * A port that runs real Git and reports every command it starts. `override`
 * answers a command in place of Git, for a failure Git will not produce itself.
 */
function recordingPort(
  onCall: (args: readonly string[]) => void,
  override: (args: readonly string[]) => { exitCode: number; stdout: string } | undefined = () =>
    undefined,
  platform?: NodeJS.Platform,
): GitObservationPort {
  const options = {
    ...confinedOptions(),
    ...(platform === undefined ? {} : { platform }),
  };
  return new GitObservationPort(options, {
    realpath,
    execFile: (file, args, environment, signal) =>
      new Promise((resolve) => {
        onCall(args);
        const replaced = override(args);
        if (replaced !== undefined) {
          resolve(replaced);
          return;
        }
        nodeExecFile(
          file,
          [...args],
          {
            encoding: "buffer",
            env: environment,
            shell: false,
            signal,
            maxBuffer: 2 * 1024 * 1024,
          },
          (error, stdoutBytes) => {
            resolve({
              exitCode: error && typeof error.code === "number" ? error.code : error ? 1 : 0,
              stdout: stdoutBytes.toString("utf8"),
            });
          },
        );
      }),
  });
}

/**
 * The state token the observation had when each changed path cost two Git
 * processes: the worktree id from `hash-object`, the index id from `rev-parse`.
 */
function oracleStateToken(observation: GitObservation): string {
  const objectId = (args: string[]): string | null => {
    const hashed = args[0] === "hash-object" ? args[args.length - 1] : undefined;
    if (hashed !== undefined) {
      try {
        const full = join(observation.checkoutRoot, hashed);
        if (lstatSync(full).isSymbolicLink()) {
          const parent = realpathSync(dirname(full));
          if (
            parent !== observation.checkoutRoot &&
            !parent.startsWith(`${observation.checkoutRoot}${sep}`)
          )
            return null;
          // The port hashes the link's own bytes — the target's name — never
          // the target, so the oracle does too.
          return createHash("sha256")
            .update("octant symlink\0")
            .update(readlinkSync(full, { encoding: "buffer" }))
            .digest("hex");
        }
        const resolved = realpathSync(full);
        if (
          resolved !== observation.checkoutRoot &&
          !resolved.startsWith(`${observation.checkoutRoot}${sep}`)
        )
          return null;
      } catch {
        return null;
      }
    }
    try {
      const text = execFileSync("git", ["-C", observation.checkoutRoot, ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      return /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(text) ? text : null;
    } catch {
      return null;
    }
  };
  const contentObjects = observation.changedPaths.map((path) => ({
    path,
    objectId: objectId(["hash-object", "--no-filters", "--", path]),
    indexObjectId: objectId(["rev-parse", "--verify", `:${path}`]),
  }));
  return createHash("sha256")
    .update(
      JSON.stringify({
        head: observation.head,
        statusEntries: observation.statusEntries,
        contentObjects,
        remotes: observation.remotes,
        upstream: observation.upstream,
        worktrees: observation.worktrees,
      }),
    )
    .digest("hex");
}

function createRepository(): string {
  const root = temporaryDirectory();
  const repository = join(root, "repository");
  mkdirSync(repository);
  git(repository, "init", "--initial-branch=main");
  git(repository, "config", "user.name", "Octant Test");
  git(repository, "config", "user.email", "test@octant.local");
  writeFileSync(join(repository, "README.md"), "test\n");
  git(repository, "add", "--", "README.md");
  git(repository, "commit", "-m", "initial");
  return repository;
}

/** Every object the repository holds, so a stray write shows up by name. */
function allObjectNames(root: string): readonly string[] {
  return gitOutput(root, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)")
    .split("\n")
    .filter(Boolean)
    .sort();
}

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), "octant-git-observation-"));
  directories.push(directory);
  return directory;
}

function git(root: string, ...args: string[]): void {
  execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
}

function gitOutput(root: string, ...args: string[]): string {
  return execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
}
