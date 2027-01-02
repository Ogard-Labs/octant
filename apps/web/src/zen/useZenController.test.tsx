import type {
  ZenBootstrapResponse,
  ZenCommand,
  ZenElementId,
  ZenFocusZone,
  ZenFocusZoneCommand,
  ZenFocusZoneResult,
  ZenCanvasPinRequest,
  ZenCanvasPinResult,
  ZenResearchDockRequest,
  ZenResearchDockResult,
  ZenTerminalPinRequest,
  ZenProjectTerminalPinRequest,
  ZenTerminalPinResult,
  ZenResult,
  ZenSpace,
  ZenSpaceId,
} from "@octant/contracts/zen";
import {
  DEFAULT_ZEN_APPEARANCE,
  DEFAULT_ZEN_VIEWPORT,
  MAX_ZEN_BACKGROUND_BYTES,
} from "@octant/contracts/zen";
import type { AggregateVersion } from "@octant/contracts/events";
import { decodeWindowId } from "@octant/contracts/shell";
import { ZenClientFailure, type ZenClient } from "@octant/client-runtime/zen-client";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  useZenController,
  LEFT_OPEN_CHECK_ANSWER_MS,
  LEFT_OPEN_CHECK_ATTEMPTS,
  LEFT_OPEN_CHECK_DELAY_MS,
  ZEN_PRESENTATION_STORAGE_PREFIX,
} from "./useZenController";
import { catalogRef, entry } from "./ZenThreadPicker.test-fixture";

const windowId = decodeWindowId("00000000-0000-4000-8000-000000000901");
const spaceId = "00000000-0000-4000-8000-000000000902" as ZenSpaceId;

function makeSpace(overrides: Partial<ZenSpace> = {}): ZenSpace {
  return {
    spaceId,
    windowId,
    version: 1 as AggregateVersion,
    elements: [],
    viewport: DEFAULT_ZEN_VIEWPORT,
    appearance: DEFAULT_ZEN_APPEARANCE,
    active: false,
    barCollapsed: false,
    layout: "arrange",
    assistant: null,
    research: null,
    createdAt: "2026-07-26T12:00:00.000Z" as ZenSpace["createdAt"],
    updatedAt: "2026-07-26T12:00:00.000Z" as ZenSpace["updatedAt"],
    ...overrides,
  };
}

/** The one-space focus zone a window has until someone adds a second space. */
function makeZone(space: ZenSpace | null): ZenFocusZone | null {
  if (space === null) return null;
  return {
    windowId,
    version: 1 as AggregateVersion,
    spaces: [{ spaceId: space.spaceId, name: "Focus", position: 0 }],
    activeSpaceId: space.spaceId,
    createdAt: space.createdAt,
    updatedAt: space.updatedAt,
  };
}

function createClient(overrides: Partial<ZenClient> = {}): ZenClient {
  let space: ZenSpace | null = null;
  return {
    pinTerminal: vi.fn(async (request: ZenTerminalPinRequest): Promise<ZenTerminalPinResult> =>
      overrides.pinTerminal !== undefined
        ? await overrides.pinTerminal(request)
        : Promise.reject(new Error("This window pins no terminals.")),
    ),
    pinProjectTerminal: vi.fn(
      async (request: ZenProjectTerminalPinRequest): Promise<ZenTerminalPinResult> =>
        overrides.pinProjectTerminal !== undefined
          ? await overrides.pinProjectTerminal(request)
          : Promise.reject(new Error("This window pins no Project terminals.")),
    ),
    pinCanvas: vi.fn(async (request: ZenCanvasPinRequest): Promise<ZenCanvasPinResult> =>
      overrides.pinCanvas !== undefined
        ? await overrides.pinCanvas(request)
        : Promise.reject(new Error("This window pins no canvases.")),
    ),
    dockResearch: vi.fn(async (request: ZenResearchDockRequest): Promise<ZenResearchDockResult> =>
      overrides.dockResearch !== undefined
        ? await overrides.dockResearch(request)
        : Promise.reject(new Error("This window docks no research browser.")),
    ),
    space: vi.fn(async (command: ZenFocusZoneCommand): Promise<ZenFocusZoneResult> =>
      overrides.space !== undefined
        ? await overrides.space(command)
        : Promise.reject(new Error("This window holds one space.")),
    ),
    bootstrap: vi.fn(async (): Promise<ZenBootstrapResponse> => {
      const result =
        overrides.bootstrap !== undefined
          ? await overrides.bootstrap()
          : { space: null as ZenSpace | null, focusZone: null, windowId };
      space = result.space;
      return result as ZenBootstrapResponse;
    }),
    command: vi.fn(async (cmd: ZenCommand): Promise<ZenResult> => {
      if (cmd.command === "create-space") {
        space = makeSpace({ active: true });
        return { result: "create-space", space };
      }
      if (cmd.command === "recover") {
        return { result: "recover" };
      }
      if (cmd.command === "set-presentation") {
        if (space === null) throw new Error("No space for set-presentation.");
        space = makeSpace({
          version: (cmd.expectedVersion + 1) as AggregateVersion,
          active: typeof cmd.active === "boolean" ? cmd.active : space.active,
          barCollapsed:
            typeof cmd.barCollapsed === "boolean" ? cmd.barCollapsed : space.barCollapsed,
        });
        return { result: "mutation", space };
      }
      if (space === null) throw new Error("No space for mutation.");
      space = makeSpace({
        version: (cmd.expectedVersion + 1) as AggregateVersion,
        active: space.active,
        barCollapsed: space.barCollapsed,
      });
      return { result: "mutation", space };
    }),
    searchThreads: vi.fn() as never,
    pinThread: vi.fn() as never,
    continueThread: vi.fn() as never,
    assistant: vi.fn() as never,
    ensureAssistant: vi.fn() as never,
    uploadBackground: vi.fn() as never,
    readBackground: vi.fn() as never,
    ...overrides,
  };
}

afterEach(() => {
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

/** A host that keeps one desk, refuses a stale command, and can be slow or silent. */
function deskHost(initial: { readonly active: boolean }) {
  let kept = makeSpace(initial);
  const host = {
    silent: false,
    /** Requests sent while set never get an answer, as across a lost connection. */
    hangs: false,
    answerAfterMs: 0,
    /** Another command on the host moves the desk on without this window. */
    moveOn: () => {
      kept = { ...kept, version: (kept.version + 1) as AggregateVersion };
    },
    showsDesk: () => kept.active,
  };
  const client = createClient({
    bootstrap: vi.fn(async () => {
      if (host.silent) throw new Error("This computer is not answering.");
      if (host.hangs) return new Promise<never>(() => {});
      return { space: kept, focusZone: makeZone(kept), windowId };
    }),
    command: vi.fn(async (cmd: ZenCommand): Promise<ZenResult> => {
      if (host.silent) throw new Error("This computer is not answering.");
      if (cmd.command !== "set-presentation") throw new Error("Unexpected command.");
      if (cmd.expectedVersion !== kept.version) throw new Error("Zen error: stale-version");
      kept = {
        ...kept,
        version: (kept.version + 1) as AggregateVersion,
        active: cmd.active ?? kept.active,
      };
      const space = kept;
      if (host.answerAfterMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, host.answerAfterMs));
      }
      return { result: "mutation", space };
    }),
  });
  return { client, host };
}

describe("a window in its workspace whose desk the host still has open", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const open = (client: ZenClient) =>
    renderHook(
      ({ enabled }) =>
        useZenController({ client, windowId, storage: window.sessionStorage, enabled }),
      { initialProps: { enabled: true } },
    );

  it("closes it once when the window had closed with the desk open", async () => {
    const { client, host } = deskHost({ active: true });
    const { result } = open(client);
    expect(client.bootstrap).not.toHaveBeenCalled();
    await wait(LEFT_OPEN_CHECK_DELAY_MS);
    expect(host.showsDesk()).toBe(false);
    expect(result.current.active).toBe(false);
    await wait(LEFT_OPEN_CHECK_DELAY_MS * 40);
    expect(client.bootstrap).toHaveBeenCalledTimes(1);
    expect(client.command).toHaveBeenCalledTimes(1);
  });

  it("leaves a desk the person opened first alone", async () => {
    const { client, host } = deskHost({ active: true });
    const { result } = open(client);
    await act(() => result.current.enterZen());
    await wait(LEFT_OPEN_CHECK_DELAY_MS * 4);
    expect(client.command).not.toHaveBeenCalled();
    expect(result.current.active).toBe(true);
    expect(host.showsDesk()).toBe(true);
  });

  it("asks nothing after a desk was left the normal way", async () => {
    const { client, host } = deskHost({ active: false });
    const { result } = open(client);
    await act(() => result.current.enterZen());
    await act(async () => result.current.exitZen());
    expect(host.showsDesk()).toBe(false);
    vi.mocked(client.bootstrap).mockClear();
    await wait(LEFT_OPEN_CHECK_DELAY_MS * 40);
    expect(client.bootstrap).not.toHaveBeenCalled();
  });

  it("closes it when Zen is switched off over the open desk and on again", async () => {
    const { client, host } = deskHost({ active: false });
    const { result, rerender } = open(client);
    await wait(LEFT_OPEN_CHECK_DELAY_MS);
    await act(() => result.current.enterZen());
    expect(host.showsDesk()).toBe(true);
    rerender({ enabled: false });
    await wait(LEFT_OPEN_CHECK_DELAY_MS * 4);
    expect(host.showsDesk()).toBe(true);
    rerender({ enabled: true });
    await wait(LEFT_OPEN_CHECK_DELAY_MS);
    expect(host.showsDesk()).toBe(false);
    expect(result.current.active).toBe(false);
  });

  it("closes it after an exit the host refused because the desk had moved on", async () => {
    const { client, host } = deskHost({ active: false });
    const { result } = open(client);
    await act(() => result.current.enterZen());
    host.moveOn();
    await act(async () => result.current.exitZen());
    expect(result.current.active).toBe(false);
    expect(host.showsDesk()).toBe(true);
    await wait(LEFT_OPEN_CHECK_DELAY_MS);
    expect(host.showsDesk()).toBe(false);
    // The window holds the desk the host now has, so the next change is not stale.
    await act(() => result.current.enterZen());
    expect(result.current.active).toBe(true);
    expect(result.current.message).toBeUndefined();
  });

  it("does not close a desk whose opening the host is slow to answer", async () => {
    const { client, host } = deskHost({ active: false });
    host.answerAfterMs = LEFT_OPEN_CHECK_DELAY_MS * 3;
    const { result } = open(client);
    act(() => void result.current.enterZen());
    await wait(LEFT_OPEN_CHECK_DELAY_MS * 2);
    expect(result.current.active).toBe(false);
    await wait(LEFT_OPEN_CHECK_DELAY_MS * 8);
    expect(result.current.active).toBe(true);
    expect(host.showsDesk()).toBe(true);
    expect(client.command).toHaveBeenCalledTimes(1);
  });

  it("does not hold up opening the desk when a check never gets its answer", async () => {
    const { client, host } = deskHost({ active: false });
    host.hangs = true;
    const { result } = open(client);
    await wait(LEFT_OPEN_CHECK_DELAY_MS);
    expect(client.bootstrap).toHaveBeenCalledTimes(1);
    host.hangs = false;
    act(() => void result.current.enterZen());
    await wait(LEFT_OPEN_CHECK_ANSWER_MS);
    expect(result.current.active).toBe(true);
    expect(host.showsDesk()).toBe(true);
  });

  it("asks again after a check that never got its answer", async () => {
    const { client, host } = deskHost({ active: true });
    host.hangs = true;
    open(client);
    await wait(LEFT_OPEN_CHECK_DELAY_MS);
    host.hangs = false;
    await wait(LEFT_OPEN_CHECK_ANSWER_MS + LEFT_OPEN_CHECK_DELAY_MS * 2);
    expect(host.showsDesk()).toBe(false);
  });

  it("closes a first desk the host created when the answer was lost", async () => {
    let kept: ZenSpace | null = null;
    let lost = false;
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space: kept, focusZone: makeZone(kept), windowId })),
      command: vi.fn(async (cmd: ZenCommand): Promise<ZenResult> => {
        if (cmd.command === "create-space") {
          kept = makeSpace({ active: true });
          lost = true;
          await new Promise((resolve) => setTimeout(resolve, 5));
          throw new Error("The answer was lost.");
        }
        if (kept === null || cmd.command !== "set-presentation") throw new Error("Unexpected.");
        kept = makeSpace({ version: 2 as AggregateVersion, active: cmd.active ?? kept.active });
        return { result: "mutation", space: kept };
      }),
    });
    const { result } = open(client);
    // The first check finds a window that never had a desk.
    await wait(LEFT_OPEN_CHECK_DELAY_MS);
    act(() => void result.current.enterZen());
    await wait(10);
    expect(lost).toBe(true);
    expect(result.current.active).toBe(false);
    await wait(LEFT_OPEN_CHECK_DELAY_MS);
    expect(client.command).toHaveBeenLastCalledWith(
      expect.objectContaining({ command: "set-presentation", active: false }),
    );
  });

  it("tries again while the host is silent, and gives up in the end", async () => {
    const { client, host } = deskHost({ active: true });
    host.silent = true;
    const { result } = open(client);
    await wait(LEFT_OPEN_CHECK_DELAY_MS * 2);
    expect(client.bootstrap).toHaveBeenCalledTimes(1);
    host.silent = false;
    await wait(LEFT_OPEN_CHECK_DELAY_MS * 2);
    expect(host.showsDesk()).toBe(false);
    expect(result.current.message).toBeUndefined();

    const lost = deskHost({ active: true });
    lost.host.silent = true;
    open(lost.client);
    await wait(LEFT_OPEN_CHECK_DELAY_MS * 2 ** (LEFT_OPEN_CHECK_ATTEMPTS + 2));
    expect(lost.client.bootstrap).toHaveBeenCalledTimes(LEFT_OPEN_CHECK_ATTEMPTS);
  });
});

