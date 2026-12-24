import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { visualShots } from "../apps/web/src/visualCheck/sceneList";
import { selectVisualScope } from "./ci-scope";
import { baselineShards } from "./ci-visual-scope";

describe("rendered checks", () => {
  it("exercises paired Canvas independently of the screen comparisons", () => {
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
      "bun.lock",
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

  it("omits comparisons for unit tests on a pull request or main, except the visual runner", () => {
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

  it("compares just the owning shards when only known pictures change", () => {
    const files = [
      "apps/web/visual-baselines/new-thread-dark-1280.png",
      "apps/web/visual-baselines/new-thread-light-760.png",
    ];
    expect(selectVisualScope(files)).toMatchObject({ draw: true, baselineOnly: true });
    const shards = baselineShards(files);
    expect(shards).toHaveLength(2);
    const compared = shards.flatMap((index) =>
      visualShots({ index, count: 10 }).map((shot) => shot.name),
    );
    expect(compared).toEqual(
      expect.arrayContaining(["new-thread-dark-1280", "new-thread-light-760"]),
    );
  });

  it("checks every shard if the diff is uncertain, a picture is unknown or another input changes", () => {
    const picture = "apps/web/visual-baselines/new-thread-dark-1280.png";
    for (const files of [
      [],
      [picture, "apps/web/visual-baselines/unrecognized.png"],
      [picture, "apps/web/src/styles.css"],
      [picture, "packages/theme/src/color.ts"],
      [picture, "apps/web/src/visualCheck/sceneList.ts"],
      [picture, "packages/client-runtime/src/canvasClient.ts"],
    ]) {
      expect(selectVisualScope(files).draw).toBe(true);
      expect(baselineShards(files)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    }
  });

  it("draws every shard when a picture changes alongside a renderer input", () => {
    for (const file of [
      "apps/web/src/visualCheck/fixture.ts",
      "DESIGN.md",
      "packages/theme/src/theme.ts",
      "packages/contracts/src/theme.ts",
    ]) {
      expect(selectVisualScope([file])).toMatchObject({ draw: true, baselineOnly: false });
      expect(
        selectVisualScope([file, "apps/web/visual-baselines/new-thread-dark-1280.png"])
          .baselineOnly,
      ).toBe(false);
    }
  });

  it("runs both suites on uncertain diffs and changes to their shared plan", () => {
    for (const files of [
      [],
      ["scripts/ci-visual-scope.ts"],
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
