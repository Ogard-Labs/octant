import { webUtils } from "electron";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { THREAD_ROUTE, THREAD_ROUTES } from "@octant/contracts/thread-protocol";
import { isPreloadFolderRoute, isPreloadThreadRoute } from "./preloadThreadRoutes";
import { NEEDS_NEWER_OCTANT, nightlyClientChannelClass } from "./nightlyClientChannels";

vi.mock("electron", () => ({
  contextBridge: {},
  ipcRenderer: {},
  webUtils: { getPathForFile: vi.fn(() => "") },
}));

import {
  HOST_BRIDGE_KEY,
  IPC_CHANNELS,
  OCTANT_ONLY_BRIDGE_MEMBERS,
  createHostBridge,
  createPairedClientBridge,
  decodeInitialProjectTarget,
  decodeProjectWindowCapability,
  decodeWindowIdArgument,
  installHostBridge,
  type ContextBridgePort,
  type IpcRendererPort,
} from "./preload";

const projectWindowCapability = "C".repeat(43);
const projectId = "00000000-0000-4000-8000-000000000203";

describe("desktop preload bridge", () => {
  it("exposes pairing and a next-launch setting without local Project or host authority", async () => {
    const invoke = vi.fn(async () => false);
    const client = createPairedClientBridge({ invoke, on: vi.fn(), removeListener: vi.fn() });
    expect(Object.keys(client).sort()).toEqual([
      "answerPairedComputerRelaySigning",
      "checkForAppUpdate",
      "discoverComputers",
      "downloadAppUpdate",
      "forgetPairedComputer",
      "installAppUpdate",
      "listPairedComputers",
      "localEnvironment",
      "pairWithPairingCode",
      "replyFilesClose",
      "requestPairedComputer",
      "setAppUpdateRing",
      "setAutomaticAppUpdateChecks",
      "setPairedComputerRouteOrder",
      "settlePairedComputer",
      "subscribeAppUpdateState",
      "subscribeFilesCloseRequest",
    ]);
    expect(await client.localEnvironment(false)).toBe(false);
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.localEnvironment, false);
  });
  it("shows a computer's route order and lets an owned window change only the order", async () => {
    const origin = "https://100.100.2.3:8443";
    const lan = "https://192.168.1.2:8443";
    const computer = {
      origin,
      displayName: "Studio",
      routeOrder: [lan, origin],
      manualRouteOrder: false,
      offlineRoutes: [lan],
    };
    const invoke = vi.fn(async (channel: string) =>
      channel === IPC_CHANNELS.pairedComputerList ? [computer] : true,
    );
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );
    expect(await bridge.listPairedComputers?.()).toEqual([computer]);
    expect(await bridge.setPairedComputerRouteOrder?.(origin, [origin, lan])).toBe(true);
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.pairedComputerRouteOrder, origin, [
      origin,
      lan,
    ]);
  });

  it("opens and closes only a bounded SSH launch in the host-owning desktop", async () => {
    const invoke = vi.fn(async (_channel: string, _request: unknown) => true);
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );
    const request = { attachmentId: projectId, port: 39877, launchToken: "A".repeat(43) };
    const arbitrary = { ...request, url: "https://example.org" };
    expect(await bridge.openSshHostSessionBrowser?.(arbitrary)).toBe(false);
    await bridge.closeSshHostSessionBrowser?.("invalid");
    expect(invoke).not.toHaveBeenCalled();
    expect(await bridge.openSshHostSessionBrowser?.(request)).toBe(true);
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.sshHostSessionBrowserOpen, request);
    await bridge.closeSshHostSessionBrowser?.(projectId);
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.sshHostSessionBrowserClose, projectId);
    invoke.mockRejectedValueOnce(new Error(request.launchToken));
    expect(await bridge.openSshHostSessionBrowser?.(request)).toBe(false);
  });

  it("passes only the archive ticket to the native download channel", async () => {
    const invoke = vi.fn(async () => true);
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );
    const ticket = "a".repeat(43);
    await expect(bridge.downloadThreadVideoArchive(ticket)).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledExactlyOnceWith(IPC_CHANNELS.downloadThreadVideoArchive, ticket);
  });
  it("leaves Octant-only administration out of a Nightly client bridge so its screens hide", async () => {
    const reached: string[] = [];
    const ipc: IpcRendererPort = {
      invoke: vi.fn(async (channel: string) => {
        reached.push(channel);
        return undefined;
      }),
      on: vi.fn((channel: string) => {
        reached.push(channel);
      }),
      removeListener: vi.fn(),
    };
    const octant = createHostBridge(ipc, projectWindowCapability, undefined, "darwin");
    for (const member of OCTANT_ONLY_BRIDGE_MEMBERS) expect(member in octant).toBe(true);
    expect(octant.managedInOctant).toBeUndefined();

    const client = createHostBridge(
      ipc,
      projectWindowCapability,
      undefined,
      "darwin",
      undefined,
      true,
      { flavor: "nightly", productName: "Octant Nightly", data: "octant" },
      true,
    );
    for (const member of OCTANT_ONLY_BRIDGE_MEMBERS) expect(member in client).toBe(false);
    expect(client.managedInOctant).toBe(true);
    expect(client.readNightlyData).toBeTypeOf("function");
    for (const value of Object.values(client)) {
      if (typeof value !== "function") continue;
      try {
        await (value as () => unknown)();
      } catch {
        // Argument validation refuses before any channel; only reached channels matter.
      }
    }
    expect(reached.length).toBeGreaterThan(0);
    expect(
      reached.filter((channel) => nightlyClientChannelClass(channel) === "octant-only"),
    ).toEqual([]);
  });

  it("builds the Nightly client bridge only from its fixed launch argument", () => {
    const argv = process.argv;
    try {
      for (const [arguments_, expected] of [
        [["--octant-nightly-client"], true],
        [[], undefined],
      ] as const) {
        process.argv = ["fixture", ...arguments_];
        const exposeInMainWorld = vi.fn();
        installHostBridge(
          { exposeInMainWorld },
          { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
          projectWindowCapability,
        );
        const bridge = exposeInMainWorld.mock.calls[0]?.[1];
        expect(bridge?.managedInOctant).toBe(expected);
        expect("hubAdministrationRequest" in bridge).toBe(expected !== true);
      }
    } finally {
      process.argv = argv;
    }
  });

  it("offers Nightly's Data requests only with a Data role and sends only the fixed choice", async () => {
    const invoke = vi.fn(async (channel: string): Promise<unknown> =>
      channel === IPC_CHANNELS.nightlyDataRelaunch
        ? { kind: "relaunching" }
        : { running: "octant", chosen: "test-data", testDataPresent: false },
    );
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
      undefined,
      "darwin",
      undefined,
      true,
      { flavor: "nightly", productName: "Octant Nightly", data: "octant" },
    );
    await expect(bridge.chooseNightlyData?.("test-data")).resolves.toEqual({
      running: "octant",
      chosen: "test-data",
      testDataPresent: false,
    });
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.nightlyDataChoose, "test-data");
    await expect(bridge.relaunchNightly?.()).resolves.toEqual({ kind: "relaunching" });
    expect(bridge.readNightlyInstall).toBeUndefined();
    const withoutRole = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
      undefined,
      "darwin",
      undefined,
      true,
      { flavor: "nightly", productName: "Octant Nightly" },
    );
    expect(withoutRole.readNightlyData).toBeUndefined();
    invoke.mockResolvedValueOnce({
      running: "octant",
      chosen: "test-data",
      testDataPresent: false,
      folder: "/x",
    });
    await expect(bridge.readNightlyData?.()).rejects.toThrow();
  });

  it("offers the Octant import only on Nightly's own data and sends nothing but a boolean", async () => {
    const imported = {
      kind: "imported",
      counts: { events: 1, threads: 2, contentRows: 3, settled: 0 },
      conflicts: 0,
      heldBack: 0,
      keys: { status: "not-requested" },
      preferences: { status: "copied", copied: 2 },
    };
    const invoke = vi.fn(async (channel: string): Promise<unknown> =>
      channel === IPC_CHANNELS.nightlyDataImportPreview
        ? { octantDataPresent: true, lastImportedAt: "2026-11-27T10:00:00.000Z" }
        : imported,
    );
    const create = (data: "octant" | "test-data") =>
      createHostBridge(
        { invoke, on: vi.fn(), removeListener: vi.fn() },
        projectWindowCapability,
        undefined,
        "darwin",
        undefined,
        true,
        { flavor: "nightly", productName: "Octant Nightly", data },
      );
    expect(create("octant").importNightlyOctantData).toBeUndefined();
    expect(create("octant").previewNightlyOctantImport).toBeUndefined();
    const bridge = create("test-data");
    await expect(bridge.previewNightlyOctantImport?.()).resolves.toEqual({
      octantDataPresent: true,
      lastImportedAt: "2026-11-27T10:00:00.000Z",
    });
    expect(invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.nightlyDataImportPreview);
    await expect(bridge.importNightlyOctantData?.(true)).resolves.toEqual(imported);
    expect(invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.nightlyDataImport, true);
    // Anything but `true` asks for no keys, so a renderer cannot widen the request.
    await bridge.importNightlyOctantData?.("/Users/someone" as unknown as boolean);
    expect(invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.nightlyDataImport, false);
    invoke.mockResolvedValueOnce({ kind: "refused", reason: "made-up" });
    await expect(bridge.importNightlyOctantData?.(false)).rejects.toThrow();
    invoke.mockResolvedValueOnce({ ...imported, folder: "/x" });
    await expect(bridge.importNightlyOctantData?.(false)).rejects.toThrow();
    invoke.mockResolvedValueOnce({ octantDataPresent: true, path: "/x" });
    await expect(bridge.previewNightlyOctantImport?.()).rejects.toThrow();
  });

  it.each([
    {
      arguments: [
        "--octant-application-flavor=nightly",
        "--octant-application-name=Octant Nightly",
      ],
      expected: { flavor: "nightly", productName: "Octant Nightly" },
    },
    {
      arguments: [
        "--octant-application-flavor=nightly",
        "--octant-application-name=Octant Nightly",
        "--octant-application-data=test-data",
      ],
      expected: { flavor: "nightly", productName: "Octant Nightly", data: "test-data" },
    },
    {
      arguments: [
        "--octant-application-flavor=nightly",
        "--octant-application-name=Octant Nightly",
        "--octant-application-data=/Users/test/Library/Application Support/Octant",
      ],
      expected: undefined,
    },
    {
      arguments: [
        "--octant-application-flavor=nightly",
        "--octant-application-name=Octant Nightly",
        "--octant-application-data=octant",
        "--octant-application-data=test-data",
      ],
      expected: undefined,
    },
    { arguments: [], expected: undefined },
    { arguments: ["--octant-application-flavor=nightly"], expected: undefined },
    { arguments: ["--octant-application-name=Octant Nightly"], expected: undefined },
    {
      arguments: ["--octant-application-flavor=stable", "--octant-application-name=Octant Nightly"],
      expected: undefined,
    },
    {
      arguments: ["--octant-application-flavor=other", "--octant-application-name=Octant Nightly"],
      expected: undefined,
    },
    {
      arguments: ["--octant-application-flavor=nightly", "--octant-application-name=Other"],
      expected: undefined,
    },
    {
      arguments: [
        "--octant-application-flavor=nightly",
        "--octant-application-flavor=nightly",
        "--octant-application-name=Octant Nightly",
      ],
      expected: undefined,
    },
    {
      arguments: [
        "--octant-application-flavor=nightly",
        "--octant-application-name=Octant Nightly",
        "--octant-application-name=Octant Nightly",
      ],
      expected: undefined,
    },
    {
      arguments: [
        "--octant-application-flavor=nightly",
        "--octant-application-name=Octant Nightly",
        "--octant-application-name=Other",
      ],
      expected: undefined,
    },
  ])(
    "exposes application identity only from one closed matching name and flavor pair: $arguments",
    ({ arguments: arguments_, expected }) => {
      const argv = process.argv;
      try {
        process.argv = ["fixture", ...arguments_];
        const exposeInMainWorld = vi.fn();
        installHostBridge(
          { exposeInMainWorld },
          { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() },
          projectWindowCapability,
          undefined,
          "darwin",
        );
        expect(exposeInMainWorld.mock.calls[0]?.[1]).toHaveProperty(
          "projectWindowCapability",
          projectWindowCapability,
        );
        expect(exposeInMainWorld.mock.calls[0]?.[1]?.applicationIdentity).toEqual(expected);
      } finally {
        process.argv = argv;
      }
    },
  );

  it("tells a Nightly window that its Octant is too old for a brokered flow, in every wrapper", async () => {
    const ipc: IpcRendererPort = {
      invoke: vi.fn(async (channel: string) => {
        throw new Error(`Error invoking remote method '${channel}': Error: ${NEEDS_NEWER_OCTANT}`);
      }),
      on: vi.fn(),
      removeListener: vi.fn(),
    };
    const bridge = createHostBridge(
      ipc,
      projectWindowCapability,
      undefined,
      "darwin",
      undefined,
      true,
      { flavor: "nightly", productName: "Octant Nightly", data: "octant" },
      true,
    );
    const instance = "80000000-0000-4000-8000-000000000401";
    const uuid = "10000000-0000-4000-8000-000000000001";
    const calls: ReadonlyArray<() => Promise<unknown>> = [
      () => bridge.selectProjectRoot("work"),
      () => bridge.selectLocalPluginFolder(),
      () => bridge.selectSkillFolder(),
      () => bridge.selectWorktreeFolder(),
      () => bridge.selectRuntimeBinary(),
      () => bridge.saveSupportBundle(),
      () =>
        bridge.openCodeExternalEditor({
          threadId: uuid,
          checkoutId: uuid,
          fileId: uuid,
          line: 1,
          column: 1,
        } as never),
      () =>
        bridge.openCodeCheckoutInApplication({ threadId: uuid, applicationId: "finder" } as never),
      () =>
        bridge.previewHandoff({
          target: {
            targetId: uuid,
            projectId: uuid,
            hostId: uuid,
            kind: "file",
            opaqueRef: "ref",
            displayName: "a.png",
          },
          kind: "quick-look",
        } as never),
      () => bridge.requestCodeOperationApproval({} as never),
      () => bridge.providerCredentialStatus(instance),
      () => bridge.setProviderCredential(instance, "sk-test"),
      () => bridge.clearProviderCredential(instance),
      () => bridge.listProviderApiKeys(instance),
      () => bridge.addProviderApiKey(instance, "sk-test"),
      () => bridge.removeProviderApiKey(instance, "default"),
    ];
    for (const call of calls) {
      const message = await call().then(
        () => "resolved",
        (error: unknown) => (error instanceof Error ? error.message : String(error)),
      );
      expect(message).toBe(NEEDS_NEWER_OCTANT);
    }
  });

  it("surfaces an allowlisted remote-device failure without the wrapper, and refuses anything else", async () => {
    const known = "Octant local device controls are unavailable.";
    const wrapped = new Error(
      `Error invoking remote method '${IPC_CHANNELS.remoteDeviceInventory}': Error: ${known}`,
    );
    const wrappedIpc: IpcRendererPort = {
      invoke: vi.fn(async () => {
        throw wrapped;
      }),
      on: vi.fn(),
      removeListener: vi.fn(),
    };
    const surfaced = await (
      createHostBridge(wrappedIpc, projectWindowCapability).getRemoteDeviceInventory?.() ??
      Promise.reject(new Error("absent"))
    ).then(
      () => "resolved",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(surfaced).toBe(known);

    const unknownIpc: IpcRendererPort = {
      invoke: vi.fn(async () => {
        throw new Error("Error invoking remote method 'x': Error: something else entirely");
      }),
      on: vi.fn(),
      removeListener: vi.fn(),
    };
    const refused = await (
      createHostBridge(unknownIpc, projectWindowCapability).getRemoteDeviceInventory?.() ??
      Promise.reject(new Error("absent"))
    ).then(
      () => "resolved",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
    expect(refused).toBe("Octant could not apply the local device controls.");
  });

  it.each(["live update", "unsubscribe"] as const)(
    "ignores a late update snapshot after %s",
    async (action) => {
      let resolve: ((value: unknown) => void) | undefined;
      let receive: ((event: unknown, value: unknown) => void) | undefined;
      const snapshot = new Promise<unknown>((done) => {
        resolve = done;
      });
      const ipc: IpcRendererPort = {
        invoke: vi.fn(() => snapshot),
        on: vi.fn((_channel, listener) => {
          receive = listener;
        }),
        removeListener: vi.fn(),
      };
      const listener = vi.fn();
      const unsubscribe = createHostBridge(ipc, projectWindowCapability).subscribeAppUpdateState(
        listener,
      );
      const state = {
        status: "idle",
        currentVersion: "0.1.0",
        automaticChecks: false,
        ring: "preview",
      };
      if (action === "live update") receive?.({}, state);
      else unsubscribe();
      resolve?.({ ...state, ring: "stable" });
      await snapshot;
      await Promise.resolve();
      expect(listener).toHaveBeenCalledTimes(action === "live update" ? 1 : 0);
      if (action === "live update") expect(listener).toHaveBeenCalledWith(state);
      unsubscribe();
    },
  );

  it("delivers a Files close request to the listener and forwards only valid replies", async () => {
    const listeners = new Map<string, (...args: unknown[]) => void>();
    const invoke = vi.fn(async () => undefined);
    const removed: string[] = [];
    const ipc: IpcRendererPort = {
      invoke,
      on: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
        listeners.set(channel, listener);
      }),
      removeListener: vi.fn((channel: string) => {
        removed.push(channel);
      }),
    };
    const bridge = createHostBridge(ipc, projectWindowCapability);
    const seen: Array<{ requestId: number; kind: string }> = [];
    const unsubscribe = bridge.subscribeFilesCloseRequest((request) => seen.push(request));
    const receive = listeners.get(IPC_CHANNELS.filesCloseRequest);
    expect(receive).toBeDefined();
    receive?.({}, { requestId: 3, kind: "check" });
    // Malformed payloads never reach the listener.
    receive?.({}, { requestId: "3", kind: "check" });
    receive?.({}, { requestId: 4, kind: "peek" });
    expect(seen).toEqual([{ requestId: 3, kind: "check" }]);
    unsubscribe();
    expect(removed).toContain(IPC_CHANNELS.filesCloseRequest);

    await bridge.replyFilesClose(3, "allow");
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.filesCloseReply, {
      requestId: 3,
      answer: "allow",
    });
    await bridge.replyFilesClose(3, "prompting");
    expect(invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.filesCloseReply, {
      requestId: 3,
      answer: "prompting",
    });
    await expect(bridge.replyFilesClose(0, "allow")).rejects.toThrow(TypeError);
    await expect(bridge.replyFilesClose(3.5, "allow")).rejects.toThrow(TypeError);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("hands the window a decoded question and sends only well-formed replies", async () => {
    const listeners = new Map<string, (event: unknown, value: unknown) => void>();
    const invoke = vi.fn().mockResolvedValue(true);
    const ipc: IpcRendererPort = {
      invoke,
      on: vi.fn((channel: string, listener: (event: unknown, value: unknown) => void) => {
        listeners.set(channel, listener);
      }),
      removeListener: vi.fn(),
    } as unknown as IpcRendererPort;
    const bridge = createHostBridge(ipc, projectWindowCapability);
    const seen: Array<unknown> = [];
    bridge.subscribeWindowAskRequest?.((request) => seen.push(request));
    const receive = listeners.get(IPC_CHANNELS.windowAskRequest);
    const dialog = {
      title: "Quit Octant?",
      message: "1 provider session is still open.",
      detail: "Quitting closes these sessions.",
      buttons: ["Cancel", "Quit and stop work"],
      cancelId: 0,
    };
    receive?.({}, { requestId: 5, kind: "dialog", dialog });
    receive?.({}, { requestId: 5, kind: "dismiss" });
    const notice = { title: "Oops", detail: "Try again.", tone: "danger" };
    receive?.({}, { requestId: 6, kind: "notice", notice });
    receive?.({}, { requestId: 6, kind: "notice", notice: { ...notice, tone: "loud" } });
    // Malformed questions never reach the listener.
    receive?.({}, { requestId: 5, kind: "dialog", dialog: { ...dialog, cancelId: 2 } });
    receive?.({}, { requestId: 5, kind: "dialog", dialog: { ...dialog, buttons: ["Only"] } });
    receive?.({}, { requestId: 0, kind: "dismiss" });
    expect(seen).toEqual([
      { requestId: 5, kind: "dialog", dialog },
      { requestId: 5, kind: "dismiss" },
      { requestId: 6, kind: "notice", notice },
    ]);

    await bridge.replyWindowAsk?.(5, { kind: "shown" });
    expect(invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.windowAskReply, {
      requestId: 5,
      answer: "shown",
    });
    await bridge.replyWindowAsk?.(5, { kind: "choice", index: 1 });
    expect(invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.windowAskReply, {
      requestId: 5,
      answer: "choice",
      index: 1,
    });
    await expect(bridge.replyWindowAsk?.(0, { kind: "shown" })).rejects.toThrow(TypeError);
    await expect(bridge.replyWindowAsk?.(5, { kind: "choice", index: -1 })).rejects.toThrow(
      TypeError,
    );
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("gives Octant the Nightly row's requests with no arguments and gives Nightly none", async () => {
    const ipc: IpcRendererPort = {
      invoke: vi.fn().mockResolvedValue({ status: "installed" }),
      on: vi.fn(),
      removeListener: vi.fn(),
    };
    const octant = createHostBridge(ipc, projectWindowCapability, undefined, "darwin");
    expect(await octant.installNightly?.()).toEqual({ status: "installed" });
    expect(ipc.invoke).toHaveBeenCalledWith(IPC_CHANNELS.nightlyInstall);
    vi.mocked(ipc.invoke).mockResolvedValueOnce({ status: "everywhere" });
    await expect(octant.readNightlyInstall?.()).rejects.toThrow("Invalid Octant Nightly state.");

    const nightly = createHostBridge(
      ipc,
      projectWindowCapability,
      undefined,
      "darwin",
      undefined,
      true,
    );
    for (const method of ["readNightlyInstall", "installNightly", "openNightly", "removeNightly"])
      expect(method in nightly).toBe(false);
  });

  it("replays the current local update state when Settings subscribes without checking the feed", async () => {
    const state = {
      status: "idle",
      currentVersion: "0.1.0",
      automaticChecks: false,
      ring: "preview",
      allowedRings: ["preview"],
    };
    const ipc: IpcRendererPort = {
      invoke: vi.fn().mockResolvedValue(state),
      on: vi.fn(),
      removeListener: vi.fn(),
    };
    const listener = vi.fn();
    const bridge = createHostBridge(
      ipc,
      projectWindowCapability,
      undefined,
      "darwin",
      undefined,
      true,
    );
    expect(bridge.appUpdatePreferenceScope).toBe("local");
    expect(await bridge.readDiagnosticBuild()).toEqual({ version: "0.1.0" });
    expect(ipc.invoke).toHaveBeenCalledExactlyOnceWith(IPC_CHANNELS.appUpdateState);
    const unsubscribe = bridge.subscribeAppUpdateState(listener);
    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(state));
    expect(ipc.invoke).toHaveBeenCalledWith(IPC_CHANNELS.appUpdateState);
    expect(ipc.invoke).not.toHaveBeenCalledWith(IPC_CHANNELS.appUpdateCheck);
    unsubscribe();
  });

  it("discards update choices containing an unknown release ring", async () => {
    const snapshot = Promise.resolve({
      status: "idle",
      currentVersion: "0.1.0",
      automaticChecks: false,
      ring: "preview",
      allowedRings: ["preview", "untrusted"],
    });
    const ipc: IpcRendererPort = {
      invoke: vi.fn(() => snapshot),
      on: vi.fn(),
      removeListener: vi.fn(),
    };
    const listener = vi.fn();
    const unsubscribe = createHostBridge(ipc, projectWindowCapability).subscribeAppUpdateState(
      listener,
    );
    await snapshot;
    await Promise.resolve();
    expect(listener).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("hands main's relay signing request to the window's signer and sends back only its answer", async () => {
    const invoke = vi.fn().mockResolvedValue(true);
    const on = vi.fn();
    const removeListener = vi.fn();
    const bridge = createHostBridge({ invoke, on, removeListener }, projectWindowCapability);
    const sign = vi.fn(async () => ({ signature: "signature", deviceSpki: "spki" }));
    const identity = {
      identityFingerprint: "a".repeat(64),
      pairingKeyFingerprint: "b".repeat(64),
    };
    const identify = vi.fn(async () => identity);
    const stop = bridge.answerPairedComputerRelaySigning?.(sign, identify);
    const [[channel, receive]] = on.mock.calls as [
      [string, (event: unknown, value: unknown) => void],
    ];
    expect(channel).toBe(IPC_CHANNELS.pairedComputerRelaySign);

    receive(
      {},
      { requestId: "r1", origin: "https://100.101.102.103:8443", payload: "text", extra: 1 },
    );
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.pairedComputerRelaySigned, {
        requestId: "r1",
        signature: "signature",
        deviceSpki: "spki",
      }),
    );
    expect(sign).toHaveBeenCalledWith({
      requestId: "r1",
      origin: "https://100.101.102.103:8443",
      payload: "text",
    });
    // A request that does not read is never handed to the signer.
    receive({}, { requestId: "r2", origin: 42, payload: "text" });
    receive({}, { requestId: "r3", origin: "https://100.101.102.103:8443", payload: 42 });
    expect(sign).toHaveBeenCalledTimes(1);
    expect(identify).not.toHaveBeenCalled();
    // One without a text to sign asks which pairing it is.
    receive({}, { requestId: "r4", origin: "https://100.101.102.103:8443" });
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.pairedComputerRelaySigned, {
        requestId: "r4",
        ...identity,
      }),
    );
    expect(sign).toHaveBeenCalledTimes(1);
    stop?.();
    expect(removeListener).toHaveBeenCalledWith(IPC_CHANNELS.pairedComputerRelaySign, receive);
  });

  it("sends a paired-computer request on its own channel with only the named fields", async () => {
    const invoke = vi.fn().mockResolvedValue({
      status: "answered",
      httpStatus: 200,
      headers: [["content-type", "application/json"]],
      body: new Uint8Array([123, 125]),
    });
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    const answer = await bridge.requestPairedComputer?.({
      origin: "https://100.101.102.103:8443",
      method: "GET",
      path: "/api/host/resources",
      headers: { accept: "application/json" },
      deviceKey: "never sent",
    } as never);

    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.pairedComputerRequest, {
      origin: "https://100.101.102.103:8443",
      method: "GET",
      path: "/api/host/resources",
      headers: { accept: "application/json" },
    });
    expect(answer).toMatchObject({ status: "answered", httpStatus: 200 });
  });

  it("saves the support bundle over its own channel and answers only a file name", async () => {
    const bridge = (invoke: (channel: string) => Promise<unknown>) =>
      createHostBridge({ invoke, on: vi.fn(), removeListener: vi.fn() }, projectWindowCapability);

    const saved = vi.fn().mockResolvedValue({ kind: "saved", fileName: "octant-diagnostics.zip" });
    await expect(bridge(saved).saveSupportBundle()).resolves.toEqual({
      kind: "saved",
      fileName: "octant-diagnostics.zip",
    });
    expect(saved).toHaveBeenCalledWith(IPC_CHANNELS.saveSupportBundle);

    await expect(
      bridge(vi.fn().mockResolvedValue({ kind: "cancelled" })).saveSupportBundle(),
    ).resolves.toEqual({ kind: "cancelled" });
  });

  it("refuses a save answer that carries a path and hides the main process's own error text", async () => {
    const bridge = (invoke: (channel: string) => Promise<unknown>) =>
      createHostBridge({ invoke, on: vi.fn(), removeListener: vi.fn() }, projectWindowCapability);

    await expect(
      bridge(
        vi.fn().mockResolvedValue({ kind: "saved", fileName: "/Users/ada/Downloads/x.zip" }),
      ).saveSupportBundle(),
    ).rejects.toThrow(/Invalid diagnostics save result/);
    await expect(
      bridge(
        vi.fn().mockResolvedValue({ kind: "saved", fileName: "x.zip", path: "/Users/ada/x.zip" }),
      ).saveSupportBundle(),
    ).rejects.toThrow(/Invalid diagnostics save result/);
    await expect(
      bridge(
        vi.fn().mockRejectedValue(new Error("Error invoking remote method: /Users/ada/x.zip")),
      ).saveSupportBundle(),
    ).rejects.toThrow("Octant could not save the diagnostics. Nothing was written.");
  });

  it("saves Browser screenshots over their own channels, one file a call, answering a count and a folder name only", async () => {
    const bridge = (invoke: (channel: string, ...args: unknown[]) => Promise<unknown>) =>
      createHostBridge({ invoke, on: vi.fn(), removeListener: vi.fn() }, projectWindowCapability);
    const pictures = [
      { fileNumber: 1, dataUrl: "data:image/png;base64,AAAA" },
      { fileNumber: 2, dataUrl: "data:video/webm;base64,GkXf" },
    ];

    const saved = vi.fn(async (channel: string, picture?: unknown) => {
      if (channel === IPC_CHANNELS.saveBrowserProofScreenshots)
        return { kind: "chosen", saveId: "save-1" };
      return (picture as { readonly fileNumber: number }).fileNumber === 2
        ? { kind: "saved", count: 2, folderName: "pr-12" }
        : { kind: "written" };
    });
    await expect(bridge(saved).saveBrowserProofScreenshots(pictures)).resolves.toEqual({
      kind: "saved",
      count: 2,
      folderName: "pr-12",
    });
    expect(saved.mock.calls).toEqual([
      [
        IPC_CHANNELS.saveBrowserProofScreenshots,
        [
          { fileNumber: 1, mime: "image/png" },
          { fileNumber: 2, mime: "video/webm" },
        ],
      ],
      [IPC_CHANNELS.writeBrowserProofScreenshot, { saveId: "save-1", ...pictures[0] }],
      [IPC_CHANNELS.writeBrowserProofScreenshot, { saveId: "save-1", ...pictures[1] }],
    ]);

    await expect(
      bridge(
        vi.fn().mockResolvedValue({ kind: "saved", count: 1, folderName: "/Users/ada/pr-12" }),
      ).saveBrowserProofScreenshots(pictures),
    ).rejects.toThrow(/Invalid screenshot save result/);
    await expect(
      bridge(
        vi.fn().mockRejectedValue(new Error("Error invoking remote method: /Users/ada/secret")),
      ).saveBrowserProofScreenshots(pictures),
    ).rejects.toThrow("Octant could not save the screenshots. Nothing more was written.");
  });

  it("hands over only the names and addresses of the computers main found", async () => {
    const searched = { status: "searched", asked: 2, alreadyPaired: 1, leftOut: 0 };
    const invoke = vi.fn().mockResolvedValue({
      ...searched,
      computers: [{ origin: "https://100.64.0.2:8443", displayName: "Studio", hostId: "private" }],
    });
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await expect(bridge.discoverComputers?.()).resolves.toEqual({
      ...searched,
      computers: [{ origin: "https://100.64.0.2:8443", displayName: "Studio" }],
    });
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.pairedComputerDiscover);
    invoke.mockResolvedValue({ status: "unavailable", reason: "no-tailscale" });
    await expect(bridge.discoverComputers?.()).resolves.toEqual({
      status: "unavailable",
      reason: "no-tailscale",
    });
    for (const wrong of [
      undefined,
      { status: "unavailable", reason: "another" },
      { ...searched, computers: [{ origin: 1 }] },
      { status: "searched", computers: [] },
    ]) {
      invoke.mockResolvedValue(wrong);
      await expect(bridge.discoverComputers?.()).rejects.toThrow(/Octant returned an invalid/);
    }
  });

  it("settles a pairing on its own channel and refuses an answer it does not know", async () => {
    const invoke = vi.fn().mockResolvedValue({ status: "settled" });
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await expect(
      bridge.settlePairedComputer?.("https://100.101.102.103:8443", "abandoned"),
    ).resolves.toEqual({ status: "settled" });
    expect(invoke).toHaveBeenCalledWith(
      IPC_CHANNELS.pairedComputerSettle,
      "https://100.101.102.103:8443",
      "abandoned",
    );
    await expect(
      bridge.settlePairedComputer?.("https://x", "forgotten" as never),
    ).resolves.toMatchObject({ status: "refused" });
    expect(invoke).toHaveBeenCalledOnce();
  });

  it("refuses a paired-computer answer that is not in the agreed shape", async () => {
    for (const reply of [
      { status: "answered", httpStatus: 200, headers: [["set-cookie"]], body: new Uint8Array() },
      { status: "answered", httpStatus: 99, headers: [], body: new Uint8Array() },
      { status: "answered", httpStatus: 200, headers: [], body: "text" },
      { status: "something-else" },
      undefined,
    ]) {
      const bridge = createHostBridge(
        { invoke: vi.fn().mockResolvedValue(reply), on: vi.fn(), removeListener: vi.fn() },
        projectWindowCapability,
      );
      await expect(
        bridge.requestPairedComputer?.({ origin: "https://x", method: "GET", path: "/" }),
      ).rejects.toThrow("Octant returned an invalid paired-computer answer.");
    }
  });

  it("keeps the sandboxed preload free of runtime package imports", () => {
    const source = readFileSync(fileURLToPath(new URL("./preload.ts", import.meta.url)), "utf8");
    expect(source).not.toMatch(/import\s*\{[^}]*\}\s*from ["']@octant\//);
  });

  it("accepts the host's thread routes and restricts the folder picker to bound routes", () => {
    for (const route of THREAD_ROUTES) {
      expect(isPreloadThreadRoute(route)).toBe(true);
      expect(isPreloadFolderRoute(route)).toBe(route !== THREAD_ROUTE.text);
    }
    for (const invalid of [undefined, null, "thread.checkout", "checkout", {}, ["work"]]) {
      expect(isPreloadThreadRoute(invalid)).toBe(false);
      expect(isPreloadFolderRoute(invalid)).toBe(false);
    }
  });

  it("reports the native sidebar vibrancy capability through a fixed channel", async () => {
    const invoke = vi.fn().mockResolvedValue({
      sidebarVibrancySupported: true,
      liveBrowserSupported: true,
      liveSimulatorFrameSupported: true,
      liveAndroidFrameSupported: true,
    });
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await expect(bridge.getHostCapabilities?.()).resolves.toEqual({
      liveAndroidFrameSupported: true,
      liveBrowserSupported: true,
      liveSimulatorFrameSupported: true,
      sidebarVibrancySupported: true,
    });
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.hostCapabilities);
  });

  it("reports the hidden-inset window chrome only on macOS", () => {
    const ipc: IpcRendererPort = { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() };

    expect(createHostBridge(ipc, projectWindowCapability, undefined, "darwin").windowChrome).toBe(
      "hidden-inset",
    );
    expect(createHostBridge(ipc, projectWindowCapability, undefined, "win32").windowChrome).toBe(
      "system-frame",
    );
    expect(createHostBridge(ipc, projectWindowCapability, undefined, "linux").windowChrome).toBe(
      "system-frame",
    );
  });

  it("offers window capture only on macOS, through fixed channels", async () => {
    const ipc: IpcRendererPort = { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() };
    for (const platform of ["linux", "win32"] as const) {
      const bridge = createHostBridge(ipc, projectWindowCapability, undefined, platform);
      expect(bridge).not.toHaveProperty("listCaptureWindows");
      expect(bridge).not.toHaveProperty("captureWindow");
      expect(bridge).not.toHaveProperty("requestCaptureWindowPermission");
      expect(bridge).not.toHaveProperty("openFullDiskAccessSettings");
      expect(bridge).not.toHaveProperty("revealAppInFinder");
    }
    const bytes = new Uint8Array([137, 80, 78, 71]);
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ kind: "windows", windows: [{ id: "window:1:0", name: "Notes" }] })
      .mockResolvedValueOnce({ kind: "granted" })
      .mockResolvedValueOnce({ kind: "captured", name: "Notes", mimeType: "image/png", bytes })
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined);
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
      undefined,
      "darwin",
    );
    await expect(bridge.listCaptureWindows?.()).resolves.toEqual({
      kind: "windows",
      windows: [{ id: "window:1:0", name: "Notes" }],
    });
    await expect(bridge.requestCaptureWindowPermission?.()).resolves.toEqual({ kind: "granted" });
    await expect(bridge.captureWindow?.("window:1:0")).resolves.toEqual({
      kind: "captured",
      name: "Notes",
      mimeType: "image/png",
      bytes,
    });
    await bridge.openFullDiskAccessSettings?.();
    await bridge.revealAppInFinder?.();
    expect(invoke.mock.calls).toEqual([
      [IPC_CHANNELS.windowCaptureList],
      [IPC_CHANNELS.windowCapturePermission],
      [IPC_CHANNELS.windowCaptureTake, "window:1:0"],
      [IPC_CHANNELS.openFullDiskAccessSettings],
      [IPC_CHANNELS.revealAppInFinder],
    ]);
  });

  it("shows the data folder on macOS with a request that names no folder", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const ipc: IpcRendererPort = { invoke, on: vi.fn(), removeListener: vi.fn() };
    const linux = createHostBridge(ipc, projectWindowCapability, undefined, "linux");
    expect(linux).toHaveProperty("readDataFolder");
    expect(linux).not.toHaveProperty("revealDataFolder");
    const mac = createHostBridge(ipc, projectWindowCapability, undefined, "darwin");
    await mac.revealDataFolder?.();
    expect(invoke.mock.calls).toEqual([[IPC_CHANNELS.revealDataFolder]]);
  });

  it("refuses a window capture that is not in the agreed shape", async () => {
    const asked = vi.fn();
    const bridgeFor = (reply: unknown) =>
      createHostBridge(
        { invoke: asked.mockResolvedValue(reply), on: vi.fn(), removeListener: vi.fn() },
        projectWindowCapability,
        undefined,
        "darwin",
      );
    for (const reply of [
      { kind: "captured", name: "Notes", mimeType: "image/png", bytes: "text" },
      { kind: "captured", name: "Notes", mimeType: "image/png", bytes: new Uint8Array() },
      { kind: "captured", name: "Notes", mimeType: "text/html", bytes: new Uint8Array(3) },
      { kind: "something-else" },
      undefined,
    ]) {
      await expect(bridgeFor(reply).captureWindow?.("window:1:0")).rejects.toThrow(
        "Invalid window capture result.",
      );
    }
    await expect(
      bridgeFor({ kind: "windows", windows: [{ id: "x" }] }).listCaptureWindows?.(),
    ).rejects.toThrow("Invalid window capture list.");
    await expect(bridgeFor(undefined).captureWindow?.("")).rejects.toThrow(
      "Invalid window to capture.",
    );
  });

  it("shows the window why the keyring would not take a key, and hides any other store text", async () => {
    const advice =
      "keyring-advice: No keyring is running in your session, so Octant has nowhere to keep keys. Start one that provides Secret Service and unlock it, then try again. Octant notices it without a restart.";
    const failWith = (message: string) =>
      createHostBridge(
        {
          invoke: vi.fn(async () => {
            throw new Error(`Error invoking remote method 'x': Error: ${message}`);
          }),
          on: vi.fn(),
          removeListener: vi.fn(),
        },
        projectWindowCapability,
      )
        .addProviderApiKey("00000000-0000-4000-8000-000000000204", "test-key")
        .then(
          () => "resolved",
          (error: unknown) => (error instanceof Error ? error.message : String(error)),
        );
    await expect(failWith(advice)).resolves.toBe(advice.replace("keyring-advice: ", ""));
    await expect(failWith("secret-tool: Cannot autolaunch D-Bus")).resolves.toBe(
      "Octant could not update the provider API keys.",
    );
  });

  it("a renderer request made before the window is registered waits, then succeeds", async () => {
    let answerStartup: (answer: unknown) => void = () => undefined;
    const invoke = vi.fn((channel: string): Promise<unknown> =>
      channel === IPC_CHANNELS.windowStartup
        ? new Promise((resolve) => {
            answerStartup = resolve;
          })
        : Promise.resolve(undefined),
    );
    const exposeInMainWorld = vi.fn();
    const replaceLocation = vi.fn();
    installHostBridge(
      { exposeInMainWorld },
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
      undefined,
      "darwin",
      "00000000-0000-4000-8000-000000000201",
      false,
      undefined,
      false,
      false,
      replaceLocation,
    );
    const bridge = exposeInMainWorld.mock.calls[0]?.[1] as {
      readonly minimize: () => Promise<void>;
      readonly windowStarted: () => Promise<void>;
    };

    const request = bridge.minimize();
    const started = bridge.windowStarted();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([IPC_CHANNELS.windowStartup]);
    expect(replaceLocation).not.toHaveBeenCalled();

    answerStartup({ serverUrl: "http://127.0.0.1:13773/" });
    await expect(started).resolves.toBeUndefined();
    await expect(request).resolves.toBeUndefined();
    expect(replaceLocation).toHaveBeenCalledWith("http://127.0.0.1:13773/");
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([
      IPC_CHANNELS.windowStartup,
      IPC_CHANNELS.minimize,
    ]);
  });

  it("a renderer whose host fails to start shows the start failure and sends nothing", async () => {
    const invoke = vi.fn((channel: string): Promise<unknown> =>
      channel === IPC_CHANNELS.windowStartup
        ? Promise.reject(
            new Error("Error invoking remote method 'octant:window:startup': Error: secret detail"),
          )
        : Promise.resolve(undefined),
    );
    const exposeInMainWorld = vi.fn();
    const replaceLocation = vi.fn();
    installHostBridge(
      { exposeInMainWorld },
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
      undefined,
      "darwin",
      "00000000-0000-4000-8000-000000000201",
      false,
      undefined,
      false,
      false,
      replaceLocation,
    );
    const bridge = exposeInMainWorld.mock.calls[0]?.[1] as {
      readonly minimize: () => Promise<void>;
      readonly windowStarted: () => Promise<void>;
    };

    const request = bridge.minimize();
    await expect(bridge.windowStarted()).rejects.toThrow("Octant could not start.");
    await expect(request).rejects.toThrow("Octant could not start.");
    await expect(bridge.minimize()).rejects.toThrow("Octant could not start.");
    expect(invoke.mock.calls.map(([channel]) => channel)).toEqual([IPC_CHANNELS.windowStartup]);
    expect(replaceLocation).not.toHaveBeenCalled();
  });

  it("hands a window state and code links sent before the renderer listens to its first listener", () => {
    const listeners = new Map<string, Set<(event: unknown, value: unknown) => void>>();
    const send = (channel: string, value: unknown) => {
      for (const listener of listeners.get(channel) ?? []) listener(undefined, value);
    };
    const exposeInMainWorld = vi.fn();
    installHostBridge(
      { exposeInMainWorld },
      {
        invoke: vi.fn(async () => ({})),
        on: (channel, listener) => {
          const set = listeners.get(channel) ?? new Set();
          set.add(listener);
          listeners.set(channel, set);
        },
        removeListener: (channel, listener) => listeners.get(channel)?.delete(listener),
      },
      projectWindowCapability,
    );
    const bridge = exposeInMainWorld.mock.calls[0]?.[1] as {
      readonly subscribeWindowFullScreen: (listener: (fullScreen: boolean) => void) => () => void;
      readonly subscribeCodeDeepLinks: (listener: (target: unknown) => void) => () => void;
    };

    send(IPC_CHANNELS.windowFullScreen, false);
    send(IPC_CHANNELS.windowFullScreen, true);
    send(IPC_CHANNELS.desktopDeepLink, "first");
    send(IPC_CHANNELS.desktopDeepLink, "second");

    const fullScreen: boolean[] = [];
    bridge.subscribeWindowFullScreen((value) => fullScreen.push(value));
    expect(fullScreen).toEqual([true]);

    const links: unknown[] = [];
    const stop = bridge.subscribeCodeDeepLinks((target) => links.push(target));
    send(IPC_CHANNELS.desktopDeepLink, "third");
    expect(links).toEqual(["first", "second", "third"]);

    const later: unknown[] = [];
    bridge.subscribeCodeDeepLinks((target) => later.push(target));
    expect(later).toEqual([]);
    stop();
  });

  it("exposes only the accepted Octant host bridge", () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const ipc: IpcRendererPort = { invoke, on: vi.fn(), removeListener: vi.fn() };
    const exposeInMainWorld = vi.fn();
    const context: ContextBridgePort = { exposeInMainWorld };

    installHostBridge(
      context,
      ipc,
      projectWindowCapability,
      { kind: "project", projectId },
      "darwin",
      "00000000-0000-4000-8000-000000000201",
    );

    expect(exposeInMainWorld).toHaveBeenCalledOnce();
    const [key, bridge] = exposeInMainWorld.mock.calls[0] as [string, Record<string, unknown>];
    expect(key).toBe(HOST_BRIDGE_KEY);
    expect(Object.keys(bridge).sort()).toEqual([
      "acknowledgeCanvasPrototypeFrame",
      "acknowledgeWhatsNew",
      "addComputerThroughConnect",
      "addProviderApiKey",
      "agentAccessRequest",
      "answerCanvasPrototypeAppCall",
      "answerPairedComputerRelaySigning",
      "approveRemotePairingRequest",
      "attachBrowserSurface",
      "cancelCodeOperationApproval",
      "cancelDataFolderMove",
      "captureBrowserSurfacePreview",
      "captureWindow",
      "changeBackgroundHost",
      "checkComputerUseUpdates",
      "checkForAppUpdate",
      "checkManagedToolUpdates",
      "chooseDataFolder",
      "clearProviderCredential",
      "close",
      "closeBrowserExtensionPopup",
      "closeCanvasPrototype",
      "closeRemotePortForward",
      "closeSshHostSessionBrowser",
      "commandBrowserSurface",
      "denyRemotePairingRequest",
      "detachBrowserSurface",
      "disablePrivateListener",
      "discoverComputers",
      "downloadAppUpdate",
      "downloadThreadVideoArchive",
      "enablePrivateListener",
      "findInBrowserSurface",
      "forgetPairedComputer",
      "forgetRemoteServerPages",
      "getComputerUseStatus",
      "getDroppedFilePath",
      "getHostCapabilities",
      "getManagedToolsStatus",
      "getPrivateListenerStatus",
      "getRemoteAccessPaused",
      "getRemoteDeviceInventory",
      "getRemoteHostIdentityRecovery",
      "hubAdministrationRequest",
      "initialProjectTarget",
      "installAppUpdate",
      "installNightly",
      "listCaptureWindows",
      "listOpenInApplications",
      "listPairedComputers",
      "listProviderApiKeys",
      "listRemotePairingRequests",
      "localEnvironment",
      "maximizeOrRestore",
      "minimize",
      "mintRemotePairingTicket",
      "moveDataFolder",
      "moveProviderApiKey",
      "notifyAttention",
      "openBrowserExtensionPopup",
      "openBrowserExternal",
      "openCanvasPrototype",
      "openCodeCheckoutInApplication",
      "openCodeExternalEditor",
      "openComputerUsePermissionSettings",
      "openFullDiskAccessSettings",
      "openInNewWindow",
      "openNightly",
      "openRemotePortForward",
      "openRemoteServerPage",
      "openSshHostSessionBrowser",
      "openTerminalPathInApplication",
      "pairWithPairingCode",
      "popupNativeMenu",
      "prepareCanvasPrototypeSurface",
      "presentBrowser",
      "previewHandoff",
      "projectWindowCapability",
      "providerCredentialStatus",
      "providerDeviceSignIn",
      "readBackgroundHost",
      "readBackupRestore",
      "readBrowserSurfaceTabIcons",
      "readBundledWhatsNew",
      "readDataFolder",
      "readDiagnosticBuild",
      "readNightlyInstall",
      "reconcileExpiredRemoteDevices",
      "recoverRemoteHostIdentity",
      "refreshKeepAwakeStatus",
      "removeNightly",
      "removeProviderApiKey",
      "renameProviderApiKey",
      "renameRemoteDevice",
      "replaceProviderApiKey",
      "replyFilesClose",
      "replyWindowAsk",
      "requestCaptureWindowPermission",
      "requestCodeOperationApproval",
      "requestComputerUsePermissions",
      "requestPairedComputer",
      "requestQuit",
      "resetBounds",
      "resizeCanvasPrototype",
      "restartPrivateListener",
      "restoreBackup",
      "revealAppInFinder",
      "revealDataFolder",
      "revokeAllRemoteDevices",
      "revokeRemoteDevice",
      "rotateRemoteHostIdentity",
      "saveBrowserProofScreenshots",
      "saveSupportBundle",
      "selectBrowserSurfacePoint",
      "selectLocalPluginFolder",
      "selectProjectRoot",
      "selectProjectRoots",
      "selectRuntimeBinary",
      "selectSkillFolder",
      "selectStorageFolder",
      "selectWorktreeFolder",
      "sendCanvasPrototypeInput",
      "setActiveProviderApiKey",
      "setAppUpdateRing",
      "setApprovalSurfacePalette",
      "setAttentionBadge",
      "setAutomaticAppUpdateChecks",
      "setManagedToolAutomaticUpdates",
      "setMenuBarOpenThread",
      "setPairedComputerRouteOrder",
      "setProviderCredential",
      "setQuitShortcutSecondPress",
      "setRemoteAccessPaused",
      "setRemoteDeviceAccessLevel",
      "setRendererOverlayOpen",
      "setSidebarMaterialPreference",
      "setSidebarVibrancyMode",
      "setViewMenuShortcuts",
      "settlePairedComputer",
      "showMenuBarWindow",
      "subscribeAppUpdateState",
      "subscribeBrowserSurfaceFind",
      "subscribeBrowserSurfaceState",
      "subscribeCanvasPrototypeEvents",
      "subscribeCodeDeepLinks",
      "subscribeFilesCloseRequest",
      "subscribeKeepAwakeStatus",
      "subscribeMenuBarTask",
      "subscribeOpenSettings",
      "subscribeProjectWindowCapability",
      "subscribeQuitShortcutHint",
      "subscribeRemoteServerPageSigning",
      "subscribeResolvedGlassRefusal",
      "subscribeResolvedMaterial",
      "subscribeResolvedSidebarVibrancy",
      "subscribeStartNewAgent",
      "subscribeViewMenuCommand",
      "subscribeWindowActive",
      "subscribeWindowAskRequest",
      "subscribeWindowFullScreen",
      "tabBrowserSurface",
      "testComputerUse",
      "trashPreviousDataFolder",
      "undoAccessChangeNotice",
      "updateBrowserSurfaceBounds",
      "updateCodeOperationApprovalAnchor",
      "updateRemoteServerPreview",
      "windowChrome",
      "windowId",
      "windowStarted",
      "zoomBrowserSurface",
    ]);
    expect(bridge).not.toHaveProperty("invoke");
    expect(bridge).not.toHaveProperty("send");
    expect(bridge.projectWindowCapability).toBe(projectWindowCapability);
    expect(bridge.windowId).toBe("00000000-0000-4000-8000-000000000201");
    expect(bridge.initialProjectTarget).toEqual({ kind: "project", projectId });
    expect(Object.isFrozen(bridge.initialProjectTarget)).toBe(true);
    expect(JSON.stringify(bridge)).not.toContain("desktop-secret");
    expect(JSON.stringify(bridge)).not.toMatch(/resolve|getProviderCredential|private-value/i);
  });

  it("maps validated write-only credential operations to fixed channels", async () => {
    const providerInstanceId = "7d444840-9dc0-11d1-b245-5ffdce74fad2";
    const invoke = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce("stored");
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await bridge.setProviderCredential(providerInstanceId, "private-value");
    await expect(bridge.providerCredentialStatus(providerInstanceId)).resolves.toBe("stored");
    await bridge.clearProviderCredential(providerInstanceId);

    expect(invoke.mock.calls).toEqual([
      [IPC_CHANNELS.setProviderCredential, providerInstanceId, "private-value"],
      [IPC_CHANNELS.providerCredentialStatus, providerInstanceId],
      [IPC_CHANNELS.clearProviderCredential, providerInstanceId],
    ]);
    expect(JSON.stringify(bridge)).not.toContain("private-value");
  });

  it("rejects invalid credential requests before IPC and replaces raw failures", async () => {
    const providerInstanceId = "7d444840-9dc0-11d1-b245-5ffdce74fad2";
    const invoke = vi.fn().mockRejectedValue(new Error("private-value raw Keychain diagnostic"));
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await expect(bridge.setProviderCredential("not-a-uuid", "value")).rejects.toBeInstanceOf(
      TypeError,
    );
    await expect(bridge.setProviderCredential(providerInstanceId, "")).rejects.toBeInstanceOf(
      TypeError,
    );
    await expect(
      bridge.setProviderCredential(providerInstanceId, "x".repeat(12 * 1_024 + 1)),
    ).rejects.toBeInstanceOf(TypeError);
    expect(invoke).not.toHaveBeenCalled();

    const failure = await bridge
      .setProviderCredential(providerInstanceId, "private-value")
      .catch((error: unknown) => error);
    expect(String(failure)).not.toMatch(/private-value|Keychain/i);
  });

  it("takes an application's icon only as a small PNG picture", async () => {
    const icon = "data:image/png;base64,iVBORw0KGgo=";
    let answer: unknown;
    const bridge = createHostBridge(
      { invoke: vi.fn(async () => answer), on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );
    const finder = { id: "finder", label: "Finder", available: true };

    answer = [{ ...finder, icon }];
    expect(await bridge.listOpenInApplications()).toEqual([{ ...finder, icon }]);

    for (const refused of [
      { ...finder, icon: "file:///System/Library/CoreServices/Finder.app" },
      { ...finder, icon: "data:text/html;base64,PGgxPg==" },
      { ...finder, icon: `data:image/png;base64,${"A".repeat(256 * 1024)}` },
      { ...finder, path: "/System/Library/CoreServices/Finder.app" },
      { id: "finder", label: "Finder" },
    ]) {
      answer = [refused];
      await expect(bridge.listOpenInApplications()).rejects.toThrow(
        "invalid Open in application catalogue",
      );
    }
  });

  it("maps every operation to a fixed allowlisted channel", async () => {
    const invoke = vi.fn(async (channel: string) => {
      if (channel === IPC_CHANNELS.requestCodeOperationApproval) return undefined;
      if (channel === IPC_CHANNELS.listOpenInApplications) {
        return [{ id: "finder", label: "Finder", available: true }];
      }
      return { kind: "cancelled" };
    });
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await bridge.minimize();
    await bridge.maximizeOrRestore();
    await bridge.close();
    await bridge.resetBounds();
    await bridge.setSidebarMaterialPreference("opaque");
    await bridge.setSidebarMaterialPreference("system");
    await bridge.setSidebarVibrancyMode("off");
    await bridge.setSidebarVibrancyMode("subtle");
    await bridge.setSidebarVibrancyMode("strong");
    await bridge.selectProjectRoot("work");
    await bridge.selectProjectRoot("code");
    await bridge.selectLocalPluginFolder();
    await bridge.selectSkillFolder();
    await bridge.selectWorktreeFolder();
    await bridge.selectStorageFolder?.();
    await bridge.selectRuntimeBinary();
    await bridge.openCodeExternalEditor({
      threadId: "20000000-0000-4000-8000-000000000001",
      checkoutId: "30000000-0000-4000-8000-000000000001",
      fileId: "40000000-0000-4000-8000-000000000001",
      line: 12,
      column: 4,
    });
    await bridge.listOpenInApplications();
    await bridge.openCodeCheckoutInApplication({
      threadId: "20000000-0000-4000-8000-000000000001",
      applicationId: "finder",
    });
    await bridge.openInNewWindow({ kind: "project", projectId });
    await bridge.requestCodeOperationApproval({
      effect: {
        kind: "operation",
        command: {
          kind: "start-terminal",
          threadId: "20000000-0000-4000-8000-000000000001",
          checkoutId: "30000000-0000-4000-8000-000000000001",
          operationId: "50000000-0000-4000-8000-000000000001",
          terminalId: "60000000-0000-4000-8000-000000000001",
          columns: 100,
          rows: 30,
          credentialRefs: [],
        },
      },
    } as never);
    await bridge.updateCodeOperationApprovalAnchor({
      kind: "thread",
      projectId,
      threadId: "20000000-0000-4000-8000-000000000001",
      bounds: { x: 12, y: 400, width: 640, height: 96 },
    });
    await bridge.cancelCodeOperationApproval();

    expect(invoke.mock.calls).toEqual([
      [IPC_CHANNELS.minimize],
      [IPC_CHANNELS.maximizeOrRestore],
      [IPC_CHANNELS.close],
      [IPC_CHANNELS.resetBounds],
      [IPC_CHANNELS.sidebarMaterialPreference, "opaque"],
      [IPC_CHANNELS.sidebarMaterialPreference, "system"],
      [IPC_CHANNELS.sidebarVibrancyMode, "off"],
      [IPC_CHANNELS.sidebarVibrancyMode, "subtle"],
      [IPC_CHANNELS.sidebarVibrancyMode, "strong"],
      [IPC_CHANNELS.selectProjectRoot, "work"],
      [IPC_CHANNELS.selectProjectRoot, "code"],
      [IPC_CHANNELS.selectLocalPluginFolder],
      [IPC_CHANNELS.selectSkillFolder],
      [IPC_CHANNELS.selectWorktreeFolder],
      [IPC_CHANNELS.selectStorageFolder],
      [IPC_CHANNELS.selectRuntimeBinary],
      [
        IPC_CHANNELS.openCodeExternalEditor,
        {
          threadId: "20000000-0000-4000-8000-000000000001",
          checkoutId: "30000000-0000-4000-8000-000000000001",
          fileId: "40000000-0000-4000-8000-000000000001",
          line: 12,
          column: 4,
        },
      ],
      [IPC_CHANNELS.listOpenInApplications],
      [
        IPC_CHANNELS.openCodeCheckoutInApplication,
        {
          threadId: "20000000-0000-4000-8000-000000000001",
          applicationId: "finder",
        },
      ],
      [IPC_CHANNELS.openInNewWindow, { kind: "project", projectId }],
      [
        IPC_CHANNELS.requestCodeOperationApproval,
        {
          effect: {
            kind: "operation",
            command: {
              kind: "start-terminal",
              threadId: "20000000-0000-4000-8000-000000000001",
              checkoutId: "30000000-0000-4000-8000-000000000001",
              operationId: "50000000-0000-4000-8000-000000000001",
              terminalId: "60000000-0000-4000-8000-000000000001",
              columns: 100,
              rows: 30,
              credentialRefs: [],
            },
          },
        },
      ],
      [
        IPC_CHANNELS.updateCodeOperationApprovalAnchor,
        {
          kind: "thread",
          projectId,
          threadId: "20000000-0000-4000-8000-000000000001",
          bounds: { x: 12, y: 400, width: 640, height: 96 },
        },
      ],
      [IPC_CHANNELS.cancelCodeOperationApproval],
    ]);
  });

  it("maps attention notifications and the badge, rejecting malformed ones before IPC", async () => {
    const invoke = vi.fn(async () => undefined);
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await bridge.notifyAttention({ reason: "turn-finished", threadTitle: "Diff pane" });
    await bridge.notifyAttention({ reason: "follow-up-due", threadTitle: "Renewal prep" });
    await bridge.notifyAttention({ reason: "turn-failed", threadTitle: "Parser" });
    await bridge.notifyAttention({ reason: "usage-limited", threadTitle: "Parser", silent: true });
    await bridge.setAttentionBadge(3);

    expect(invoke.mock.calls).toEqual([
      [IPC_CHANNELS.attentionNotify, { reason: "turn-finished", threadTitle: "Diff pane" }],
      [IPC_CHANNELS.attentionNotify, { reason: "follow-up-due", threadTitle: "Renewal prep" }],
      [IPC_CHANNELS.attentionNotify, { reason: "turn-failed", threadTitle: "Parser" }],
      [
        IPC_CHANNELS.attentionNotify,
        { reason: "usage-limited", threadTitle: "Parser", silent: true },
      ],
      [IPC_CHANNELS.attentionBadge, 3],
    ]);

    invoke.mockClear();
    await expect(
      bridge.notifyAttention({ reason: "shipped" as never, threadTitle: "Diff pane" }),
    ).rejects.toThrow(TypeError);
    await expect(
      bridge.notifyAttention({ reason: "turn-finished", threadTitle: " " }),
    ).rejects.toThrow(TypeError);
    await expect(
      bridge.notifyAttention({
        reason: "turn-failed",
        threadTitle: "Parser",
        silent: false as never,
      }),
    ).rejects.toThrow(TypeError);
    await expect(bridge.setAttentionBadge(Number.NaN)).rejects.toThrow(TypeError);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("rejects malformed Project window targets before IPC", async () => {
    const invoke = vi.fn();
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    for (const target of [
      { kind: "project", projectId: "not-a-uuid" },
      { kind: "project", projectId, extra: true },
      { kind: "thread", projectId },
      null,
    ]) {
      await expect(bridge.openInNewWindow(target as never)).rejects.toBeInstanceOf(TypeError);
    }
    expect(invoke).not.toHaveBeenCalled();
  });

  it("rejects preview handoff requests that leak a path or kind before IPC", async () => {
    const invoke = vi.fn();
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );
    const target = {
      targetId: "20000000-0000-4000-8000-000000000001",
      projectId,
      hostId: "30000000-0000-4000-8000-000000000001",
      kind: "artifact-version",
      opaqueRef: "opaque-ref-token-1",
      displayName: "notes.md",
    };

    for (const request of [
      { target: { ...target, opaqueRef: "folder/notes.md" }, kind: "quick-look" },
      { target: { ...target, displayName: "../notes.md" }, kind: "quick-look" },
      { target: { ...target, targetId: "not-a-uuid" }, kind: "quick-look" },
      { target, kind: "shell-open" },
      { target, kind: "quick-look", path: "/host/secret" },
    ]) {
      expect(() => bridge.previewHandoff(request as never)).toThrow(TypeError);
    }
    expect(invoke).not.toHaveBeenCalled();
  });

  it("keeps storage receipts distinct from plugin receipts and rejects raw paths", async () => {
    const answer = { kind: "selected", displayName: "Reports", receiptId: projectId };
    const invoke = vi.fn().mockResolvedValue(answer);
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );
    expect(await bridge.selectStorageFolder?.()).toEqual(answer);
    await expect(bridge.selectLocalPluginFolder()).rejects.toThrow(TypeError);
    invoke.mockResolvedValueOnce({ ...answer, receiptId: "S".repeat(43) });
    await expect(bridge.selectStorageFolder?.()).rejects.toThrow(TypeError);
    invoke.mockResolvedValueOnce({ ...answer, path: "/raw/path" });
    await expect(bridge.selectStorageFolder?.()).rejects.toThrow(TypeError);
  });

  it("validates Project type and strictly decodes a frozen receipt-only result", async () => {
    const receiptId = "R".repeat(43);
    const invoke = vi.fn().mockResolvedValue({ kind: "selected", receiptId, displayName: "repo" });
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    const selected = await bridge.selectProjectRoot("code");
    expect(selected).toEqual({ kind: "selected", receiptId, displayName: "repo" });
    expect(Object.isFrozen(selected)).toBe(true);

    invoke.mockResolvedValueOnce({ kind: "cancelled" });
    const cancelled = await bridge.selectProjectRoot("work");
    expect(cancelled).toEqual({ kind: "cancelled" });
    expect(Object.isFrozen(cancelled)).toBe(true);

    for (const invalidType of ["chat", "unknown", undefined]) {
      await expect(bridge.selectProjectRoot(invalidType as never)).rejects.toBeInstanceOf(
        TypeError,
      );
    }
    invoke.mockResolvedValueOnce({ kind: "selected", receiptId, path: "/private/raw" });
    await expect(bridge.selectProjectRoot("work")).rejects.toBeInstanceOf(TypeError);
  });

  it("asks for several folders on the same channel and passes on only their names and receipts", async () => {
    const receiptId = "R".repeat(43);
    const invoke = vi.fn().mockResolvedValue({
      kind: "selected-several",
      folders: [{ receiptId, displayName: "api" }],
      unavailable: ["locked"],
    });
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    const selected = await bridge.selectProjectRoots("code");
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.selectProjectRoot, "code", "several");
    expect(selected).toEqual({
      kind: "selected-several",
      folders: [{ receiptId, displayName: "api" }],
      unavailable: ["locked"],
    });
    expect(Object.isFrozen(selected)).toBe(true);

    for (const leaked of [
      {
        kind: "selected-several",
        folders: [{ receiptId, displayName: "/private/api" }],
        unavailable: [],
      },
      { kind: "selected-several", folders: [], unavailable: ["/private/locked"] },
      {
        kind: "selected-several",
        folders: [{ receiptId, displayName: "api", path: "/x" }],
        unavailable: [],
      },
    ]) {
      invoke.mockResolvedValueOnce(leaked);
      await expect(bridge.selectProjectRoots("code")).rejects.toBeInstanceOf(TypeError);
    }

    invoke.mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'octant:project:select-root': Error: Choose at most 64 folders at a time.",
      ),
    );
    await expect(bridge.selectProjectRoots("code")).rejects.toThrow(
      /^Choose at most 64 folders at a time\.$/,
    );
  });

  it("restores allowlisted picker guidance across the IPC error boundary", async () => {
    const invoke = vi
      .fn()
      .mockRejectedValue(
        new Error(
          "Error invoking remote method 'octant:project:select-root': Error: Choose an accessible directory.",
        ),
      );
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await expect(bridge.selectProjectRoot("code")).rejects.toThrow(
      /^Choose an accessible directory\.$/,
    );

    invoke.mockRejectedValueOnce(
      new Error(
        "Error invoking remote method 'octant:project:select-root': Error: Choose an accessible directory.",
      ),
    );
    await expect(bridge.selectProjectRoot("work")).rejects.toThrow(
      /^Choose an accessible directory\.$/,
    );

    const unrelated = new Error("Octant could not validate the selected Project root.");
    invoke.mockRejectedValueOnce(unrelated);
    await expect(bridge.selectProjectRoot("work")).rejects.toBe(unrelated);
  });

  it("rejects arbitrary material preferences before IPC", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await expect(
      bridge.setSidebarMaterialPreference("translucent" as never),
    ).rejects.toBeInstanceOf(TypeError);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("rejects arbitrary vibrancy modes before IPC", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await expect(bridge.setSidebarVibrancyMode("vibrant" as never)).rejects.toBeInstanceOf(
      TypeError,
    );
    expect(invoke).not.toHaveBeenCalled();
  });

  it("strictly decodes the window identity from the Electron launch arguments", () => {
    const windowId = "00000000-0000-4000-8000-000000000201";
    expect(
      decodeWindowIdArgument([
        "/Applications/Octant.app/Contents/MacOS/Octant",
        `--octant-window-id=${windowId}`,
      ]),
    ).toBe(windowId);
    for (const args of [
      [],
      ["--octant-window-id=not-a-window"],
      [`--octant-window-id=${windowId}`, `--octant-window-id=${"1".repeat(36)}`],
    ]) {
      expect(() => decodeWindowIdArgument(args)).toThrow(TypeError);
    }
  });

  it("strictly decodes one scoped capability from the Electron launch arguments", () => {
    expect(
      decodeProjectWindowCapability([
        "/Applications/Octant.app/Contents/MacOS/Octant",
        `--octant-project-capability=${projectWindowCapability}`,
      ]),
    ).toBe(projectWindowCapability);
    for (const args of [
      [],
      ["--octant-project-capability=short"],
      [
        `--octant-project-capability=${projectWindowCapability}`,
        `--octant-project-capability=${"D".repeat(43)}`,
      ],
    ]) {
      expect(() => decodeProjectWindowCapability(args)).toThrow(TypeError);
    }
  });

  it("strictly decodes an optional one-time Project target argument", () => {
    expect(decodeInitialProjectTarget([])).toBeUndefined();
    const target = decodeInitialProjectTarget([`--octant-initial-project-id=${projectId}`]);
    expect(target).toEqual({ kind: "project", projectId });
    expect(Object.isFrozen(target)).toBe(true);
    expect(
      decodeInitialProjectTarget([
        `--octant-initial-project-id=${projectId}`,
        "--octant-initial-thread-mode=code",
        "--octant-initial-thread-id=00000000-0000-4000-8000-000000000204",
      ]),
    ).toEqual({
      kind: "project-thread",
      projectId,
      mode: "code",
      threadId: "00000000-0000-4000-8000-000000000204",
    });

    for (const args of [
      ["--octant-initial-project-id=not-a-uuid"],
      [
        "--octant-initial-thread-mode=code",
        "--octant-initial-thread-id=00000000-0000-4000-8000-000000000204",
      ],
      [`--octant-initial-project-id=${projectId}`, `--octant-initial-project-id=${projectId}`],
    ]) {
      expect(() => decodeInitialProjectTarget(args)).toThrow(TypeError);
    }
  });

  it("rejects invalid material payloads and removes only its own subscription", () => {
    let registered: ((event: unknown, material: unknown) => void) | undefined;
    const ipc: IpcRendererPort = {
      invoke: vi.fn(),
      on: vi.fn((_channel, listener) => {
        registered = listener;
      }),
      removeListener: vi.fn(),
    };
    const listener = vi.fn();
    const unsubscribe = createHostBridge(ipc, projectWindowCapability).subscribeResolvedMaterial(
      listener,
    );

    registered?.({}, "translucent");
    registered?.({}, "glass");
    registered?.({}, { material: "opaque" });
    registered?.({}, "opaque");

    expect(listener.mock.calls).toEqual([["translucent"], ["opaque"]]);
    unsubscribe();
    expect(ipc.removeListener).toHaveBeenCalledWith(IPC_CHANNELS.resolvedMaterial, registered);
  });

  it("relays only an honest native window material report and removes only its own subscription", () => {
    let registered: ((event: unknown, vibrancy: unknown) => void) | undefined;
    const ipc: IpcRendererPort = {
      invoke: vi.fn(),
      on: vi.fn((_channel, listener) => {
        registered = listener;
      }),
      removeListener: vi.fn(),
    };
    const listener = vi.fn();
    const unsubscribe = createHostBridge(
      ipc,
      projectWindowCapability,
    ).subscribeResolvedSidebarVibrancy(listener);

    registered?.({}, "sidebar");
    registered?.({}, "glass");
    registered?.({}, "mica");
    registered?.({}, "under-window");
    registered?.({}, "acrylic");
    registered?.({}, { vibrancy: "sidebar" });
    registered?.({}, undefined);
    registered?.({}, null);

    expect(listener.mock.calls).toEqual([["sidebar"], ["glass"], ["mica"], [null]]);
    unsubscribe();
    expect(ipc.removeListener).toHaveBeenCalledWith(
      IPC_CHANNELS.resolvedSidebarVibrancy,
      registered,
    );
  });

  it("passes on only a known reason for refusing Glass, or none", () => {
    let registered: ((event: unknown, value: unknown) => void) | undefined;
    const ipc: IpcRendererPort = {
      invoke: vi.fn(),
      on: vi.fn((_channel, listener) => {
        registered = listener;
      }),
      removeListener: vi.fn(),
    };
    const listener = vi.fn();
    const unsubscribe = createHostBridge(
      ipc,
      projectWindowCapability,
    ).subscribeResolvedGlassRefusal(listener);

    registered?.({}, "reduced-transparency");
    registered?.({}, "the Mac is sad");
    registered?.({}, { reason: "thermal-pressure" });
    registered?.({}, undefined);
    registered?.({}, null);

    expect(listener.mock.calls).toEqual([["reduced-transparency"], [null]]);
    unsubscribe();
    expect(ipc.removeListener).toHaveBeenCalledWith(IPC_CHANNELS.resolvedGlassRefusal, registered);
  });

  it("relays what the window's prototypes report on the channel the main process sends it on", () => {
    let registered: ((event: unknown, value: unknown) => void) | undefined;
    const ipc: IpcRendererPort = {
      invoke: vi.fn(),
      on: vi.fn((_channel, listener) => {
        registered = listener;
      }),
      removeListener: vi.fn(),
    };
    const listener = vi.fn();
    const unsubscribe = createHostBridge(
      ipc,
      projectWindowCapability,
    ).subscribeCanvasPrototypeEvents(listener);
    expect(ipc.on).toHaveBeenCalledWith(IPC_CHANNELS.canvasPrototypeEvent, registered);
    registered?.({}, { kind: "gone", surfaceId: "s" });
    expect(listener).toHaveBeenCalledWith({ kind: "gone", surfaceId: "s" });
    unsubscribe();
    expect(ipc.removeListener).toHaveBeenCalledWith(IPC_CHANNELS.canvasPrototypeEvent, registered);
  });

  it("reports a malformed answer to opening a prototype as a refusal", async () => {
    const invoke = vi.fn(async () => ({ status: "open" }));
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );
    const request = { surfaceId: "s", src: "x", width: 1, height: 1, scaleFactor: 1 };
    await expect(bridge.openCanvasPrototype(request)).resolves.toEqual({ status: "open" });
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.canvasPrototypeOpen, request);
    for (const malformed of [undefined, "open", { status: "opened" }]) {
      invoke.mockResolvedValueOnce(malformed as never);
      await expect(bridge.openCanvasPrototype(request)).resolves.toMatchObject({
        status: "refused",
      });
    }
  });

  it("asks the main process to prepare the prototype surface and reports a malformed answer as unavailable", async () => {
    const invoke = vi.fn(async () => ({ status: "ready" }));
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );
    await expect(bridge.prepareCanvasPrototypeSurface()).resolves.toEqual({ status: "ready" });
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.canvasPrototypeSurface);

    invoke.mockResolvedValueOnce({ status: "unavailable", reason: "Closed for repairs." } as never);
    await expect(bridge.prepareCanvasPrototypeSurface()).resolves.toEqual({
      status: "unavailable",
      reason: "Closed for repairs.",
    });
    for (const malformed of [undefined, "ready", { status: "ok" }, { status: "ready-ish" }]) {
      invoke.mockResolvedValueOnce(malformed as never);
      await expect(bridge.prepareCanvasPrototypeSurface()).resolves.toMatchObject({
        status: "unavailable",
      });
    }
  });

  it("relays only a valid replacement Project window capability", () => {
    let registered: ((event: unknown, capability: unknown) => void) | undefined;
    const ipc: IpcRendererPort = {
      invoke: vi.fn().mockResolvedValue(projectWindowCapability),
      on: vi.fn((_channel, listener) => {
        registered = listener;
      }),
      removeListener: vi.fn(),
    };
    const listener = vi.fn();
    const unsubscribe = createHostBridge(
      ipc,
      projectWindowCapability,
    ).subscribeProjectWindowCapability(listener);

    registered?.({}, "short");
    registered?.({}, { capability: "D".repeat(43) });
    registered?.({}, "D".repeat(43));

    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith("D".repeat(43));
    unsubscribe();
    expect(ipc.removeListener).toHaveBeenCalledWith(
      IPC_CHANNELS.projectWindowCapability,
      registered,
    );
  });

  it("replays the current Project window capability when replacement preceded subscription", async () => {
    const replacement = "D".repeat(43);
    const ipc: IpcRendererPort = {
      invoke: vi.fn().mockResolvedValue(replacement),
      on: vi.fn(),
      removeListener: vi.fn(),
    };
    const listener = vi.fn();

    createHostBridge(ipc, projectWindowCapability).subscribeProjectWindowCapability(listener);

    await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(replacement));
    expect(ipc.invoke).toHaveBeenCalledWith(IPC_CHANNELS.projectWindowCapability);
  });

  it("forwards menu-bar start-new-agent events without exposing IPC", () => {
    let registered: ((event: unknown) => void) | undefined;
    const ipc: IpcRendererPort = {
      invoke: vi.fn(),
      on: vi.fn((_channel, listener) => {
        registered = listener as (event: unknown) => void;
      }),
      removeListener: vi.fn(),
    };
    const listener = vi.fn();
    const unsubscribe = createHostBridge(ipc, projectWindowCapability).subscribeStartNewAgent(
      listener,
    );

    registered?.({});
    unsubscribe();

    expect(listener).toHaveBeenCalledOnce();
    expect(ipc.on).toHaveBeenCalledWith(IPC_CHANNELS.startNewAgent, registered);
    expect(ipc.removeListener).toHaveBeenCalledWith(IPC_CHANNELS.startNewAgent, registered);
  });

  it("forwards only a Navigator status word after the optional recent threads", async () => {
    const invoke = vi.fn();
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );
    for (const invalid of ["unknown", "working ", null, 1, { status: "idle", text: "private" }]) {
      await expect(bridge.setMenuBarOpenThread(null, [], invalid as never)).rejects.toThrow(
        TypeError,
      );
    }
    expect(invoke).not.toHaveBeenCalled();
    for (const status of [
      "idle",
      "needs-you",
      "working",
      "failed",
      "unread",
      "unsupported",
    ] as const) {
      await bridge.setMenuBarOpenThread(null, undefined, status);
      expect(invoke).toHaveBeenLastCalledWith(
        IPC_CHANNELS.menuBarOpenThread,
        null,
        undefined,
        status,
      );
    }
    const thread = { mode: "work", threadId: "thread-a" } as const;
    await bridge.setMenuBarOpenThread(thread, [{ ...thread, title: "Review\nplan" }], "working");
    expect(invoke).toHaveBeenLastCalledWith(
      IPC_CHANNELS.menuBarOpenThread,
      thread,
      [{ ...thread, title: "Review plan" }],
      "working",
    );
  });

  it("publishes bounded menu tasks and ignores malformed task activations", async () => {
    let receive: ((event: unknown, value: unknown) => void) | undefined;
    const ipc: IpcRendererPort = {
      invoke: vi.fn(),
      on: vi.fn((_channel, listener) => {
        receive = listener as typeof receive;
      }),
      removeListener: vi.fn(),
    };
    const bridge = createHostBridge(ipc, projectWindowCapability);
    await bridge.setMenuBarOpenThread({ mode: "work", threadId: "thread-a" });
    expect(ipc.invoke).toHaveBeenCalledWith(IPC_CHANNELS.menuBarOpenThread, {
      mode: "work",
      threadId: "thread-a",
    });
    const recent = { mode: "work", threadId: "a", title: "Review\nplan" } as const;
    await bridge.setMenuBarOpenThread(null, [recent]);
    expect(ipc.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.menuBarOpenThread, null, [
      { ...recent, title: "Review plan" },
    ]);
    await expect(bridge.setMenuBarOpenThread(null, [recent, recent, recent])).rejects.toThrow();
    await expect(
      bridge.setMenuBarOpenThread(null, [{ ...recent, title: "a".repeat(201) }]),
    ).rejects.toThrow();
    const unexpected = { ...recent, destination: "providers" };
    await expect(bridge.setMenuBarOpenThread(null, [unexpected])).rejects.toThrow();
    await bridge.setMenuBarOpenThread(null);
    expect(ipc.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.menuBarOpenThread, null);
    await bridge.showMenuBarWindow();
    expect(ipc.invoke).toHaveBeenLastCalledWith(IPC_CHANNELS.showMenuBarWindow);
    const listener = vi.fn();
    const unsubscribe = bridge.subscribeMenuBarTask(listener);
    receive?.({}, { mode: "unknown", threadId: "a" });
    receive?.({}, { mode: "work", threadId: "" });
    receive?.({}, { mode: "work", threadId: "a".repeat(129) });
    receive?.({}, { destination: "unknown" });
    receive?.({}, { destination: "inbox", mode: "code", threadId: "a" });
    receive?.({}, { destination: "navigator", status: "working" });
    receive?.({}, { destination: "quick-navigator", prompt: "extra" });
    expect(listener).not.toHaveBeenCalled();
    receive?.({}, { mode: "work", threadId: "thread-a" });
    expect(listener).toHaveBeenCalledExactlyOnceWith({ mode: "work", threadId: "thread-a" });
    for (const destination of [
      "search-threads",
      "providers",
      "inbox",
      "navigator",
      "quick-navigator",
    ]) {
      receive?.({}, { destination });
      expect(listener).toHaveBeenLastCalledWith({ destination });
    }
    unsubscribe();
    expect(ipc.removeListener).toHaveBeenCalledWith(IPC_CHANNELS.menuBarTask, receive);
    await expect(bridge.setMenuBarOpenThread({ mode: "work", threadId: "" })).rejects.toThrow();
  });

  it("forwards native Settings menu events without exposing IPC", () => {
    let registered: ((event: unknown) => void) | undefined;
    const ipc: IpcRendererPort = {
      invoke: vi.fn(),
      on: vi.fn((_channel, listener) => {
        registered = listener as (event: unknown) => void;
      }),
      removeListener: vi.fn(),
    };
    const listener = vi.fn();
    const unsubscribe = createHostBridge(ipc, projectWindowCapability).subscribeOpenSettings(
      listener,
    );

    registered?.({});
    unsubscribe();

    expect(listener).toHaveBeenCalledOnce();
    expect(ipc.on).toHaveBeenCalledWith(IPC_CHANNELS.openSettings, registered);
    expect(ipc.removeListener).toHaveBeenCalledWith(IPC_CHANNELS.openSettings, registered);
  });

  it("forwards only the View menu's own commands and reports the sidebar chord as plain text", () => {
    let registered: ((event: unknown, value: unknown) => void) | undefined;
    const ipc: IpcRendererPort = {
      invoke: vi.fn(async () => undefined),
      on: vi.fn((_channel, listener) => {
        registered = listener as (event: unknown, value: unknown) => void;
      }),
      removeListener: vi.fn(),
    };
    const bridge = createHostBridge(ipc, projectWindowCapability);
    const listener = vi.fn();
    const unsubscribe = bridge.subscribeViewMenuCommand(listener);

    registered?.({}, "toggle-terminal");
    registered?.({}, "toggle-environment");
    registered?.({}, "reload");
    registered?.({}, { command: "toggle-sidebar" });
    unsubscribe();
    bridge.setViewMenuShortcuts({ "toggle-sidebar": "Mod+\\" });

    expect(listener.mock.calls).toEqual([["toggle-terminal"], ["toggle-environment"]]);
    expect(ipc.on).toHaveBeenCalledWith(IPC_CHANNELS.viewMenuCommand, registered);
    expect(ipc.removeListener).toHaveBeenCalledWith(IPC_CHANNELS.viewMenuCommand, registered);
    expect(ipc.invoke).toHaveBeenCalledWith(IPC_CHANNELS.viewMenuShortcuts, {
      "toggle-sidebar": "Mod+\\",
    });
  });

  it("tells the main process whether the quit shortcut needs a second press, as a plain boolean", () => {
    const ipc: IpcRendererPort = {
      invoke: vi.fn(async () => undefined),
      on: vi.fn(),
      removeListener: vi.fn(),
    };
    const bridge = createHostBridge(ipc, projectWindowCapability);

    bridge.setQuitShortcutSecondPress(false);
    bridge.setQuitShortcutSecondPress("no" as never);

    expect(ipc.invoke).toHaveBeenNthCalledWith(1, IPC_CHANNELS.quitShortcutSecondPress, false);
    // Anything but an explicit false keeps the guard: the safe reading.
    expect(ipc.invoke).toHaveBeenNthCalledWith(2, IPC_CHANNELS.quitShortcutSecondPress, true);
  });

  it("forwards the quit shortcut hint through its fixed channel", () => {
    let registered: ((event: unknown) => void) | undefined;
    const ipc: IpcRendererPort = {
      invoke: vi.fn(),
      on: vi.fn((_channel, listener) => {
        registered = listener as (event: unknown) => void;
      }),
      removeListener: vi.fn(),
    };
    const listener = vi.fn();
    const unsubscribe = createHostBridge(ipc, projectWindowCapability).subscribeQuitShortcutHint(
      listener,
    );

    registered?.({});
    unsubscribe();

    expect(listener).toHaveBeenCalledOnce();
    expect(ipc.on).toHaveBeenCalledWith(IPC_CHANNELS.quitShortcutHint, registered);
    expect(ipc.removeListener).toHaveBeenCalledWith(IPC_CHANNELS.quitShortcutHint, registered);
  });

  it("maps private listener status and enable/disable through fixed channels without secrets", async () => {
    const disabled = {
      enabled: false,
      state: "disabled",
      hostname: null,
      port: null,
      origin: null,
      exposureClass: null,
      certificateFingerprint: null,
      certificateReady: false,
      certificateSource: null,
      tlsPin: null,
    };
    const ready = {
      enabled: true,
      state: "ready",
      hostname: "192.168.1.20",
      port: 9443,
      origin: "https://192.168.1.20:9443",
      exposureClass: "lan-private",
      certificateFingerprint: "ab".repeat(32),
      certificateReady: true,
      certificateSource: "pasted",
      tlsPin: null,
    };
    const invoke = vi
      .fn()
      .mockResolvedValueOnce(disabled)
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce(disabled);
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await expect(bridge.getPrivateListenerStatus?.()).resolves.toEqual(disabled);
    await expect(
      bridge.enablePrivateListener?.({
        hostname: "192.168.1.20",
        port: 9443,
        origin: "https://192.168.1.20:9443",
        certificatePem: "-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----",
        privateKeyPem: "-----BEGIN PRIVATE KEY-----\nDEF\n-----END PRIVATE KEY-----",
        localConfirmation: true,
      }),
    ).resolves.toEqual(ready);
    await expect(bridge.disablePrivateListener?.()).resolves.toEqual(disabled);

    expect(invoke.mock.calls).toEqual([
      [IPC_CHANNELS.privateListenerStatus],
      [
        IPC_CHANNELS.privateListenerEnable,
        {
          hostname: "192.168.1.20",
          port: 9443,
          origin: "https://192.168.1.20:9443",
          certificatePem: "-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----",
          privateKeyPem: "-----BEGIN PRIVATE KEY-----\nDEF\n-----END PRIVATE KEY-----",
          localConfirmation: true,
        },
      ],
      [IPC_CHANNELS.privateListenerDisable],
    ]);
    expect(JSON.stringify(ready)).not.toMatch(/BEGIN PRIVATE KEY|private-value/i);
  });

  it("asks for a self-made certificate by sending neither PEM, and refuses only one of them", async () => {
    const ready = {
      enabled: true,
      state: "ready",
      hostname: "192.168.1.20",
      port: 9443,
      origin: "https://192.168.1.20:9443",
      exposureClass: "lan-private",
      certificateFingerprint: "ab".repeat(32),
      certificateReady: true,
      certificateSource: "self-made",
      tlsPin: `sha256-${"Q".repeat(42)}A`,
    };
    const invoke = vi.fn().mockResolvedValue(ready);
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );
    const endpoint = {
      hostname: "192.168.1.20",
      port: 9443,
      origin: "https://192.168.1.20:9443",
      localConfirmation: true,
    } as const;

    await expect(bridge.enablePrivateListener?.(endpoint)).resolves.toEqual(ready);
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.privateListenerEnable, endpoint);

    invoke.mockClear();
    await expect(
      bridge.enablePrivateListener?.({
        ...endpoint,
        certificatePem: undefined,
        privateKeyPem: undefined,
      }),
    ).resolves.toEqual(ready);
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.privateListenerEnable, endpoint);

    invoke.mockClear();
    await expect(
      bridge.enablePrivateListener?.({
        ...endpoint,
        certificatePem: "cert",
      } as unknown as typeof endpoint),
    ).rejects.toBeInstanceOf(TypeError);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("hands Settings a self-made listener's key pin and refuses a malformed one", async () => {
    const tlsPin = `sha256-${"Q".repeat(42)}A`;
    const selfMade = {
      enabled: true,
      state: "ready",
      hostname: "100.101.102.103",
      port: 8443,
      origin: "https://100.101.102.103:8443",
      exposureClass: "tailscale",
      certificateFingerprint: "ab".repeat(32),
      certificateReady: true,
      certificateSource: "self-made",
      tlsPin,
    };
    const invoke = vi
      .fn()
      .mockResolvedValueOnce(selfMade)
      .mockResolvedValueOnce({ ...selfMade, tlsPin: "sha512-abc" });
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await expect(bridge.getPrivateListenerStatus?.()).resolves.toEqual(selfMade);
    await expect(bridge.getPrivateListenerStatus?.()).rejects.toThrow();
  });

  it("rejects invalid private listener enable requests before IPC and sanitizes failures", async () => {
    const invoke = vi.fn().mockRejectedValue(new Error("private PEM diagnostic"));
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await expect(
      bridge.enablePrivateListener?.({
        hostname: "192.168.1.20",
        port: 9443,
        origin: "https://192.168.1.20:9443",
        certificatePem: "",
        privateKeyPem: "key",
        localConfirmation: true,
      }),
    ).rejects.toBeInstanceOf(TypeError);
    expect(invoke).not.toHaveBeenCalled();

    const failure = await bridge
      .enablePrivateListener?.({
        hostname: "192.168.1.20",
        port: 9443,
        origin: "https://192.168.1.20:9443",
        certificatePem: "cert",
        privateKeyPem: "key",
        localConfirmation: true,
      })
      .catch((error: Error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(String(failure)).toContain("could not enable the private listener");
    expect(String(failure)).not.toContain("PEM");
  });

  it("maps local pairing and device inventory controls without exposing key material", async () => {
    const ticketId = "11111111-1111-4111-8111-111111111111";
    const deviceId = "22222222-2222-4222-8222-222222222222";
    const device = {
      hostId: "33333333-3333-4333-8333-333333333333",
      deviceId,
      deviceKeyFingerprint: "a".repeat(64),
      deviceLabel: "Safari",
      origin: "https://mac.example.test",
      protocolFloor: 1,
      credentialGeneration: 1,
      createdAt: "2026-08-01T10:00:00.000Z",
      expiresAt: "2026-10-30T10:00:00.000Z",
      lastSeenAt: "2026-08-01T10:00:00.000Z",
      state: "active",
    };
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({
        ticketId,
        ticketProof: "p".repeat(43),
        expiresAt: 1_785_000_000_000,
        sourceClass: "lan-private",
      })
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce({ decision: "approved", device })
      .mockResolvedValueOnce({ decision: "denied" })
      .mockResolvedValueOnce([device])
      .mockResolvedValueOnce(device)
      .mockResolvedValue({
        commandId: "44444444-4444-4444-8444-444444444444",
        result: "applied",
        occurredAt: "2026-08-01T10:00:00.000Z",
      });
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );

    await expect(bridge.mintRemotePairingTicket?.("lan-private")).resolves.toMatchObject({
      ticketId,
      sourceClass: "lan-private",
    });
    await expect(bridge.listRemotePairingRequests?.()).resolves.toEqual([]);
    await expect(bridge.approveRemotePairingRequest?.(ticketId)).resolves.toMatchObject({
      decision: "approved",
      device: { deviceId },
    });
    await expect(bridge.denyRemotePairingRequest?.(ticketId, "user-denied")).resolves.toEqual({
      decision: "denied",
    });
    await expect(bridge.getRemoteDeviceInventory?.()).resolves.toEqual([device]);
    await expect(bridge.renameRemoteDevice?.(deviceId, "Living Room")).resolves.toEqual(device);
    await expect(bridge.revokeRemoteDevice?.(deviceId)).resolves.toMatchObject({
      result: "applied",
    });
    await expect(bridge.revokeAllRemoteDevices?.()).resolves.toMatchObject({ result: "applied" });
    await expect(bridge.reconcileExpiredRemoteDevices?.()).resolves.toMatchObject({
      result: "applied",
    });
    expect(invoke.mock.calls.slice(0, 9)).toEqual([
      [IPC_CHANNELS.remotePairingTicket, "lan-private"],
      [IPC_CHANNELS.remotePairingRequests],
      [IPC_CHANNELS.remotePairingApprove, ticketId],
      [IPC_CHANNELS.remotePairingDeny, ticketId, "user-denied"],
      [IPC_CHANNELS.remoteDeviceInventory],
      [IPC_CHANNELS.remoteDeviceRename, deviceId, "Living Room"],
      [IPC_CHANNELS.remoteDeviceRevoke, deviceId],
      [IPC_CHANNELS.remoteDeviceRevokeAll],
      [IPC_CHANNELS.remoteDeviceReconcileExpired],
    ]);
    expect(JSON.stringify(device)).not.toMatch(/PRIVATE KEY|cookie|session secret/i);
  });

  it("maps host-identity recovery and rotation without exposing key material", async () => {
    const recovery = {
      status: "ready",
      reason: null,
      remoteIdentityUsable: true,
      localDesktopUsable: true,
      fingerprint: "a".repeat(64),
    };
    const invoke = vi
      .fn()
      .mockResolvedValueOnce(recovery)
      .mockResolvedValueOnce({ status: "rotated", fingerprint: "b".repeat(64) })
      .mockResolvedValueOnce(recovery);
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );
    await expect(bridge.getRemoteHostIdentityRecovery?.()).resolves.toEqual(recovery);
    await expect(bridge.rotateRemoteHostIdentity?.()).resolves.toEqual({
      status: "rotated",
      fingerprint: "b".repeat(64),
    });
    await expect(bridge.recoverRemoteHostIdentity?.()).resolves.toEqual(recovery);
    expect(invoke.mock.calls).toEqual([
      [IPC_CHANNELS.remoteHostIdentityStatus],
      [IPC_CHANNELS.remoteHostIdentityRotate],
      [IPC_CHANNELS.remoteHostIdentityRecover],
    ]);
    expect(JSON.stringify(bridge)).not.toMatch(/PRIVATE KEY|privateKey|session secret/i);
  });

  it("carries only typed native point selection state over the owned surface bridge", async () => {
    const contextId = "60000000-0000-4000-8000-000000000001";
    const selectionId = "60000000-0000-4000-8000-000000000002";
    const state = {
      contextId,
      url: "https://example.com",
      title: "Example",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      control: "user",
      tabs: [],
      activeTabId: "tab-1",
      pointSelection: {
        status: "selected",
        requestId: selectionId,
        selectionId,
        point: { x: 0.25, y: 0.5 },
      },
    };
    const ipc: IpcRendererPort = {
      invoke: vi.fn(async () => state),
      on: vi.fn(),
      removeListener: vi.fn(),
    };
    const bridge = createHostBridge(ipc, projectWindowCapability);
    const request = { contextId, threadId: projectId, enabled: true, requestId: selectionId };
    expect((await bridge.selectBrowserSurfacePoint(request)).pointSelection).toEqual(
      state.pointSelection,
    );
    expect(ipc.invoke).toHaveBeenCalledExactlyOnceWith(IPC_CHANNELS.browserSurfacePoint, request);
    state.pointSelection.point.x = Number.NaN;
    await expect(bridge.selectBrowserSurfacePoint(request)).rejects.toThrow(
      "Invalid Browser selection state",
    );
  });

  it("reads Browser tab icons over the owned surface channel, decodes rows defensively, and bounds the request", async () => {
    const contextId = "60000000-0000-4000-8000-000000000010";
    const threadId = "60000000-0000-4000-8000-000000000011";
    const png = `data:image/png;base64,${"A".repeat(64)}`;
    const invoke = vi.fn(async (_channel: string): Promise<unknown> => [
      { tabId: "tab-1", revision: 7, active: true, dataUrl: png },
      // A non-raster payload never reaches the renderer, but the tab itself
      // still does so its revision is acknowledged rather than resent.
      { tabId: "tab-2", revision: 1, active: false, dataUrl: "data:image/svg+xml;base64,AAAA" },
      { tabId: "tab-3", revision: 2, active: false, sleeping: true },
      { tabId: 9, revision: "soon" },
    ]);
    const ipc: IpcRendererPort = { invoke, on: vi.fn(), removeListener: vi.fn() };
    const bridge = createHostBridge(ipc, projectWindowCapability);
    const request = { contextId, threadId, known: [{ tabId: "tab-1", revision: 6 }] };
    await expect(bridge.readBrowserSurfaceTabIcons(request)).resolves.toEqual([
      { tabId: "tab-1", revision: 7, active: true, dataUrl: png },
      { tabId: "tab-2", revision: 1, active: false },
      { tabId: "tab-3", revision: 2, active: false, sleeping: true },
    ]);
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.browserSurfaceTabIcons, request);
    // null is the host's owner refusal: the renderer reads it as no answer.
    invoke.mockResolvedValueOnce(null);
    await expect(bridge.readBrowserSurfaceTabIcons(request)).resolves.toBeUndefined();
    // A non-array answer is ignored rather than trusted.
    invoke.mockResolvedValueOnce({ wrong: true });
    await expect(bridge.readBrowserSurfaceTabIcons(request)).resolves.toEqual([]);
    // The remembered list is bounded, and a malformed request never reaches IPC.
    await expect(
      bridge.readBrowserSurfaceTabIcons({
        ...request,
        known: Array.from({ length: 129 }, (_, index) => ({
          tabId: `tab-${index}`,
          revision: 0,
        })),
      }),
    ).rejects.toThrow("Invalid Browser tab icon request.");
    await expect(
      bridge.readBrowserSurfaceTabIcons({ contextId: "nope", threadId, known: [] }),
    ).rejects.toThrow();
    expect(
      invoke.mock.calls.filter(([channel]) => channel === IPC_CHANNELS.browserSurfaceTabIcons),
    ).toHaveLength(3);
  });
  it("refuses a find request with unknown keys or text past the bound", async () => {
    const contextId = "60000000-0000-4000-8000-000000000010";
    const threadId = "60000000-0000-4000-8000-000000000011";
    const invoke = vi.fn(async (_channel: string): Promise<unknown> => undefined);
    const ipc: IpcRendererPort = { invoke, on: vi.fn(), removeListener: vi.fn() };
    const bridge = createHostBridge(ipc, projectWindowCapability);
    const search = { kind: "search", text: "a".repeat(512), forward: true, next: false } as const;
    await bridge.findInBrowserSurface({ contextId, threadId, find: search });
    await bridge.findInBrowserSurface({ contextId, threadId, find: { kind: "stop" } });
    expect(invoke.mock.calls).toEqual([
      [IPC_CHANNELS.browserSurfaceFind, { contextId, threadId, find: search }],
      [IPC_CHANNELS.browserSurfaceFind, { contextId, threadId, find: { kind: "stop" } }],
    ]);
    const refused: ReadonlyArray<unknown> = [
      { contextId, threadId, find: { ...search, text: "a".repeat(513) } },
      { contextId, threadId, find: { ...search, text: "" } },
      { contextId, threadId, find: { ...search, matchCase: true } },
      { contextId, threadId, find: { kind: "stop", text: "a" } },
      { contextId, threadId, find: search, extra: true },
      { contextId: "nope", threadId, find: search },
    ];
    for (const request of refused) {
      await expect(
        bridge.findInBrowserSurface(request as Parameters<typeof bridge.findInBrowserSurface>[0]),
      ).rejects.toThrow("Invalid Browser find request.");
    }
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("sends only a zoom step of in, out or reset for a page the window names", async () => {
    const contextId = "60000000-0000-4000-8000-000000000010";
    const threadId = "60000000-0000-4000-8000-000000000011";
    const invoke = vi.fn(async (_channel: string): Promise<unknown> => undefined);
    const ipc: IpcRendererPort = { invoke, on: vi.fn(), removeListener: vi.fn() };
    const bridge = createHostBridge(ipc, projectWindowCapability);
    await bridge.zoomBrowserSurface({ contextId, threadId, zoom: "in" });
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.browserSurfaceZoom, {
      contextId,
      threadId,
      zoom: "in",
    });
    const refused: ReadonlyArray<unknown> = [
      { contextId, threadId, zoom: "bigger" },
      { contextId, threadId, zoom: 1.5 },
      { contextId, threadId, zoom: "in", factor: 2 },
      { contextId: "nope", threadId, zoom: "in" },
    ];
    for (const request of refused) {
      await expect(
        bridge.zoomBrowserSurface(request as Parameters<typeof bridge.zoomBrowserSurface>[0]),
      ).rejects.toThrow("Invalid Browser zoom request.");
    }
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it("reads a page's zoom from the host's state only within Chromium's range", () => {
    const contextId = "60000000-0000-4000-8000-000000000010";
    let deliver: ((event: unknown, value: unknown) => void) | undefined;
    const ipc: IpcRendererPort = {
      invoke: vi.fn(),
      on: vi.fn((channel: string, listener: (event: unknown, value: unknown) => void) => {
        if (channel === IPC_CHANNELS.browserSurfaceState) deliver = listener;
      }),
      removeListener: vi.fn(),
    };
    const listener = vi.fn();
    createHostBridge(ipc, projectWindowCapability).subscribeBrowserSurfaceState(listener);
    const state = {
      contextId,
      url: "https://example.com/",
      title: "Example",
      loading: false,
      canGoBack: false,
      canGoForward: false,
      control: "idle",
      tabs: [],
      activeTabId: "tab-1",
    };
    deliver?.({}, { ...state, zoomFactor: 1.5 });
    deliver?.({}, { ...state, zoomFactor: 9 });
    deliver?.({}, state);
    // An out-of-range factor drops the field; the rest of the state still arrives.
    expect(listener.mock.calls.map(([value]) => value.zoomFactor)).toEqual([
      1.5,
      undefined,
      undefined,
    ]);
  });

  it("passes only well-formed find counts to the window", () => {
    const contextId = "60000000-0000-4000-8000-000000000010";
    let deliver: ((event: unknown, value: unknown) => void) | undefined;
    const ipc: IpcRendererPort = {
      invoke: vi.fn(),
      on: vi.fn((channel: string, listener: (event: unknown, value: unknown) => void) => {
        if (channel === IPC_CHANNELS.browserSurfaceFindEvent) deliver = listener;
      }),
      removeListener: vi.fn(),
    };
    const bridge = createHostBridge(ipc, projectWindowCapability);
    const listener = vi.fn();
    const unsubscribe = bridge.subscribeBrowserSurfaceFind(listener);
    deliver?.({}, { contextId, kind: "matches", active: 2, total: 5 });
    deliver?.({}, { contextId, kind: "open" });
    deliver?.({}, { contextId, kind: "ended" });
    deliver?.({}, { contextId, kind: "ended", text: "leak" });
    deliver?.({}, { contextId, kind: "matches", active: 6, total: 5 });
    deliver?.({}, { contextId, kind: "matches", active: 1, total: 2, text: "leak" });
    expect(listener.mock.calls).toEqual([
      [{ contextId, kind: "matches", active: 2, total: 5 }],
      [{ contextId, kind: "open" }],
      [{ contextId, kind: "ended" }],
    ]);
    unsubscribe();
    expect(ipc.removeListener).toHaveBeenCalledWith(
      IPC_CHANNELS.browserSurfaceFindEvent,
      expect.any(Function),
    );
  });
});

describe("native menu bridge", () => {
  it("returns only a selected action, dismissal, or refusal", async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({ kind: "selected", id: "0" })
      .mockResolvedValueOnce({ kind: "dismissed" })
      .mockResolvedValueOnce({ kind: "quit" })
      .mockRejectedValueOnce(new Error("Untrusted origin"));
    const bridge = createHostBridge(
      { invoke, on: vi.fn(), removeListener: vi.fn() },
      projectWindowCapability,
    );
    const request = {
      x: 10,
      y: 20,
      items: [{ kind: "item", id: "0", label: "Rename", enabled: true }],
    } as const;
    expect(await bridge.popupNativeMenu(request)).toEqual({ kind: "selected", id: "0" });
    expect(invoke).toHaveBeenCalledWith(IPC_CHANNELS.nativeMenu, request);
    expect(await bridge.popupNativeMenu(request)).toEqual({ kind: "dismissed" });
    expect(await bridge.popupNativeMenu(request)).toEqual({ kind: "refused" });
    expect(await bridge.popupNativeMenu(request)).toEqual({ kind: "refused" });
  });
});

