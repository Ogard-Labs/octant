import { createHash, randomUUID } from "node:crypto";
import {
  link,
  mkdir,
  mkdtemp,
  realpath,
  rename,
  rm,
  symlink,
  truncate,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openWorktreeBuild, type WorktreeBuild, type WorktreeSnapshot } from "./worktreeSnapshot";

const manifest = "octant-worktree-manifest.json";
const image = "zen-backgrounds/wood.webp";
const lazy = "assets/lazy.js";
const canvas = "canvas-preview/canvas-preview.html";
const files = [
  ["index.html", "text/html", "<div>Index</div>"],
  [canvas, "text/html", "<div>Canvas</div>"],
  [lazy, "text/javascript", "old"],
  [image, "image/webp", "picture"],
  ["zen-backgrounds/skies.jpg", "image/jpeg", "sky"],
] as const;

function metadata() {
  return {
    format: 1,
    rendererVersion: 1,
    bridgeVersion: 1,
    hostWireVersion: "1",
    generation: randomUUID(),
    assets: files.map(([relativePath, contentType, body]) => ({
      relativePath,
      contentType,
      byteLength: Buffer.byteLength(body),
      sha256: createHash("sha256").update(body).digest("hex"),
    })),
  };
}

function script(snapshot: WorktreeSnapshot): string {
  return new TextDecoder().decode(snapshot.asset(lazy)?.bytes);
}

