import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

// Five real Git checkouts and hashes can exceed five seconds under concurrent CI load.
it("reuses the current share image only while its build inputs match", () => {
  const root = mkdtempSync(join(tmpdir(), "octant-share-image-"));
  const cwd = join(root, "source");
  mkdirSync(cwd);
  const stage = (path: string, content: string) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), content);
    execFileSync("git", ["add", "--", path], { cwd });
  };
  const inputs = (folder: string) =>
    execFileSync(
      "bash",
      [join(import.meta.dirname, "share-image-context.sh"), join(root, folder)],
      { cwd, encoding: "utf8" },
    ).trim();
  try {
    execFileSync("git", ["init", "-q"], { cwd });
    stage("apps/share/src/main.ts", "server");
    stage("apps/web/package.json", "manifest");
    stage("packages/domain/src/layout.ts", "layout");
    const first = inputs("first");
    expect(first).toMatch(/^[a-f0-9]{64}$/);
    stage("apps/web/src/App.tsx", "unrelated");
    expect(inputs("second")).toBe(first);
    expect(existsSync(join(root, "second/apps/web/src/App.tsx"))).toBe(false);
    expect(existsSync(join(root, "second/apps/web/package.json"))).toBe(true);
    expect(existsSync(join(root, "second/apps/share/src/main.ts"))).toBe(true);
    stage("packages/domain/src/layout.ts", "changed");
    const changed = inputs("third");
    expect(changed).not.toBe(first);
    stage("packages/domain/src/layout.ts", "layout");
    expect(inputs("revert")).toBe(first);
    stage("bun.lock", "new resolution");
    expect(inputs("lock")).not.toBe(first);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}, 15_000);
