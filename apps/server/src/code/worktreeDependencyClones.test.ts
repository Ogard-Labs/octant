import { randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { decodeProjectId } from "@octant/contracts";
import { afterEach, expect, it, vi } from "vitest";
import { createFakeCopyOnWriteClonePort } from "./copyOnWriteClone.test-support";
import { createGitCheckout } from "./gitCheckoutFixture.test-support";
import { WorktreeDependencyClones, type WorktreeDependencyCloneOptions } from "./worktreeDependencyClones";

const projectId = decodeProjectId(randomUUID());
const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  await Promise.all(cleanup.splice(0).map((remove) => remove()));
});

async function fixture(
  files: Readonly<Record<string, string>>,
  options: Partial<WorktreeDependencyCloneOptions> = {},
  tracked: ReadonlyArray<string> = [],
) {
  const checkout = await createGitCheckout(
    {
      ".gitignore": "node_modules/\n.env*\n.venv/\ndist/\n.next/\nPods/\n.turbo/\n",
      "apps/web/package.json": "{}",
      ...files,
    },
    { tracked: [".gitignore", "apps/web/package.json", ...tracked] },
  );
  const worktree = await createGitCheckout({ "apps/web/package.json": "{}" });
  cleanup.push(checkout.remove, worktree.remove);
  const input = {
    receiptId: randomUUID(),
    projectId,
    projectFolder: await realpath(checkout.root),
    worktreeRoot: await realpath(worktree.root),
    signal: new AbortController().signal,
  };
  const port = createFakeCopyOnWriteClonePort();
  const clones = new WorktreeDependencyClones({
    port,
    choices: () => ({ dependencies: true, envFiles: false }),
    clock: () => new Date().toISOString(),
    ...options,
  });
  return { clones, port, input };
}

it("clones root and package dependencies and only the cache inside .next", async () => {
  const { clones, input } = await fixture({
    "node_modules/pkg": "root",
    "apps/web/node_modules/pkg": "package",
    "apps/web/.next/cache/data": "cached",
    "apps/web/.next/server/file": "build",
  });
  const outcome = await clones.cloneInto(input);
  expect(outcome).toMatchObject({
    state: "cloned",
    folders: ["apps/web/.next/cache", "apps/web/node_modules", "node_modules"],
    envFiles: [],
  });
  expect(clones.read(input.receiptId)).toEqual(outcome);
  expect(await readFile(join(input.worktreeRoot, "node_modules/pkg"), "utf8")).toBe("root");
  expect(await readFile(join(input.worktreeRoot, "apps/web/node_modules/pkg"), "utf8")).toBe("package");
  expect(await readdir(join(input.worktreeRoot, "apps/web/.next"))).toEqual(["cache"]);
});

it("leaves tracked dependencies, Python environments, build output and loose files behind", async () => {
  const { clones, port, input } = await fixture(
    { "node_modules/pkg": "tracked", ".venv/python": "", "dist/app": "", ".env": "fixture" },
    {},
    ["node_modules/pkg"],
  );
  expect(await clones.cloneInto(input)).toMatchObject({ state: "skipped", reason: "nothing-to-clone" });
  expect(port.calls).toEqual([]);
});

it.each(["not-macos", "not-apfs", "other-volume"] as const)("records %s and clones nothing", async (refusal) => {
  const port = createFakeCopyOnWriteClonePort({ refusal });
  const { clones, input } = await fixture({ ".next/cache/data": "" }, { port });
  expect(await clones.cloneInto(input)).toMatchObject({ state: "skipped", reason: refusal });
  expect(port.calls).toEqual([]);
  expect(await readdir(input.worktreeRoot)).not.toContain(".next");
});

it("skips links, redirected parents and existing targets", async () => {
  const { clones, port, input } = await fixture(
    { "apps/web/node_modules/pkg": "", "Pods/file": "" },
    { listIgnored: async () => ({
      status: "listed", directories: ["node_modules/", "apps/web/node_modules/", "Pods/"], files: [],
    }) },
  );
  await symlink("Pods", join(input.projectFolder, "node_modules"), "dir");
  await writeFile(join(input.worktreeRoot, "Pods"), "keep");
  const redirected = join(input.worktreeRoot, "apps/web/node_modules");
  await symlink(input.projectFolder, redirected, "dir");
  expect(await clones.cloneInto(input)).toMatchObject({ state: "skipped" });
  expect(await readFile(join(input.worktreeRoot, "Pods"), "utf8")).toBe("keep");
  expect(port.calls).toEqual([]);
});

it("never creates .next through a linked parent", async () => {
  const { clones, input, port } = await fixture(
    { "other/.next/cache/data": "" },
    { listIgnored: async () => ({ status: "listed", directories: ["other/.next/"], files: [] }) },
  );
  await symlink(input.projectFolder, join(input.worktreeRoot, "other"), "dir");
  await clones.cloneInto(input);
  expect(port.calls).toEqual([]);
  expect(await readdir(input.projectFolder)).not.toContain(".next");
});

it("skips a folder the Secret guard refuses", async () => {
  const guard = vi.fn(() => "protected");
  const { clones, input, port } = await fixture({ "node_modules/pkg": "" }, { guard });
  expect(await clones.cloneInto(input)).toMatchObject({ state: "skipped" });
  expect(guard).toHaveBeenCalledWith(join(input.projectFolder, "node_modules"), "folder");
  expect(port.calls).toEqual([]);
});

it("does not list the Project when cloning is off and retains only 64 outcomes", async () => {
  const listIgnored = vi.fn(async () => ({ status: "unavailable" as const }));
  const { clones, input } = await fixture({}, {
    listIgnored,
    choices: () => ({ dependencies: false, envFiles: false }),
  });
  expect(await clones.cloneInto(input)).toMatchObject({ state: "skipped", reason: "turned-off" });
  for (let i = 0; i < 64; i++) await clones.cloneInto({ ...input, receiptId: String(i) });
  expect(clones.read(input.receiptId)).toBeUndefined();
  expect(clones.read("0")?.state).toBe("skipped");
  expect(listIgnored).not.toHaveBeenCalled();
});

it("removes an interrupted clone before trying again and preserves unrelated siblings", async () => {
  const { clones, input } = await fixture({ "node_modules/pkg": "" });
  const temporary = `node_modules.octant-clone-${randomUUID()}`;
  await mkdir(join(input.worktreeRoot, temporary));
  await mkdir(join(input.worktreeRoot, "node_modules.octant-clone-notes"));
  expect(await clones.cloneInto(input)).toMatchObject({ state: "cloned" });
  const entries = await readdir(input.worktreeRoot);
  expect(entries).not.toContain(temporary);
  expect(entries).toContain("node_modules.octant-clone-notes");
});

it("reports an unavailable listing or cancelled operation as failed", async () => {
  const { clones, input } = await fixture({}, { listIgnored: async () => ({ status: "unavailable" }) });
  expect((await clones.cloneInto(input)).state).toBe("failed");
  expect((await clones.cloneInto({ ...input, signal: AbortSignal.abort() })).state).toBe("failed");
});

it("records partial success and counts failures without abandoning the next folder", async () => {
  const port = createFakeCopyOnWriteClonePort({ failOn: "Pods" });
  const { clones, input } = await fixture({ "Pods/file": "", "node_modules/pkg": "" }, { port });
  expect(await clones.cloneInto(input)).toMatchObject({ state: "cloned", folders: ["node_modules"], failed: 1 });
});
