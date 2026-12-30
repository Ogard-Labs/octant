import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { openWorktreeBuild } from "../apps/desktop/src/worktreeSnapshot";
import { publishWorktreeManifest } from "./worktree-frontend";

const manifest = "octant-worktree-manifest.json";
let root: string;
let dist: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "octant-build-"));
  dist = join(root, "apps/web/dist");
  await mkdir(join(dist, "canvas-preview"), { recursive: true });
  await writeFile(join(dist, "index.html"), "main");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it.skipIf(process.platform !== "linux" && process.platform !== "darwin")(
  "publishes one complete web and Canvas build that desktop can read",
  async () => {
    await expect(publishWorktreeManifest(dist)).rejects.toThrow();
    expect(await readdir(dist)).not.toContain(manifest);
    await writeFile(join(dist, "canvas-preview/canvas-preview.html"), "preview");
    await writeFile(join(dist, "lazy.mjs"), "export default 1");
    await publishWorktreeManifest(dist);
    const build = await openWorktreeBuild(root);
    try {
      const first = await build.load();
      expect(first.asset("lazy.mjs")?.contentType).toBe("text/javascript");
      expect(first.asset("canvas-preview/canvas-preview.html")?.bytes.byteLength).toBe(7);
      await publishWorktreeManifest(dist);
      const second = await build.load();
      expect(second.generation).not.toBe(first.generation);
      expect(await readdir(dist)).toHaveLength(4);
    } finally {
      await build.close();
    }
  },
);

it.skipIf(process.platform === "win32")(
  "keeps an existing manifest on a failed inventory",
  async () => {
    await writeFile(join(dist, "canvas-preview/canvas-preview.html"), "preview");
    await publishWorktreeManifest(dist);
    const before = await readFile(join(dist, manifest), "utf8");
    await symlink(root, join(dist, "outside"));
    await expect(publishWorktreeManifest(dist)).rejects.toThrow();
    expect(await readFile(join(dist, manifest), "utf8")).toEqual(before);
  },
);

it("does not publish a generation overtaken by a newer edit", async () => {
  await writeFile(join(dist, "canvas-preview/canvas-preview.html"), "preview");
  await publishWorktreeManifest(dist, () => false);
  expect((await readdir(dist)).sort()).toEqual(["canvas-preview", "index.html"]);
});
