import { defineConfig } from "vitest/config";
import { ciTestSequence } from "../../scripts/ci-test-shards.ts";

const processFileGlobs = [
  "src/**/*Process*.test.ts",
  "src/**/*process*.test.ts",
  "src/**/*.smoke.test.ts",
];

/**
 * Evidence suites drive real provider binaries or credentials, or hold a
 * wall-clock budget, and skip themselves unless the matching `OCTANT_*`
 * environment variables are set. They are not part of `bun run test`; run
 * them on demand with `bun run test:evidence`.
 */
const evidenceFileGlobs = ["src/**/*Smoke.integration.test.ts", "src/**/*.benchmark.test.ts"];

export default defineConfig({
  test: {
    ...ciTestSequence,
    projects: [
      {
        test: {
          name: "unit",
          env: { OCTANT_BROWSER_DOWNLOAD: "0" },
          include: ["src/**/*.test.ts"],
          exclude: [...processFileGlobs, ...evidenceFileGlobs],
        },
      },
      {
        test: {
          name: "process",
          env: { OCTANT_BROWSER_DOWNLOAD: "0" },
          include: processFileGlobs,
          exclude: evidenceFileGlobs,
          fileParallelism: false,
          maxWorkers: 1,
        },
      },
      {
        test: {
          name: "evidence",
          include: evidenceFileGlobs,
          fileParallelism: false,
          maxWorkers: 1,
        },
      },
    ],
  },
});
