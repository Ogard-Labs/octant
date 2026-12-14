import { mkdir, rm, writeFile } from "node:fs/promises";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import {
  grepCheckout,
  MAX_CHECKOUT_GREP_TEXT_LENGTH,
  readCheckoutCandidates,
} from "./checkoutCandidates";
import { createGitCheckout } from "./gitCheckoutFixture.test-support";

const removals: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(removals.splice(0).map((remove) => remove()));
});

async function checkout(
  files: Record<string, string>,
  tracked: ReadonlyArray<string>,
): Promise<string> {
  const made = await createGitCheckout(files, { tracked });
  removals.push(made.remove);
  return made.root;
}

describe("readCheckoutCandidates", () => {
  it("lists tracked and untracked files but never a file named in .gitignore", async () => {
    const root = await checkout(
      {
        ".gitignore": "dist/\n",
        "src/app.ts": "a",
        "src/new.ts": "b",
        "dist/bundle.js": "c",
      },
      [".gitignore", "src/app.ts"],
    );

    const result = await readCheckoutCandidates(root, new AbortController().signal);

    expect(result).toMatchObject({ status: "listed", truncated: false });
    if (result.status !== "listed") return;
    expect([...result.paths].sort()).toEqual([".gitignore", "src/app.ts", "src/new.ts"]);
  });

  it("leaves out a tracked file deleted from disk and a nested checkout", async () => {
    const root = await checkout({ "gone.ts": "x", "kept.ts": "y" }, ["gone.ts", "kept.ts"]);
    await rm(join(root, "gone.ts"));
    await mkdir(join(root, ".claude/worktrees/other"), { recursive: true });
    execFileSync("git", ["-C", join(root, ".claude/worktrees/other"), "init", "-q"]);
    await writeFile(join(root, ".claude/worktrees/other/inner.ts"), "z");

    const result = await readCheckoutCandidates(root, new AbortController().signal);

    expect(result).toMatchObject({ status: "listed" });
    if (result.status !== "listed") return;
    expect(result.paths).toEqual(["kept.ts"]);
  });

  it("says a folder that is not a Git checkout is not one", async () => {
    const folder = await mkdtemp(join(tmpdir(), "octant-plain-"));
    removals.push(() => rm(folder, { recursive: true, force: true }));
    await writeFile(join(folder, "a.ts"), "a");

    await expect(readCheckoutCandidates(folder, new AbortController().signal)).resolves.toEqual({
      status: "not-git",
    });
  });

  it("lists a checkout whose names pass any fixed read buffer instead of falling back to a walk", async () => {
    const root = await checkout({}, []);
    const names = Array.from({ length: 50_000 }, (_, index) => `d${index}/${"x".repeat(190)}`);
    const entries = names.map((name) => `100644 ${"1".repeat(40)} 0\t${name}`).join("\n");
    execFileSync("git", ["-C", root, "update-index", "--add", "--index-info"], {
      input: entries,
      maxBuffer: 64 * 1024 * 1024,
    });
    execFileSync("git", ["-C", root, "update-index", "--skip-worktree", "--stdin"], {
      input: names.join("\n"),
      maxBuffer: 64 * 1024 * 1024,
    });

    const result = await readCheckoutCandidates(root, new AbortController().signal);

    expect(result).toMatchObject({ status: "listed", truncated: false });
    if (result.status !== "listed") return;
    expect(result.paths).toHaveLength(50_000);
  }, 60_000);

  it("says the list is incomplete when it passes the name cap", async () => {
    const root = await checkout({ "a.ts": "a", "b.ts": "b", "c.ts": "c" }, []);

    const result = await readCheckoutCandidates(root, new AbortController().signal, {
      maxNames: 2,
    });

    expect(result).toMatchObject({ status: "listed", truncated: true });
    if (result.status !== "listed") return;
    expect(result.paths).toHaveLength(2);
  });
});

describe("grepCheckout", () => {
  it("stops at the match cap and says the results are incomplete", async () => {
    const lines = Array.from({ length: 500 }, () => "needle").join("\n");
    const root = await checkout({ "big.txt": lines }, ["big.txt"]);

    const result = await grepCheckout(root, "needle", 200, new AbortController().signal);

    expect(result).toMatchObject({ status: "searched", truncated: true });
    if (result.status !== "searched") return;
    expect(result.matches).toHaveLength(200);
    expect(result.matches[0]).toEqual({ path: "big.txt", line: 1, text: "needle" });
  });

  it("reads matches the same way whatever grep settings the checkout itself has", async () => {
    // Color, a column field and top-relative names each change Git's output.
    const made = await createGitCheckout(
      { "sub/a.txt": "alpha Needle beta\n" },
      {
        tracked: ["sub/a.txt"],
        config: { "color.grep": "always", "grep.column": "true", "grep.fullName": "true" },
      },
    );
    removals.push(made.remove);

    const result = await grepCheckout(
      join(made.root, "sub"),
      "needle",
      200,
      new AbortController().signal,
    );

    expect(result).toEqual({
      status: "searched",
      matches: [{ path: "a.txt", line: 1, text: "alpha Needle beta" }],
      truncated: false,
    });
  });

  it("keeps a bounded start of a matching line that runs to megabytes and reads the next line whole", async () => {
    const huge = `needle ${"x".repeat(4 * 1024 * 1024)}`;
    const root = await checkout({ "min.js": `${huge}\nneedle two\n` }, ["min.js"]);

    const result = await grepCheckout(root, "needle", 200, new AbortController().signal);

    expect(result).toMatchObject({ status: "searched", truncated: false });
    if (result.status !== "searched") return;
    expect(result.matches.map(({ path, line }) => ({ path, line }))).toEqual([
      { path: "min.js", line: 1 },
      { path: "min.js", line: 2 },
    ]);
    expect(result.matches[0]?.text).toBe(huge.slice(0, MAX_CHECKOUT_GREP_TEXT_LENGTH));
    expect(result.matches[1]?.text).toBe("needle two");
  });

  it("matches literally and without regard to case, in untracked files too", async () => {
    const root = await checkout({ "a.ts": "call(a.b) Foo\n", "u.ts": "x FOO y\n" }, ["a.ts"]);

    const result = await grepCheckout(root, "(a.b) foo", 200, new AbortController().signal);

    expect(result).toMatchObject({ status: "searched", truncated: false });
    if (result.status !== "searched") return;
    expect(result.matches.map((match) => match.path)).toEqual(["a.ts"]);
    const second = await grepCheckout(root, "foo", 200, new AbortController().signal);
    if (second.status !== "searched") return;
    expect(second.matches.map((match) => match.path).sort()).toEqual(["a.ts", "u.ts"]);
  });
});
