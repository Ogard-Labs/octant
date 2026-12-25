import { describe, expect, it } from "vitest";
import { resolveHostJsRuntime } from "./hostJsRuntime";
import { resolveScriptedWorkflowRuntime } from "../scriptedWorkflows/scriptedWorkflowWorkerLauncher";

describe("resolveHostJsRuntime", () => {
  it("resolves bun and electron-node runtimes from absolute paths and refuses plain node or relative paths", () => {
    expect(
      resolveHostJsRuntime({
        versions: { node: "24.3.0", bun: "1.4.4" },
        execPath: "/opt/octant/bin/bun",
      }),
    ).toEqual({ kind: "bun", path: "/opt/octant/bin/bun" });

    expect(
      resolveHostJsRuntime({
        versions: { node: "24.3.0", electron: "39.0.0" },
        execPath: "/Applications/Octant.app/Contents/MacOS/Octant",
      }),
    ).toEqual({
      kind: "electron-node",
      path: "/Applications/Octant.app/Contents/MacOS/Octant",
    });

    expect(
      resolveHostJsRuntime({
        versions: { node: "24.3.0", electron: "39.0.0" },
        execPath: "/Applications/Octant.app/Contents/MacOS/Octant",
        type: "browser",
      }),
    ).toBeUndefined();

    expect(
      resolveHostJsRuntime({
        versions: { node: "24.3.0" },
        execPath: "/usr/local/bin/node",
      }),
    ).toBeUndefined();

    expect(
      resolveHostJsRuntime({
        versions: { node: "24.3.0", bun: "1.4.4" },
        execPath: "bun",
      }),
    ).toBeUndefined();
  });

  it("lets scriptedWorkflowWorkerLauncher resolve packaged electron-node and development electron runtimes", () => {
    expect(
      resolveScriptedWorkflowRuntime({
        platform: "linux",
        host: {
          versions: { node: "24.3.0", electron: "39.0.0" },
          execPath: "/opt/octant/octant-runtime",
        },
      }),
    ).toEqual({ status: "resolved", path: "/opt/octant/octant-runtime" });

    expect(
      resolveScriptedWorkflowRuntime({
        platform: "darwin",
        host: {
          versions: { node: "24.3.0", bun: "1.4.4" },
          execPath: "/usr/local/bin/bun",
        },
        developmentElectron: "/opt/electron/Electron",
      }),
    ).toEqual({ status: "resolved", path: "/opt/electron/Electron" });

    expect(
      resolveScriptedWorkflowRuntime({
        platform: "win32",
        host: {
          versions: { node: "24.3.0", electron: "39.0.0" },
          execPath: "C:\\Program Files\\Octant\\Octant.exe",
        },
      }),
    ).toEqual({ status: "refused", reason: "unsupported-platform" });
  });
});
