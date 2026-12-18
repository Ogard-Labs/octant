import { describe, expect, it } from "vitest";
import { selectCiScope, selectCiTests } from "./ci-scope";

describe("pull request checks", () => {
  it.each([
    [["apps/web/src/App.test.tsx"], ["web"]],
    [["apps/server/src/server.test.ts"], ["server"]],
    [["apps/mobile/src/App.tsx"], []],
    [
      ["apps/server/src/api.ts", "apps/web/src/App.tsx"],
      ["web", "server"],
    ],
    [[], ["web", "server"]],
  ])("runs each affected Node 26 suite independently for %j", (files, suites) => {
    const scope = selectCiScope(files);
    expect(scope.nodeSuites).toEqual(suites);
    expect(scope.jobs.includes("node-compatibility")).toBe(suites.length > 0);
  });

  it("still runs the affected unit suites when only their tests change", () => {
    const plan = selectCiScope([
      "apps/web/src/App.test.tsx",
      "apps/server/src/server.test.ts",
      "apps/desktop/src/main.test.ts",
      "packages/theme/src/color.test.ts",
    ]);
    expect(plan).toMatchObject({ draw: false, windows: false });
    expect(plan.jobs).toEqual(expect.arrayContaining(["web", "server", "desktop", "packages"]));
  });

  it("checks new pictures without repackaging Windows", () => {
    expect(selectCiScope(["apps/web/visual-baselines/start.png"])).toMatchObject({
      draw: true,
      windows: false,
    });
  });

  it.each([
    "apps/web/src/visualCheck/visualCheck.chromium.test.ts",
    "apps/web/src/visualCheck/fixtures.ts",
    "apps/web/src/App.test-support.ts",
    "apps/web/public/example.test.ts",
    "apps/web/src/App.tsx",
    "packages/theme/src/color.ts",
    "packages/contracts/src/theme.ts",
    "DESIGN.md",
    "scripts/ci-scope.ts",
    ".github/workflows/ci-scope.yml",
    ".github/workflows/visual-check.yml",
  ])("keeps screen and package checks when a test change also touches %s", (path) => {
    expect(selectCiScope(["apps/web/src/App.test.tsx", path])).toMatchObject({
      draw: true,
      windows: true,
    });
  });

  it("keeps Windows native probes and tooling, and defaults to both checks on an uncertain diff", () => {
    for (const path of ["apps/desktop/native/probe.test.cpp", "scripts/package.test.ts"]) {
      expect(selectCiScope([path])).toMatchObject({ windows: true, draw: false });
    }
    expect(selectCiScope([])).toMatchObject({ windows: true, draw: true });
  });
});

describe("test selection for a pull request", () => {
  it("runs the renderer on both Node versions without starting server or package shards", () => {
    const { jobs, macos } = selectCiTests(["apps/web/src/App.tsx", "docs/design/workspace.md"]);
    expect(macos).toEqual({ desktop: false, server: false });
    expect([...jobs].sort()).toEqual([
      "desktop",
      "download-manifest-ui",
      "node-compatibility",
      "web",
    ]);
  });

  it("runs the server, process and native checks without testing the renderer", () => {
    const { jobs, macos } = selectCiTests(["apps/server/src/chat/chatService.ts"]);
    expect(macos).toEqual({ desktop: false, server: true });
    expect(jobs).toEqual(
      expect.arrayContaining([
        "server",
        "server-process",
        "node-compatibility",
        "sandbox-native",
        "server-windows",
        "desktop",
        "desktop-linux",
        "download-manifest-ui",
      ]),
    );
    expect(jobs).not.toContain("web");
    expect(jobs).not.toContain("packages");
  });

  it("combines package changes and follows transitive consumers including development dependencies", () => {
    const { jobs, filters, macos } = selectCiTests([
      "packages/provider-sdk/src/index.ts",
      "apps/share/src/main.ts",
    ]);
    expect(macos).toEqual({ desktop: true, server: true });
    expect(jobs).toEqual(
      expect.arrayContaining(["server", "web", "packages", "share-image", "desktop"]),
    );
    expect(filters.split(" ").sort()).toEqual([
      "--filter=@octant/cli",
      "--filter=@octant/client-runtime",
      "--filter=@octant/mobile",
      "--filter=@octant/provider-sdk",
      "--filter=@octant/share",
    ]);
    expect(jobs).not.toContain("packages-windows");
  });

  it("runs desktop checks alone until a native helper or server change also needs the macOS probes", () => {
    const desktop = "apps/desktop/src/main.ts";
    const plan = selectCiTests([desktop]);
    expect(plan.jobs).toContain("desktop");
    expect(plan.macos).toEqual({ desktop: true, server: false });
    for (const files of [
      [desktop, "apps/server/src/main.ts"],
      ["apps/desktop/native/sandbox-scope/OctantSandboxScope.c"],
    ]) {
      expect(selectCiTests(files).macos).toEqual({ desktop: true, server: true });
    }
  });

  it("selects just the phone suite for an isolated mobile change", () => {
    expect(selectCiTests(["apps/mobile/src/App.tsx"])).toEqual({
      jobs: ["packages"],
      filters: "--filter=@octant/mobile",
      macos: { desktop: false, server: false },
    });
  });

  it.each([
    ["apps/web/public/icons.svg", "packages"],
    ["apps/web/src/styles/surface.css", "server-process"],
    ["apps/web/src/code/plannerProposalAttempt.ts", "server"],
    ["apps/server/src/remoteRoutePolicy.ts", "packages"],
    ["apps/desktop/src/browserSurfaceHost.ts", "server-process"],
    ["apps/desktop/native/sandbox-scope/OctantSandboxScope.c", "sandbox-native"],
    ["apps/desktop/native/windows-confine/CMakeLists.txt", "server-windows"],
    ["apps/mobile/modules/octant-push/ios/Notification.swift", "server"],
    ["apps/mobile/modules/octant-pinned-tls/android/Main.kt", "server-process"],
    ["docs/design/agent-tools.md", "server"],
    ["docs/design/provider-confinement.md", "server-process"],
    ["docs/design/settings.md", "web"],
    ["docs/architecture.md", "server"],
    ["AGENTS.md", "server"],
    ["DESIGN.md", "web"],
  ])("keeps the cross-workspace reader of %s", (file, job) => {
    expect(selectCiTests([file]).jobs).toContain(job);
  });

  it("keeps ordinary documentation on the static checks alone", () => {
    expect(selectCiTests(["README.md", "docs/roadmap.md"]).jobs).toEqual([]);
  });

  it("falls back to all suites for missing diffs, shared tooling, manifest changes and unknown paths", () => {
    const full = selectCiTests([]);
    expect(full.macos).toEqual({ desktop: true, server: true });
    expect(full.jobs).toEqual(
      expect.arrayContaining([
        "web",
        "server",
        "packages",
        "sandbox-native",
        "server-process",
        "node-compatibility",
        "desktop",
        "desktop-linux",
        "share-image",
        "packages-windows",
        "electron-windows",
        "server-windows",
        "download-manifest-ui",
      ]),
    );
    for (const file of [
      "bun.lock",
      "apps/web/package.json",
      "scripts/run-verification.ts",
      ".github/workflows/ci.yml",
      "apps/new-app/src/main.ts",
      "packages/removed/index.ts",
    ]) {
      expect(selectCiTests(["apps/web/src/App.tsx", file])).toEqual(full);
    }
  });
});
