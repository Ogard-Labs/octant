import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { ciTestSequence } from "../../scripts/ci-test-shards.ts";
import { keepFontsAsFiles } from "./vite.fonts.ts";

const rootDir = path.dirname(fileURLToPath(import.meta.url));
const workspacePackagesDir = path.resolve(rootDir, "../../packages");

/** Whether a module is a workspace package's own source, judged from this checkout's root. */
function isWorkspacePackageSource(id: string): boolean {
  const relative = path.relative(workspacePackagesDir, id);
  return (
    !relative.startsWith("..") && !path.isAbsolute(relative) && relative.split(/[\\/]/)[1] === "src"
  );
}

// OCTANT_TEST_ASYNC_STRESS=1 makes tests that read async-rendered state too
// early fail far more often; see src/asyncStress.test-support.ts. Diagnostic only.
const domSetupFiles =
  process.env.OCTANT_TEST_ASYNC_STRESS === "1"
    ? ["./src/testSetup.ts", "./src/asyncStress.test-support.ts"]
    : ["./src/testSetup.ts"];

// The two full-shell suites share mocks but need independent jsdom instances.
const appTestFiles = ["src/App.test.tsx", "src/App.workspace.test.tsx"];

const domTestFilesWithoutJsx = [
  "src/jsdomCompatibility.test.ts",
  "src/apple/useAppleSimulatorPaneOffer.test.ts",
  "src/android/useAndroidEmulatorPaneOffer.test.ts",
  "src/browser/browserCookieImport.test.ts",
  "src/browser/cookieImportMemory.test.ts",
  "src/checkout/monacoRuntime.test.ts",
  "src/checkout/xtermRuntime.test.ts",
  "src/checkout/xtermLinkReentry.test.ts",
  "src/host/pairedComputerRefresh.test.ts",
  "src/notifications/attentionSound.test.ts",
  "src/notifications/browserAttentionNotification.test.ts",
  "src/notifications/browserTabBadge.test.ts",
  "src/polling/documentVisibility.test.ts",
  "src/preview/usePreviewController.test.ts",
  "src/settings/useSettingsRoute.test.ts",
  "src/shell/useLaunchSession.test.ts",
  "src/shell/useShellPresentation.test.ts",
  "src/theme/appBackdropAscii.test.ts",
  "src/theme/appBackdropCharacters.test.ts",
  "src/theme/appBackdropFlowing.test.ts",
  "src/theme/appBackdropPrint.test.ts",
  "src/thread/threadExport.test.ts",
  "src/voice/voiceRecorder.test.ts",
  "src/folder/useFolderThreadNavigation.test.ts",
];

export default defineConfig({
  base: "./",
  plugins: [react(), tailwindcss()],
  build: {
    assetsInlineLimit: keepFontsAsFiles,
    rolldownOptions: {
      // Keep shared dependencies cacheable across changes to the app shell.
      // Only split code the window already needs at startup. Grouping entire
      // packages would pull lazy views and their schemas onto the first load.
      output: {
        codeSplitting: {
          groups: [
            {
              name: "vendor",
              tags: ["$initial"],
              test: /[\\/]node_modules[\\/]/,
              includeDependenciesRecursively: false,
            },
            {
              name: "workspace",
              tags: ["$initial"],
              test: isWorkspacePackageSource,
              includeDependenciesRecursively: false,
            },
          ],
        },
      },
      treeshake: {
        // The contract schemas are top-level `Schema` calls Rolldown cannot
        // prove pure, and the workspace packages' barrels re-export every
        // module, so a single import kept every schema a touched file
        // defines. Effect 4 also constructs primitive schemas through
        // `SchemaAST.*` property reads and `.check(...)` chains, so
        // `propertyReadSideEffects: false` keeps unused schemas tree-shakable.
        // This marks those calls pure and every workspace package's sources
        // side-effect-free for the window build only — the server and desktop
        // bundles read package.json and are unchanged. Any package module the
        // window imports must therefore do no work at import time; entry
        // scripts that do (the CLI's) are never imported here.
        manualPureFunctions: ["Schema"],
        propertyReadSideEffects: false,
        moduleSideEffects: (id) => !isWorkspacePackageSource(id),
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(rootDir, "src"),
    },
  },
  test: {
    ...ciTestSequence,
    projects: [
      {
        extends: true,
        test: {
          name: "web-node",
          environment: "node",
          include: ["src/**/*.test.ts"],
          exclude: domTestFilesWithoutJsx,
          isolate: false,
          maxWorkers: 2,
          setupFiles: ["./src/nodeTimers.test-support.ts"],
          sequence: { groupOrder: 0 },
        },
      },
      {
        extends: true,
        test: {
          name: "web-dom",
          environment: "jsdom",
          include: ["src/**/*.test.tsx", ...domTestFilesWithoutJsx],
          exclude: appTestFiles,
          maxWorkers: 2,
          sequence: { groupOrder: 1 },
          setupFiles: domSetupFiles,
        },
      },
      {
        extends: true,
        test: {
          name: "web-app",
          environment: "jsdom",
          include: appTestFiles,
          maxWorkers: 2,
          sequence: { groupOrder: 2 },
          setupFiles: domSetupFiles,
        },
      },
    ],
  },
});
