import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

it.runIf(process.platform === "linux")(
  "queues a root check once and preserves nested package arguments and failure status",
  () => {
    const home = mkdtempSync(join(tmpdir(), "verification home "));
    const root = fileURLToPath(new URL("../", import.meta.url));
    const run = (...args: string[]) => {
      const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
      delete env.DEVBOX_VERIFY_ACTIVE;
      return spawnSync("bun", ["run", ...args], {
        cwd: home,
        env,
        encoding: "utf8",
        timeout: 10000,
      });
    };
    try {
      for (const dir of [".local/bin", "node_modules/.bin", "scripts", "packages/theme"]) {
        mkdirSync(join(home, dir), { recursive: true });
      }
      for (const file of [
        "package.json",
        "packages/theme/package.json",
        "scripts/run-verification.ts",
      ]) {
        copyFileSync(join(root, file), join(home, file));
      }
      const executable = (file: string, body: string) =>
        writeFileSync(join(home, file), "#!/bin/sh\nset -eu\n" + body, { mode: 0o755 });
      executable(
        "node_modules/.bin/turbo",
        `
      echo "$@"
      exec bun run --cwd packages/theme typecheck 'folder name'
    `,
      );
      executable(
        "node_modules/.bin/tsc",
        `
      printf '<%s>\\n' "$@"
      exit 37
    `,
      );
      const output = "run typecheck --filter=@octant/theme\n<-p>\n<tsconfig.json>\n<folder name>\n";
      const ordinary = run("typecheck", "--filter=@octant/theme");
      expect(ordinary.status, ordinary.stderr).toBe(37);
      expect(ordinary.stdout).toBe(output);

      executable(
        ".local/bin/devbox-verify",
        `
      test -z "\${DEVBOX_VERIFY_ACTIVE:-}"
      echo queued
      export DEVBOX_VERIFY_ACTIVE=1
      exec "$@"
    `,
      );
      const queued = run("typecheck", "--filter=@octant/theme");
      expect(queued.status, queued.stderr).toBe(37);
      expect(queued.stdout).toBe("queued\n" + output);

      const direct = run("--cwd", "packages/theme", "typecheck", "folder name");
      expect(direct.status, direct.stderr).toBe(37);
      expect(direct.stdout).toBe("queued\n<-p>\n<tsconfig.json>\n<folder name>\n");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  },
  25000,
);
