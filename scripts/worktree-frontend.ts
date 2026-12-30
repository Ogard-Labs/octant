#!/usr/bin/env bun
import { createHash, randomUUID } from "node:crypto";
import { existsSync, readdirSync, watch } from "node:fs";
import { lstat, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  MAX_ASSET_BYTES,
  readWorktreeManifest,
  worktreeContentType,
  WORKTREE_MANIFEST,
  WORKTREE_PROTOCOL,
  type WorktreeManifest,
} from "../apps/desktop/src/worktreeSnapshotManifest";

/** Publish exactly once after both Vite builds have succeeded. The manifest
 * is the commit point for readers, even if the rest of dist is later emptied.
 */
export async function publishWorktreeManifest(
  dist: string,
  stillCurrent: () => boolean = () => true,
): Promise<void> {
  const generation = randomUUID();
  const assets: Array<WorktreeManifest["assets"][number]> = [];
  async function inventory(prefix: string): Promise<void> {
    for (const entry of await readdir(join(dist, prefix), { withFileTypes: true })) {
      const relativePath = prefix + entry.name;
      if (relativePath === WORKTREE_MANIFEST) continue;
      if (entry.isDirectory()) {
        await inventory(`${relativePath}/`);
        continue;
      }
      const path = join(dist, relativePath);
      const contentType = worktreeContentType(relativePath);
      if (!entry.isFile() || !contentType || (await lstat(path)).size > MAX_ASSET_BYTES) {
        throw new Error(`Unsupported worktree build asset: ${relativePath}`);
      }
      const bytes = await readFile(path);
      assets.push({
        relativePath,
        contentType,
        byteLength: bytes.length,
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
    }
  }
  await inventory("");
  const bytes = Buffer.from(JSON.stringify({ ...WORKTREE_PROTOCOL, generation, assets }));
  readWorktreeManifest(bytes);
  const temporary = join(dist, `.${generation}.tmp`);
  await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 });
  try {
    if (stillCurrent()) await rename(temporary, join(dist, WORKTREE_MANIFEST));
  } finally {
    await rm(temporary, { force: true });
  }
}

async function buildWorktree(watching: boolean): Promise<void> {
  const root = resolve(import.meta.dirname, "..");
  const web = join(root, "apps/web");
  const dist = join(web, "dist");
  let pending = false;
  let building = false;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let child: ReturnType<typeof Bun.spawn> | undefined;
  async function build() {
    if (building || stopped) return;
    building = true;
    pending = false;
    try {
      if (existsSync(dist) && !(await lstat(dist)).isDirectory()) {
        throw new Error("Expected apps/web/dist to be an ordinary directory.");
      }
      if (stopped) return;
      // A watch on just the first Vite invocation would never run the second
      // build. Keep the web app's normal order, including Canvas and public/.
      child = Bun.spawn(["bun", "run", "--cwd", "apps/web", "build"], {
        cwd: root,
        stdio: ["inherit", "inherit", "inherit"],
      });
      if ((await child.exited) !== 0) throw new Error("The web build failed.");
      if (pending || stopped) return;
      await publishWorktreeManifest(dist, () => !stopped && !pending);
      if (!pending && !stopped) console.log(`Nightly worktree build ready in ${dist}`);
    } catch (error) {
      if (!watching) throw error;
      if (!stopped) console.error("Waiting for the next edit.", error);
    } finally {
      building = false;
      child = undefined;
      if (pending) changed();
    }
  }
  function changed() {
    if (stopped) return;
    pending = true;
    clearTimeout(timer);
    timer = setTimeout(() => void build(), 150);
  }
  if (watching) {
    const packages = join(root, "packages");
    const inputs = [
      join(web, "src"),
      join(web, "public"),
      ...readdirSync(packages)
        .map((name) => join(packages, name, "src"))
        .filter(existsSync),
    ];
    const watchers = inputs.map((path) => watch(path, { recursive: true }, changed));
    watchers.push(
      watch(web, (_event, name) => {
        if (
          name &&
          /^(?:index\.html|canvas-preview\.html|vite\..*\.ts|package\.json|tsconfig\.json)$/.test(
            name,
          )
        )
          changed();
      }),
    );
    function stop() {
      stopped = true;
      clearTimeout(timer);
      for (const watcher of watchers) watcher.close();
      child?.kill();
    }
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  }
  await build();
}

if (import.meta.main) await buildWorktree(process.argv.includes("--watch"));
