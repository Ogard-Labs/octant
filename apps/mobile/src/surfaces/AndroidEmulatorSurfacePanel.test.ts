// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import {
  decodeAndroidEmulatorId,
  decodeAndroidEmulatorRequest,
  decodeCodeCheckoutId,
  decodeCodeThreadId,
  decodeProjectId,
  decodeProviderInstanceId,
  LOCAL_TOOL_HOST_ID,
  type AndroidEmulatorRequest,
} from "@octant/contracts";
import { ThemeProvider } from "../../design-system/theme";
import {
  androidActionPayloadFromGesture,
  AndroidEmulatorSurfacePanel,
  withAndroidRequestApproval,
} from "./AndroidEmulatorSurfacePanel";
import { simulatorGestureFrom } from "./simulatorSurfacePresentation";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const mockState = vi.hoisted(() => ({
  watchSignals: [] as Array<AbortSignal>,
  executed: [] as Array<AndroidEmulatorRequest>,
  openInputOutcome: "succeeded" as "succeeded" | "denied",
  snapshotCalls: 0,
  inputGrants: [] as Array<{ readonly emulatorId: string; readonly expiresAt: string }>,
}));

vi.mock("react-native", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...actual,
    AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  };
});
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("@octant/client-runtime", async () => {
  const actual =
    await vi.importActual<typeof import("@octant/client-runtime")>("@octant/client-runtime");
  return {
    ...actual,
    createMobileAndroidToolchainClient: () => ({
      discover: async () => ({
        emulators: [
          {
            emulatorId: decodeAndroidEmulatorId("emulator-5554"),
            name: "Pixel 9",
            state: "booted",
            apiLevel: 35,
          },
        ],
      }),
      snapshot: async () => {
        mockState.snapshotCalls += 1;
        return {
          inputGrants: mockState.inputGrants.map((g) => ({
            emulatorId: decodeAndroidEmulatorId(g.emulatorId),
            expiresAt: g.expiresAt,
          })),
        };
      },
      watchScreen: async (_req: unknown, signal?: AbortSignal) => {
        if (signal !== undefined) mockState.watchSignals.push(signal);
        return {
          status: "watching" as const,
          screen: { width: 1080, height: 2400 },
          frames: (async function* () {
            await new Promise<void>((resolve) => {
              signal?.addEventListener("abort", () => resolve(), { once: true });
            });
          })(),
        };
      },
      execute: async (req: AndroidEmulatorRequest) => {
        mockState.executed.push(req);
        if (req.kind === "open-input") {
          if (mockState.openInputOutcome === "succeeded") {
            mockState.inputGrants = [
              {
                emulatorId: "emulator-5554",
                expiresAt: new Date(Date.now() + 60_000).toISOString(),
              },
            ];
            return { outcome: "succeeded" as const, diagnostics: [] };
          }
          return {
            outcome: "denied" as const,
            diagnostics: [{ severity: "error" as const, message: "Approval digest rejected." }],
          };
        }
        return { outcome: "succeeded" as const, diagnostics: [] };
      },
    }),
  };
});

const thread = {
  id: decodeCodeThreadId("00000000-0000-4000-8000-000000000901"),
  checkoutId: decodeCodeCheckoutId("00000000-0000-4000-8000-000000000902"),
  projectId: decodeProjectId("00000000-0000-4000-8000-000000000903"),
  providerInstanceId: decodeProviderInstanceId("00000000-0000-4000-8000-000000000904"),
  executionPolicy: "approval-gated" as const,
};

const transport: MobileRemoteTransport = {
  hostId: "host-1",
  authenticatedFetch: async () => Response.json({}),
};

