import { dirname, isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Stays directly under src/: the bundle is flat in dist/, so only this depth reaches apps/ from both.
export function resolveWebAssetsPath(): string {
  const fromEnv = process.env.OCTANT_WEB_DIST_PATH;
  if (fromEnv !== undefined && isAbsolute(fromEnv)) return fromEnv;
  const serverRoot = dirname(fileURLToPath(import.meta.url));
  return resolve(serverRoot, "..", "..", "web", "dist");
}
