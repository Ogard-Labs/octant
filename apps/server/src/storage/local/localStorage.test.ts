import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyProtectedFilesChoice, currentProtectedFilesChoice } from "../../process/secretGuard";
import { describe, expect, it, onTestFinished } from "vitest";
import {
  listLocal,
  pinLocalChild,
  pinLocalRoot,
  readLocal,
  statLocal,
  writeLocal,
} from "./localStorage";

const yes = () => true;
const bytes = (s: string) => Buffer.from(s);
async function fixture() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "octant-local-")));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return { dir, root: await pinLocalRoot(dir) };
}

describe.skipIf(process.platform !== "darwin" && process.platform !== "linux")(
  "local storage",
  () => {
    it("preserves a shared report's group write bit even when creation masks it", async () => {
      const { root, dir } = await fixture();
      const file = join(dir, "shared.md");
      writeFileSync(file, "first");
      chmodSync(file, 0o664);
      const before = await readLocal(root, "shared.md", yes);
      await writeLocal(root, "shared.md", bytes("second"), before, yes);
      expect(statSync(file).mode & 0o777).toBe(0o664);
      expect(readFileSync(file, "utf8")).toBe("second");
    });
    it("browses only the chosen folder and writes and verifies two revisions on the same path", async () => {
      const { root, dir } = await fixture();
      const path = "Sync/Reports/report.md";
      const first = await writeLocal(root, path, bytes("draft"), undefined, yes);
      const folder = await pinLocalChild(root, "Sync/Reports", yes);
      expect(await listLocal(folder, "", "REP", 0, yes)).toEqual({
        items: [
          { name: "report.md", path: "report.md", kind: "file", size: 5, identity: first.identity },
        ],
        more: false,
      });
      expect(await listLocal(root, "", "report", 0, yes)).toEqual({ items: [], more: false });
      const revised = await writeLocal(root, path, bytes("edit one"), first, yes);
      const latest = await writeLocal(root, path, bytes("edit two"), revised, yes);
      expect(await statLocal(folder, "report.md", yes)).toEqual(latest);
      expect(readFileSync(join(dir, path), "utf8")).toBe("edit two");
      expect(readdirSync(folder.path)).toEqual(["report.md"]);
      expect(statSync(join(dir, path)).mode & 0o777).toBe(0o600);
      await expect(readLocal(root, path, yes, first)).rejects.toMatchObject({ code: "conflict" });
      await expect(writeLocal(root, path, bytes("dup"), undefined, yes)).rejects.toMatchObject({
        code: "conflict",
      });
      await expect(writeLocal(root, path, bytes("old"), first, yes)).rejects.toMatchObject({
        code: "conflict",
      });
      expect(readFileSync(join(dir, path), "utf8")).toBe("edit two");
    });

    it("rejects swapped roots, substituted directories, symlinks, extra links and placeholders", async () => {
      const { root, dir } = await fixture();
      const out = await fixture();
      mkdirSync(join(dir, "Inbox"));
      const path = join(dir, "Inbox/a.txt");
      writeFileSync(path, "a");
      const rev = await readLocal(root, "Inbox/a.txt", yes);
      renameSync(join(dir, "Inbox"), join(dir, "Old"));
      mkdirSync(join(dir, "Inbox"));
      renameSync(join(dir, "Old/a.txt"), path);
      await expect(writeLocal(root, "Inbox/a.txt", bytes("b"), rev, yes)).rejects.toMatchObject({
        code: "conflict",
      });
      linkSync(path, join(dir, "other.txt"));
      symlinkSync(out.dir, join(dir, "elsewhere"));
      writeFileSync(join(dir, ".pending.icloud"), "stub");
      await expect(writeLocal(root, "pending", bytes("b"), undefined, yes)).rejects.toMatchObject({
        code: "conflict",
      });
      await expect(readLocal(root, "other.txt", yes)).rejects.toThrow();
      await expect(
        writeLocal(root, "elsewhere/new.txt", bytes("b"), undefined, yes),
      ).rejects.toThrow();
      expect(readdirSync(out.dir)).toEqual([]);
      renameSync(dir, join(out.dir, "old"));
      mkdirSync(dir);
      await expect(listLocal(root, "", "", 0, yes)).rejects.toMatchObject({ code: "conflict" });
      await expect(writeLocal(root, "new.txt", bytes("b"), undefined, yes)).rejects.toMatchObject({
        code: "conflict",
      });
      expect(readdirSync(dir)).toEqual([]);
    });

    it("blocks stale authority before creating directories and again after staging", async () => {
      const { root, dir } = await fixture();
      const old = await writeLocal(root, "a.txt", bytes("a"), undefined, yes);
      await expect(
        writeLocal(root, "new/report.md", bytes("b"), undefined, () => false),
      ).rejects.toMatchObject({ code: "denied" });
      let active = true;
      const allowed = () => {
        if (readdirSync(dir).some((name) => name.startsWith(".octant-"))) active = false;
        return active;
      };
      await expect(writeLocal(root, "a.txt", bytes("b"), old, allowed)).rejects.toMatchObject({
        code: "denied",
      });
      expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("a");
      expect(readdirSync(dir)).toEqual(["a.txt"]);
    });

    it("returns unconfirmed after late cancellation without stranding the exclusive staging link", async () => {
      const { root, dir } = await fixture();
      const active = () => !existsSync(join(dir, "file.txt"));
      await expect(
        writeLocal(root, "file.txt", bytes("written"), undefined, active),
      ).rejects.toMatchObject({ code: "unconfirmed" });
      expect(readdirSync(dir)).toEqual(["file.txt"]);
      expect(Buffer.from((await readLocal(root, "file.txt", yes)).bytes).toString()).toBe(
        "written",
      );
    });

    it("never overwrites an outside edit or lets a second alias publish the same baseline", async () => {
      const { root, dir } = await fixture();
      const path = "report.md";
      const first = await writeLocal(root, path, bytes("a"), undefined, yes);
      const updates = await Promise.allSettled(
        ["b", "c"].map((value) => writeLocal(root, path, bytes(value), first, yes)),
      );
      expect(updates.filter((x) => x.status === "fulfilled")).toHaveLength(1);
      const before = await statLocal(root, path, yes);
      writeFileSync(join(dir, path), "outside");
      await expect(writeLocal(root, path, bytes("d"), before, yes)).rejects.toMatchObject({
        code: "conflict",
      });
      expect(readFileSync(join(dir, path), "utf8")).toBe("outside");
    });

    it("streams originals, rejects changed media and verifies the published digest", async () => {
      const { root, dir } = await fixture();
      const stream = (data: string) => ({
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes(data));
            controller.close();
          },
        }),
        size: 4,
        sha256: createHash("sha256").update("clip").digest("hex"),
      });
      const current = await writeLocal(root, "clip.mp4", stream("clip"), undefined, yes);
      await expect(writeLocal(root, "clip.mp4", stream("oops"), current, yes)).rejects.toThrow();
      expect(await statLocal(root, "clip.mp4", yes)).toEqual(current);
      expect(readFileSync(join(dir, "clip.mp4"), "utf8")).toBe("clip");
      expect(readdirSync(dir)).toEqual(["clip.mp4"]);
    });

    it("hides protected children and applies the current list before reading or publishing", async () => {
      const { root, dir } = await fixture();
      const previous = currentProtectedFilesChoice();
      onTestFinished(() => applyProtectedFilesChoice(previous));
      const rev = await writeLocal(root, "private.md", bytes("a"), undefined, yes);
      mkdirSync(join(dir, "protected"));
      writeFileSync(join(dir, "visible"), "b");
      applyProtectedFilesChoice({
        added: [join(dir, "protected"), join(dir, "private.md")],
        removed: [],
      });
      expect((await listLocal(root, "", "", 0, yes)).items.map((item) => item.name)).toEqual([
        "visible",
      ]);
      await expect(readLocal(root, "private.md", yes)).rejects.toMatchObject({ code: "denied" });
      await expect(pinLocalChild(root, "protected", yes)).rejects.toMatchObject({ code: "denied" });
      await expect(writeLocal(root, "private.md", bytes("no"), rev, yes)).rejects.toMatchObject({
        code: "denied",
      });
      await expect(
        writeLocal(root, "protected/new.txt", bytes("no"), undefined, yes),
      ).rejects.toMatchObject({ code: "denied" });
      expect(readdirSync(join(dir, "protected"))).toEqual([]);
      expect(readFileSync(join(dir, "private.md"), "utf8")).toBe("a");
    });

    it("refuses traversal, unsafe names, and invalid page requests", async () => {
      const { root, dir } = await fixture();
      for (const path of [
        "../out",
        "/abs",
        "folder//a",
        "NUL.md",
        "a\\b",
        "a.md:side",
        "./a",
        "a/../b",
        ".hidden",
        ".DS_Store",
        "a.",
      ]) {
        await expect(writeLocal(root, path, bytes("a"), undefined, yes)).rejects.toMatchObject({
          code: "denied",
        });
      }
      for (const page of [-1, 0.5, 16])
        await expect(listLocal(root, "", "", page, yes)).rejects.toMatchObject({ code: "denied" });
      expect(readdirSync(dir)).toEqual([]);
    });
  },
);
