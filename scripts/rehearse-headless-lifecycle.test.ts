import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

const target = `${process.platform}-${process.arch}`;

it.runIf(["darwin-arm64", "linux-arm64", "linux-x64"].includes(target))(
  "reports only simulated upgrade recovery verdicts and removes the private stores",
  () => {
    const work = mkdtempSync(join(tmpdir(), "octant-private-rehearsal-"));
    try {
      const out = join(work, "matrix.json");
      // Exercise the same directory alias as /var -> /private/var on macOS.
      const storage = join(work, "storage");
      mkdirSync(storage);
      symlinkSync(storage, join(work, "alias"), "dir");
      const temporary = join(work, "alias", "snapshots ?#%");
      mkdirSync(temporary);
      const { status, stdout, stderr } = spawnSync(
        "bun",
        [
          join(import.meta.dirname, "rehearse-headless-lifecycle.ts"),
          "--offline-recovery",
          "--out",
          out,
        ],
        {
          encoding: "utf8",
          env: {
            HOME: work,
            TMPDIR: temporary,
            PATH: process.env.PATH,
            OCTANT_DATA_DIR: join(work, "data"),
            NODE_ENV: "test",
          },
        },
      );
      expect(stderr).toBe("");
      expect(readFileSync(out, "utf8")).toBe(stdout);
      expect(readdirSync(temporary)).toEqual([]);
      const summary = JSON.parse(stdout);
      expect(summary).toEqual({
        schemaVersion: 1,
        recordedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
        platform: process.platform,
        arch: process.arch,
        target,
        nativePackageEvidence: "unavailable",
        installer: "offline upgrade coordinator with signed fixtures",
        passed: 3,
        failed: 0,
        skipped: 0,
        results: [
          // 1. No store migration, so the previous host must reopen without a restore.
          {
            name: "unhealthy-candidate",
            detail: "0.1.0 ready after 0.2.0 failed, identity and journal intact without restore",
          },
          // 2. The real pre-upgrade backup must be restored before the old host starts.
          {
            name: "unhealthy-after-migration",
            detail: "0.1.0 ready after 0.2.0 failed, identity and journal restored",
          },
          // 3. A corrupt backup must leave the migrated store intact and the host stopped.
          {
            name: "unusable-migration-backup",
            detail: "0.2.0 stopped for recovery, migrated identity and journal intact",
          },
        ].map((result) => ({ ...result, mode: "simulated", status: "passed" })),
      });
      expect(status).toBe(0);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  },
  15_000,
);