describe("AndroidEmulatorSurfacePanel", () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
    mockState.watchSignals = [];
    mockState.executed = [];
    mockState.openInputOutcome = "succeeded";
    mockState.snapshotCalls = 0;
    mockState.inputGrants = [];
  });

  it("preserves exact actionId and correlationId when attaching approval to an open-input request and refuses follow-up when open-input fails", async () => {
    const asked: AndroidEmulatorRequest[] = [];
    mockState.openInputOutcome = "denied";
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(AndroidEmulatorSurfacePanel, {
            transport,
            thread,
            actsAsHostPerson: true,
            accessLevel: "full",
            requestApproval: async (req) => {
              asked.push(req);
              return "00000000-0000-4000-8000-000000000999";
            },
          }),
        }),
      );
    });

    const back = container.querySelector<HTMLElement>('[data-testid="mobile-android-key-back"]');
    expect(back).not.toBeNull();
    await act(async () => {
      back?.click();
    });

    expect(asked).toHaveLength(1);
    expect(mockState.executed).toHaveLength(1);
    expect(mockState.executed[0]?.kind).toBe("open-input");
    expect(mockState.executed[0]?.actionId).toBe(asked[0]?.actionId);
    expect(mockState.executed[0]?.correlationId).toBe(asked[0]?.correlationId);
    expect(mockState.executed[0]?.approval).toEqual({
      kind: "approved",
      approvalId: "00000000-0000-4000-8000-000000000999",
    });
    expect(container.textContent).toContain("Approval digest rejected.");

    await act(async () => root.unmount());
  });

  it("requests a rotation-scoped approval below Full access even when a live input grant exists", async () => {
    const asked: AndroidEmulatorRequest[] = [];
    mockState.inputGrants = [
      {
        emulatorId: "emulator-5554",
        expiresAt: new Date(Date.now() + 60_000).toISOString(),
      },
    ];
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(AndroidEmulatorSurfacePanel, {
            transport,
            thread,
            actsAsHostPerson: true,
            accessLevel: "full",
            requestApproval: async (req) => {
              asked.push(req);
              return "00000000-0000-4000-8000-000000000998";
            },
          }),
        }),
      );
    });

    const rotate = container.querySelector<HTMLElement>('[data-testid="mobile-android-rotate"]');
    expect(rotate).not.toBeNull();
    await act(async () => {
      rotate?.click();
    });

    expect(asked).toHaveLength(1);
    expect(asked[0]?.kind).toBe("rotate");
    expect(mockState.executed).toHaveLength(1);
    expect(mockState.executed[0]?.kind).toBe("rotate");
    expect(mockState.executed[0]?.actionId).toBe(asked[0]?.actionId);
    expect(mockState.executed[0]?.correlationId).toBe(asked[0]?.correlationId);

    await act(async () => root.unmount());
  });

  it("maps real swipe gestures through simulatorGestureFrom into contract-valid point/toPoint requests and aborts stream on first-frame timeout", async () => {
    const gesture = simulatorGestureFrom(
      { x: 100, y: 120, atMs: 1_000 },
      { x: 100, y: 360, atMs: 1_260 },
      { width: 390, height: 440 },
      { width: 1080, height: 2400 },
    );
    expect(gesture?.kind).toBe("swipe");
    const payload = androidActionPayloadFromGesture(gesture!);
    expect(payload.kind).toBe("swipe");
    const swipe = decodeAndroidEmulatorRequest({
      actionId: "00000000-0000-4000-8000-000000000910",
      correlationId: "00000000-0000-4000-8000-000000000911",
      authority: {
        hostId: LOCAL_TOOL_HOST_ID,
        mode: "code",
        projectId: thread.projectId,
        providerInstanceId: thread.providerInstanceId,
        extension: { kind: "core" },
      },
      threadId: thread.id,
      checkoutId: thread.checkoutId,
      emulatorId: "emulator-5554",
      ...payload,
      timeoutMs: 30_000,
      requestedBy: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000000" },
      approval: { kind: "not-required" },
    });
    const approved = withAndroidRequestApproval(swipe, "00000000-0000-4000-8000-000000000912");
    expect(approved.actionId).toBe(swipe.actionId);
    expect(approved.correlationId).toBe(swipe.correlationId);
    expect(approved.point).toBeDefined();
    expect(approved.toPoint).toBeDefined();
    expect((approved.toPoint?.y ?? 0) > (approved.point?.y ?? 0)).toBe(true);

    vi.useFakeTimers();
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(AndroidEmulatorSurfacePanel, {
            transport,
            thread: { ...thread, executionPolicy: "full-access" },
            actsAsHostPerson: true,
            accessLevel: "full",
          }),
        }),
      );
    });
    expect(mockState.watchSignals).toHaveLength(1);
    expect(mockState.watchSignals[0]?.aborted).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(5_100);
    });
    expect(mockState.watchSignals[0]?.aborted).toBe(true);
    expect(container.textContent).toContain("Reconnect screen");

    await act(async () => root.unmount());
  });

  it("re-prompts for input approval once a previously live grant expires even without a new snapshot", async () => {
    vi.useFakeTimers();
    const now = Date.now();
    mockState.inputGrants = [
      {
        emulatorId: "emulator-5554",
        expiresAt: new Date(now + 1_000).toISOString(),
      },
    ];
    const asked: AndroidEmulatorRequest[] = [];
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(AndroidEmulatorSurfacePanel, {
            transport,
            thread,
            actsAsHostPerson: true,
            accessLevel: "full",
            requestApproval: async (req) => {
              asked.push(req);
              return "00000000-0000-4000-8000-000000000997";
            },
          }),
        }),
      );
    });

    // Advance past grant expiry without triggering a 5s poll.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_200);
    });

    const back = container.querySelector<HTMLElement>('[data-testid="mobile-android-key-back"]');
    await act(async () => {
      back?.click();
    });

    expect(asked).toHaveLength(1);
    expect(asked[0]?.kind).toBe("open-input");

    await act(async () => root.unmount());
  });
});
