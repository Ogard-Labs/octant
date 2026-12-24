import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { selectNativeJobs } from "./ci-native-scope";

const root = join(import.meta.dirname, "..");
const separateSuites = ["desktop", "scripts", "server", "web"];

interface CiTests {
  readonly jobs: ReadonlyArray<string>;
  readonly filters: string;
  readonly macos: {
    readonly desktop: boolean;
    readonly server: boolean;
    /** The renderer's tab recording changed, which a real Chrome checks on macOS. */
    readonly recording: boolean;
  };
}

const allTests: CiTests = {
  jobs: [
    "packages",
    "web",
    "server",
    "server-process",
    "node-compatibility",
    "sandbox-native",
    "desktop",
    "desktop-linux",
    "electron-windows",
    "packages-windows",
    "server-windows",
    "share-image",
    "connect-image",
    "download-manifest-ui",
  ],
  filters: separateSuites.map((name) => `--filter=!@octant/${name}`).join(" "),
  macos: { desktop: true, server: true, recording: true },
};

function workspaces() {
  const directories = ["scripts"];
  for (const parent of ["apps", "packages"]) {
    for (const entry of readdirSync(join(root, parent), { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name !== "node_modules")
        directories.push(`${parent}/${entry.name}`);
    }
  }
  return directories.map((directory) => {
    const manifest = JSON.parse(readFileSync(join(root, directory, "package.json"), "utf8"));
    const name = directory.split("/").at(-1);
    if (!name || !/^[a-z0-9-]+$/.test(name) || manifest.name !== `@octant/${name}`)
      throw new Error("Unexpected workspace layout");
    const dependencies = Object.keys({
      ...manifest.dependencies,
      ...manifest.devDependencies,
      ...manifest.peerDependencies,
      ...manifest.optionalDependencies,
    })
      .filter((key) => key.startsWith("@octant/"))
      .map((key) => key.slice("@octant/".length));
    return { directory, name, dependencies };
  });
}

export function selectCiTests(files: ReadonlyArray<string>): CiTests {
  if (files.length === 0) return allTests;
  const graph = workspaces();
  const affected = new Set<string>();
  const jobs = new Set<string>();
  for (const path of files) {
    // Some tests read a specification or a sibling's source directly.
    if (["DESIGN.md", "docs/design/settings.md"].includes(path)) jobs.add("web");
    if (
      [
        "AGENTS.md",
        "docs/architecture.md",
        "docs/design/agent-tools.md",
        "docs/design/provider-capabilities.md",
      ].includes(path) ||
      path.startsWith("docs/design/fixtures/artifact-format/")
    )
      jobs.add("server");
    if (path === "docs/design/provider-confinement.md") jobs.add("server-process");
    if (/^(docs\/|[^/]+\.md$|\.coderabbit\.yaml$)/.test(path)) continue;
    // The rendered check is the only consumer of committed screenshots.
    if (/^apps\/web\/visual-baselines\/[^/]+\.png$/.test(path)) continue;
    // The static job always measures these budgets and checks module wiring.
    if (
      [
        "scripts/initial-renderer-budget.json",
        "scripts/agent-prompt-size-budget.json",
        "scripts/check-module-wiring.ts",
      ].includes(path)
    )
      continue;
    const workspace = graph.find(({ directory }) => path.startsWith(directory + "/"));
    if (!workspace || workspace.name === "scripts" || path.endsWith("/package.json"))
      return allTests;
    affected.add(workspace.name);
    if (path === "apps/web/public/icons.svg") affected.add("cli");
    if (path === "apps/server/src/remoteRoutePolicy.ts") affected.add("mobile");
    if (
      path.startsWith("apps/web/src/code/plannerProposal") ||
      path.startsWith("apps/mobile/modules/octant-push/")
    )
      jobs.add("server");
    if (
      path === "apps/web/src/styles/surface.css" ||
      path.startsWith("apps/mobile/modules/octant-pinned-tls/")
    )
      jobs.add("server-process");
  }

  // Set iteration visits newly added consumers as well, including indirect ones.
  for (const changed of affected) {
    for (const { name, dependencies } of graph) {
      if (dependencies.includes(changed)) affected.add(name);
    }
  }

  if (affected.has("web")) jobs.add("web");
  if (affected.has("server")) jobs.add("server");
  // The queue covers both Node releases on the final tree. Exercise the
  // second runtime early on changes to the toolchain or runtime boundaries.
  if ((jobs.has("web") || jobs.has("server")) && files.some(nodeCompatibilityInput))
    jobs.add("node-compatibility");
  if (affected.has("server") || affected.has("desktop")) {
    // Server process tests import desktop browser code and use native launchers.
    jobs.add("server-process");
    jobs.add("sandbox-native");
    jobs.add("server-windows");
    jobs.add("desktop-linux");
  }
  if (affected.has("desktop")) jobs.add("electron-windows");
  // The Chromium fixture renders the permission section with a fake client.
  if (
    files.some((path) =>
      /^(apps\/web\/(vite\.|src\/(browser\/|settings\/|styles[./]|ui\/))|packages\/(contracts|domain|theme)\/)/.test(
        path,
      ),
    )
  )
    jobs.add("download-manifest-ui");
  // The Nightly smoke and scripts suite span the renderer, desktop and server.
  // Native helpers under the desktop workspace also back server confinement.
  const macos = {
    desktop: affected.has("desktop"),
    server: affected.has("server") || files.some((path) => path.startsWith("apps/desktop/native/")),
    recording: files.some((path) =>
      /^apps\/web\/src\/canvas\/(tabRecording\.ts|TabRecordControls\.tsx|designRecording\.ts)$/.test(
        path,
      ),
    ),
  };
  if (separateSuites.some((name) => affected.has(name))) jobs.add("desktop");
  if (affected.has("domain") || affected.has("contracts")) jobs.add("packages-windows");
  if (affected.has("share")) jobs.add("share-image");
  if (affected.has("connect")) jobs.add("connect-image");
  const filters = [...affected]
    .filter((name) => !separateSuites.includes(name))
    .map((name) => `--filter=@octant/${name}`);
  if (filters.length > 0) jobs.add("packages");
  return { jobs: [...jobs], filters: filters.join(" "), macos };
}

function nodeCompatibilityInput(path: string): boolean {
  return (
    /\/(vite|vitest|tsdown|tsconfig)[.]/.test(path) ||
    /^apps\/server\/(native\/|src\/(process\/|persistence\/sqlite|bunServe|nodeServe|serveRuntime|main\.))/.test(
      path,
    ) ||
    /^packages\/(host-runtime|cli)\//.test(path)
  );
}

export const allShards: ReadonlyArray<number> = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function isUnitTest(path: string): boolean {
  // The visual runner is itself a .test.ts file. Native probes and shared
  // fixtures can also feed the package or the scenes directly.
  return (
    !path.startsWith("apps/web/src/visualCheck/") &&
    /^(apps\/(desktop|server|web)|packages\/[a-z0-9-]+)\/src\/.+\.test\.tsx?$/.test(path)
  );
}

export function selectVisualScope(files: ReadonlyArray<string>) {
  const both =
    files.length === 0 ||
    files.some((path) =>
      [
        ".github/workflows/visual-check.yml",
        ".github/workflows/ci-scope.yml",
        "scripts/ci-scope.ts",
        "scripts/ci-visual-scope.ts",
      ].includes(path),
    );
  const draw =
    both ||
    files.some(
      (path) =>
        !isUnitTest(path) &&
        (path.startsWith("apps/web/") ||
          path.startsWith("packages/theme/") ||
          path === "packages/contracts/src/theme.ts" ||
          path === "DESIGN.md"),
    );
  const paired =
    both ||
    files.some(
      (path) =>
        path.startsWith("apps/web/src/remote/") ||
        path.startsWith("apps/web/src/canvas/") ||
        /^apps\/server\/src\/canvas\/(htmlVisual|canvas(ConnectorApp|DesignPage|NetworkProxy|PreviewRenderer))/.test(
          path,
        ) ||
        path === "apps/server/src/browser/hostChromium.ts" ||
        path === "apps/server/src/browser/hostChromium.smoke.ts" ||
        path === "scripts/smoke-packaged-chromium.ts" ||
        path === "scripts/package-desktop.ts" ||
        path === "scripts/verify-headless-build.ts" ||
        path === "apps/server/package.json" ||
        path === "package.json" ||
        path === "bun.lock" ||
        path === "packages/client-runtime/src/connectorAppCalls.ts" ||
        path === "packages/contracts/src/connectorApps.ts" ||
        path === "packages/domain/src/canvasHtmlImport.ts" ||
        path === "packages/domain/src/canvasNetworkPolicy.ts" ||
        path === "packages/client-runtime/src/canvasClient.ts",
    );
  const baselineOnly =
    files.length > 0 &&
    files.every((path) => /^apps\/web\/visual-baselines\/[^/]+\.png$/.test(path));
  return { draw, paired, baselineOnly };
}

function windowsPackageInput(path: string): boolean {
  if (isUnitTest(path)) return false;
  return (
    [
      "bun.lock",
      "bunfig.toml",
      ".node-version",
      "LICENSE",
      "package.json",
      "tsconfig.base.json",
      "apps/web/index.html",
      "apps/web/canvas-preview.html",
      "apps/web/src/canvas/canvasPreviewPage.tsx",
      "apps/web/src/main.tsx",
      "apps/server/src/bootstrap.ts",
      "apps/server/src/bunServe.ts",
      "apps/server/src/desktopParentWatch.ts",
      "apps/server/src/nodeServe.ts",
      "apps/server/src/serverConfig.ts",
      "apps/server/src/serveRuntime.ts",
      "apps/server/src/startupArtifactInspection.ts",
      "apps/server/src/startupFailureReason.ts",
      "scripts/run-verification.ts",
      ".github/workflows/windows-desktop.yml",
      ".github/workflows/ci-scope.yml",
      "scripts/ci-scope.ts",
    ].includes(path) ||
    /^(apps\/(desktop|server|web)|packages\/[^/]+|scripts)\/package\.json$/.test(path) ||
    path.startsWith("patches/") ||
    path.startsWith("apps/desktop/") ||
    path.startsWith("packages/host-runtime/") ||
    /^apps\/server\/(native\/|src\/(main\.|host|windows|process\/)|tsdown\.)/.test(path) ||
    /^apps\/web\/(public\/|vite\.)/.test(path) ||
    /^scripts\/(package-desktop|desktop-|ensure-ci-electron)/.test(path) ||
    // A PR can also contain Windows docs, UI window state or rate windows.
    (/^(apps\/server|packages|scripts)\//.test(path) &&
      (/[./_-]windows/i.test(path) || /Windows[A-Z]|[Ww]in32/.test(path)))
  );
}

function packagedMacChecks(files: ReadonlyArray<string>) {
  if (
    files.length === 0 ||
    files.some((path) =>
      [
        ".github/workflows/packaged-macos.yml",
        "scripts/package-desktop.ts",
        "scripts/desktop-client-runtime.ts",
        "scripts/desktop-node-runtime.ts",
        "scripts/packaged-smoke-process.ts",
        "scripts/packaged-browser-owner-driver-cache.ts",
        "scripts/packaged-browser-owner-electron-cache.ts",
      ].includes(path),
    )
  )
    return ["browser", "canvas"];
  const checks = [];
  if (
    files.some(
      (path) =>
        path.startsWith("scripts/packaged-browser-owner-") ||
        path === "scripts/smoke-packaged-browser-owner-native.ts",
    )
  )
    checks.push("browser");
  if (
    files.some(
      (path) =>
        path === "scripts/smoke-packaged-canvas-native.ts" ||
        path === "scripts/seed-canvas-fixtures.ts" ||
        path === "scripts/native/canvas-smoke-control.swift",
    )
  )
    checks.push("canvas");
  return checks;
}

export function selectCiScope(files: ReadonlyArray<string>) {
  const tests = selectCiTests(files);
  return {
    ...tests,
    ...selectVisualScope(files),
    nodeSuites: tests.jobs.includes("node-compatibility")
      ? ["web", "server"].filter((suite) => tests.jobs.includes(suite))
      : [],
    windows: files.length === 0 || files.some(windowsPackageInput),
    native: selectNativeJobs(files),
    packaged: packagedMacChecks(files),
  };
}

// An empty diff means "check everything", including for a shallow or stale checkout.
export function ciChangedPaths(
  cwd: string,
  env: Readonly<Record<string, string | undefined>>,
): ReadonlyArray<string> {
  if (env.GITHUB_EVENT_NAME !== "pull_request" && env.GITHUB_EVENT_NAME !== "push") return [];
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
    const [checkout, ...parents] = git("rev-list", "--parents", "-1", "HEAD").trim().split(" ");
    if (!checkout || checkout !== env.GITHUB_SHA) return [];
    let base = env.BEFORE_SHA;
    if (env.GITHUB_EVENT_NAME === "pull_request") {
      // GitHub may merge against newer main than the base in the event.
      // Pin the event's exact merge and topic commit, then compare its two
      // trees (first parent to merge) so unrelated main changes stay out.
      if (parents.length !== 2 || parents[1] !== env.HEAD_SHA) return [];
      base = parents[0];
    }
    if (!base || !/^[a-f0-9]{40}$/.test(base)) return [];
    // Disabling rename detection includes both sides of a workspace move.
    const paths = git("diff", "--name-only", "--no-renames", "-z", base, checkout, "--");
    return paths.split("\0").filter(Boolean);
  } catch {
    console.warn("Could not determine affected workspaces. Running all tests.");
    return [];
  }
}

if (import.meta.main) {
  const output = process.env.GITHUB_OUTPUT;
  if (!output) throw new Error("Missing GitHub step output path");
  const plan = selectCiScope(ciChangedPaths(root, process.env));
  const redraw = process.env.DESIGN_CHANGE === "true";
  const outputs = {
    jobs: plan.jobs,
    filters: plan.filters,
    macos: plan.macos,
    node_suites: plan.nodeSuites,
    draw: process.env.GITHUB_EVENT_NAME !== "merge_group" && (plan.draw || redraw),
    baseline_only: plan.baselineOnly && !redraw,
    visual_shards: allShards,
    paired: process.env.GITHUB_EVENT_NAME === "pull_request" && plan.paired,
    windows: plan.windows,
    native: plan.native,
    packaged: plan.packaged,
  };
  console.log(outputs);
  for (const [key, value] of Object.entries(outputs)) {
    appendFileSync(output, `${key}=${typeof value === "string" ? value : JSON.stringify(value)}\n`);
  }
}