describe("useZenController with the Zen plugin off", () => {
  it("cannot be entered and never reaches the host", async () => {
    const client = createClient();
    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage, enabled: false }),
    );

    await act(async () => {
      await result.current.enterZen();
    });

    expect(result.current.enabled).toBe(false);
    expect(result.current.active).toBe(false);
    expect(client.bootstrap).not.toHaveBeenCalled();
    expect(client.command).not.toHaveBeenCalled();
  });

  it("does not restore a Zen that was open before the plugin was switched off", async () => {
    window.sessionStorage.setItem(`${ZEN_PRESENTATION_STORAGE_PREFIX}${windowId}`, "active");
    const bootstrap = vi.fn(async () => ({
      space: makeSpace({ active: true }),
      focusZone: makeZone(makeSpace({ active: true })),
      windowId,
    }));
    const client = createClient({ bootstrap });
    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage, enabled: false }),
    );

    await act(async () => undefined);

    expect(result.current.active).toBe(false);
    expect(bootstrap).not.toHaveBeenCalled();
  });

  it("closes an open Zen when the plugin is switched off and keeps its data", async () => {
    const client = createClient();
    const { result, rerender } = renderHook(
      ({ enabled }) =>
        useZenController({ client, windowId, storage: window.sessionStorage, enabled }),
      { initialProps: { enabled: true } },
    );
    await act(async () => {
      await result.current.enterZen();
    });
    expect(result.current.active).toBe(true);

    rerender({ enabled: false });

    await waitFor(() => expect(result.current.active).toBe(false));
    expect(result.current.recoveryNeeded).toBe(false);
    // Switching off closes the surface locally. The host refuses Zen routes
    // while the plugin is off, so nothing is sent and nothing is removed.
    const commandsBefore = vi.mocked(client.command).mock.calls.length;
    await act(async () => undefined);
    expect(vi.mocked(client.command).mock.calls.length).toBe(commandsBefore);
    expect(window.sessionStorage.getItem(`${ZEN_PRESENTATION_STORAGE_PREFIX}${windowId}`)).toBe(
      null,
    );
    expect(result.current.space).not.toBeNull();
  });
});

describe("useZenController dockResearch with the Zen plugin off", () => {
  it("sends nothing to the host once the plugin is switched off", async () => {
    const client = createClient();
    const { result, rerender } = renderHook(
      ({ enabled }) =>
        useZenController({ client, windowId, storage: window.sessionStorage, enabled }),
      { initialProps: { enabled: true } },
    );
    await act(async () => {
      await result.current.enterZen();
    });
    rerender({ enabled: false });
    await waitFor(() => expect(result.current.active).toBe(false));

    await act(async () => {
      await result.current.dockResearch({ thread: null });
    });

    expect(client.dockResearch).not.toHaveBeenCalled();
  });
});

