// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RemoteDeviceKeyStore } from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { fonts } from "../../design-system/tokens";
import type { MobileHostRegistry } from "./HostRegistry";
import type { GuestHubStore } from "./hubGuestFlow";
import type { PhoneUnlockKey } from "./ownerUnlockKey";
import { GuestHubPanel, type GuestHubPanelProps } from "./GuestHubPanel";

const harness = vi.hoisted(() => {
  Object.assign(globalThis, { __DEV__: true, IS_REACT_ACT_ENVIRONMENT: true });
  const appStateListeners = new Set<(state: string) => void>();
  return {
    appState: {
      currentState: "active",
      listeners: appStateListeners,
      emit(next: string) {
        this.currentState = next;
        for (const listener of Array.from(this.listeners)) listener(next);
      },
    },
    joinHubAsGuest: vi.fn(),
    finishGuestJoin: vi.fn(),
  };
});

vi.mock("react-native", async () => {
  const web = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...web,
    AppState: {
      get currentState() {
        return harness.appState.currentState;
      },
      addEventListener: (_event: string, listener: (state: string) => void) => {
        harness.appState.listeners.add(listener);
        return {
          remove: () => {
            harness.appState.listeners.delete(listener);
          },
        };
      },
    },
  };
});
vi.mock("@octant/client-runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@octant/client-runtime")>()),
  joinHubAsGuest: (...args: unknown[]) => harness.joinHubAsGuest(...args),
}));
vi.mock("./hubGuestFlow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./hubGuestFlow")>()),
  finishGuestJoin: (...args: unknown[]) => harness.finishGuestJoin(...args),
}));
vi.mock("./PairingCodeScanner", () => ({ PairingCodeScanner: () => null }));
vi.mock("../session/mobileBuildVersion", () => ({ mobileBuildVersion: () => "0.1.0" }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));

const roots: Root[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
  vi.useRealTimers();
  harness.appState.currentState = "active";
  harness.appState.listeners.clear();
  harness.joinHubAsGuest.mockReset();
  harness.finishGuestJoin.mockReset();
});

function mountPanel(overrides: Partial<GuestHubPanelProps> = {}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  const baseProps: GuestHubPanelProps = {
    registry: {} as MobileHostRegistry,
    deviceKeyStore: {} as RemoteDeviceKeyStore,
    guestHubStore: {
      load: async () => undefined,
      save: async () => undefined,
      clear: async () => undefined,
    } as GuestHubStore,
    removeHost: async () => undefined,
    onJoined: vi.fn(),
    ...overrides,
  };
  const rerender = (next: Partial<GuestHubPanelProps> = {}) => {
    act(() => {
      root.render(
        createElement(ThemeProvider, {
          preference: "light",
          children: createElement(GuestHubPanel, { ...baseProps, ...next }),
        }),
      );
    });
  };
  rerender();
  return { host, rerender, baseProps };
}

function find(host: HTMLElement, testID: string): HTMLElement | null {
  return host.querySelector(`[data-testid="${testID}"]`);
}