describe.skipIf(process.platform !== "darwin" && process.platform !== "linux")(
  "Nightly worktree builds",
  () => {
    let root: string;
    let parent: string;
    let dist: string;
    let build: WorktreeBuild | undefined;

    async function publish(value: unknown = metadata()) {
      await writeFile(join(dist, "tmp"), JSON.stringify(value));
      await rename(join(dist, "tmp"), join(dist, manifest));
    }

    async function nextBuild() {
      const next = metadata();
      const item = next.assets.find((file) => file.relativePath === lazy);
      if (!item) throw new Error("Fixture is missing a lazy chunk");
      item.sha256 = createHash("sha256").update("new").digest("hex");
      await writeFile(join(dist, lazy), "new");
      await publish(next);
    }

    beforeEach(async () => {
      root = await realpath(await mkdtemp(join(tmpdir(), "octant-worktree-")));
      parent = join(root, "apps/web");
      dist = join(parent, "dist");
      for (const dir of ["assets", "zen-backgrounds", "canvas-preview"]) {
        await mkdir(join(dist, dir), { recursive: true });
      }
      for (const [path, , body] of files) await writeFile(join(dist, path), body);
      await publish();
    });

    afterEach(async () => {
      await build?.close();
      build = undefined;
      await rm(root, { recursive: true, force: true });
    });

    it("serves only verified assets and keeps lazy chunks while the next build clears dist", async () => {
      build = await openWorktreeBuild(root);
      const first = await build.load();
      expect(build.directory).toBe(dist);
      expect(first.asset(canvas)?.contentType).toBe("text/html");
      expect(first.asset(image)?.contentType).toBe("image/webp");
      expect(first.asset("zen-backgrounds/skies.jpg")?.contentType).toBe("image/jpeg");
      expect(first.asset(manifest)).toBeUndefined();
      expect(first.asset("../index.html")).toBeUndefined();
      expect(first.asset(lazy)?.bytes).toBeInstanceOf(Uint8Array);
      first.asset(lazy)?.bytes.fill(0);
      await rm(join(dist, "assets"), { recursive: true });
      await rm(join(dist, manifest));
      expect(await build.isCurrent()).toBe(true);
      await expect(build.load()).rejects.toThrow();
      expect(script(first)).toBe("old");
      await mkdir(join(dist, "assets"));
      await nextBuild();
      const second = await build.load();
      expect(second.generation).not.toBe(first.generation);
      expect(script(second)).toBe("new");
      expect(script(first)).toBe("old");
    });

    it.each([
      { format: 2 },
      { rendererVersion: 2 },
      { bridgeVersion: 2 },
      { hostWireVersion: "2" },
      { generation: "" },
      { assets: [] },
      { assets: metadata().assets.filter((item) => item.relativePath !== canvas) },
      { assets: [...metadata().assets, ...metadata().assets] },
      { authority: "extra" },
    ])("refuses an incompatible or incomplete manifest %#", async (change) => {
      await publish({ ...metadata(), ...change });
      await expect(openWorktreeBuild(dist)).rejects.toThrow();
    });

    it.each([
      "../other.js",
      "/outside.js",
      "assets//a.js",
      "assets/./a.js",
      "assets/../a.js",
      "assets\\a.js",
      "a%2Fb.js",
      "a?x.js",
      "\0.js",
      ".git/config.js",
      "secret.env",
      manifest,
    ])("rejects unsafe or unsupported asset paths such as %s", async (relativePath) => {
      const value = metadata();
      await publish({
        ...value,
        assets: [...value.assets, { ...value.assets[2], relativePath }],
      });
      await expect(openWorktreeBuild(dist)).rejects.toThrow();
    });

    it("bounds manifest size, file count and total bytes before reading any assets", async () => {
      const value = metadata();
      const assets = (count: number, byteLength: number) => [
        ...value.assets,
        ...Array.from({ length: count }, (_, index) => ({
          ...value.assets[2],
          relativePath: `assets/${index}.js`,
          byteLength,
        })),
      ];
      for (const list of [
        assets(4097, 1),
        assets(1, 32 * 1024 ** 2 + 1),
        assets(5, 32 * 1024 ** 2),
      ]) {
        await publish({ ...value, assets: list });
        await expect(openWorktreeBuild(dist)).rejects.toThrow();
      }
      await truncate(join(dist, manifest), 2 * 1024 ** 2 + 1);
      await expect(openWorktreeBuild(dist)).rejects.toThrow();
    });

    it("checks media types against the path and bytes against the manifest on every load", async () => {
      build = await openWorktreeBuild(dist);
      await build.load();
      await writeFile(join(dist, lazy), "bad");
      await expect(build.load()).rejects.toThrow();
      await writeFile(join(dist, lazy), "old plus more");
      await expect(build.load()).rejects.toThrow();
      const value = metadata();
      await publish({
        ...value,
        assets: value.assets.map((item) =>
          item.relativePath === image ? { ...item, contentType: "text/javascript" } : item,
        ),
      });
      await expect(openWorktreeBuild(dist)).rejects.toThrow();
    });

    it.each(["assets", lazy, manifest])(
      "refuses a symlink at %s even with valid bytes",
      async (path) => {
        build = await openWorktreeBuild(dist);
        const source = join(dist, path);
        const moved = join(root, "moved");
        await rename(source, moved);
        await symlink(moved, source);
        await expect(build.load()).rejects.toThrow();
      },
    );

    it("refuses a hard-linked asset", async () => {
      build = await openWorktreeBuild(dist);
      await link(join(dist, lazy), join(root, "copy"));
      await expect(build.load()).rejects.toThrow();
    });

    it.each(["root", "parent"])("never trusts a replaced %s", async (which) => {
      build = await openWorktreeBuild(dist);
      if (which === "root") {
        await rename(dist, join(root, "old"));
        await mkdir(dist);
        await publish();
      } else {
        // Keep the original dist inode to test the independent parent pin.
        await rename(parent, join(root, "old"));
        await mkdir(parent);
        await rename(join(root, "old/dist"), dist);
      }
      expect(await build.isCurrent()).toBe(false);
      await expect(build.load()).rejects.toThrow();
      if (which === "root") {
        await rm(dist, { recursive: true });
        await rename(join(root, "old"), dist);
        // Once lost, only a fresh native choice can authorize the source.
        expect(await build.isCurrent()).toBe(false);
      }
    });

    it("refuses an indirect worktree selection through an apps symlink", async () => {
      await rename(join(root, "apps"), join(root, "moved"));
      await symlink(join(root, "moved"), join(root, "apps"));
      await expect(openWorktreeBuild(root)).rejects.toThrow();
    });

    it.each(["folder\nname", "name\u202epreview", "nested.asar"])(
      "rejects misleading native labels and archive paths %#",
      async (name) => {
        const source = join(root, name);
        await mkdir(source);
        await rename(join(root, "apps"), join(source, "apps"));
        await expect(openWorktreeBuild(source)).rejects.toThrow();
        await expect(openWorktreeBuild(join(source, "apps/web/dist"))).rejects.toThrow();
      },
    );

    it("keeps the last generation until the replacement manifest and files agree", async () => {
      build = await openWorktreeBuild(dist);
      const first = await build.load();
      const updates: WorktreeSnapshot[] = [];
      const lost = vi.fn();
      await writeFile(join(dist, lazy), "bad");
      await publish();
      build.watch((snapshot) => updates.push(snapshot), lost);
      await expect(build.load()).rejects.toThrow();
      expect(updates).toEqual([]);
      await nextBuild();
      await vi.waitFor(() => expect(updates.map(script)).toEqual(["new"]), { timeout: 3500 });
      expect(script(first)).toBe("old");
      expect(lost).not.toHaveBeenCalled();
    });

    it("declines a linked build root or parent even on the initial open", async () => {
      const old = join(root, "old");
      await rename(dist, old);
      await symlink(old, dist);
      await expect(openWorktreeBuild(root)).rejects.toThrow();
      await rm(dist);
      await rename(old, dist);
      await rename(parent, old);
      await symlink(old, parent);
      await expect(openWorktreeBuild(dist)).rejects.toThrow();
    });

    it("detects a build made during confirmation, then ignores incomplete rebuilds until root loss", async () => {
      build = await openWorktreeBuild(dist);
      await build.load();
      await nextBuild();
      const updates: WorktreeSnapshot[] = [];
      const lost = vi.fn();
      build.watch((snapshot) => updates.push(snapshot), lost);
      await vi.waitFor(() => expect(updates.map(script)).toEqual(["new"]), { timeout: 3000 });
      await publish();
      await rm(join(dist, "assets"), { recursive: true });
      expect(await build.isCurrent()).toBe(true);
      await rename(dist, join(root, "old"));
      await vi.waitFor(() => expect(lost).toHaveBeenCalledTimes(1), { timeout: 3000 });
      expect(updates.map(script)).toEqual(["new"]);
    });

    it("stops watching when retired, even with a check in flight", async () => {
      build = await openWorktreeBuild(dist);
      await build.load();
      await nextBuild();
      const updates = vi.fn();
      const lost = vi.fn();
      const stop = build.watch(updates, lost);
      stop();
      await build.close();
      expect(await build.isCurrent()).toBe(false);
      await expect(build.load()).rejects.toThrow();
      expect(updates).not.toHaveBeenCalled();
      expect(lost).not.toHaveBeenCalled();
    });
  },
);