describe("useZenController", () => {
  it("enters Zen by creating a space when bootstrap has none", async () => {
    const client = createClient();
    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage }),
    );

    await act(async () => {
      await result.current.enterZen();
    });

    expect(result.current.active).toBe(true);
    expect(result.current.space?.spaceId).toBe(spaceId);
    // Once to find there is no space, once more to read the focus zone that
    // creating the first space opened.
    expect(client.bootstrap).toHaveBeenCalledTimes(2);
    expect(client.command).toHaveBeenCalledWith(
      expect.objectContaining({ command: "create-space", windowId }),
    );
    expect(window.sessionStorage.getItem(`${ZEN_PRESENTATION_STORAGE_PREFIX}${windowId}`)).toBe(
      "active",
    );
  });

  it("tells the caller whether a Project terminal card was written", async () => {
    const refused = createClient();
    const { result } = renderHook(() =>
      useZenController({ client: refused, windowId, storage: window.sessionStorage }),
    );
    await act(async () => {
      await result.current.enterZen();
    });
    const request = {
      projectId: "00000000-0000-4000-8000-000000000931" as never,
      terminalId: "00000000-0000-4000-8000-000000000932" as never,
    };

    let pinned: boolean | undefined;
    await act(async () => {
      pinned = await result.current.pinProjectTerminal(request);
    });

    // The default client refuses every Project terminal pin, so the card was
    // not written and the caller must stop the shell it started.
    expect(pinned).toBe(false);
  });

  it("removes an ended terminal's card against the version its replacement's pin left, from the same render", async () => {
    let pinnedAt = 0;
    const pinnedClient = createClient({
      pinProjectTerminal: async (request) => {
        pinnedAt = request.expectedVersion;
        return {
          result: "terminal-pinned",
          elementId: "00000000-0000-4000-8000-000000000935" as ZenElementId,
          space: makeSpace({
            version: (request.expectedVersion + 1) as AggregateVersion,
            active: true,
          }),
        };
      },
    });
    const { result } = renderHook(() =>
      useZenController({ client: pinnedClient, windowId, storage: window.sessionStorage }),
    );
    await act(async () => {
      await result.current.enterZen();
    });
    // Both calls come from one render's callbacks, as a card's Restart does.
    const { pinProjectTerminal, removeElement } = result.current;
    await act(async () => {
      await pinProjectTerminal({
        projectId: "00000000-0000-4000-8000-000000000931" as never,
        terminalId: "00000000-0000-4000-8000-000000000933" as never,
      });
      await removeElement("00000000-0000-4000-8000-000000000934" as ZenElementId);
    });

    expect(pinnedClient.command).toHaveBeenLastCalledWith(
      expect.objectContaining({ command: "remove-element", expectedVersion: pinnedAt + 1 }),
    );
  });

  it("starts a timer on the press that also brought its window forward", async () => {
    const timer = {
      elementId: "00000000-0000-4000-8000-000000000936" as ZenElementId,
      kind: "timer" as const,
      durationMs: 60_000,
      remainingMs: 60_000,
      status: "idle" as const,
      startedAt: null,
      deadlineAt: null,
      clockSessionId: null,
      monotonicStartedMs: null,
      geometry: { x: 64, y: 96, width: 360, height: 220 },
      zIndex: 1,
      minimized: false,
      locked: false,
    };
    const initial = makeSpace({ active: true, elements: [timer] });
    let version: number = initial.version;
    const host = createClient({
      bootstrap: vi.fn(async () => ({ space: initial, focusZone: makeZone(initial), windowId })),
      command: vi.fn(async (command: ZenCommand): Promise<ZenResult> => {
        if (!("expectedVersion" in command) || command.expectedVersion !== version) {
          throw new Error("Zen error: stale-version");
        }
        version += 1;
        return {
          result: "mutation",
          space: makeSpace({
            version: version as AggregateVersion,
            active: true,
            elements: [timer],
          }),
        };
      }),
    });
    const { result } = renderHook(() => useZenController({ client: host, windowId }));
    await act(async () => {
      await result.current.enterZen();
    });
    // Both calls come from one render's callbacks, as one press does.
    const { updateElement, timerAction } = result.current;
    await act(async () => {
      const raised = updateElement({ ...timer, zIndex: 2 });
      await Promise.all([raised, timerAction(timer.elementId, "start")]);
    });

    expect(result.current.message).toBeUndefined();
    expect(host.command).toHaveBeenLastCalledWith(
      expect.objectContaining({ command: "timer-action", expectedVersion: version - 1 }),
    );
  });

  it("treats a pin whose reply was lost as pinned when the space holds the card", async () => {
    let written: ZenSpace | null = null;
    const lost = createClient({
      pinProjectTerminal: async () => {
        throw new Error("The connection dropped.");
      },
    });
    const bootstrap = lost.bootstrap;
    let refusedReads = 0;
    lost.bootstrap = vi.fn(async () => {
      const response = await bootstrap();
      if (written === null) return response;
      // The first read after the lost reply fails as well; the second answers.
      if (refusedReads === 0) {
        refusedReads += 1;
        throw new Error("The connection dropped again.");
      }
      return { ...response, space: written };
    });
    const { result } = renderHook(() =>
      useZenController({ client: lost, windowId, storage: window.sessionStorage }),
    );
    await act(async () => {
      await result.current.enterZen();
    });
    const current = result.current.space;
    if (current === null) throw new Error("Zen did not open a space");
    const terminalId = "00000000-0000-4000-8000-000000000942" as never;
    written = {
      ...current,
      version: (current.version + 1) as AggregateVersion,
      elements: [
        {
          elementId: "00000000-0000-4000-8000-000000000943" as never,
          kind: "project-terminal",
          hostId: "local" as never,
          projectId: "00000000-0000-4000-8000-000000000941" as never,
          terminalId,
          geometry: { x: 0, y: 0, width: 520, height: 320 },
          zIndex: 1,
          minimized: false,
          locked: false,
        },
      ],
    };

    let pinned: boolean | undefined;
    await act(async () => {
      pinned = await result.current.pinProjectTerminal({
        projectId: "00000000-0000-4000-8000-000000000941" as never,
        terminalId,
      });
    });

    // The server wrote the card; stopping the shell would strand it.
    expect(pinned).toBe(true);
    expect(result.current.space?.elements).toHaveLength(1);
  });

  it("keeps Zen open when the server committed presentation before the response failed", async () => {
    const initial = makeSpace();
    const committed = makeSpace({ version: 2 as AggregateVersion, active: true });
    const bootstrap = vi
      .fn()
      .mockResolvedValueOnce({ space: initial, focusZone: makeZone(initial), windowId })
      .mockResolvedValueOnce({ space: committed, focusZone: makeZone(committed), windowId });
    const client = createClient({
      bootstrap,
      command: vi.fn(async () => {
        throw new Error("The committed response was lost.");
      }),
    });
    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage }),
    );

    await act(async () => {
      await result.current.enterZen();
    });

    expect(bootstrap).toHaveBeenCalledTimes(2);
    expect(result.current.active).toBe(true);
    expect(result.current.space).toEqual(committed);
    expect(window.sessionStorage.getItem(`${ZEN_PRESENTATION_STORAGE_PREFIX}${windowId}`)).toBe(
      "active",
    );
  });

  it("creates and controls timers only through authoritative commands", async () => {
    const timerId = "00000000-0000-4000-8000-000000000904" as ZenElementId;
    const idleTimer = {
      elementId: timerId,
      kind: "timer" as const,
      durationMs: 25 * 60 * 1000,
      remainingMs: 25 * 60 * 1000,
      status: "idle" as const,
      startedAt: null,
      deadlineAt: null,
      clockSessionId: null,
      monotonicStartedMs: null,
      geometry: { x: 64, y: 96, width: 360, height: 220 },
      zIndex: 1,
      minimized: false,
      locked: false,
    };
    const initial = makeSpace({ active: true });
    const created = makeSpace({
      version: 2 as AggregateVersion,
      active: true,
      elements: [idleTimer],
    });
    const running = makeSpace({
      version: 3 as AggregateVersion,
      active: true,
      elements: [
        {
          ...idleTimer,
          status: "running",
          startedAt: "2026-07-29T08:00:00.000Z" as never,
          deadlineAt: "2026-07-29T08:25:00.000Z" as never,
          clockSessionId: "server-session",
          monotonicStartedMs: 10_000,
        },
      ],
    });
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space: initial, focusZone: makeZone(initial), windowId })),
      command: vi
        .fn()
        .mockResolvedValueOnce({ result: "mutation", space: created })
        .mockResolvedValueOnce({ result: "mutation", space: running }),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });
    await act(async () => {
      await result.current.addTimer(25 * 60 * 1000);
    });
    await act(async () => {
      await result.current.timerAction(timerId, "start");
    });

    expect(client.command).toHaveBeenNthCalledWith(1, {
      command: "create-timer",
      spaceId,
      durationMs: 25 * 60 * 1000,
      expectedVersion: 1,
    });
    expect(client.command).toHaveBeenNthCalledWith(2, {
      command: "timer-action",
      spaceId,
      elementId: timerId,
      action: "start",
      expectedVersion: 2,
    });
    expect(result.current.space?.elements[0]).toMatchObject({ status: "running" });
  });

  it("provides manual thread pinning and persistent assistant fallback state", async () => {
    const pinnedSpace = makeSpace({
      version: 2 as AggregateVersion,
      elements: [
        {
          elementId: "00000000-0000-4000-8000-000000000903" as ZenElementId,
          kind: "thread",
          sourceContext: entry.sourceContext,
          geometry: { x: 64, y: 96, width: 420, height: 260 },
          zIndex: 1,
          minimized: false,
          locked: false,
        },
      ],
    });
    const assistant = {
      status: "ready" as const,
      binding: {
        threadId: entry.threadId as never,
        providerId: String(entry.providerInstanceId),
        modelId: String(entry.modelId),
      },
      provider: {
        providerInstanceId: entry.providerInstanceId,
        providerLabel: "Local provider",
        modelId: entry.modelId,
        modelLabel: "Local model",
        readiness: "ready" as const,
        toolCapability: "unsupported" as const,
        toolCapabilityReason: "Use manual controls.",
      },
      transcript: [],
      manualControls: ["threads", "widgets", "add", "placement", "appearance"] as const,
    };
    const answered = {
      ...assistant,
      transcript: [
        {
          role: "assistant" as const,
          text: "Pinned the release thread.",
          createdAt: "2026-07-29T12:00:00.000Z" as never,
        },
      ],
    };
    const client = createClient({
      searchThreads: vi.fn(async () => ({ query: "", entries: [entry] })),
      pinThread: vi.fn(async () => ({
        result: "thread-pinned" as const,
        entry,
        elementId: pinnedSpace.elements[0]!.elementId,
        space: pinnedSpace,
      })),
      ensureAssistant: vi.fn(async () => assistant),
      // What the host holds for this window once a turn has been answered.
      assistant: vi.fn(async () => answered),
    });
    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage }),
    );

    await act(async () => {
      await result.current.enterZen();
      await result.current.openThreads();
    });
    expect(result.current.threadPickerOpen).toBe(true);
    expect(result.current.threadEntries).toEqual([entry]);

    await act(async () => {
      await result.current.pinThread(catalogRef);
      await result.current.openAssistant();
      await result.current.openThreads();
    });
    expect(result.current.threadPickerOpen).toBe(true);
    expect(result.current.assistantOpen).toBe(false);

    await act(async () => {
      await result.current.openAssistant();
    });
    // Opening reports only what the host had before the turn.
    expect(result.current.assistant?.transcript).toEqual([]);

    await act(async () => {
      await result.current.refreshAssistant();
    });
    expect(result.current.threadPickerOpen).toBe(false);
    expect(result.current.space?.elements[0]).toMatchObject({
      kind: "thread",
      sourceContext: entry.sourceContext,
    });
    expect(result.current.assistantOpen).toBe(true);
    expect(result.current.assistant?.provider?.toolCapability).toBe("unsupported");
    // What the host holds after the turn is Zen's, and only this read brings it back.
    expect(result.current.assistant?.transcript).toEqual(answered.transcript);
    expect(client.pinThread).toHaveBeenCalledWith({ catalogRef, expectedVersion: 1 });
  });

  it("restores an active space from the server on mount when session is active", async () => {
    window.sessionStorage.setItem(`${ZEN_PRESENTATION_STORAGE_PREFIX}${windowId}`, "active");
    const space = makeSpace({ active: true });
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space, focusZone: makeZone(space), windowId })),
    });

    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage }),
    );

    await waitFor(() => {
      expect(result.current.active).toBe(true);
      expect(result.current.space?.spaceId).toBe(spaceId);
    });
  });

  it("draws no card until the host knows the desk is open", async () => {
    const closed = makeSpace();
    const opened = makeSpace({ version: 2 as AggregateVersion, active: true });
    let answer: (result: ZenResult) => void = () => undefined;
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space: closed, focusZone: makeZone(closed), windowId })),
      command: vi.fn(
        () =>
          new Promise<ZenResult>((resolve) => {
            answer = resolve;
          }),
      ),
    });
    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage }),
    );

    let entering: Promise<void> = Promise.resolve();
    act(() => {
      entering = result.current.enterZen();
    });
    await waitFor(() => expect(client.command).toHaveBeenCalledTimes(1));
    expect(client.command).toHaveBeenCalledWith(
      expect.objectContaining({ command: "set-presentation", active: true }),
    );
    expect(result.current.active).toBe(false);

    await act(async () => {
      answer({ result: "mutation", space: opened });
      await entering;
    });
    expect(result.current.active).toBe(true);
    expect(result.current.space).toEqual(opened);
  });

  it("stays in the workspace and says why when the host refuses to open the desk", async () => {
    const closed = makeSpace();
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space: closed, focusZone: makeZone(closed), windowId })),
      command: vi.fn(async () => {
        throw new Error("This computer is not answering.");
      }),
    });
    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage }),
    );
    await act(async () => {
      await result.current.enterZen();
    });
    expect(result.current.active).toBe(false);
    expect(result.current.message).toBe("This computer is not answering.");
  });

  it("says why it will not take a file, before allocating bytes or calling the client", async () => {
    const arrayBuffer = vi.fn(async () => new ArrayBuffer(0));
    const uploadBackground = vi.fn(async (): Promise<ZenSpace> => makeSpace());
    const file = {
      name: "oversized.png",
      size: MAX_ZEN_BACKGROUND_BYTES + 1,
      type: "image/png",
      arrayBuffer,
    } as unknown as File;
    const client = createClient({
      bootstrap: vi.fn(async () =>
        (() => {
          const only = makeSpace();
          return { space: only, focusZone: makeZone(only), windowId };
        })(),
      ),
      uploadBackground,
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });

    await act(async () => {
      await expect(result.current.uploadBackground(file)).rejects.toThrow("too large");
    });
    expect(result.current.message).toBe("That picture is too large. It can be up to 8 MB.");

    await act(async () => {
      await expect(
        result.current.uploadBackground({ ...file, name: "notes.pdf", size: 1, type: "" } as File),
      ).rejects.toThrow("not a PNG, JPEG, WebP or GIF");
    });
    expect(result.current.message).toBe("That file is not a PNG, JPEG, WebP or GIF picture.");
    expect(arrayBuffer).not.toHaveBeenCalled();
    expect(uploadBackground).not.toHaveBeenCalled();
  });

  it("loads the still-frame asset when Reduced Motion is on", async () => {
    const assetId = "00000000-0000-4000-8000-000000000907" as never;
    const stillAssetId = "00000000-0000-4000-8000-000000000908" as never;
    const space = makeSpace({
      active: true,
      appearance: {
        ...DEFAULT_ZEN_APPEARANCE,
        background: {
          kind: "image",
          assetId,
          stillAssetId,
          overlay: 20,
          fill: "cover",
        },
      },
    });
    const matchMedia = vi.fn().mockReturnValue({ matches: true });
    vi.stubGlobal("matchMedia", matchMedia);
    const createObjectURL = vi.fn<(blob: Blob) => string>().mockReturnValue("blob:zen-still");
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL: vi.fn() });
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space, focusZone: makeZone(space), windowId })),
      readBackground: vi.fn(async () => new Blob([new Uint8Array([1])], { type: "image/gif" })),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));
    await act(async () => {
      await result.current.enterZen();
    });
    await waitFor(() => {
      expect(result.current.backgroundObjectUrl).toBe("blob:zen-still");
    });
    expect(client.readBackground).toHaveBeenCalledWith(stillAssetId);
    expect(matchMedia).toHaveBeenCalledWith("(prefers-reduced-motion: reduce)");
  });

  it("uses bounded object URLs for image backgrounds and revokes replaced and unmounted URLs", async () => {
    const firstAssetId = "00000000-0000-4000-8000-000000000905" as never;
    const secondAssetId = "00000000-0000-4000-8000-000000000906" as never;
    const first = makeSpace({
      active: true,
      appearance: {
        ...DEFAULT_ZEN_APPEARANCE,
        background: { kind: "image", assetId: firstAssetId, overlay: 40, fill: "cover" },
      },
    });
    const second = makeSpace({
      version: 2 as AggregateVersion,
      active: true,
      appearance: {
        ...DEFAULT_ZEN_APPEARANCE,
        background: { kind: "image", assetId: secondAssetId, overlay: 40, fill: "cover" },
      },
    });
    const createObjectURL = vi
      .fn<(blob: Blob) => string>()
      .mockReturnValueOnce("blob:zen-first")
      .mockReturnValueOnce("blob:zen-second");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL, revokeObjectURL });
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space: first, focusZone: makeZone(first), windowId })),
      command: vi.fn(async (): Promise<ZenResult> => ({ result: "mutation", space: second })),
      readBackground: vi.fn(async () => new Blob([new Uint8Array([1])], { type: "image/png" })),
    });
    const { result, unmount } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });
    await waitFor(() => {
      expect(result.current.backgroundObjectUrl).toBe("blob:zen-first");
    });
    await act(async () => {
      await result.current.updateAppearance(second.appearance);
    });
    await waitFor(() => {
      expect(result.current.backgroundObjectUrl).toBe("blob:zen-second");
    });

    expect(client.readBackground).toHaveBeenNthCalledWith(1, firstAssetId);
    expect(client.readBackground).toHaveBeenNthCalledWith(2, secondAssetId);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:zen-first");
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:zen-second");
  });

  it("holds on to the picture a space was given while another background is in use", async () => {
    const picture = {
      kind: "image",
      assetId: "00000000-0000-4000-8000-000000000905" as never,
      overlay: 40,
      fill: "contain",
    } as const;
    const space = makeSpace({
      active: true,
      appearance: { ...DEFAULT_ZEN_APPEARANCE, background: picture },
    });
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", { createObjectURL: () => "blob:zen-own", revokeObjectURL });
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space, focusZone: makeZone(space), windowId })),
      command: vi.fn(async (cmd: ZenCommand): Promise<ZenResult> => ({
        result: "mutation",
        space:
          cmd.command === "update-appearance" ? { ...space, appearance: cmd.appearance } : space,
      })),
      readBackground: vi.fn(async () => new Blob([new Uint8Array([1])], { type: "image/png" })),
    });
    const { result, unmount } = renderHook(() => useZenController({ client, windowId }));
    await act(async () => {
      await result.current.enterZen();
    });
    await waitFor(() => expect(result.current.backgroundObjectUrl).toBe("blob:zen-own"));

    const dials = { dimming: 20, elementOpacity: 1 };
    const scenery = { kind: "scene", scene: "pines", dots: "medium", still: false } as const;
    for (const background of [scenery, { ...picture, overlay: 20 }]) {
      await act(async () => result.current.updateAppearance({ ...dials, background }));
      expect(result.current.space?.appearance.background).toEqual(background);
      expect(result.current.ownPicture).toMatchObject({ assetId: picture.assetId });
      expect(result.current.backgroundObjectUrl).toBe("blob:zen-own");
      expect(result.current.backgroundStatus).toBe("ready");
    }
    // It is drawn from what was read at first. Going back to it reads the file once more,
    // to know that it is still there.
    expect(client.readBackground).toHaveBeenCalledTimes(2);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledExactlyOnceWith("blob:zen-own");
  });

  it("exits Zen without clearing the durable space", async () => {
    const client = createClient({
      bootstrap: vi.fn(async () =>
        (() => {
          const only = makeSpace();
          return { space: only, focusZone: makeZone(only), windowId };
        })(),
      ),
    });
    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage }),
    );

    await act(async () => {
      await result.current.enterZen();
    });
    act(() => {
      result.current.exitZen();
    });

    expect(result.current.active).toBe(false);
    expect(result.current.space?.spaceId).toBe(spaceId);
    expect(window.sessionStorage.getItem(`${ZEN_PRESENTATION_STORAGE_PREFIX}${windowId}`)).toBe(
      null,
    );
  });

  it("falls back to the normal shell with Recover Zen when bootstrap fails", async () => {
    const client = createClient({
      bootstrap: vi.fn(async () => {
        throw new Error("Zen is unavailable.");
      }),
    });
    window.sessionStorage.setItem(`${ZEN_PRESENTATION_STORAGE_PREFIX}${windowId}`, "active");

    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage }),
    );

    await waitFor(() => {
      expect(result.current.active).toBe(false);
      expect(result.current.recoveryNeeded).toBe(true);
      expect(result.current.message).toMatch(/unavailable|recover/i);
    });
  });

  it("recovers by resetting the space and re-entering Zen", async () => {
    const space = makeSpace({ active: true });
    const client = createClient({
      bootstrap: vi
        .fn()
        .mockResolvedValueOnce({ space, focusZone: makeZone(space), windowId })
        .mockResolvedValueOnce({
          space: makeSpace({ version: 2 as AggregateVersion, active: true, elements: [] }),
          windowId,
        }),
      command: vi.fn(async (cmd: ZenCommand): Promise<ZenResult> => {
        if (cmd.command === "recover") return { result: "recover" };
        return { result: "mutation", space: makeSpace({ version: 2 as AggregateVersion }) };
      }),
    });

    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage }),
    );

    await act(async () => {
      await result.current.enterZen();
    });
    await act(async () => {
      await result.current.recoverZen();
    });

    expect(client.command).toHaveBeenCalledWith(
      expect.objectContaining({ command: "recover", spaceId, expectedVersion: 1 }),
    );
    expect(result.current.active).toBe(true);
    expect(result.current.recoveryNeeded).toBe(false);
  });

  it("collapses and restores the Navigator Bar without losing exit", () => {
    const client = createClient();
    const { result } = renderHook(() => useZenController({ client, windowId }));

    act(() => {
      result.current.setBarCollapsed(true);
    });
    expect(result.current.barCollapsed).toBe(true);
    act(() => {
      result.current.setBarCollapsed(false);
    });
    expect(result.current.barCollapsed).toBe(false);
  });

  it("rolls back optimistic element updates when the server rejects them", async () => {
    const space = makeSpace({
      elements: [
        {
          elementId: "00000000-0000-4000-8000-000000000903" as ZenElementId,
          kind: "notes",
          widgetVersion: 0 as AggregateVersion,
          content: "note",
          geometry: { x: 10, y: 10, width: 240, height: 160 },
          zIndex: 1,
          minimized: false,
          locked: false,
        },
      ],
    });
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space, focusZone: makeZone(space), windowId })),
      command: vi.fn(async () => {
        throw new Error("rejected-update");
      }),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });

    const updated = {
      ...space.elements[0]!,
      geometry: { x: 80, y: 10, width: 240, height: 160 },
    };

    await act(async () => {
      await result.current.updateElement(updated);
    });

    expect(result.current.space?.elements[0]?.geometry.x).toBe(10);
    expect(result.current.message).toMatch(/stale|failed|rejected/i);
  });

  it.each([
    ["a scenery", { kind: "scene", scene: "pines", dots: "medium", still: false }],
    ["a picture", { kind: "builtin", presetId: "tide", overlay: 20, fill: "cover" }],
  ] as const)(
    "says where to update when the host is too old for %s, and keeps the one in use",
    async (_, background) => {
      const space = makeSpace();
      let status: number | undefined = 400;
      const client = createClient({
        bootstrap: vi.fn(async () => ({ space, focusZone: makeZone(space), windowId })),
        command: vi.fn(async (cmd: ZenCommand): Promise<ZenResult> => {
          if (cmd.command === "update-appearance" && status !== undefined)
            throw new ZenClientFailure("Zen command is invalid.", status);
          return { result: "mutation", space: makeSpace({ active: true }) };
        }),
      });
      const { result } = renderHook(() => useZenController({ client, windowId }));
      await act(async () => {
        await result.current.enterZen();
      });

      const dials = { dimming: 20, elementOpacity: 1 };
      await act(async () => result.current.updateAppearance({ ...dials, background }));
      expect(result.current.message).toMatch(/is older and does not have this background/);
      expect(result.current.space?.appearance).toEqual(DEFAULT_ZEN_APPEARANCE);

      // Any other refusal, and a dial alone, say what went wrong themselves.
      await act(async () => result.current.updateAppearance(dials));
      expect(result.current.message).toBe("Zen command is invalid.");
      status = 500;
      await act(async () => result.current.updateAppearance({ ...dials, background }));
      expect(result.current.message).toBe("Zen command is invalid.");

      // The next press takes the message away.
      status = undefined;
      await act(async () => result.current.updateAppearance(dials));
      expect(result.current.message).toBeUndefined();
    },
  );

  it("shows a look as soon as it is chosen, and the saved one again if the host refuses it", async () => {
    const space = makeSpace({ active: true });
    const answers: Array<{
      readonly save: (saved: ZenSpace) => void;
      readonly refuse: () => void;
    }> = [];
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space, focusZone: makeZone(space), windowId })),
      command: vi.fn((cmd: ZenCommand): Promise<ZenResult> => {
        if (cmd.command !== "update-appearance")
          return Promise.resolve({ result: "mutation", space });
        return new Promise((resolve, reject) => {
          answers.push({
            save: (saved) => resolve({ result: "mutation", space: saved }),
            refuse: () => reject(new ZenClientFailure("Zen command is invalid.", 400)),
          });
        });
      }),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));
    await act(async () => {
      await result.current.enterZen();
    });

    const background = { kind: "scene", scene: "pines", dots: "medium", still: false } as const;
    const chosen = { ...DEFAULT_ZEN_APPEARANCE, dimming: 20, elementOpacity: 1, background };
    await act(async () => {
      void result.current.updateAppearance({ dimming: 20, elementOpacity: 1, background });
    });
    expect(result.current.space?.appearance).toEqual(chosen);

    // The next one is a change to what is seen, though nothing has been saved yet.
    await act(async () => {
      void result.current.updateAppearance({ dimming: 45, elementOpacity: 1 });
    });
    expect(result.current.space?.appearance).toEqual({ ...chosen, dimming: 45 });

    const saved = makeSpace({ active: true, version: 2 as AggregateVersion, appearance: chosen });
    await act(async () => answers[0]?.save(saved));
    expect(result.current.space?.appearance).toEqual({ ...chosen, dimming: 45 });
    await act(async () => answers[1]?.refuse());
    expect(result.current.space).toEqual(saved);
    expect(result.current.message).toBe("Zen command is invalid.");
  });

  it("reverts optimistic geometry and surfaces a typed refusal reason for a removed element", async () => {
    const space = makeSpace({
      elements: [
        {
          elementId: "00000000-0000-4000-8000-000000000903" as ZenElementId,
          kind: "notes",
          widgetVersion: 0 as AggregateVersion,
          content: "note",
          geometry: { x: 10, y: 10, width: 240, height: 160 },
          zIndex: 1,
          minimized: false,
          locked: false,
        },
      ],
    });
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space, focusZone: makeZone(space), windowId })),
      command: vi.fn(async (): Promise<ZenResult> => ({
        status: "refused",
        kind: "unknown-element",
        message: "That card was removed.",
      })),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });

    const updated = {
      ...space.elements[0]!,
      geometry: { x: 80, y: 10, width: 240, height: 160 },
    };

    await act(async () => {
      await result.current.updateElement(updated);
    });

    expect(result.current.space?.elements[0]?.geometry.x).toBe(10);
    expect(result.current.message).toMatch(/removed|unknown-element/i);
  });

  it("refreshes the server snapshot after a typed stale-version refusal", async () => {
    const localSpace = makeSpace({
      version: 1 as AggregateVersion,
      active: true,
      elements: [
        {
          elementId: "00000000-0000-4000-8000-000000000903" as ZenElementId,
          kind: "notes",
          widgetVersion: 0 as AggregateVersion,
          content: "note",
          geometry: { x: 10, y: 10, width: 240, height: 160 },
          zIndex: 1,
          minimized: false,
          locked: false,
        },
      ],
    });
    const serverSpace = makeSpace({
      version: 2 as AggregateVersion,
      active: true,
      viewport: { panX: 80, panY: 20, scale: 1.25 },
    });
    const client = createClient({
      bootstrap: vi
        .fn()
        .mockResolvedValueOnce({ space: localSpace, focusZone: makeZone(localSpace), windowId })
        .mockResolvedValueOnce({
          space: serverSpace,
          focusZone: makeZone(serverSpace),
          windowId,
        }),
      command: vi.fn(async (): Promise<ZenResult> => ({
        status: "refused",
        kind: "stale-version",
        message: "The space changed elsewhere.",
      })),
    });
    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage }),
    );

    await act(async () => {
      await result.current.enterZen();
    });
    await act(async () => {
      await result.current.updateElement({
        ...localSpace.elements[0]!,
        geometry: { x: 80, y: 10, width: 240, height: 160 },
      });
    });

    expect(client.bootstrap).toHaveBeenCalledTimes(2);
    expect(result.current.space?.version).toBe(2);
    expect(result.current.space?.viewport.panX).toBe(80);
    expect(result.current.message).toMatch(/changed|refresh/i);
  });

  it("serializes element updates so a resize cannot be replaced by a stale focus response", async () => {
    const element = {
      elementId: "00000000-0000-4000-8000-000000000903" as ZenElementId,
      kind: "notes" as const,
      widgetVersion: 0 as AggregateVersion,
      content: "note",
      geometry: { x: 10, y: 10, width: 240, height: 160 },
      zIndex: 1,
      minimized: false,
      locked: false,
    };
    const initial = makeSpace({ active: true, elements: [element] });
    const focused = makeSpace({
      version: 2 as AggregateVersion,
      active: true,
      elements: [{ ...element, zIndex: 2 }],
    });
    const resized = makeSpace({
      version: 3 as AggregateVersion,
      active: true,
      elements: [{ ...element, zIndex: 2, geometry: { ...element.geometry, x: 80 } }],
    });
    let updateCalls = 0;
    let resolveFocus: ((result: ZenResult) => void) | undefined;
    const bootstrap = vi.fn(async () => {
      const space = bootstrap.mock.calls.length === 1 ? initial : focused;
      return { space, focusZone: makeZone(space), windowId };
    });
    const client = createClient({
      bootstrap,
      command: vi.fn(async (command: ZenCommand): Promise<ZenResult> => {
        if (command.command !== "update-element") {
          return { result: "mutation", space: initial };
        }
        updateCalls += 1;
        if (updateCalls === 1) {
          return new Promise((resolve) => {
            resolveFocus = resolve;
          });
        }
        if (command.expectedVersion === initial.version) {
          throw new Error("Zen error: stale-version");
        }
        return { result: "mutation", space: resized };
      }),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });

    const focusRequest = result.current.updateElement({ ...element, zIndex: 2 });
    await waitFor(() => expect(updateCalls).toBe(1));
    const resizeRequest = result.current.updateElement({
      ...element,
      zIndex: 2,
      geometry: { ...element.geometry, x: 80 },
    });
    resolveFocus?.({ result: "mutation", space: focused });

    await act(async () => {
      await Promise.all([focusRequest, resizeRequest]);
    });

    expect(client.command).toHaveBeenNthCalledWith(2, {
      command: "update-element",
      spaceId,
      element: { ...element, zIndex: 2, geometry: { ...element.geometry, x: 80 } },
      expectedVersion: 2,
    });
    expect(result.current.space?.elements[0]?.geometry.x).toBe(80);
  });

  it("removes the card its own press just raised, though the host has not answered the raise", async () => {
    const card = (elementId: string, zIndex: number) => ({
      elementId: elementId as ZenElementId,
      kind: "notes" as const,
      widgetVersion: 0 as AggregateVersion,
      content: "note",
      geometry: { x: 10, y: 10, width: 240, height: 160 },
      zIndex,
      minimized: false,
      locked: false,
    });
    const behind = card("00000000-0000-4000-8000-000000000903", 1);
    const front = card("00000000-0000-4000-8000-000000000904", 2);
    // A host that keeps one desk and answers a raise only when it is told to.
    let kept = makeSpace({ active: true, elements: [behind, front] });
    let answerRaise: (() => void) | undefined;
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space: kept, focusZone: makeZone(kept), windowId })),
      command: vi.fn(async (command: ZenCommand): Promise<ZenResult> => {
        if (command.command !== "update-element" && command.command !== "remove-element")
          return { result: "mutation", space: kept };
        if (command.expectedVersion !== kept.version) throw new Error("Zen error: stale-version");
        kept = {
          ...kept,
          version: (kept.version + 1) as AggregateVersion,
          elements:
            command.command === "remove-element"
              ? kept.elements.filter((element) => element.elementId !== command.elementId)
              : kept.elements.map((element) =>
                  element.elementId === command.element.elementId ? command.element : element,
                ),
        };
        const space = kept;
        if (command.command === "update-element")
          await new Promise<void>((resolve) => {
            answerRaise = resolve;
          });
        return { result: "mutation", space };
      }),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));
    await act(async () => {
      await result.current.enterZen();
    });

    // One press: down raises the card, and up is on its Remove key.
    const raise = result.current.updateElement({ ...behind, zIndex: 3 });
    await waitFor(() => expect(answerRaise).toBeTypeOf("function"));
    let removal: Promise<void> | undefined;
    act(() => {
      removal = result.current.removeElement(behind.elementId);
    });
    // It is gone at once, before the host has answered anything.
    expect(result.current.space?.elements.map(({ elementId }) => elementId)).toEqual([
      front.elementId,
    ]);

    await act(async () => {
      answerRaise?.();
      await Promise.all([raise, removal]);
    });
    expect(kept.elements.map(({ elementId }) => elementId)).toEqual([front.elementId]);
    expect(result.current.space?.elements.map(({ elementId }) => elementId)).toEqual([
      front.elementId,
    ]);
    expect(result.current.message).toBeUndefined();
  });

  it("puts a card back when the host refuses its removal", async () => {
    const card = {
      elementId: "00000000-0000-4000-8000-000000000903" as ZenElementId,
      kind: "notes" as const,
      widgetVersion: 0 as AggregateVersion,
      content: "note",
      geometry: { x: 10, y: 10, width: 240, height: 160 },
      zIndex: 1,
      minimized: false,
      locked: false,
    };
    const kept = makeSpace({ active: true, elements: [card] });
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space: kept, focusZone: makeZone(kept), windowId })),
      command: vi.fn(async (command: ZenCommand): Promise<ZenResult> => {
        if (command.command === "remove-element") throw new Error("Zen could not be saved.");
        return { result: "mutation", space: kept };
      }),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));
    await act(async () => {
      await result.current.enterZen();
    });

    await act(async () => {
      await result.current.removeElement(card.elementId);
    });

    expect(result.current.space?.elements).toEqual([card]);
    expect(result.current.message).toBe("Zen could not be saved.");
  });

  it("uploads a background against the version left by an in-flight element update", async () => {
    const element = {
      elementId: "00000000-0000-4000-8000-000000000903" as ZenElementId,
      kind: "notes" as const,
      widgetVersion: 0 as AggregateVersion,
      content: "note",
      geometry: { x: 10, y: 10, width: 240, height: 160 },
      zIndex: 1,
      minimized: false,
      locked: false,
    };
    const initial = makeSpace({ active: true, elements: [element] });
    const focused = makeSpace({
      version: 2 as AggregateVersion,
      active: true,
      elements: [{ ...element, zIndex: 2 }],
    });
    const assetId = "00000000-0000-4000-8000-000000000910" as never;
    const uploaded = makeSpace({
      version: 3 as AggregateVersion,
      active: true,
      elements: focused.elements,
      appearance: {
        ...DEFAULT_ZEN_APPEARANCE,
        background: { kind: "image", assetId, overlay: 40, fill: "cover" },
      },
    });
    let resolveFocus: ((result: ZenResult) => void) | undefined;
    vi.stubGlobal("URL", {
      createObjectURL: vi.fn(() => "blob:uploaded-background"),
      revokeObjectURL: vi.fn(),
    });
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space: initial, focusZone: makeZone(initial), windowId })),
      command: vi.fn(async (command: ZenCommand): Promise<ZenResult> => {
        if (command.command !== "update-element") return { result: "mutation", space: initial };
        return new Promise((resolve) => {
          resolveFocus = resolve;
        });
      }),
      uploadBackground: vi.fn(async (input) => {
        if (input.expectedVersion !== focused.version) {
          throw new Error("Zen error: stale-version");
        }
        return uploaded;
      }),
      readBackground: vi.fn(async () => new Blob([new Uint8Array([1])], { type: "image/png" })),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });

    const focusRequest = result.current.updateElement({ ...element, zIndex: 2 });
    await waitFor(() =>
      expect(client.command).toHaveBeenCalledWith(
        expect.objectContaining({ command: "update-element", expectedVersion: 1 }),
      ),
    );
    const file = {
      name: "uploaded.png",
      size: 1,
      type: "image/png",
      arrayBuffer: vi.fn(async () => new Uint8Array([1]).buffer),
    } as unknown as File;
    const uploadRequest = result.current.uploadBackground(file);
    resolveFocus?.({ result: "mutation", space: focused });

    await act(async () => {
      await Promise.all([focusRequest, uploadRequest]);
    });

    expect(client.uploadBackground).toHaveBeenCalledWith(
      expect.objectContaining({ spaceId, expectedVersion: 2 }),
    );
    expect(result.current.space?.appearance.background).toEqual({
      kind: "image",
      assetId,
      overlay: 40,
      fill: "cover",
    });
    await waitFor(() =>
      expect(result.current.backgroundObjectUrl).toBe("blob:uploaded-background"),
    );
  });

  it("refreshes the server snapshot after a typed stale-version conflict", async () => {
    const localSpace = makeSpace({ version: 1 as AggregateVersion, active: true });
    const serverSpace = makeSpace({
      version: 2 as AggregateVersion,
      active: true,
      viewport: { panX: 80, panY: 20, scale: 1.25 },
    });
    const client = createClient({
      bootstrap: vi
        .fn()
        .mockResolvedValueOnce({ space: localSpace, focusZone: makeZone(localSpace), windowId })
        .mockResolvedValueOnce({ space: serverSpace, focusZone: makeZone(serverSpace), windowId }),
      command: vi.fn(async () => {
        throw new Error("Zen error: stale-version");
      }),
    });
    const { result } = renderHook(() =>
      useZenController({ client, windowId, storage: window.sessionStorage }),
    );

    await act(async () => {
      await result.current.enterZen();
    });
    await act(async () => {
      await result.current.updateViewport({ panX: 10, panY: 10, scale: 1.1 });
    });

    expect(client.bootstrap).toHaveBeenCalledTimes(2);
    expect(result.current.space?.version).toBe(2);
    expect(result.current.space?.viewport).toEqual(serverSpace.viewport);
    expect(result.current.message).toMatch(/changed|refresh/i);
  });

  it("creates and saves a versioned Notes widget through typed commands", async () => {
    const initial = makeSpace({ active: true });
    const notes = {
      elementId: "00000000-0000-4000-8000-000000000903" as ZenElementId,
      kind: "notes" as const,
      widgetVersion: 0 as AggregateVersion,
      content: "",
      geometry: { x: 64, y: 96, width: 420, height: 260 },
      zIndex: 1,
      minimized: false,
      locked: false,
    };
    const created = makeSpace({ version: 2 as AggregateVersion, active: true, elements: [notes] });
    const saved = makeSpace({
      version: 3 as AggregateVersion,
      active: true,
      elements: [{ ...notes, widgetVersion: 1 as AggregateVersion, content: "Durable" }],
    });
    const client = createClient({
      bootstrap: vi.fn(async () => ({ space: initial, focusZone: makeZone(initial), windowId })),
      command: vi
        .fn()
        .mockResolvedValueOnce({ result: "mutation", space: created })
        .mockResolvedValueOnce({ result: "mutation", space: saved }),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });
    await act(async () => {
      await result.current.createWidget("notes");
    });
    await act(async () => {
      await result.current.saveNotes(notes.elementId, "Durable", notes.widgetVersion);
    });

    expect(client.command).toHaveBeenNthCalledWith(1, {
      command: "create-widget",
      spaceId,
      kind: "notes",
      expectedVersion: 1,
    });
    expect(client.command).toHaveBeenNthCalledWith(2, {
      command: "save-notes",
      spaceId,
      elementId: notes.elementId,
      content: "Durable",
      expectedVersion: 2,
      expectedWidgetVersion: 0,
    });
    expect(result.current.space).toEqual(saved);
  });

  it("refreshes after a stale widget conflict and rejects the local save honestly", async () => {
    const notes = {
      elementId: "00000000-0000-4000-8000-000000000903" as ZenElementId,
      kind: "notes" as const,
      widgetVersion: 1 as AggregateVersion,
      content: "Server copy",
      geometry: { x: 64, y: 96, width: 420, height: 260 },
      zIndex: 1,
      minimized: false,
      locked: false,
    };
    const initial = makeSpace({ version: 2 as AggregateVersion, active: true, elements: [notes] });
    const refreshed = makeSpace({
      version: 3 as AggregateVersion,
      active: true,
      elements: [{ ...notes, widgetVersion: 2 as AggregateVersion, content: "Newer copy" }],
    });
    const client = createClient({
      bootstrap: vi
        .fn()
        .mockResolvedValueOnce({ space: initial, focusZone: makeZone(initial), windowId })
        .mockResolvedValueOnce({ space: refreshed, focusZone: makeZone(refreshed), windowId }),
      command: vi.fn(async () => {
        throw new Error("Zen error: stale-widget-version");
      }),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });
    let rejected: unknown;
    await act(async () => {
      try {
        await result.current.saveNotes(notes.elementId, "Local draft", notes.widgetVersion);
      } catch (error) {
        rejected = error;
      }
    });

    expect(String(rejected)).toMatch(/stale-widget-version/);
    expect(client.bootstrap).toHaveBeenCalledTimes(2);
    expect(result.current.space).toEqual(refreshed);
    expect(result.current.message).toMatch(/changed|refresh/i);
  });

  it("sends barCollapsed to the server when the Navigator Bar is toggled", async () => {
    const client = createClient();
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });
    act(() => {
      result.current.setBarCollapsed(true);
    });
    await waitFor(() => {
      expect(result.current.barCollapsed).toBe(true);
    });

    expect(client.command).toHaveBeenLastCalledWith(
      expect.objectContaining({ command: "set-presentation", barCollapsed: true }),
    );
  });

  it("serializes exit behind an in-flight bar collapse and keeps it authoritative", async () => {
    const client = createClient();
    const pending: Array<{ resolve: (space: ZenSpace) => void; cmd: ZenCommand }> = [];
    client.command = vi.fn(async (cmd: ZenCommand): Promise<ZenResult> => {
      if (cmd.command === "create-space") {
        return { result: "create-space", space: makeSpace({ active: true }) };
      }
      if (cmd.command === "set-presentation") {
        return new Promise((resolve) => {
          pending.push({
            resolve: (space) => resolve({ result: "mutation", space }),
            cmd,
          });
        });
      }
      return {
        result: "mutation",
        space: makeSpace({ version: (cmd as any).expectedVersion + 1 }),
      };
    });

    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });

    act(() => {
      result.current.setBarCollapsed(true);
    });
    act(() => {
      result.current.exitZen();
    });

    // Only the collapse command should be in flight while it is unresolved;
    // exit must wait and use the returned version.
    await waitFor(() => expect(pending.length).toBe(1));
    const collapse = pending[0]!;
    expect(collapse.cmd).toMatchObject({
      command: "set-presentation",
      barCollapsed: true,
      expectedVersion: 1,
    });

    collapse.resolve(
      makeSpace({ version: 2 as AggregateVersion, active: true, barCollapsed: true }),
    );

    await waitFor(() => expect(pending.length).toBe(2));
    const exit = pending[1]!;
    expect(exit.cmd).toMatchObject({
      command: "set-presentation",
      active: false,
      expectedVersion: 2,
    });

    exit.resolve(makeSpace({ version: 3 as AggregateVersion, active: false, barCollapsed: true }));

    await waitFor(() => expect(result.current.active).toBe(false));
  });

  it("sends active false to the server on exit", async () => {
    const client = createClient();
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });
    act(() => {
      result.current.exitZen();
    });
    await waitFor(() => {
      expect(client.command).toHaveBeenLastCalledWith(
        expect.objectContaining({ command: "set-presentation", active: false }),
      );
    });
    expect(result.current.active).toBe(false);
  });

  it("keeps exit inactive when the set-presentation request is rejected", async () => {
    const client = createClient({
      command: vi.fn(async (cmd: ZenCommand): Promise<ZenResult> => {
        if (cmd.command === "create-space") {
          return { result: "create-space", space: makeSpace({ active: true }) };
        }
        if (cmd.command === "set-presentation" && cmd.active === false) {
          throw new Error("Server refused to save the exit state.");
        }
        return {
          result: "mutation",
          space: makeSpace({ version: (cmd as any).expectedVersion + 1 }),
        };
      }),
    });

    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });

    act(() => {
      result.current.exitZen();
    });

    await waitFor(() => {
      expect(client.command).toHaveBeenLastCalledWith(
        expect.objectContaining({ command: "set-presentation", active: false }),
      );
    });

    await waitFor(() => {
      expect(result.current.message).toMatch(/exit|save|workspace/i);
    });
    expect(result.current.active).toBe(false);
    expect(result.current.recoveryNeeded).toBe(false);
  });

  it("keeps exit inactive when stale-version refresh returns active=true", async () => {
    const client = createClient({
      command: vi.fn(async (cmd: ZenCommand): Promise<ZenResult> => {
        if (cmd.command === "create-space") {
          return { result: "create-space", space: makeSpace({ active: true }) };
        }
        if (cmd.command === "set-presentation" && cmd.active === false) {
          throw new Error("stale-version conflict");
        }
        return {
          result: "mutation",
          space: makeSpace({ version: (cmd as any).expectedVersion + 1 }),
        };
      }),
      bootstrap: (() => {
        let calls = 0;
        return vi.fn(async (): Promise<ZenBootstrapResponse> => {
          calls++;
          if (calls === 1) return { space: null as ZenSpace | null, focusZone: null, windowId };
          const only = makeSpace({ version: 3 as AggregateVersion, active: true });
          return { space: only, focusZone: makeZone(only), windowId };
        });
      })(),
    });

    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });

    act(() => {
      result.current.exitZen();
    });

    await waitFor(() => {
      expect(client.command).toHaveBeenLastCalledWith(
        expect.objectContaining({ command: "set-presentation", active: false }),
      );
    });

    await waitFor(() => {
      expect(result.current.message).toMatch(/exit|refresh|available|workspace/i);
    });
    expect(result.current.active).toBe(false);
  });
});