async function typeCode(host: HTMLElement, value: string) {
  const field = find(host, "mobile-guest-hub-code");
  if (!(field instanceof HTMLInputElement)) throw new Error("missing code input");
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")?.set?.call(field, value);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function press(host: HTMLElement, testID: string) {
  const target = find(host, testID);
  if (target === null) throw new Error(`missing ${testID}`);
  await act(async () => target.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

async function enterComparing(host: HTMLElement) {
  harness.joinHubAsGuest.mockResolvedValueOnce({
    status: "awaiting-approval",
    hubName: "Home Hub",
    comparisonCode: "123-456",
    finish: vi.fn(),
  });
  await typeCode(host, "octant-join-fixture");
  await press(host, "mobile-guest-hub-start");
  await act(async () => {
    await Promise.resolve();
  });
  expect(find(host, "mobile-guest-hub-comparing")).not.toBeNull();
}

async function toggleOwner(host: HTMLElement) {
  const toggle = find(host, "mobile-guest-hub-owner");
  const checkbox =
    toggle instanceof HTMLInputElement
      ? toggle
      : toggle?.querySelector<HTMLInputElement>('input[type="checkbox"]');
  if (checkbox === null || checkbox === undefined) throw new Error("missing owner checkbox");
  await act(async () => {
    checkbox.click();
  });
}

describe("GuestHubPanel", () => {
  it("does not reset the 3s polling timer when the parent re-renders with a new onJoined callback", async () => {
    vi.useFakeTimers();
    harness.finishGuestJoin.mockResolvedValue({ status: "waiting" });
    const { host, rerender } = mountPanel();

    await enterComparing(host);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(harness.finishGuestJoin).not.toHaveBeenCalled();

    // Parent re-renders with a fresh inline onJoined function.
    rerender({ onJoined: vi.fn() });

    // Only 1s remains of the original 3s poll interval.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(harness.finishGuestJoin).toHaveBeenCalledTimes(1);
  });

  it("cancels an active comparison and returns to idle when Cancel and start over is pressed", async () => {
    vi.useFakeTimers();
    harness.finishGuestJoin.mockResolvedValue({ status: "waiting" });
    const { host } = mountPanel();

    await enterComparing(host);
    await press(host, "mobile-guest-hub-cancel");

    expect(find(host, "mobile-guest-hub-comparing")).toBeNull();
    expect(find(host, "mobile-guest-hub-code")).not.toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(harness.finishGuestJoin).not.toHaveBeenCalled();
  });

  it("pauses polling while backgrounded, resumes when active, and surfaces polling errors", async () => {
    vi.useFakeTimers();
    const { host } = mountPanel();

    await enterComparing(host);

    // Move app to background: timer must pause.
    await act(async () => {
      harness.appState.emit("background");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(harness.finishGuestJoin).not.toHaveBeenCalled();

    // Return to foreground: polling resumes and surfaces network errors visibly.
    harness.finishGuestJoin.mockRejectedValueOnce(new Error("network offline"));
    await act(async () => {
      harness.appState.emit("active");
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(harness.finishGuestJoin).toHaveBeenCalledTimes(1);
    expect(find(host, "mobile-guest-hub-notice")?.textContent).toContain("Couldn't reach the hub");

    // Next poll succeeds with waiting: error notice clears.
    harness.finishGuestJoin.mockResolvedValueOnce({ status: "waiting" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });
    expect(harness.finishGuestJoin).toHaveBeenCalledTimes(2);
    expect(find(host, "mobile-guest-hub-notice")).toBeNull();
  });

  it("distinguishes local secure-storage/biometric failures from hub network failures when joining as owner", async () => {
    const unlockKey: PhoneUnlockKey = {
      ensure: vi.fn(async () => {
        throw new Error("Keychain requires passcode");
      }),
      existing: vi.fn(async () => undefined),
      signer: vi.fn(async () => undefined),
      forget: vi.fn(async () => undefined),
    };
    const { host } = mountPanel({ unlockKey });

    await toggleOwner(host);
    await typeCode(host, "octant-join-owner");
    await press(host, "mobile-guest-hub-start");
    await act(async () => {
      await Promise.resolve();
    });

    expect(unlockKey.ensure).toHaveBeenCalledOnce();
    expect(harness.joinHubAsGuest).not.toHaveBeenCalled();
    const failedText = find(host, "mobile-guest-hub-failed")?.textContent ?? "";
    expect(failedText).not.toBe("Couldn't reach the hub.");
    expect(failedText).toMatch(/secure storage|passcode|unlock key/i);
  });

  it("renders the owner unlock key fingerprint using the cross-platform monospace font token", async () => {
    vi.useFakeTimers();
    const unlockKey: PhoneUnlockKey = {
      ensure: vi.fn(async () => ({ publicKey: "pub-key", fingerprint: "fp-1234-5678" })),
      existing: vi.fn(async () => undefined),
      signer: vi.fn(async () => undefined),
      forget: vi.fn(async () => undefined),
    };
    harness.finishGuestJoin.mockResolvedValueOnce({
      status: "joined",
      state: { record: {}, spokes: [{ memberId: "s1", name: "Studio Mac" }], notAccepted: [] },
    });
    const { host } = mountPanel({ unlockKey });

    await toggleOwner(host);
    await enterComparing(host);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
    });

    const unlockSection = find(host, "mobile-guest-hub-unlock-key");
    expect(unlockSection).not.toBeNull();
    const fp = [...(unlockSection?.querySelectorAll("*") ?? [])].find(
      (element) => element.textContent === "fp-1234-5678",
    );
    expect(fp instanceof HTMLElement ? window.getComputedStyle(fp).fontFamily : "").toContain(
      fonts.mono,
    );
  });
});
