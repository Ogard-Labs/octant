import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createGitCheckout, linkInCheckout } from "./checkout/gitCheckoutFixture.test-support";
import { createFileMentionIo, pinFileMentionRoot } from "./fileMentionIo";

describe("pinFileMentionRoot", () => {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  it("captures the device and inode of the authorized directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "octant-file-mention-"));
    roots.push(root);
    const metadata = await lstat(root, { bigint: true });

    await expect(pinFileMentionRoot(root)).resolves.toEqual({
      kind: "ok",
      rootPath: root,
      rootIdentity: {
        device: metadata.dev.toString(10),
        inode: metadata.ino.toString(10),
      },
    });
  });

  it("refuses a Work root that is a symlink rather than the bound directory", async () => {
    const parent = await mkdtemp(join(tmpdir(), "octant-file-mention-"));
    roots.push(parent);
    const target = join(parent, "target");
    const link = join(parent, "work");
    await mkdir(target);
    await symlink(target, link);

    await expect(pinFileMentionRoot(link)).resolves.toEqual({ kind: "unavailable" });
  });
});

describe("createFileMentionIo", () => {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });

  it("does not list or read a Work root swapped for a different directory after identity was pinned", async () => {
    const parent = await mkdtemp(join(tmpdir(), "octant-file-mention-"));
    roots.push(parent);
    const root = join(parent, "work");
    await mkdir(root);
    await writeFile(join(root, "notes.md"), "authorized");
    const pinned = await pinFileMentionRoot(root);
    expect(pinned.kind).toBe("ok");
    if (pinned.kind !== "ok") return;

    await rename(root, join(parent, "authorized"));
    await mkdir(root);
    await writeFile(join(root, "notes.md"), "replacement");

    const io = createFileMentionIo();
    await expect(io.list(root, pinned.rootIdentity)).resolves.toEqual([]);
    await expect(io.locate(root, "notes.md", pinned.rootIdentity)).resolves.toEqual({
      kind: "missing",
    });
  });
});

it("locates a Unicode folder without reading contents and refuses deleted or escaping folder links", async () => {
  const parent = await mkdtemp(join(tmpdir(), "octant-dropped-folder-"));
  try {
    const root = join(parent, "root");
    const outside = join(parent, "outside");
    await mkdir(root);
    await mkdir(outside);
    await mkdir(join(root, "日本語 folder"));
    await symlink(outside, join(root, "escape"));
    const pinned = await pinFileMentionRoot(root);
    expect(pinned.kind).toBe("ok");
    if (pinned.kind !== "ok") return;
    const io = createFileMentionIo();
    expect(await io.locate(root, "日本語 folder", pinned.rootIdentity)).toMatchObject({
      kind: "directory",
    });
    expect(await io.locate(root, "escape", pinned.rootIdentity)).toEqual({ kind: "escapes-root" });
    await rm(join(root, "日本語 folder"), { recursive: true });
    expect(await io.locate(root, "日本語 folder", pinned.rootIdentity)).toEqual({
      kind: "missing",
    });
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

it("lists a Git checkout by what Git tracks or leaves unignored, so ignored build output never spends the listing", async () => {
  const files: Record<string, string> = {
    ".gitignore": "build/\n",
    "src/deep/a/b/wanted.ts": "x",
    "src/untracked.ts": "y",
  };
  for (let index = 0; index < 1_500; index += 1) files[`build/f${index}.js`] = "z";
  const made = await createGitCheckout(files, {
    tracked: [".gitignore", "src/deep/a/b/wanted.ts"],
  });
  try {
    const pinned = await pinFileMentionRoot(made.root);
    if (pinned.kind !== "ok") throw new Error("root should pin");

    const listed = await createFileMentionIo().list(made.root, pinned.rootIdentity);

    const paths = listed.map((entry) => `${entry.kind}:${String(entry.path)}`);
    expect(paths).toContain("file:src/deep/a/b/wanted.ts");
    expect(paths).toContain("file:src/untracked.ts");
    expect(paths).toContain("directory:src/deep/a");
    expect(paths.some((path) => path.includes("build"))).toBe(false);
  } finally {
    await made.remove();
  }
}, 30_000);

it("does not offer a link that leaves the checkout, a missing file or a folder as a file", async () => {
  const made = await createGitCheckout(
    { "kept.ts": "x", "gone.ts": "y", "vendor/lib/inner.ts": "z" },
    { tracked: ["kept.ts", "gone.ts"] },
  );
  try {
    await linkInCheckout(made.root, "hosts", "/etc/hosts");
    await rm(join(made.root, "gone.ts"));
    // A bare path naming a folder is how Git prints a submodule.
    execFileSync("git", ["-C", made.root, "add", "-f", "hosts"], { stdio: "ignore" });
    const pinned = await pinFileMentionRoot(made.root);
    if (pinned.kind !== "ok") throw new Error("root should pin");

    const listed = await createFileMentionIo().list(made.root, pinned.rootIdentity);

    const files = listed
      .filter((entry) => entry.kind === "file")
      .map((entry) => String(entry.path));
    expect(files.sort()).toEqual(["kept.ts", "vendor/lib/inner.ts"]);
  } finally {
    await made.remove();
  }
});
