import { describe, expect, it, vi } from "vitest";
import {
  installWorktreeSession,
  worktreeAssetResponse,
  worktreeHostHeaders,
  worktreeSessionPolicy,
} from "./worktreeSession";
import { DESKTOP_IPC_CHANNELS as channels } from "./ipcChannels";
import { worktreeIpcAllowed } from "./worktreeFrontendPolicy";

const origin = "octant-worktree://" + "a".repeat(48);
const host = "http://127.0.0.1:13774";
const page = origin + "/?windowId=window";
const credentials = { capability: "current", rendererIdentity: "identity" };
const policy = worktreeSessionPolicy(origin, host + "/");
const request = {
  method: "POST",
  url: host + "/api/shell/action",
  initiatorOrigin: origin,
  requestHeaders: {
    Origin: origin,
    "X-Octant-Native-Main-Authority": "forged",
    "X-Octant-Human-Presentation": "forged",
    "X-Octant-Window-Capability": "old",
    "x-octant-renderer-identity": "forged",
    "content-type": "application/json",
  },
};

describe("the worktree's private session", () => {
  it("serves only the selected immutable bytes with main's CSP, even after an edit", async () => {
    const snapshot = {
      generation: "a",
      asset: (path: string) =>
        ["index.html", "assets/lazy.js"].includes(path)
          ? { bytes: new TextEncoder().encode(path), contentType: "text/plain" }
          : undefined,
    };
    const reply = (url: string, method = "GET") =>
      worktreeAssetResponse(policy, snapshot, { url, method });
    const response = reply(page);
    expect(await response.text()).toBe("index.html");
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "connect-src 'self' " + host + ";",
    );
    expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await reply(origin + "/assets/lazy.js").text()).toBe("assets/lazy.js");
    for (const url of [
      origin + "/missing",
      origin + "/assets%2flazy.js",
      origin + "/%ff",
      origin + "b/",
      origin + ":81/",
      host + "/index.html",
      "file:///index.html",
      origin + "/index.html",
      origin + "/%69ndex.html",
    ])
      expect(reply(url).ok).toBe(false);
    expect(reply(page, "POST").ok).toBe(false);
  });
  it("does not use a generic loopback, development origin or persistent session", () => {
    for (const bad of [
      "https://example.com",
      "http://localhost:5173",
      "http://127.0.0.1:5173",
      host + "/other",
      host.replace("://", "://user@"),
    ])
      expect(() => worktreeSessionPolicy(origin, bad)).toThrow();
    expect(() => worktreeSessionPolicy("octant-worktree://short", host)).toThrow();
    expect(policy.partition).toMatch(/^octant-worktree-preview-[a-f0-9]{48}$/u);
  });
  it("decorates just the registered top frame's host request, replacing supplied proofs", () => {
    expect(worktreeHostHeaders(policy, request, credentials)).toEqual({
      Origin: origin,
      "content-type": "application/json",
      "x-octant-window-capability": "current",
      "x-octant-renderer-identity": "identity",
    });
    for (const change of [
      { url: host + "0/api" },
      { url: "https://example.com/" },
      { url: host + "/not-api" },
      { initiatorOrigin: "null" },
      { initiatorOrigin: origin + "b" },
      { requestHeaders: { Origin: "null" } },
    ]) {
      expect(worktreeHostHeaders(policy, { ...request, ...change }, credentials)).toBeUndefined();
    }
    expect(worktreeHostHeaders(policy, request, undefined)).toBeUndefined();
    expect(worktreeHostHeaders(policy, { ...request, method: "OPTIONS" }, credentials)).toEqual({
      Origin: origin,
      "content-type": "application/json",
    });
  });
  it("never lets an unknown or administrative IPC channel through the workspace profile", () => {
    for (const channel of [
      "octant:anything",
      channels.requestQuit,
      channels.backupRestore,
      channels.nightlyDataImport,
      channels.nightlyDataChoose,
      channels.nightlyDataRelaunch,
      channels.nightlyDataRemove,
      channels.appUpdateInstall,
      channels.appUpdateAutomatic,
      channels.computerUseCheckUpdates,
      channels.managedToolsCheckUpdates,
      channels.managedToolsConfigure,
      channels.privateListenerEnable,
      channels.pairedComputerPair,
      channels.remotePairingApprove,
      channels.hubAdministrationRequest,
      channels.dataFolderMove,
    ]) {
      expect(worktreeIpcAllowed(channel), channel).toBe(false);
    }
    for (const channel of [
      channels.worktreeFrontendReady,
      channels.filesCloseReply,
      channels.windowStartup,
      channels.selectProjectRoot,
      channels.browserSurfaceAttach,
    ])
      expect(worktreeIpcAllowed(channel), channel).toBe(true);
  });
});

