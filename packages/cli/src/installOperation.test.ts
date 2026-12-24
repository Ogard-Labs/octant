import { execFileSync } from "node:child_process";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { withInstallOperation } from "@octant/host-runtime";

const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture() {
  const parent = mkdtempSync(join(tmpdir(), "octant-install-operation-"));
  roots.push(parent);
  const root = join(parent, "install");
  mkdirSync(root);
  return { root, parent };
}
function lockFile(parent: string) {
  const locks = readdirSync(parent).filter((name) => name.startsWith(".octant-install-"));
  expect(locks).toHaveLength(1);
  return join(parent, locks[0]!);
}

describe("install operation lock", () => {
  it("excludes a second process through a root alias and recovers on throw and process exit", async () => {
    const { root, parent } = fixture();
    const alias = join(parent, "other-name");
    symlinkSync(root, alias, "junction");
    const child = () =>
      execFileSync(
        "bun",
        [
          "--eval",
          `
      import {withInstallOperation} from "@octant/host-runtime";
      try {
        await withInstallOperation(${JSON.stringify(alias)}, async () => {
          console.log("held");
          process.exit(0);
        });
      } catch (error) { console.log(error.code); }
    `,
        ],
        { cwd: import.meta.dirname, encoding: "utf8", timeout: 5000 },
      ).trim();

    await expect(
      withInstallOperation(root, async () => {
        expect(statSync(lockFile(parent)).size).toBe(0);
        await expect(withInstallOperation(alias, async () => true)).rejects.toMatchObject({
          code: "operation-busy",
        });
        expect(child()).toBe("operation-busy");
        throw new Error("interrupted install");
      }),
    ).rejects.toThrow("interrupted install");
    expect(child()).toBe("held");
    await expect(withInstallOperation(alias, async () => true)).resolves.toBe(true);
    expect(statSync(lockFile(parent)).size).toBe(0);
  });

  it.each(["directory", "symlink", "hardlink", "data", "sidecar"])(
    "refuses a lock replaced with a %s",
    async (kind) => {
      const { root, parent } = fixture();
      await withInstallOperation(root, async () => undefined);
      const lock = lockFile(parent);
      const other = join(parent, "unrelated");
      writeFileSync(other, "", { mode: 0o600 });
      if (kind === "directory" || kind === "symlink" || kind === "hardlink") rmSync(lock);
      if (kind === "directory") mkdirSync(lock);
      if (kind === "symlink") symlinkSync(root, lock, "junction");
      if (kind === "hardlink") linkSync(other, lock);
      if (kind === "data") writeFileSync(lock, "keep");
      if (kind === "sidecar") writeFileSync(lock + "-journal", "keep");
      await expect(withInstallOperation(root, async () => true)).rejects.toMatchObject({
        code: "lock-unavailable",
      });
      expect(statSync(other).size).toBe(0);
    },
  );
});
