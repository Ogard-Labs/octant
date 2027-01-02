import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { selectVisualScope } from "./ci-scope";

describe("rendered checks", () => {
  it("exercises paired Canvas independently of the key screens", () => {
    for (const path of ["apps/web/src/remote/Device.tsx", "apps/web/src/canvas/Canvas.tsx"]) {
      expect(selectVisualScope([path])).toMatchObject({ paired: true, draw: true });
    }
    for (const path of [
      "apps/web/src/canvas/pairedCanvas.chromium.test.ts",
      "apps/server/src/canvas/htmlVisualBrowser.smoke.ts",
      "apps/server/src/canvas/canvasConnectorAppBrowser.smoke.ts",
      "apps/server/src/canvas/canvasDesignPage.ts",
      "apps/server/src/browser/hostChromium.ts",
      "apps/server/src/browser/hostChromium.smoke.ts",
      "scripts/smoke-packaged-chromium.ts",
      "scripts/package-desktop.ts",
      "scripts/verify-headless-build.ts",
      "apps/server/package.json",
      "package.json",
      "packages/client-runtime/src/connectorAppCalls.ts",
      "packages/contracts/src/connectorApps.ts",
      "packages/domain/src/canvasHtmlImport.ts",
      "packages/domain/src/canvasNetworkPolicy.ts",
      "packages/client-runtime/src/canvasClient.ts",
    ]) {
      expect(selectVisualScope([path])).toMatchObject({ paired: true, draw: false });
    }
    expect(selectVisualScope(["apps/web/src/App.tsx"])).toMatchObject({
      paired: false,
      draw: true,
    });
  });

  it("shows before and after for a changed library alone, which can change the look by itself", () => {
    expect(selectVisualScope(["apps/web/package.json", "bun.lock"])).toEqual({
      draw: true,
      compare: true,
      paired: true,
    });
    for (const files of [["apps/web/src/App.tsx"], ["DESIGN.md"], ["package.json"], []])
      expect(selectVisualScope(files).compare, files.join()).toBe(false);
  });

  it("draws nothing for unit tests on a pull request or main, except the visual runner", () => {
    expect(
      selectVisualScope(["apps/web/src/App.test.tsx", "packages/theme/src/color.test.ts"]),
    ).toMatchObject({
      paired: false,
      draw: false,
    });
    expect(selectVisualScope(["apps/web/src/visualCheck/visualCheck.chromium.test.ts"]).draw).toBe(
      true,
    );
  });

  it("draws the screens for a scene, the design rules and the theme", () => {
    for (const file of [
      "apps/web/src/visualCheck/fixture.ts",
      "apps/web/src/visualCheck/chosenPictures.test-support.ts",
      "DESIGN.md",
      "packages/theme/src/theme.ts",
      "packages/contracts/src/theme.ts",
    ]) {
      expect(selectVisualScope([file]).draw, file).toBe(true);
    }
  });

  it("runs both suites on uncertain diffs and changes to their shared plan", () => {
    for (const files of [
      [],
      ["scripts/ci-scope.ts"],
      [".github/workflows/ci-scope.yml"],
      [".github/workflows/visual-check.yml"],
    ]) {
      expect(selectVisualScope(files)).toMatchObject({ paired: true, draw: true });
    }
  });
});

