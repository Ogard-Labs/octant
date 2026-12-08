import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { resolvePrintedPathTarget } from "./printedPathTarget";

const scratch: Array<string> = [];

afterEach(() => {
  for (const folder of scratch.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function host() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "octant-printed-path-")));
  scratch.push(base);
  const project = join(base, "project");
  const extra = join(base, "extra");
  const home = join(base, "home");
  for (const folder of [join(project, "src"), extra, join(home, ".ssh"), join(base, "lib")])
    mkdirSync(folder, { recursive: true });
  writeFileSync(join(project, "src", "app.ts"), "");
  writeFileSync(join(extra, "notes.md"), "");
  writeFileSync(join(home, ".ssh", "config"), "");
  writeFileSync(join(base, "lib", "trace.js"), "");
  symlinkSync(join(home, ".ssh", "config"), join(project, "README.md"));
  const resolve = (printed: string, strict: boolean, startsIn = project) =>
    resolvePrintedPathTarget({
      printed,
      startsIn,
      homeDirectory: home,
      strict,
      boundFolders: [project, extra],
    });
  return { base, project, extra, home, resolve };
}

describe("where a printed path leads", () => {
  it("outside Strict opens any file or folder the path names on the host, from where its shell started", async () => {
    const { base, project, home, resolve } = host();

    await expect(resolve("src/app.ts", false)).resolves.toEqual({
      status: "resolved",
      path: join(project, "src", "app.ts"),
      kind: "file",
    });
    await expect(resolve("../lib/trace.js", false)).resolves.toEqual({
      status: "resolved",
      path: join(base, "lib", "trace.js"),
      kind: "file",
    });
    await expect(resolve("~/.ssh/config", false)).resolves.toMatchObject({
      path: join(home, ".ssh", "config"),
    });
    await expect(resolve(join(base, "lib"), false)).resolves.toEqual({
      status: "resolved",
      path: join(base, "lib"),
      kind: "folder",
    });
    await expect(resolve("app.ts", false, join(project, "src"))).resolves.toMatchObject({
      path: join(project, "src", "app.ts"),
    });
  });

  it("under Strict keeps a printed path inside the bound folders, after following links", async () => {
    const { base, project, extra, resolve } = host();

    await expect(resolve("src/app.ts", true)).resolves.toMatchObject({ status: "resolved" });
    await expect(resolve(join(extra, "notes.md"), true)).resolves.toMatchObject({
      status: "resolved",
      path: join(extra, "notes.md"),
    });
    for (const printed of [
      "../lib/trace.js",
      "../../../../../../../../etc/hosts",
      join(base, "lib", "trace.js"),
      "~/.ssh/config",
      // A link inside the Project that points out of it.
      "README.md",
    ]) {
      await expect(resolve(printed, true)).resolves.toEqual({
        status: "refused",
        reason: "outside-folder",
      });
    }
    // The same link outside Strict opens where it points.
    await expect(resolve("README.md", false)).resolves.toMatchObject({ status: "resolved" });
    expect(project).not.toBe(base);
  });

  it("under Strict counts the folder the host started the shell in, a task's worktree, among the bound folders", async () => {
    const { base, resolve } = host();
    const worktree = join(base, "worktrees", "task");
    mkdirSync(join(worktree, "src"), { recursive: true });
    writeFileSync(join(worktree, "src", "task.ts"), "");

    await expect(resolve("src/task.ts", true, worktree)).resolves.toEqual({
      status: "resolved",
      path: join(worktree, "src", "task.ts"),
      kind: "file",
    });
    await expect(resolve(join(worktree, "src", "task.ts"), true, worktree)).resolves.toMatchObject({
      status: "resolved",
    });
    // Only the shell's own folder: from the Project's folder the worktree is outside.
    await expect(resolve(join(worktree, "src", "task.ts"), true)).resolves.toEqual({
      status: "refused",
      reason: "outside-folder",
    });
  });

  it("refuses a path that names nothing, or carries a NUL", async () => {
    const { resolve } = host();
    for (const printed of ["src/gone.ts", "", "src/app.ts\0.png"]) {
      await expect(resolve(printed, false)).resolves.toEqual({
        status: "refused",
        reason: "missing",
      });
    }
  });
});
