import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createCopyOnWriteClonePort } from "./copyOnWriteClone";

const signal = new AbortController().signal;
let root: string;
let source: string;
let parent: string;
let target: string;

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "octant-clone-")));
  source = join(root, "node_modules");
  parent = join(root, "checkout");
  target = join(parent, "node_modules");
  await mkdir(source);
  await mkdir(parent);
  await writeFile(join(source, "file"), "original");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it("refuses other platforms and volumes df does not call APFS", async () => {
  const run = vi.fn(async (_file: string, args: ReadonlyArray<string>) => ({
    exitCode: args.includes(parent) ? 1 : 0,
  }));
  const linux = createCopyOnWriteClonePort({ platform: "linux", run });
  expect(await linux.check(source, parent, signal)).toBe("not-macos");
  expect(run).not.toHaveBeenCalled();
  const mac = createCopyOnWriteClonePort({ platform: "darwin", run });
  expect(await mac.check(source, parent, signal)).toBe("not-apfs");
  expect(run.mock.calls.map(([file, args]) => [file, args])).toEqual([
    ["/bin/df", ["-T", "apfs", source]],
    ["/bin/df", ["-T", "apfs", parent]],
  ]);
});

it.skipIf(process.platform === "win32")(
  "refuses a different device even when df succeeds",
  async () => {
    const port = createCopyOnWriteClonePort({
      platform: "darwin",
      run: async () => ({ exitCode: 0 }),
    });
    expect(await port.check("/dev/null", parent, signal)).toBe("other-volume");
  },
);

it.each(["failure", "abort", "present"])("cleans up a partial clone on %s", async (scenario) => {
  const controller = new AbortController();
  const temporary = `${target}.octant-clone-id`;
  const run = vi.fn(async () => {
    await mkdir(temporary);
    await writeFile(join(temporary, "file"), "partial");
    if (scenario === "abort") controller.abort();
    if (scenario === "present") await writeFile(target, "keep");
    return { exitCode: scenario === "failure" ? 1 : 0 };
  });
  const port = createCopyOnWriteClonePort({ platform: "darwin", run, uuid: () => "id" });
  expect(await port.clone(source, target, controller.signal)).toBe(
    scenario === "present" ? "present" : "failed",
  );
  expect(run).toHaveBeenCalledWith("/bin/cp", ["-c", "-R", source, temporary], controller.signal);
  expect(await readdir(parent)).toEqual(scenario === "present" ? ["node_modules"] : []);
  if (scenario === "present") expect(await readFile(target, "utf8")).toBe("keep");
});

it.runIf(process.platform === "darwin")(
  "clones a folder independently and keeps relative workspace links inside the new checkout",
  async () => {
    await mkdir(join(root, "package"));
    await mkdir(join(parent, "package"));
    await symlink("../package", join(source, "link"));
    const port = createCopyOnWriteClonePort();
    expect(await port.check(source, parent, signal)).toBeUndefined();
    expect(await port.clone(source, target, signal)).toBe("cloned");
    expect(await readFile(join(target, "file"), "utf8")).toBe("original");
    expect(await realpath(join(target, "link"))).toBe(join(parent, "package"));
    await writeFile(join(target, "file"), "changed");
    expect(await readFile(join(source, "file"), "utf8")).toBe("original");
  },
);

it.runIf(process.platform === "darwin")(
  "clones an individual environment file without sharing later writes",
  async () => {
    const original = join(root, ".env.local");
    const copy = join(parent, ".env.local");
    await writeFile(original, "MODE=project");
    const port = createCopyOnWriteClonePort();
    expect(await port.check(original, parent, signal)).toBeUndefined();
    expect(await port.clone(original, copy, signal)).toBe("cloned");
    expect(await readFile(copy, "utf8")).toBe("MODE=project");
    await writeFile(copy, "MODE=worktree");
    expect(await readFile(original, "utf8")).toBe("MODE=project");
    expect(await port.clone(original, copy, signal)).toBe("present");
    expect(await readFile(copy, "utf8")).toBe("MODE=worktree");
  },
);
