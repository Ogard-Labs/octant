import { defineConfig } from "tsdown";
import { diagnosticBuildDefine } from "../../scripts/diagnosticBuildSource.ts";

export const DESKTOP_PRELOAD_FORMAT = "cjs" as const;
export const DESKTOP_INTERNAL_RUNTIME_PATTERN = /^@octant(?:\/|$)/;

const shared = {
  platform: "node" as const,
  deps: {
    alwaysBundle: [DESKTOP_INTERNAL_RUNTIME_PATTERN],
    neverBundle: ["electron", /^@trycua\//, "@1password/sdk"],
    onlyBundle: false as const,
  },
};

export default defineConfig([
  {
    ...shared,
    // The primary Electron process needs Schema before it can start the host.
    // Bundle that import here rather than walking Effect's module tree on disk.
    deps: {
      ...shared.deps,
      alwaysBundle: [...shared.deps.alwaysBundle, /^effect(?:\/|$)/],
    },
    entry: ["src/main.ts"],
    format: ["esm"],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/entry.ts"],
    format: ["esm"],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/canvasPrototypeHost.ts"],
    format: ["esm"],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/nightlyClient.ts"],
    format: ["esm"],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/terminalLauncherRuntime.ts"],
    format: ["esm"],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/managedOnePasswordHelper.ts"],
    format: ["esm"],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/preload.ts"],
    define: diagnosticBuildDefine,
    format: [DESKTOP_PRELOAD_FORMAT],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/codeOperationApprovalViewPreload.ts"],
    format: [DESKTOP_PRELOAD_FORMAT],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/canvasPrototypePreload.ts"],
    format: [DESKTOP_PRELOAD_FORMAT],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/browserEditablePreload.ts"],
    format: [DESKTOP_PRELOAD_FORMAT],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/browserPasskeyBridgePreload.ts"],
    format: [DESKTOP_PRELOAD_FORMAT],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/browserFidoPromptPreload.ts"],
    format: [DESKTOP_PRELOAD_FORMAT],
  },
  {
    ...shared,
    clean: false,
    entry: ["src/extensionBridgePreload.ts"],
    format: [DESKTOP_PRELOAD_FORMAT],
  },
]);