describe("useZenController focus zone", () => {
  const second = "00000000-0000-4000-8000-000000000905" as ZenSpaceId;

  function twoSpaceZone(activeSpaceId: ZenSpaceId): ZenFocusZone {
    return {
      windowId,
      version: 2 as AggregateVersion,
      spaces: [
        { spaceId, name: "Focus", position: 0 },
        { spaceId: second, name: "Review", position: 1 },
      ],
      activeSpaceId,
      createdAt: "2026-07-26T12:00:00.000Z" as ZenFocusZone["createdAt"],
      updatedAt: "2026-07-26T12:00:00.000Z" as ZenFocusZone["updatedAt"],
    };
  }

  it("shows the space the switcher picked, adopting the zone the server returned", async () => {
    const showing = makeSpace({ spaceId: second, active: true });
    const client = createClient({
      bootstrap: vi.fn(async () => ({
        space: makeSpace({ active: true }),
        focusZone: twoSpaceZone(spaceId),
        windowId,
      })),
      space: vi.fn(async () => ({
        result: "focus-zone-updated" as const,
        zone: twoSpaceZone(second),
        space: showing,
      })),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });
    await act(async () => {
      await result.current.showSpace(second);
    });

    expect(client.space).toHaveBeenCalledWith({
      command: "activate-space",
      spaceId: second,
      expectedVersion: 2,
    });
    expect(result.current.space?.spaceId).toBe(second);
    expect(result.current.focusZone?.activeSpaceId).toBe(second);
  });

  it("puts nothing on a space that was chosen in another one before it", async () => {
    const refusals: Array<() => void> = [];
    const client = createClient({
      bootstrap: vi.fn(async () => ({
        space: makeSpace({ active: true }),
        focusZone: twoSpaceZone(spaceId),
        windowId,
      })),
      command: vi.fn((cmd: ZenCommand): Promise<ZenResult> => {
        if (cmd.command !== "update-appearance")
          return Promise.resolve({ result: "mutation", space: makeSpace({ active: true }) });
        return new Promise((_, reject) => {
          refusals.push(() => reject(new ZenClientFailure("Zen command is invalid.", 400)));
        });
      }),
      space: vi.fn(async () => ({
        result: "focus-zone-updated" as const,
        zone: twoSpaceZone(second),
        space: makeSpace({ spaceId: second, active: true }),
      })),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));
    await act(async () => {
      await result.current.enterZen();
    });

    // The second choice waits for the first one's answer, and meanwhile the other space opens.
    await act(async () => {
      void result.current.updateAppearance({ dimming: 20, elementOpacity: 1 });
      void result.current.updateAppearance({ dimming: 45, elementOpacity: 1 });
      await result.current.showSpace(second);
    });
    await act(async () => refusals[0]?.());

    expect(result.current.space?.spaceId).toBe(second);
    expect(result.current.space?.appearance).toEqual(DEFAULT_ZEN_APPEARANCE);
    expect(client.command).toHaveBeenCalledWith(
      expect.objectContaining({ command: "update-appearance", spaceId }),
    );
    expect(client.command).not.toHaveBeenCalledWith(
      expect.objectContaining({ command: "update-appearance", spaceId: second }),
    );
  });

  it("wraps to the first space when cycling past the last one", async () => {
    const client = createClient({
      bootstrap: vi.fn(async () => ({
        space: makeSpace({ spaceId: second, active: true }),
        focusZone: twoSpaceZone(second),
        windowId,
      })),
      space: vi.fn(async () => ({
        result: "focus-zone-updated" as const,
        zone: twoSpaceZone(spaceId),
        space: makeSpace({ active: true }),
      })),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });
    await act(async () => {
      await result.current.cycleSpace(1);
    });

    expect(client.space).toHaveBeenCalledWith(
      expect.objectContaining({ command: "activate-space", spaceId }),
    );
  });

  it("reports a space command the window's zone has moved past rather than switching", async () => {
    const client = createClient({
      bootstrap: vi.fn(async () => ({
        space: makeSpace({ active: true }),
        focusZone: twoSpaceZone(spaceId),
        windowId,
      })),
      space: vi.fn(async () => {
        throw new Error("Zen error: stale-version");
      }),
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });
    await act(async () => {
      await result.current.showSpace(second);
    });

    expect(result.current.space?.spaceId).toBe(spaceId);
    expect(result.current.message).toMatch(/stale-version/);
  });

  it("retries ensureAssistant automatically when Navigator becomes ready or switches models while open", async () => {
    const providerA = "00000000-0000-4000-8000-000000000901";
    const providerB = "00000000-0000-4000-8000-000000000902";
    const makeAssistantSnapshot = (providerInstanceId: string, modelId: string) => ({
      status: "ready" as const,
      binding: {
        threadId: "00000000-0000-4000-8000-000000000950" as never,
        providerId: providerInstanceId,
        modelId,
      },
      provider: {
        providerInstanceId: providerInstanceId as never,
        providerLabel: providerInstanceId === providerA ? "Provider A" : "Provider B",
        modelId: modelId as never,
        modelLabel: modelId,
        readiness: "ready" as const,
        toolCapability: "supported" as const,
      },
      transcript: [],
      manualControls: ["threads", "widgets", "add", "placement", "appearance"] as const,
    });
    const ensureAssistant = vi
      .fn()
      .mockResolvedValueOnce(makeAssistantSnapshot(providerA, "model-a"))
      .mockResolvedValueOnce(makeAssistantSnapshot(providerB, "model-b"));
    const client = createClient({
      bootstrap: vi.fn(async () => ({
        space: makeSpace({ active: true }),
        focusZone: twoSpaceZone(spaceId),
        windowId,
      })),
      ensureAssistant,
    });

    type NavState = NonNullable<Parameters<typeof useZenController>[0]["navigatorAssistantState"]>;
    const { result, rerender } = renderHook<
      ReturnType<typeof useZenController>,
      { readonly navigatorAssistantState: NavState }
    >(
      (props) =>
        useZenController({
          client,
          windowId,
          navigatorAssistantState: props.navigatorAssistantState,
        }),
      {
        initialProps: {
          navigatorAssistantState: {
            kind: "unconfigured",
            settingsTarget: { section: "navigator", setting: "default-model" },
          },
        },
      },
    );

    await act(async () => {
      await result.current.openAssistant();
    });
    expect(result.current.assistantOpen).toBe(true);
    expect(result.current.assistant).toBeNull();
    expect(ensureAssistant).not.toHaveBeenCalled();

    // Completing first-time model setup turns Navigator ready and binds Zen automatically.
    rerender({
      navigatorAssistantState: {
        kind: "ready",
        snapshot: {
          status: "ready",
          settingsTarget: { section: "navigator", setting: "default-model" },
          threadId: null,
          transcript: [],
          defaultProvider: { providerInstanceId: providerA as never, modelId: "model-a" as never },
          imageInput: "supported",
          visionReviewer: null,
        },
      },
    });
    await waitFor(() => {
      expect(ensureAssistant).toHaveBeenCalledTimes(1);
      expect(result.current.assistant?.provider?.modelId).toBe("model-a");
    });

    // Changing the configured model re-ensures Zen so provider metadata stays fresh.
    rerender({
      navigatorAssistantState: {
        kind: "ready",
        snapshot: {
          status: "ready",
          settingsTarget: { section: "navigator", setting: "default-model" },
          threadId: "00000000-0000-4000-8000-000000000950" as never,
          transcript: [],
          defaultProvider: { providerInstanceId: providerB as never, modelId: "model-b" as never },
          imageInput: "supported",
          visionReviewer: null,
        },
      },
    });
    await waitFor(() => {
      expect(ensureAssistant).toHaveBeenCalledTimes(2);
      expect(result.current.assistant?.provider?.modelId).toBe("model-b");
    });
  });

  it("clears panelBusy when Navigator is closed while ensureAssistant is pending and still ignores stale results", async () => {
    const providerA = "00000000-0000-4000-8000-000000000901";
    const staleSnapshot = {
      status: "ready" as const,
      binding: {
        threadId: "00000000-0000-4000-8000-000000000950" as never,
        providerId: providerA,
        modelId: "model-a",
      },
      provider: {
        providerInstanceId: providerA as never,
        providerLabel: "Provider A",
        modelId: "model-a" as never,
        modelLabel: "Model A",
        readiness: "ready" as const,
        toolCapability: "supported" as const,
      },
      transcript: [],
      manualControls: ["threads", "widgets", "add", "placement", "appearance"] as const,
    };
    let resolveEnsure: ((snapshot: typeof staleSnapshot) => void) | undefined;
    const ensureAssistant = vi.fn(
      () =>
        new Promise<typeof staleSnapshot>((resolve) => {
          resolveEnsure = resolve;
        }),
    );
    const bootstrap = vi.fn(async () => ({
      space: makeSpace({ active: true }),
      focusZone: twoSpaceZone(spaceId),
      windowId,
    }));
    const client = createClient({ bootstrap, ensureAssistant });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });
    const bootstrapCallsBeforeOpen = bootstrap.mock.calls.length;

    let openPromise: Promise<void> | undefined;
    act(() => {
      openPromise = result.current.openAssistant();
    });
    await waitFor(() => {
      expect(result.current.assistantOpen).toBe(true);
      expect(result.current.panelBusy).toBe(true);
    });

    // Closing Navigator invalidates the pending ensure and releases its busy hold
    // so space controls are not stuck disabled.
    act(() => {
      result.current.setAssistantOpen(false);
    });
    await waitFor(() => {
      expect(result.current.assistantOpen).toBe(false);
      expect(result.current.panelBusy).toBe(false);
    });

    // When the invalidated request settles, stale results are still ignored and
    // panelBusy remains clear.
    await act(async () => {
      resolveEnsure?.(staleSnapshot);
      await openPromise;
    });
    expect(result.current.assistant).toBeNull();
    expect(result.current.panelBusy).toBe(false);
    expect(bootstrap).toHaveBeenCalledTimes(bootstrapCallsBeforeOpen);
  });

  it("releases an invalidated assistant ensure without prematurely clearing another pending space mutation", async () => {
    const providerA = "00000000-0000-4000-8000-000000000901";
    const staleSnapshot = {
      status: "ready" as const,
      binding: {
        threadId: "00000000-0000-4000-8000-000000000950" as never,
        providerId: providerA,
        modelId: "model-a",
      },
      provider: {
        providerInstanceId: providerA as never,
        providerLabel: "Provider A",
        modelId: "model-a" as never,
        modelLabel: "Model A",
        readiness: "ready" as const,
        toolCapability: "supported" as const,
      },
      transcript: [],
      manualControls: ["threads", "widgets", "add", "placement", "appearance"] as const,
    };
    let resolveEnsure: ((snapshot: typeof staleSnapshot) => void) | undefined;
    const ensureAssistant = vi.fn(
      () =>
        new Promise<typeof staleSnapshot>((resolve) => {
          resolveEnsure = resolve;
        }),
    );
    let resolveSpace: ((result: ZenFocusZoneResult) => void) | undefined;
    const spaceCommand = vi.fn(
      () =>
        new Promise<ZenFocusZoneResult>((resolve) => {
          resolveSpace = resolve;
        }),
    );
    const client = createClient({
      bootstrap: vi.fn(async () => ({
        space: makeSpace({ active: true }),
        focusZone: twoSpaceZone(spaceId),
        windowId,
      })),
      ensureAssistant,
      space: spaceCommand,
    });
    const { result } = renderHook(() => useZenController({ client, windowId }));

    await act(async () => {
      await result.current.enterZen();
    });

    let openPromise: Promise<void> | undefined;
    let spacePromise: Promise<void> | undefined;
    act(() => {
      openPromise = result.current.openAssistant();
      spacePromise = result.current.addSpace("Design");
    });
    await waitFor(() => {
      expect(result.current.assistantOpen).toBe(true);
      expect(result.current.panelBusy).toBe(true);
    });

    // Closing Navigator releases only its own hold; the in-flight space mutation
    // keeps panelBusy true until it completes.
    act(() => {
      result.current.setAssistantOpen(false);
    });
    await waitFor(() => {
      expect(result.current.assistantOpen).toBe(false);
    });
    expect(result.current.panelBusy).toBe(true);

    // Resolving the invalidated ensure while the space mutation is still pending
    // must not clear panelBusy either.
    await act(async () => {
      resolveEnsure?.(staleSnapshot);
      await openPromise;
    });
    expect(result.current.assistant).toBeNull();
    expect(result.current.panelBusy).toBe(true);

    // Once the space mutation settles, panelBusy clears.
    await act(async () => {
      resolveSpace?.({
        result: "focus-zone-updated",
        zone: twoSpaceZone(second),
        space: makeSpace({ spaceId: second, active: true }),
      });
      await spacePromise;
    });
    expect(result.current.panelBusy).toBe(false);
  });

  it("clears the assistant snapshot on close so reopening for a new model never exposes a stale snapshot while pending or rejected", async () => {
    const providerA = "00000000-0000-4000-8000-000000000901";
    const providerB = "00000000-0000-4000-8000-000000000902";
    const makeAssistantSnapshot = (
      providerInstanceId: string,
      modelId: string,
      toolCapability: "supported" | "unsupported",
    ) => ({
      status: "ready" as const,
      binding: {
        threadId: "00000000-0000-4000-8000-000000000950" as never,
        providerId: providerInstanceId,
        modelId,
      },
      provider: {
        providerInstanceId: providerInstanceId as never,
        providerLabel: providerInstanceId === providerA ? "Provider A" : "Provider B",
        modelId: modelId as never,
        modelLabel: modelId,
        readiness: "ready" as const,
        toolCapability,
        ...(toolCapability === "unsupported"
          ? { toolCapabilityReason: "Model B does not support Zen tools." }
          : {}),
      },
      transcript: [],
      manualControls: ["threads", "widgets", "add", "placement", "appearance"] as const,
    });
    type AssistantSnap = ReturnType<typeof makeAssistantSnapshot>;
    type NavState = NonNullable<Parameters<typeof useZenController>[0]["navigatorAssistantState"]>;
    const readyState = (providerInstanceId: string, modelId: string): NavState => ({
      kind: "ready",
      snapshot: {
        status: "ready",
        settingsTarget: { section: "navigator", setting: "default-model" },
        threadId: "00000000-0000-4000-8000-000000000950" as never,
        transcript: [],
        defaultProvider: {
          providerInstanceId: providerInstanceId as never,
          modelId: modelId as never,
        },
        imageInput: "supported",
        visionReviewer: null,
      },
    });

    const snapshotA = makeAssistantSnapshot(providerA, "model-a", "supported");
    const snapshotB = makeAssistantSnapshot(providerB, "model-b", "unsupported");
    let resolvePendingEnsure: ((snapshot: AssistantSnap) => void) | undefined;
    let rejectPendingEnsure: ((error: Error) => void) | undefined;
    const ensureAssistant = vi
      .fn<() => Promise<AssistantSnap>>()
      .mockResolvedValueOnce(snapshotA)
      .mockImplementationOnce(
        () =>
          new Promise<AssistantSnap>((resolve) => {
            resolvePendingEnsure = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<AssistantSnap>((resolve, reject) => {
            resolvePendingEnsure = resolve;
            rejectPendingEnsure = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<AssistantSnap>((resolve) => {
            resolvePendingEnsure = resolve;
          }),
      );
    const client = createClient({
      bootstrap: vi.fn(async () => ({
        space: makeSpace({ active: true }),
        focusZone: twoSpaceZone(spaceId),
        windowId,
      })),
      ensureAssistant,
    });

    const { result, rerender } = renderHook<
      ReturnType<typeof useZenController>,
      { readonly navigatorAssistantState: NavState }
    >(
      (props) =>
        useZenController({
          client,
          windowId,
          navigatorAssistantState: props.navigatorAssistantState,
        }),
      { initialProps: { navigatorAssistantState: readyState(providerA, "model-a") } },
    );

    await act(async () => {
      await result.current.openAssistant();
    });
    expect(result.current.assistantOpen).toBe(true);
    expect(result.current.assistant?.provider?.modelId).toBe("model-a");

    // Redundantly opening Navigator for the already-ensured model while open
    // keeps the current snapshot so the panel does not flicker back to opening.
    let redundantOpen: Promise<void> | undefined;
    act(() => {
      redundantOpen = result.current.openAssistant();
    });
    await waitFor(() => expect(ensureAssistant).toHaveBeenCalledTimes(2));
    expect(result.current.assistant?.provider?.modelId).toBe("model-a");
    await act(async () => {
      resolvePendingEnsure?.(snapshotA);
      await redundantOpen;
    });

    // Closing Navigator clears the snapshot immediately.
    act(() => {
      result.current.setAssistantOpen(false);
    });
    expect(result.current.assistantOpen).toBe(false);
    expect(result.current.assistant).toBeNull();

    // Switching the configured model while closed must not call ensureAssistant
    // or expose the previous model's snapshot.
    rerender({ navigatorAssistantState: readyState(providerB, "model-b") });
    expect(ensureAssistant).toHaveBeenCalledTimes(2);
    expect(result.current.assistant).toBeNull();

    // Reopening while the new ensureAssistant is pending keeps assistant null
    // so ZenAssistant stays in its opening state rather than rendering model A.
    let reopenRejecting: Promise<void> | undefined;
    act(() => {
      reopenRejecting = result.current.openAssistant();
    });
    await waitFor(() => expect(ensureAssistant).toHaveBeenCalledTimes(3));
    expect(result.current.assistantOpen).toBe(true);
    expect(result.current.assistant).toBeNull();

    // If the new ensureAssistant rejects, assistant stays null instead of
    // leaving a stale snapshot visible.
    await act(async () => {
      rejectPendingEnsure?.(new Error("Model B is unavailable."));
      await reopenRejecting;
    });
    expect(result.current.assistant).toBeNull();
    expect(result.current.message).toMatch(/Model B is unavailable/);
    expect(result.current.panelBusy).toBe(false);

    // Retrying via openAssistant resolves to model B once ensureAssistant finishes.
    let retryOpen: Promise<void> | undefined;
    act(() => {
      retryOpen = result.current.openAssistant();
    });
    await waitFor(() => expect(ensureAssistant).toHaveBeenCalledTimes(4));
    expect(result.current.assistant).toBeNull();
    await act(async () => {
      resolvePendingEnsure?.(snapshotB);
      await retryOpen;
    });
    expect(result.current.assistant?.provider?.modelId).toBe("model-b");
    expect(result.current.assistant?.provider?.toolCapability).toBe("unsupported");
  });

  it("ignores a late assistant refresh after close and resets assistant state on Exit Zen", async () => {
    const providerA = "00000000-0000-4000-8000-000000000901";
    const providerB = "00000000-0000-4000-8000-000000000902";
    const snapshotA = {
      status: "ready" as const,
      binding: {
        threadId: "00000000-0000-4000-8000-000000000950" as never,
        providerId: providerA,
        modelId: "model-a",
      },
      provider: {
        providerInstanceId: providerA as never,
        providerLabel: "Provider A",
        modelId: "model-a" as never,
        modelLabel: "Model A",
        readiness: "ready" as const,
        toolCapability: "supported" as const,
      },
      transcript: [],
      manualControls: ["threads", "widgets", "add", "placement", "appearance"] as const,
    };
    let resolveAssistantRead: ((snapshot: typeof snapshotA) => void) | undefined;
    const ensureAssistant = vi.fn(async () => snapshotA);
    const readAssistant = vi.fn(
      () =>
        new Promise<typeof snapshotA>((resolve) => {
          resolveAssistantRead = resolve;
        }),
    );
    const client = createClient({
      bootstrap: vi.fn(async () => ({
        space: makeSpace({ active: true }),
        focusZone: twoSpaceZone(spaceId),
        windowId,
      })),
      ensureAssistant,
      assistant: readAssistant,
    });
    type NavState = NonNullable<Parameters<typeof useZenController>[0]["navigatorAssistantState"]>;
    const readyState = (providerInstanceId: string, modelId: string): NavState => ({
      kind: "ready",
      snapshot: {
        status: "ready",
        settingsTarget: { section: "navigator", setting: "default-model" },
        threadId: "00000000-0000-4000-8000-000000000950" as never,
        transcript: [],
        defaultProvider: {
          providerInstanceId: providerInstanceId as never,
          modelId: modelId as never,
        },
        imageInput: "supported",
        visionReviewer: null,
      },
    });

    const { result, rerender } = renderHook<
      ReturnType<typeof useZenController>,
      { readonly navigatorAssistantState: NavState }
    >(
      (props) =>
        useZenController({
          client,
          windowId,
          navigatorAssistantState: props.navigatorAssistantState,
        }),
      { initialProps: { navigatorAssistantState: readyState(providerA, "model-a") } },
    );

    await act(async () => {
      await result.current.enterZen();
      await result.current.openAssistant();
    });
    expect(result.current.assistant?.provider?.modelId).toBe("model-a");

    // Start refreshAssistant, then close Navigator before the host responds.
    let refreshPromise: Promise<void> | undefined;
    act(() => {
      refreshPromise = result.current.refreshAssistant();
    });
    await waitFor(() => expect(readAssistant).toHaveBeenCalledTimes(1));
    act(() => {
      result.current.setAssistantOpen(false);
    });
    expect(result.current.assistant).toBeNull();

    // Resolving the stale refresh must not repopulate assistant while closed.
    await act(async () => {
      resolveAssistantRead?.(snapshotA);
      await refreshPromise;
    });
    expect(result.current.assistant).toBeNull();

    // Reopening and then exiting Zen closes Navigator, clears assistant, and
    // keeps later model changes outside Zen from re-ensuring in the background.
    await act(async () => {
      await result.current.openAssistant();
    });
    expect(result.current.assistantOpen).toBe(true);
    expect(result.current.assistant?.provider?.modelId).toBe("model-a");
    const ensureCallsBeforeExit = ensureAssistant.mock.calls.length;

    act(() => {
      result.current.exitZen();
    });
    expect(result.current.active).toBe(false);
    expect(result.current.assistantOpen).toBe(false);
    expect(result.current.assistant).toBeNull();

    rerender({ navigatorAssistantState: readyState(providerB, "model-b") });
    await act(async () => undefined);
    expect(ensureAssistant).toHaveBeenCalledTimes(ensureCallsBeforeExit);
    expect(result.current.assistant).toBeNull();
  });

  it("clears the assistant snapshot and rebinds Navigator when switching Zen spaces while open", async () => {
    const providerA = "00000000-0000-4000-8000-000000000901";
    const makeSnapshot = (threadId: string) => ({
      status: "ready" as const,
      binding: {
        threadId: threadId as never,
        providerId: providerA,
        modelId: "model-a",
      },
      provider: {
        providerInstanceId: providerA as never,
        providerLabel: "Provider A",
        modelId: "model-a" as never,
        modelLabel: "Model A",
        readiness: "ready" as const,
        toolCapability: "supported" as const,
      },
      transcript: [],
      manualControls: ["threads", "widgets", "add", "placement", "appearance"] as const,
    });
    type AssistantSnap = ReturnType<typeof makeSnapshot>;
    const firstSpaceSnapshot = makeSnapshot("00000000-0000-4000-8000-000000000951");
    const secondSpaceSnapshot = makeSnapshot("00000000-0000-4000-8000-000000000952");
    let resolveSecondEnsure: ((snapshot: AssistantSnap) => void) | undefined;
    const ensureAssistant = vi
      .fn<() => Promise<AssistantSnap>>()
      .mockResolvedValueOnce(firstSpaceSnapshot)
      .mockImplementationOnce(
        () =>
          new Promise<AssistantSnap>((resolve) => {
            resolveSecondEnsure = resolve;
          }),
      );
    let currentSpace = makeSpace({ active: true });
    const client = createClient({
      bootstrap: vi.fn(async () => ({
        space: currentSpace,
        focusZone: twoSpaceZone(currentSpace.spaceId),
        windowId,
      })),
      space: vi.fn(async () => {
        currentSpace = makeSpace({ spaceId: second, active: true });
        return {
          result: "focus-zone-updated" as const,
          zone: twoSpaceZone(second),
          space: currentSpace,
        };
      }),
      ensureAssistant,
    });
    const { result } = renderHook(() =>
      useZenController({
        client,
        windowId,
        navigatorAssistantState: {
          kind: "ready",
          snapshot: {
            status: "ready",
            settingsTarget: { section: "navigator", setting: "default-model" },
            threadId: "00000000-0000-4000-8000-000000000951" as never,
            transcript: [],
            defaultProvider: {
              providerInstanceId: providerA as never,
              modelId: "model-a" as never,
            },
            imageInput: "supported",
            visionReviewer: null,
          },
        },
      }),
    );

    await act(async () => {
      await result.current.enterZen();
      await result.current.openAssistant();
    });
    expect(result.current.assistant?.binding?.threadId).toBe(
      "00000000-0000-4000-8000-000000000951",
    );

    await act(async () => {
      await result.current.showSpace(second);
    });
    expect(result.current.space?.spaceId).toBe(second);
    // While the newly activated space is binding, the previous space's snapshot
    // is cleared instead of staying visible.
    expect(result.current.assistant).toBeNull();
    await waitFor(() => expect(ensureAssistant).toHaveBeenCalledTimes(2));

    await act(async () => {
      resolveSecondEnsure?.(secondSpaceSnapshot);
    });
    await waitFor(() => {
      expect(result.current.assistant?.binding?.threadId).toBe(
        "00000000-0000-4000-8000-000000000952",
      );
    });
  });
});
