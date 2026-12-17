import { describe, expect, it } from "vitest";
import { selectCiTests } from "./ci-scope";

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
