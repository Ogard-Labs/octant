import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ciChangedPaths, selectCiScope, selectCiTests } from "./ci-scope";

describe("CI changes", () => {
  it("uses the merge commit’s first parent after main advances, and refuses a different head or checkout", () => {
    const cwd = mkdtempSync(join(tmpdir(), "octant-ci-"));
    const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
    const commit = (path: string) => {
      writeFileSync(join(cwd, path), path);
      git("add", path);
      git("commit", "-qm", path);
      return git("rev-parse", "HEAD");
    };
    try {
      git("init", "-q", "-b", "main");
      git("config", "user.email", "fixture@example.test");
      git("config", "user.name", "CI fixture");
      git("config", "commit.gpgsign", "false");
      const base = commit("README.md");
      git("switch", "-qc", "topic");
      const head = commit("DESIGN.md");
      git("switch", "-q", "main");
      const advanced = commit("unrelated.ts");
      git("merge", "--no-ff", "-qm", "check", "topic");
      const sha = git("rev-parse", "HEAD");
      const event = {
        GITHUB_EVENT_NAME: "pull_request",
        GITHUB_SHA: sha,
        HEAD_SHA: head,
        BASE_SHA: base,
      };
      // The shared scope runs before checkout of any renderer source or
      // installation of workspace dependencies, even on a visual change.
      for (const dir of ["apps", "packages", "scripts"]) mkdirSync(join(cwd, dir));
      for (const file of ["ci-scope.ts", "ci-native-scope.ts", "package.json"]) {
        copyFileSync(join(import.meta.dirname, file), join(cwd, "scripts", file));
      }
      const output = join(cwd, "output");
      execFileSync("bun", ["scripts/ci-scope.ts"], {
        cwd,
        env: { ...process.env, ...event, GITHUB_OUTPUT: output },
      });
      const plan = readFileSync(output, "utf8").split("\n");
      expect(plan).toContain('jobs=["web"]');
      expect(plan).toContain("draw=true");
      expect(ciChangedPaths(cwd, { ...event, HEAD_SHA: advanced })).toEqual([]);
      expect(ciChangedPaths(cwd, { ...event, GITHUB_SHA: head })).toEqual([]);
      expect(ciChangedPaths(cwd, { ...event, GITHUB_EVENT_NAME: "merge_group" })).toEqual([]);
      expect(
        ciChangedPaths(cwd, { ...event, GITHUB_EVENT_NAME: "push", BEFORE_SHA: base }),
      ).toEqual(["DESIGN.md", "unrelated.ts"]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("pull request checks", () => {
  it("leaves the second Node to the merge queue, except where the changes cannot be read", () => {
    for (const path of [
      "apps/server/src/nodeServe.ts",
      "apps/server/src/persistence/sqlitePort.ts",
      "apps/web/vite.config.ts",
      "scripts/run-verification.ts",
      "bun.lock",
    ]) {
      expect(selectCiScope([path]).jobs, path).not.toContain("node-compatibility");
    }
    expect(selectCiScope([]).jobs).toContain("node-compatibility");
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

  it("keeps packaging on native and installer changes, excluding renderer-only and unrelated work", () => {
    for (const path of [
      "apps/web/src/App.tsx",
      "packages/theme/src/color.ts",
      "apps/server/src/folderless/folderlessThreadService.ts",
      "apps/server/src/serverConfig.test.ts",
      "apps/server/src/push/remotePushRateWindows.ts",
      "apps/web/src/debug/codeDebugWindowState.ts",
      "apps/web/src/context/composerLimitWindows.ts",
      "docs/design/windows-platform.md",
      ".github/workflows/windows-native.yml",
      "apps/mobile/package.json",
      "apps/share/package.json",
      "scripts/initial-renderer-budget.json",
      "scripts/package-linux-deb.ts",
    ]) {
      expect(
        selectCiScope([path, "apps/server/src/folderless/folderlessThreadService.ts"]).windows,
        path,
      ).toBe(false);
    }
    for (const path of [
      "apps/desktop/src/main.ts",
      "scripts/package-desktop.ts",
      "scripts/windows-installer/install-nsis.ps1",
      "apps/server/native/foo.cc",
      "apps/server/src/providers/codexWindowsStrictSandbox.ts",
      "packages/domain/src/windowsConfinementPolicy.ts",
      "packages/contracts/package.json",
      "packages/host-runtime/src/windowsCredentialStore.ts",
      "LICENSE",
      "bun.lock",
      "apps/web/package.json",
      "apps/server/src/main.ts",
      "apps/server/src/bootstrap.ts",
      "apps/server/src/serverConfig.ts",
      "apps/server/src/desktopParentWatch.ts",
      "apps/server/src/startupArtifactInspection.ts",
      "apps/server/src/startupFailureReason.ts",
      "apps/server/src/serveRuntime.ts",
      "apps/server/src/nodeServe.ts",
      "apps/server/src/bunServe.ts",
      "apps/web/index.html",
      "apps/web/canvas-preview.html",
      "apps/web/src/canvas/canvasPreviewPage.tsx",
      "scripts/run-verification.ts",
      "apps/web/src/main.tsx",
    ]) {
      expect(selectCiScope(["apps/web/src/App.tsx", path]).windows, path).toBe(true);
    }
  });

  it("separates the two native macOS proofs unless the package inputs are shared", () => {
    for (const path of [
      "scripts/native/canvas-smoke-control.swift",
      "scripts/seed-canvas-fixtures.ts",
      // The screens the Canvas check walks through.
      "apps/web/src/canvas/CanvasWorkspaceTab.tsx",
      "apps/web/src/settings/GitHubConnectionSettings.tsx",
      "apps/web/src/shell/SettingsView.tsx",
      "apps/web/src/shell/ShellSettingsSurface.tsx",
      "apps/web/src/shell/ComputersSettingsPage.tsx",
    ]) {
      expect(selectCiScope([path]).packaged, path).toEqual(["canvas"]);
    }
    expect(selectCiScope(["scripts/smoke-packaged-browser-owner-native.ts"]).packaged).toEqual([
      "browser",
    ]);
    for (const paths of [
      [],
      ["scripts/desktop-node-runtime.ts"],
      ["scripts/desktop-client-runtime.ts"],
      ["scripts/packaged-smoke-process.ts"],
      ["scripts/package-desktop.ts"],
    ]) {
      expect(selectCiScope(paths).packaged, paths[0]).toEqual(["browser", "canvas"]);
    }
    for (const path of [
      "docs/architecture.md",
      "apps/web/src/App.tsx",
      "apps/web/src/canvas/CanvasWorkspaceTab.test.tsx",
      "apps/web/src/shell/SettingsView.test.tsx",
    ]) {
      expect(selectCiScope([path]).packaged, path).toEqual([]);
    }
  });

  it("keeps Windows native probes and tooling, and defaults to both checks on an uncertain diff", () => {
    for (const path of ["apps/desktop/native/probe.test.cpp", "scripts/package-desktop.test.ts"]) {
      expect(selectCiScope([path])).toMatchObject({ windows: true, draw: false });
    }
    expect(selectCiScope([])).toMatchObject({ windows: true, draw: true });
  });
});

describe("test selection for a pull request", () => {
  it("runs the renderer once without starting server or package shards for a size budget change", () => {
    const { jobs, macos } = selectCiTests([
      "apps/web/src/App.tsx",
      "docs/design/workspace.md",
      "scripts/initial-renderer-budget.json",
    ]);
    expect(macos).toEqual({ desktop: false, server: false, recording: false });
    expect([...jobs].sort()).toEqual(["desktop", "web"]);
    expect(selectCiTests(["scripts/initial-renderer-budget.json"]).jobs).toEqual([]);
    expect(
      selectCiTests(["apps/web/src/browser/BrowserDownloadPermissionsSection.tsx"]).jobs,
    ).toContain("download-manifest-ui");
  });

  it("runs the server, process and native checks without testing the renderer", () => {
    const { jobs, macos } = selectCiTests([
      "apps/server/src/folderless/folderlessThreadService.ts",
    ]);
    expect(macos).toEqual({ desktop: false, server: true, recording: false });
    expect(jobs).toEqual(
      expect.arrayContaining([
        "server",
        "server-process",
        "sandbox-native",
        "server-windows",
        "desktop",
        "desktop-linux",
      ]),
    );
    expect(jobs).not.toContain("node-compatibility");
    expect(jobs).not.toContain("download-manifest-ui");
    expect(jobs).not.toContain("web");
    expect(jobs).not.toContain("packages");
  });

  it("combines package changes and follows transitive consumers including development dependencies", () => {
    const { jobs, filters, macos } = selectCiTests([
      "packages/provider-sdk/src/index.ts",
      "apps/share/src/main.ts",
    ]);
    expect(macos).toEqual({ desktop: true, server: true, recording: false });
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
    expect(plan.macos).toEqual({ desktop: true, server: false, recording: false });
    for (const files of [
      [desktop, "apps/server/src/main.ts"],
      ["apps/desktop/native/sandbox-scope/OctantSandboxScope.c"],
    ]) {
      expect(selectCiTests(files).macos).toEqual({ desktop: true, server: true, recording: false });
    }
  });

  it.each([
    "apps/web/src/canvas/tabRecording.ts",
    "apps/web/src/canvas/TabRecordControls.tsx",
    "apps/web/src/canvas/designRecording.ts",
  ])("records a player in a real Chrome on macOS when %s changes", (file) => {
    const plan = selectCiTests([file]);
    expect(plan.jobs).toContain("desktop");
    expect(plan.macos).toEqual({ desktop: false, server: false, recording: true });
  });

  it("leaves the recording check off for the recording's own unit tests", () => {
    expect(selectCiTests(["apps/web/src/canvas/tabRecording.test.ts"]).macos.recording).toBe(false);
  });

  it("selects just the phone suite for an isolated mobile change", () => {
    expect(selectCiTests(["apps/mobile/src/App.tsx"])).toEqual({
      jobs: ["packages"],
      filters: "--filter=@octant/mobile",
      macos: { desktop: false, server: false, recording: false },
    });
  });

  it.each([
    ["apps/web/public/icons.svg", "packages"],
    ["apps/web/src/styles/surface.css", "server-process"],
    ["apps/web/src/checkout/plannerProposalAttempt.ts", "server"],
    ["apps/server/src/remoteRoutePolicy.ts", "packages"],
    ["apps/desktop/src/browserSurfaceHost.ts", "server-process"],
    ["apps/desktop/native/sandbox-scope/OctantSandboxScope.c", "sandbox-native"],
    ["apps/desktop/native/windows-confine/CMakeLists.txt", "server-windows"],
    ["apps/mobile/modules/octant-push/ios/Notification.swift", "server"],
    ["apps/mobile/modules/octant-pinned-tls/android/Main.kt", "server-process"],
    ["docs/design/agent-tools.md", "server"],
    ["docs/design/fixtures/artifact-format/members.json", "server"],
    ["docs/design/fixtures/artifact-format/vectors.json", "server"],
    ["docs/design/provider-confinement.md", "server-process"],
    ["docs/design/settings.md", "web"],
    ["docs/architecture.md", "server"],
    ["AGENTS.md", "server"],
    ["DESIGN.md", "web"],
  ])("keeps the cross-workspace reader of %s", (file, job) => {
    expect(selectCiTests([file]).jobs).toContain(job);
  });

  it("keeps ordinary documentation on the static checks alone", () => {
    expect(
      selectCiTests(["README.md", "docs/roadmap.md", "docs/design/fixtures/artifact-format.ts"])
        .jobs,
    ).toEqual([]);
  });

  it("falls back to all suites for missing diffs, shared tooling, manifest changes and unknown paths", () => {
    const full = selectCiTests([]);
    expect(full.macos).toEqual({ desktop: true, server: true, recording: true });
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
        "connect-image",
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
      expect(selectCiTests(["apps/web/src/App.tsx", file])).toEqual({
        ...full,
        jobs: full.jobs.filter((job) => job !== "node-compatibility"),
      });
    }
  });
});

describe("suites split across machines", () => {
  const workflow = readFileSync(
    join(import.meta.dirname, "..", ".github", "workflows", "ci.yml"),
    "utf8",
  );
  const job = (name: string) => {
    const body = workflow.split(`\n  ${name}:\n`)[1]?.split(/\n {2}[a-z][a-z-]*:\n/)[0];
    if (!body) throw new Error(`No ${name} job in ci.yml`);
    return body;
  };
  const shards = (name: string) =>
    job(name)
      .match(/^ +shard: \[(.+)\]$/m)?.[1]
      ?.split(",")
      .map(Number) ?? [];

  it.each(["web", "server", "server-process", "node-compatibility"])(
    "gives every share of %s to one machine",
    (name) => {
      const count = shards(name).length;
      expect(count).toBeGreaterThan(1);
      expect(job(name)).toContain('OCTANT_CI_BALANCE: "1"');
      expect(shards(name)).toEqual(Array.from({ length: count }, (_, index) => index + 1));
      expect(job(name)).toContain(`\${{ matrix.shard }}/${count})\n`);
      const divisors = job(name).match(/--shard=\$\{\{ matrix\.shard \}\}\/\d+/g) ?? [];
      const expected = [];
      if (name === "web" || name === "node-compatibility") expected.push(count - 1);
      if (name !== "web") expected.push(count);
      expect(divisors).toEqual(expected.map((n) => `--shard=\${{ matrix.shard }}/${n}`));
    },
  );

  it.each(["web", "node-compatibility"])("runs web-app exactly once in %s", (name) => {
    const count = shards(name).length;
    const suite = name === "web" ? "" : "matrix.suite == 'web' && ";
    expect(job(name).match(/bun run --cwd apps\/web test /g)).toHaveLength(2);
    const steps = [...job(name).matchAll(/if: (.+)\n +run: bun run --cwd apps\/web test -- (.+)/g)];
    expect(steps.map(([, condition, args]) => [condition, args])).toEqual([
      [`${suite}matrix.shard == ${count}`, "--project web-app"],
      [
        `${suite}matrix.shard != ${count}`,
        `--project '!web-app' --shard=\${{ matrix.shard }}/${count - 1}`,
      ],
    ]);
  });

  it("deals the packages out to as many machines as it starts", () => {
    const body = job("packages");
    const count = shards("packages").length;
    expect(shards("packages")).toEqual(Array.from({ length: count }, (_, index) => index + 1));
    expect(body).toContain(`for ((i = SHARD - 1; i < \${#all[@]}; i += ${count})); do`);
    expect(body).toContain(`const total = ${count};`);
    // The phone's suite is halved over the first two; the rest go to the third.
    expect(count).toBe(3);
    expect(body).toContain('if [[ "$SHARD" == "1" || "$SHARD" == "2" ]]; then');
    expect(body).toContain("mobile_shard=${SHARD}/2");
    expect(body).toContain("if (shard === 1 || shard === 2) {");
    expect(body).toContain("mobileShard = `${shard}/2`;");
    expect(body).toContain(`/${count})\n`);
  });

  it("repeats both suites on the second Node", () => {
    const body = job("node-compatibility");
    expect(body).toContain("suite: [web, server]\n");
    expect(body).toMatch(
      /if: matrix\.suite == 'server'\n[^]*?run: bun run --cwd apps\/server test:unit /,
    );
  });

  it.each([
    ["checks", "Format, lint, typecheck, test, build", "if: always() && "],
    ["desktop", "Desktop and scripts (macOS)", "!cancelled() &&"],
  ])("reports %s under the name the branch rules require", (id, name, evenAfterFailure) => {
    expect(job(id)).toContain(`name: ${name}\n`);
    expect(job(id)).toContain(evenAfterFailure);
  });

  it("holds every split suite and every Mac to the plan", () => {
    const needs = job("checks").match(/needs:\s+\[([^\]]+)\]/)?.[1];
    for (const name of ["packages", "web", "server", "server-process", "node-compatibility"]) {
      expect(needs, name).toContain(` ${name},`);
    }
    const macs = [...workflow.matchAll(/^ {2}(desktop-[a-z]+):$/gm)]
      .map((match) => match[1] ?? "")
      .filter((name) => job(name).includes("runs-on: macos-"));
    expect(macs).toEqual(["desktop-app", "desktop-client", "desktop-confinement"]);
    expect(job("desktop")).toContain(`needs: [scope, ${macs.join(", ")}]\n`);
    for (const name of macs) expect(job("desktop")).toContain(`needs.${name}.result`);
  });
});