it("blocks an install or offline maintenance across windows while a preview or switch is active", async () => {
  const { createFrontendMaintenanceGate } = await import("./worktreeFrontendPolicy");
  let occupied = true;
  const gate = createFrontendMaintenanceGate(() => occupied);
  expect(gate.acquire()).toBeUndefined();
  occupied = false;
  const release = gate.acquire();
  expect(gate.held()).toBe(true);
  expect(gate.acquire()).toBeUndefined();
  release?.();
  expect(gate.held()).toBe(false);
  const next = gate.acquire();
  release?.();
  expect(gate.held()).toBe(true);
  next?.();
  expect(gate.held()).toBe(false);
});

it("installs one document, checks the current top frame and tears down the private partition", async () => {
  const mainFrame = { url: page };
  const contents = { id: 123, mainFrame } as Electron.WebContents;
  let active = true;
  const partition = {
    isPersistent: () => false,
    protocol: { handle: vi.fn(), unhandle: vi.fn() },
    webRequest: { onBeforeRequest: vi.fn(), onBeforeSendHeaders: vi.fn() },
    setPermissionCheckHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    on: vi.fn(),
    removeListener: vi.fn(),
    closeAllConnections: vi.fn(async () => {}),
    clearStorageData: vi.fn(async () => {}),
  };
  const snapshot = {
    generation: "a",
    asset: () => ({ bytes: new TextEncoder().encode("one"), contentType: "text/html" }),
  };
  const dispose = installWorktreeSession(
    partition as unknown as Electron.Session,
    policy,
    snapshot,
    () => (active ? { contents, ...credentials } : undefined),
  );
  const serve = partition.protocol.handle.mock.calls[0]?.[1];
  const before = partition.webRequest.onBeforeRequest.mock.calls[0]?.[0];
  const send = partition.webRequest.onBeforeSendHeaders.mock.calls[0]?.[0];
  const permission = partition.setPermissionCheckHandler.mock.calls[0]?.[0];
  const reply = vi.fn();
  const navigation = { url: page, resourceType: "mainFrame", webContentsId: contents.id };
  before(navigation, reply);
  expect(reply).toHaveBeenLastCalledWith({ cancel: false });
  expect(await serve({ url: page, method: "GET" }).text()).toBe("one");
  before(navigation, reply);
  expect(reply).toHaveBeenLastCalledWith({ cancel: true });
  expect(serve({ url: page, method: "GET" }).status).toBe(403);
  const bound = { ...request, frame: mainFrame, webContentsId: contents.id, resourceType: "xhr" };
  send(bound, reply);
  expect(reply).toHaveBeenLastCalledWith({
    requestHeaders: worktreeHostHeaders(policy, request, credentials),
  });
  for (const change of [{ frame: { ...mainFrame } }, { frame: null }, { webContentsId: 124 }]) {
    send({ ...bound, ...change }, reply);
    expect(reply).toHaveBeenLastCalledWith({ cancel: true });
  }
  send({ ...bound, method: "OPTIONS", frame: null, webContentsId: undefined }, reply);
  expect(reply).toHaveBeenLastCalledWith({
    requestHeaders: { Origin: origin, "content-type": "application/json" },
  });
  expect(permission(contents, "loopback-network", origin)).toBe(true);
  expect(permission(contents, "media", origin)).toBe(false);
  expect(permission({ ...contents }, "loopback-network", origin)).toBe(false);
  const preventDefault = vi.fn();
  partition.on.mock.calls[0]?.[1]({ preventDefault });
  expect(preventDefault).toHaveBeenCalledOnce();
  active = false;
  send(bound, reply);
  expect(reply).toHaveBeenLastCalledWith({ cancel: true });
  active = true;
  dispose();
  dispose();
  send(bound, reply);
  expect(reply).toHaveBeenLastCalledWith({ cancel: true });
  expect(serve({ url: origin + "/asset.js", method: "GET" }).status).toBe(403);
  expect(partition.protocol.unhandle).toHaveBeenCalledExactlyOnceWith("octant-worktree");
  expect(partition.webRequest.onBeforeSendHeaders).toHaveBeenLastCalledWith(null);
  expect(partition.closeAllConnections).toHaveBeenCalledOnce();
  expect(partition.clearStorageData).toHaveBeenCalledOnce();
});