describe("required Visual check", () => {
  const workflow = readFileSync(
    new URL("../.github/workflows/visual-check.yml", import.meta.url),
    "utf8",
  );
  const job = workflow.split("\n  result:\n")[1] ?? "";

  it("waits for both suites and includes paired Canvas on a manual run of all checks", () => {
    expect(job).toContain("needs: [scope, visual, paired]");
    expect(job).toContain("PAIRED: ${{ needs.paired.result }}");
    expect(job).toContain(
      "CHECK_PAIRED: ${{ inputs.suite == 'all' && 'true' || needs.scope.outputs.paired }}",
    );
    expect(job).toContain(
      "!cancelled() && github.event.pull_request.draft != true && inputs.suite != 'paired'",
    );
  });

  it("gives a manual run, which may draw other scenes, a check name of its own", () => {
    expect(job).toContain(
      "name: ${{ github.event_name == 'workflow_dispatch' && 'Visual check (manual)' || 'Visual check' }}",
    );
  });

  it.skipIf(process.platform === "win32")(
    "compares a pull request with its merge commit’s first parent, and a branch with where it left main",
    () => {
      const step = workflow.split("- name: Check out the base beside it\n")[1] ?? "";
      const script = step.match(/ run: \|\n((?: {10}.*\n)+)/)?.[1] ?? "";
      expect(script).not.toBe("");
      const temp = mkdtempSync(join(tmpdir(), "octant-visual-"));
      const [cwd, bin, base] = ["checkout", "bin", "base"].map((name) => join(temp, name));
      if (!cwd || !bin || !base) throw new Error("Missing fixture folders");
      const git = (...args: string[]) =>
        execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
      const commit = (path: string) => {
        writeFileSync(join(cwd, path), path);
        git("add", path);
        git("commit", "-qm", path);
        return git("rev-parse", "HEAD");
      };
      try {
        mkdirSync(cwd);
        mkdirSync(bin);
        // The step installs the base's dependencies, which this fixture has none of.
        writeFileSync(join(bin, "bun"), "#!/bin/sh\n", { mode: 0o755 });
        git("init", "-q", "-b", "main");
        git("config", "user.email", "fixture@example.test");
        git("config", "user.name", "CI fixture");
        git("config", "commit.gpgsign", "false");
        const start = commit("README.md");
        git("switch", "-qc", "topic");
        const head = commit("screen.ts");
        git("switch", "-q", "main");
        const main = commit("unrelated.ts");
        git("merge", "--no-ff", "-qm", "check", "topic");
        const checkOut = (HEAD_SHA: string, from = cwd) =>
          spawnSync("bash", ["-e", "-c", script], {
            cwd: from,
            env: {
              ...process.env,
              PATH: `${bin}:${process.env.PATH ?? ""}`,
              RUNNER_TEMP: temp,
              GITHUB_ENV: join(temp, "env"),
              HEAD_SHA,
              DEFAULT_BRANCH: "main",
            },
          }).status;
        expect(checkOut(start)).toBe(1);
        expect(existsSync(base)).toBe(false);
        expect(checkOut(head)).toBe(0);
        expect(git("-C", base, "rev-parse", "HEAD")).toBe(main);
        expect(readFileSync(join(temp, "env"), "utf8")).toBe(`OCTANT_VISUAL_BASE=${base}\n`);

        // A manual run has no merge commit, and knows only the branch's last commit.
        git("worktree", "remove", "--force", base);
        const [origin, branch] = [join(temp, "origin"), join(temp, "branch")];
        git("clone", "-q", "--bare", ".", origin);
        git("-C", origin, "update-ref", "refs/heads/main", main);
        git("clone", "-q", "--depth", "1", "--branch", "topic", `file://${origin}`, branch);
        expect(checkOut("", branch)).toBe(0);
        expect(git("-C", base, "rev-parse", "HEAD")).toBe(start);
      } finally {
        rmSync(temp, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(process.platform === "win32")(
    "accepts only the results planned by the selector",
    () => {
      // Exercise the actual reporting step, including a Canvas-only pull request.
      const report = job.match(/        run: \|\n((?:          .*\n)+)/)?.[1] ?? "";
      expect(report).not.toBe("");
      for (const draw of ["true", "false"]) {
        for (const paired of ["true", "false"]) {
          const env = {
            SCOPE: "success",
            DRAW: draw,
            VISUAL: draw === "true" ? "success" : "skipped",
            CHECK_PAIRED: paired,
            PAIRED: paired === "true" ? "success" : "skipped",
          };
          function status(overrides: Readonly<Record<string, string>>) {
            return spawnSync("bash", ["-e", "-c", report], { env: { ...env, ...overrides } })
              .status;
          }
          expect(status({})).toBe(0);
          expect(status({ SCOPE: "failure" })).toBe(1);
          expect(status({ VISUAL: "failure" })).toBe(1);
          expect(status({ PAIRED: "failure" })).toBe(1);
          expect(status({ PAIRED: "cancelled" })).toBe(1);
          expect(status({ PAIRED: paired === "true" ? "skipped" : "success" })).toBe(1);
          expect(status({ CHECK_PAIRED: "" })).toBe(1);
        }
      }
    },
  );
});
