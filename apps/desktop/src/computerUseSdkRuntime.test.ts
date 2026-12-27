import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const native = vi.hoisted(() => ({
  callTool: vi.fn(),
  createOptions: vi.fn((options: unknown) => options),
  stop: vi.fn(async () => {}),
  destroyClient: vi.fn(),
  destroyHost: vi.fn(),
  requestPermissions: vi.fn(),
  currentPermissions: vi.fn(),
  openPermissionSettings: vi.fn(async () => {}),
  openExternal: vi.fn(async () => {}),
  contractVersion: "0.10.0",
  driverVersion: "0.86.0",
}));
vi.mock("./computerUseDriverRelease", () => ({
  verifyComputerDriverBinary: vi.fn(async () => {}),
}));
vi.mock("@trycua/cua-driver", () => ({
  requestMacOsPermissions: native.requestPermissions,
  currentMacOsPermissionStatus: native.currentPermissions,
  EmbeddedPermissionMode: { Standard: "standard" },
  EmbeddedDriverHostOptions: { create: native.createOptions },
  EmbeddedCuaDriverHost: {
    withOptions: () => ({
      start: async () => ({
        driverVersion: native.driverVersion,
        contractVersion: native.contractVersion,
        generation: "fixture",
        socketPath: "fixture",
      }),
      waitForExit: () => new Promise(() => {}),
      stop: native.stop,
      uniffiDestroy: native.destroyHost,
    }),
  },
  CuaDriver: {
    connect: () => ({ callTool: native.callTool, uniffiDestroy: native.destroyClient }),
  },
}));
vi.mock("electron", () => ({ shell: { openExternal: native.openExternal } }));
vi.mock("@trycua/cua-driver/electron", () => ({
  openMacOSScreenRecordingSettings: native.openPermissionSettings,
}));
import {
  computerUsePermissions,
  openComputerUsePermissionSettings,
  startComputerDriverRuntime,
} from "./computerUseSdkRuntime";

let root: string;
beforeEach(async () => {
  vi.clearAllMocks();
  native.contractVersion = "0.10.0";
  root = await mkdtemp(join(tmpdir(), "octant-runtime-test-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
function health(status: string) {
  return {
    isError: false,
    structuredJson: JSON.stringify({
      schema_version: "1",
      checks: [{ name: "bundle_identity", status }],
    }),
  };
}
function start() {
  return startComputerDriverRuntime({
    driver: { path: "fixture", version: "0.86.0" },
    profileDirectory: root,
    onExit: () => {},
  });
}
describe("Embedded computer runtime contract", () => {
  it("admits a driver whose contract differs only by patch", async () => {
    native.contractVersion = "0.10.7";
    native.callTool.mockResolvedValue(health("pass"));
    const runtime = await start();
    await runtime.close();
  });
  it.each(["0.11.0", "0.9.0", "1.10.0", "0.10"])(
    "refuses a driver speaking contract %s and closes native resources",
    async (contract) => {
      native.contractVersion = contract;
      await expect(start()).rejects.toThrow(/contract is incompatible/);
      expect(native.callTool).not.toHaveBeenCalled();
      expect(native.stop).toHaveBeenCalledOnce();
      expect(native.destroyHost).toHaveBeenCalledOnce();
    },
  );
});
describe("Embedded computer runtime identity", () => {
  it("refuses a driver attached to a different host application and closes native resources", async () => {
    native.callTool.mockResolvedValue(health("fail"));
    await expect(start()).rejects.toThrow(/host application identity/);
    expect(native.stop).toHaveBeenCalledOnce();
    expect(native.destroyClient).toHaveBeenCalledOnce();
    expect(native.destroyHost).toHaveBeenCalledOnce();
  });
  it("admits the runtime only after the driver verifies its host application", async () => {
    native.callTool.mockResolvedValue(health("pass"));
    const runtime = await start();
    try {
      expect(native.createOptions).toHaveBeenCalledWith(
        expect.objectContaining({
          permissionMode: "standard",
          approveCapabilityManifest: false,
          dangerouslyBypassApprovals: false,
        }),
      );
      expect(native.callTool).toHaveBeenCalledWith(
        "health_report",
        JSON.stringify({ include: ["bundle_identity"] }),
        expect.anything(),
      );
    } finally {
      await runtime.close();
    }
  });
  it("refuses an absent identity check instead of inferring trust from successful startup", async () => {
    native.callTool.mockResolvedValue({
      isError: false,
      structuredJson: JSON.stringify({ schema_version: "1", checks: [] }),
    });
    await expect(start()).rejects.toThrow(/host application identity/);
    expect(native.stop).toHaveBeenCalledOnce();
  });
});

describe("Computer permission setup", () => {
  beforeEach(() => vi.stubGlobal("process", { ...process, platform: "darwin" }));
  afterEach(() => vi.unstubAllGlobals());
  it("opens the requested Accessibility pane without requesting or granting permissions", async () => {
    await openComputerUsePermissionSettings("accessibility");
    expect(native.openExternal).toHaveBeenCalledWith(
      "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
    );
    expect(native.requestPermissions).not.toHaveBeenCalled();
    expect(native.openPermissionSettings).not.toHaveBeenCalled();
  });
  it("opens System Settings when a permission request leaves Screen Recording unavailable", async () => {
    const denied = { accessibility: true, screenRecording: false };
    native.requestPermissions.mockReturnValue(denied);

    expect(await computerUsePermissions(true)).toEqual(denied);
    expect(native.openPermissionSettings).toHaveBeenCalledOnce();
    expect(native.callTool).not.toHaveBeenCalled();
  });

  it("rechecks missing permissions without requesting access or opening System Settings", async () => {
    const denied = { accessibility: false, screenRecording: false };
    native.currentPermissions.mockReturnValue(denied);

    expect(await computerUsePermissions()).toEqual(denied);
    expect(native.requestPermissions).not.toHaveBeenCalled();
    expect(native.openPermissionSettings).not.toHaveBeenCalled();
  });

  it("leaves System Settings closed when the request reports Screen Recording allowed", async () => {
    const allowed = { accessibility: true, screenRecording: true };
    native.requestPermissions.mockReturnValue(allowed);

    expect(await computerUsePermissions(true)).toEqual(allowed);
    expect(native.openPermissionSettings).not.toHaveBeenCalled();
  });
});