it("extracts native dropped paths through Electron and refuses synthetic or unavailable files", () => {
  const ipc: IpcRendererPort = { invoke: vi.fn(), on: vi.fn(), removeListener: vi.fn() };
  const bridge = createHostBridge(ipc, projectWindowCapability);
  const file = new File([], "folder");
  vi.mocked(webUtils.getPathForFile).mockReturnValueOnce("/project/日本語 folder");
  expect(bridge.getDroppedFilePath?.(file)).toBe("/project/日本語 folder");
  expect(bridge.getDroppedFilePath?.(file)).toBeUndefined();
  vi.mocked(webUtils.getPathForFile).mockImplementationOnce(() => {
    throw new Error("not a native file");
  });
  expect(bridge.getDroppedFilePath?.(file)).toBeUndefined();
  expect(ipc.invoke).not.toHaveBeenCalled();
});

it("keeps workspace access and readiness but omits administration in a worktree frontend", async () => {
  const ipc = { invoke: vi.fn(async () => ({})), on: vi.fn(), removeListener: vi.fn() };
  const exposeInMainWorld = vi.fn();
  installHostBridge(
    { exposeInMainWorld },
    ipc,
    projectWindowCapability,
    undefined,
    "darwin",
    undefined,
    false,
    { flavor: "nightly", productName: "Octant Nightly", data: "test-data" },
    false,
    false,
    vi.fn(),
    true,
  );
  const bridge = exposeInMainWorld.mock.calls[0]?.[1];
  for (const method of [
    "readNightlyData",
    "chooseNightlyData",
    "removeNightlyTestData",
    "previewNightlyOctantImport",
    "importNightlyOctantData",
    "relaunchNightly",
    "restoreBackup",
    "readBackupRestore",
    "requestQuit",
    "checkForAppUpdate",
    "subscribeAppUpdateState",
    "installAppUpdate",
    "pairWithPairingCode",
    "readDiagnosticBuild",
    "checkComputerUseUpdates",
    "checkManagedToolUpdates",
    "setManagedToolAutomaticUpdates",
    ...OCTANT_ONLY_BRIDGE_MEMBERS,
  ]) {
    expect(bridge, method).not.toHaveProperty(method);
  }
  expect(bridge.windowChrome).toBe("system-frame");
  expect(bridge.projectWindowCapability).toBe(projectWindowCapability);
  expect(bridge.attachBrowserSurface).toBeTypeOf("function");
  await bridge.windowStarted();
  await bridge.worktreeFrontendReady();
  expect(ipc.invoke).toHaveBeenCalledWith(IPC_CHANNELS.worktreeFrontendReady);
  expect(createHostBridge(ipc, projectWindowCapability)).not.toHaveProperty(
    "worktreeFrontendReady",
  );
});
