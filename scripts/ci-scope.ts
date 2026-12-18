import { execFileSync } from "node:child_process";
import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..");
const separateSuites = ["desktop", "scripts", "server", "web"];

interface CiTests {
  readonly jobs: ReadonlyArray<string>;
  readonly filters: string;
  readonly macos: { readonly desktop: boolean; readonly server: boolean };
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
    "download-manifest-ui",
  ],
  filters: separateSuites.map((name) => `--filter=!@octant/${name}`).join(" "),
  macos: { desktop: true, server: true },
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
      ].includes(path)
    )
      jobs.add("server");
    if (path === "docs/design/provider-confinement.md") jobs.add("server-process");
    if (/^(docs\/|[^/]+\.md$|\.coderabbit\.yaml$)/.test(path)) continue;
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
  if (jobs.has("web") || jobs.has("server")) jobs.add("node-compatibility");
  if (affected.has("server") || affected.has("desktop")) {
    // Server process tests import desktop browser code and use native launchers.
    jobs.add("server-process");
    jobs.add("sandbox-native");
    jobs.add("server-windows");
    jobs.add("desktop-linux");
  }
  if (affected.has("desktop")) jobs.add("electron-windows");
  if (affected.has("server") || affected.has("web")) jobs.add("download-manifest-ui");
  // The Nightly smoke and scripts suite span the renderer, desktop and server.
  // Native helpers under the desktop workspace also back server confinement.
  const macos = {
    desktop: affected.has("desktop"),
    server: affected.has("server") || files.some((path) => path.startsWith("apps/desktop/native/")),
  };
  if (separateSuites.some((name) => affected.has(name))) jobs.add("desktop");
  if (affected.has("domain") || affected.has("contracts")) jobs.add("packages-windows");
  if (affected.has("share")) jobs.add("share-image");
  const filters = [...affected]
    .filter((name) => !separateSuites.includes(name))
    .map((name) => `--filter=@octant/${name}`);
  if (filters.length > 0) jobs.add("packages");
  return { jobs: [...jobs], filters: filters.join(" "), macos };
}

function isUnitTest(path: string): boolean {
  // The visual runner is itself a .test.ts file. Native probes and shared
  // fixtures can also feed the package or the scenes directly.
  return (
    !path.startsWith("apps/web/src/visualCheck/") &&
    /^(apps\/(desktop|server|web)|packages\/[a-z0-9-]+)\/src\/.+\.test\.tsx?$/.test(path)
  );
}

export function selectCiScope(files: ReadonlyArray<string>) {
  const tests = selectCiTests(files);
  const inputs = files.filter((path) => !isUnitTest(path));
  return {
    ...tests,
    nodeSuites: ["web", "server"].filter((suite) => tests.jobs.includes(suite)),
    draw:
      files.length === 0 ||
      inputs.some(
        (path) =>
          path.startsWith("apps/web/") ||
          path.startsWith("packages/theme/") ||
          [
            "packages/contracts/src/theme.ts",
            "DESIGN.md",
            ".github/workflows/visual-check.yml",
            ".github/workflows/ci-scope.yml",
            "scripts/ci-scope.ts",
          ].includes(path),
      ),
    windows:
      files.length === 0 ||
      inputs.some((path) => !/^apps\/web\/visual-baselines\/[^/]+\.png$/.test(path)),
  };
}

function pullRequestScope() {
  if (process.env.GITHUB_EVENT_NAME !== "pull_request") return selectCiScope([]);
  try {
    // Compare the checked-out merge with its base. Both parents must match the
    // event. Disabling rename detection includes the old and new workspace.
    const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
    if (
      git("rev-parse", "HEAD^1", "HEAD^2").trim() !==
      `${process.env.BASE_SHA}\n${process.env.HEAD_SHA}`
    )
      return selectCiScope([]);
    const paths = git("diff", "--name-only", "--no-renames", "-z", "HEAD^1", "HEAD");
    return selectCiScope(paths.split("\0").filter(Boolean));
  } catch {
    console.warn("Could not determine affected workspaces. Running all tests.");
    return selectCiScope([]);
  }
}

if (import.meta.main) {
  const output = process.env.GITHUB_OUTPUT;
  if (!output) throw new Error("Missing GitHub step output path");
  const { jobs, filters, macos, nodeSuites, draw, windows } = pullRequestScope();
  // The queue already has the PR's pictures. Always honour an explicit redraw.
  const outputs = {
    jobs,
    filters,
    macos,
    node_suites: nodeSuites,
    draw:
      process.env.GITHUB_EVENT_NAME !== "merge_group" &&
      (draw || process.env.DESIGN_CHANGE === "true"),
    windows,
  };
  console.log(outputs);
  for (const [key, value] of Object.entries(outputs)) {
    appendFileSync(output, `${key}=${typeof value === "string" ? value : JSON.stringify(value)}\n`);
  }
}
