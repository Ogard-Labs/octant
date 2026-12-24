import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { EXTERNAL_RUNTIME_PACKAGES, stageExternalRuntimePackages } from "./package-desktop";
import { findNodeModulesAncestor } from "./verify-headless-build";

// Run with bun scripts/smoke-packaged-chromium.ts. Exercise the packaged
// server's browser dependency outside the checkout, without a desktop window.
// A fresh preview downloads the pinned shell once. The restarted worker and
// the connector fixture must both be able to use it with downloads disabled.
const repository = resolve(import.meta.dirname, "..");

export async function stageChromiumSmoke(root: string): Promise<string> {
  assert.equal(findNodeModulesAncestor(root), undefined, "Stage outside a checkout");
  await stageExternalRuntimePackages(
    repository,
    root,
    EXTERNAL_RUNTIME_PACKAGES.filter((name) => name === "playwright-core"),
  );
  const dist = join(root, "apps/server/dist");
  const build = await Bun.build({
    entrypoints: [
      join(repository, "apps/server/src/browser/hostChromium.smoke.ts"),
      join(repository, "apps/server/src/canvas/canvasConnectorAppBrowser.smoke.ts"),
    ],
    outdir: dist,
    naming: "[name].mjs",
    target: "node",
    format: "esm",
    external: ["playwright-core"],
  });
  if (!build.success) throw new AggregateError(build.logs, "Could not build the Chromium fixtures");
  return dist;
}

async function smoke() {
  const root = await mkdtemp(join(tmpdir(), "octant-packaged-chromium-"));
  try {
    const dist = await stageChromiumSmoke(root);
    const cache = join(root, "browsers");
    await mkdir(cache);
    const env = {
      HOME: root,
      PATH: process.env.PATH,
      PLAYWRIGHT_BROWSERS_PATH: cache,
      PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD: process.env.PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD,
      OCTANT_BROWSER_DOWNLOAD: process.env.OCTANT_BROWSER_DOWNLOAD,
      OCTANT_DATA_DIR: join(root, "data"),
      HTTPS_PROXY: process.env.HTTPS_PROXY,
      NO_PROXY: process.env.NO_PROXY,
      NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS,
    };
    const worker = join(dist, "hostChromium.smoke.mjs");
    const options = { cwd: root, stdio: "inherit", timeout: 360_000 } as const;
    execFileSync("node", [worker, "fresh"], { ...options, env });
    const offline = { ...options, env: { ...env, OCTANT_BROWSER_DOWNLOAD: "0" } };
    execFileSync("node", [worker, "restart"], offline);
    execFileSync("node", [join(dist, "canvasConnectorAppBrowser.smoke.mjs")], offline);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

if (import.meta.main) await smoke();
