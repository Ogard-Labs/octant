import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

/*
 * Where the workflow worker's bundle and its development runtime are found.
 * A packaged server runs on the runtime the worker needs; a development
 * server runs on Bun, which cannot strip TypeScript types, so the worker takes
 * the Electron binary the desktop app pins.
 */

/**
 * The built worker, a sibling of the server bundle in `dist`. A development
 * server reads the source tree, where the bundle sits in the package's `dist`
 * once the server was built.
 */
export function scriptedWorkflowWorkerEntryPoint(): string {
  return fileURLToPath(
    new URL(
      import.meta.url.endsWith(".ts")
        ? "../../dist/scriptedWorkflowWorker.mjs"
        : "./scriptedWorkflowWorker.mjs",
      import.meta.url,
    ),
  );
}

/** Whether the bundle exists; a development checkout that was never built has none. */
export function scriptedWorkflowWorkerBuilt(entryPoint: string): boolean {
  return existsSync(entryPoint);
}

/** The pinned Electron binary, present only after `electron/install.js` ran; otherwise undefined. */
export function developmentElectronBinary(): string | undefined {
  try {
    const packageRoot = dirname(createRequire(import.meta.url).resolve("electron/package.json"));
    const relativeBinary = readFileSync(join(packageRoot, "path.txt"), "utf8").trim();
    const binary = join(packageRoot, "dist", relativeBinary);
    return existsSync(binary) ? binary : undefined;
  } catch {
    return undefined;
  }
}
