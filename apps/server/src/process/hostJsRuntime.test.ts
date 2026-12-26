import { describe, expect, it } from "vitest";
import { resolveHostJsRuntime } from "./hostJsRuntime";

describe("the server's JavaScript runtime", () => {
  it("keeps Bun's absolute executable path in development", () => {
    const execPath = "/opt/octant/bin/bun";
    expect(resolveHostJsRuntime({ versions: { bun: "1.4.4" }, execPath })).toEqual({
      kind: "bun",
      path: execPath,
    });
  });

  it("keeps the native path to Windows Electron running as Node", () => {
    const execPath = "C:\\Program Files\\Octant\\Octant.exe";
    expect(resolveHostJsRuntime({ versions: { electron: "43.7.11" }, execPath })).toEqual({
      kind: "electron-node",
      path: execPath,
    });
  });

  it("refuses PATH lookup, plain Node and Electron's browser process", () => {
    expect(resolveHostJsRuntime({ versions: { bun: "1.4.4" }, execPath: "bun" })).toBeUndefined();
    expect(
      resolveHostJsRuntime({ versions: { node: "24.3.0" }, execPath: "/usr/local/bin/node" }),
    ).toBeUndefined();
    expect(
      resolveHostJsRuntime({
        versions: { electron: "43.7.11" },
        execPath: "/opt/octant/Octant",
        type: "browser",
      }),
    ).toBeUndefined();
  });
});
