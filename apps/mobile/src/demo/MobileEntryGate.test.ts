// @vitest-environment jsdom
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { AppStateStatus } from "react-native";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileHostRegistration, MobileHostRegistryRead } from "../hosts/HostRegistry";
import { AppVaultGate } from "../security/AppVaultGate";
import { beginMobileHighRiskPrompt } from "../security/mobileAuthPromptState";
import type { DeviceAuthenticator } from "../security/AppVault";
import { MobileEntryGate, useWelcomeChoice, WelcomeReturnLink } from "./MobileEntryGate";

interface ElementProps {
  readonly children?: ReactNode;
  readonly testID?: string;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
  readonly style?: unknown;
  readonly onLayout?: (event: unknown) => void;
}
const CANVAS = "#16171c";
const CONTROL = "#2a2b32";
const screen = vi.hoisted(() => ({ width: 390, height: 844, scale: 3, fontScale: 1 }));
const ground = (style: unknown) => Object.assign({}, ...[style].flat(9)).backgroundColor;
/** All that can change how much room it takes. */
const box = (style: unknown) =>
  JSON.stringify({ ...Object.assign({}, ...[style].flat(9)), backgroundColor: undefined });
const appState = vi.hoisted(() => ({
  currentState: "active" as AppStateStatus,
  listeners: new Set<(next: AppStateStatus) => void>(),
  addEventListener(_event: "change", listener: (next: AppStateStatus) => void) {
    this.listeners.add(listener);
    return { remove: () => this.listeners.delete(listener) };
  },
}));
vi.mock("react-native", () => ({
  AppState: appState,
  ScrollView: (props: ElementProps) =>
    createElement("div", { "data-testid": props.testID }, props.children),
  Text: (props: ElementProps) => createElement("span", null, props.children),
  Pressable: (props: ElementProps) =>
    createElement(
      "button",
      {
        "data-testid": props.testID,
        "data-stands-on": ground(
          typeof props.style === "function" ? props.style({ pressed: false }) : props.style,
        ),
        "data-box": box(
          typeof props.style === "function" ? props.style({ pressed: false }) : props.style,
        ),
        onClick: props.onPress,
        disabled: props.disabled,
      },
      props.children,
    ),
  View: (props: ElementProps) => {
    const { onLayout } = props;
    useEffect(() => onLayout?.({ nativeEvent: { layout: { height: 300 } } }), [onLayout]);
    return createElement(
      "div",
      { "data-testid": props.testID, "data-ground": ground(props.style) },
      props.children,
    );
  },
  ActivityIndicator: () => createElement("span", null, "Checking"),
  Platform: { OS: "ios" },
  StyleSheet: {
    create: (styles: unknown) => styles,
    flatten: (style: unknown) => Object.assign({}, ...[style].flat(9).filter(Boolean)),
    hairlineWidth: 1,
  },
  useWindowDimensions: () => screen,
}));
vi.mock("../appearance/OpeningScenery", () => ({
  SceneryAbove: () => null,
  SceneryBehind: () => null,
}));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../ui/OctantMark", () => ({ OctantMark: () => null }));
vi.mock("../../design-system", async () => ({
  useTheme: () => ({ colors: { canvas: CANVAS, control: CONTROL } }),
  GlassSurface: (props: ElementProps) => createElement("div", null, props.children),
  // The real scales: the screen names its sizes and corners by role.
  ...(await import("../../design-system/tokens")),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
  appState.currentState = "active";
  screen.width = 390;
  screen.height = 844;
  document.body.replaceChildren();
  vi.useRealTimers();
});

function Live(props: { readonly mounted: () => void }) {
  props.mounted();
  return createElement("div", null, "Live session");
}
const SAVED_COMPUTER: MobileHostRegistration = {
  hostId: "saved",
  origin: "https://example.invalid",
  label: "Saved computer",
  keyId: "key",
  credentialGeneration: 1,
  hostKeyFingerprint: "fingerprint",
};
/** A phone with no passcode or biometric set: the vault can never open. */
const NO_PASSCODE: DeviceAuthenticator = {
  hasDeviceCredential: async () => false,
  authenticate: async () => "unavailable",
};
async function mount(
  readHosts: NonNullable<Parameters<typeof MobileEntryGate>[0]["readHosts"]>,
  live?: ReactNode,
  sample?: ReactNode,
) {
  const mounted = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () =>
    root?.render(
      createElement(MobileEntryGate, {
        readHosts,
        live: live ?? createElement(Live, { mounted }),
        demo: (leave) =>
          sample === undefined
            ? createElement(
                "button",
                { "data-testid": "leave-demo", onClick: leave },
                "Offline sample",
              )
            : sample,
      }),
    ),
  );
  return { container, mounted };
}
async function click(id: string) {
  const button = document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);
  if (button === null) throw new Error("Expected entry control");
  await act(async () => button.click());
}
function shown(id: string): boolean {
  return document.querySelector(`[data-testid="${id}"]`) !== null;
}

function emitAppState(next: AppStateStatus) {
  appState.currentState = next;
  for (const listener of appState.listeners) listener(next);
}

async function changeAppState(next: AppStateStatus) {
  await act(async () => emitAppState(next));
}

async function mountVault(first: Promise<"confirmed"> = Promise.resolve("confirmed")) {
  const hasDeviceCredential = vi.fn(async () => true);
  const authenticate = vi.fn<DeviceAuthenticator["authenticate"]>().mockReturnValueOnce(first);
  authenticate.mockResolvedValue("confirmed");
  const { container } = await mount(
    async () => ({ kind: "ok", hosts: [SAVED_COMPUTER] }),
    createElement(AppVaultGate, {
      authenticator: { hasDeviceCredential, authenticate },
      children: createElement("input"),
    }),
  );
  return { authenticate, hasDeviceCredential, container };
}

describe("the vault on a paired phone", () => {
  it("waits for a foreground launch before asking once", async () => {
    appState.currentState = "inactive";
    const { authenticate } = await mountVault();
    expect(authenticate).not.toHaveBeenCalled();
    await changeAppState("active");
    await changeAppState("active");
    expect(authenticate).toHaveBeenCalledOnce();
  });

  it("disconnects while away and gives each short app switch a fresh 30 seconds", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(0);
    const { authenticate, container } = await mountVault();
    for (const start of [0, 60_000]) {
      vi.setSystemTime(start);
      await changeAppState("background");
      expect(container.querySelector("input")).toBeNull();
      expect(shown("mobile-vault-locked")).toBe(false);
      vi.setSystemTime(start + 29_999);
      await changeAppState("inactive");
      expect(container.querySelector("input")).toBeNull();
      await changeAppState("active");
      expect(container.querySelector("input")).not.toBeNull();
      expect(authenticate).toHaveBeenCalledOnce();
    }
  });

  it.each([30_000, 90_000, -1])(
    "asks again after a clock change of %i ms while suspended",
    async (elapsed) => {
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(100_000);
      const { authenticate } = await mountVault();
      await changeAppState("background");
      vi.setSystemTime(110_000);
      await changeAppState("background");
      vi.setSystemTime(100_000 + elapsed);
      await changeAppState("active");
      expect(authenticate).toHaveBeenCalledTimes(2);
    },
  );

  it("stays locked if the device credential was removed during a quick switch", async () => {
    const { authenticate, hasDeviceCredential, container } = await mountVault();
    await changeAppState("background");
    hasDeviceCredential.mockResolvedValueOnce(false);
    await changeAppState("active");
    expect(container.textContent).toContain("Set a device passcode");
    expect(authenticate).toHaveBeenCalledOnce();
    expect(container.querySelector("input")).toBeNull();
  });

  it("cannot regain grace from a second background event after an interrupted approval", async () => {
    const { authenticate, container } = await mountVault();
    await act(async () => {
      const finish = beginMobileHighRiskPrompt();
      emitAppState("background");
      finish();
      emitAppState("background");
    });
    authenticate.mockResolvedValueOnce("denied");
    await changeAppState("active");
    expect(authenticate).toHaveBeenCalledTimes(2);
    expect(container.querySelector("input")).toBeNull();
  });

  it("never treats a success waiting for the prompt to dismiss as an unlocked session", async () => {
    const prompt = Promise.withResolvers<"confirmed">();
    const { authenticate, container } = await mountVault(prompt.promise);
    await changeAppState("inactive");
    await act(async () => prompt.resolve("confirmed"));
    await changeAppState("background");
    authenticate.mockResolvedValueOnce("denied");
    await changeAppState("active");
    expect(authenticate).toHaveBeenCalledTimes(2);
    expect(container.querySelector("input")).toBeNull();
  });

  it("waits for manual retry after cancellation and never reuses expired grace", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const { authenticate, container } = await mountVault();
    authenticate.mockResolvedValueOnce("denied");
    await changeAppState("inactive");
    await changeAppState("background");
    expect(container.querySelector("input")).toBeNull();
    vi.setSystemTime(Date.now() + 30_000);
    await changeAppState("inactive");
    await changeAppState("active");
    await changeAppState("active");
    expect(authenticate).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain("Authentication cancelled.");
    await changeAppState("background");
    authenticate.mockResolvedValueOnce("denied");
    await changeAppState("active");
    expect(authenticate).toHaveBeenCalledTimes(3);
    expect(container.querySelector("input")).toBeNull();
    await click("mobile-vault-unlock");
    expect(container.querySelector("input")).not.toBeNull();
  });

  it("locks in the background without stacking an unlock over an approval prompt", async () => {
    const { authenticate, container } = await mountVault();
    const finish = beginMobileHighRiskPrompt();
    try {
      await changeAppState("inactive");
      await changeAppState("active");
      expect(container.querySelector("input")).not.toBeNull();
      await changeAppState("background");
      await changeAppState("active");
      expect(container.querySelector("input")).toBeNull();
      expect(authenticate).toHaveBeenCalledOnce();
    } finally {
      finish();
    }
    await click("mobile-vault-unlock");
    expect(container.querySelector("input")).not.toBeNull();
  });

  it("waits for the prompt to finish dismissing before showing the workspace", async () => {
    const prompt = Promise.withResolvers<"confirmed">();
    const { authenticate, container } = await mountVault(prompt.promise);
    await changeAppState("inactive");
    await act(async () => prompt.resolve("confirmed"));
    expect(container.querySelector("input")).toBeNull();
    await changeAppState("active");
    expect(container.querySelector("input")).not.toBeNull();
    expect(authenticate).toHaveBeenCalledOnce();
  });

  it("discards a late success from a prompt interrupted by backgrounding", async () => {
    const prompt = Promise.withResolvers<"confirmed">();
    const { authenticate, container } = await mountVault(prompt.promise);
    await changeAppState("background");
    await changeAppState("background");
    await changeAppState("active");
    expect(container.querySelector("input")).toBeNull();
    expect(authenticate).toHaveBeenCalledOnce();
    authenticate.mockResolvedValueOnce("denied");
    await click("mobile-vault-unlock");
    await act(async () => prompt.resolve("confirmed"));
    expect(container.textContent).toContain("Authentication cancelled.");
    expect(container.querySelector("input")).toBeNull();
  });
});

describe("public offline entry", () => {
  it("never mounts a live session while browsing or leaving the demo", async () => {
    const readHosts = vi.fn(async () => ({ kind: "ok" as const, hosts: [] }));
    const { container, mounted } = await mount(readHosts);
    expect(container.textContent).toContain("Connect your workspace");
    expect(container.textContent).toContain("Connect one computer");
    expect(container.textContent).toContain("Explore offline demo");
    expect(mounted).not.toHaveBeenCalled();
    await click("mobile-entry-demo");
    expect(container.textContent).toContain("Offline sample");
    expect(mounted).not.toHaveBeenCalled();
    await click("leave-demo");
    expect(shown("mobile-entry-connect")).toBe(true);
    expect(mounted).not.toHaveBeenCalled();
    expect(readHosts).toHaveBeenCalledTimes(1);
    await click("mobile-entry-connect");
    expect(mounted).toHaveBeenCalledTimes(1);
  });
  it("keeps the first screen's colour while the demo is made, and not the bare window", async () => {
    const { container } = await mount(async () => ({ kind: "ok", hosts: [] }), undefined, null);
    const grounds = () =>
      [...container.querySelectorAll("[data-ground]")].map((view) =>
        view.getAttribute("data-ground"),
      );
    expect(grounds()).toContain(CANVAS);
    await click("mobile-entry-demo");
    expect(container.textContent).toBe("");
    expect(grounds()).toEqual([CANVAS]);
  });
  it("gives the demo's small words a surface where the landscape lies behind them", async () => {
    const standsOn = async (width: number) => {
      screen.width = width;
      await mount(async () => ({ kind: "ok", hosts: [] }));
      const demo = document.querySelector('[data-testid="mobile-entry-demo"]');
      const surface = demo?.getAttribute("data-stands-on");
      await act(async () => root?.unmount());
      document.body.replaceChildren();
      return surface;
    };
    expect(await standsOn(1194)).toBe(CONTROL);
    expect(await standsOn(390)).toBeNull();
  });
  it("gives that surface no room of its own, which would take the picture's and bring it back", async () => {
    screen.width = 844;
    const boxes: Array<string | null | undefined> = [];
    for (const height of [844, 320]) {
      screen.height = height;
      await mount(async () => ({ kind: "ok", hosts: [] }));
      const demo = document.querySelector('[data-testid="mobile-entry-demo"]');
      // The words take 300 of it, so the lower window has no room for a picture.
      expect(demo?.getAttribute("data-stands-on")).toBe(height === 844 ? CONTROL : null);
      boxes.push(demo?.getAttribute("data-box"));
      await act(async () => root?.unmount());
      document.body.replaceChildren();
    }
    expect(boxes[0]).toBe(boxes[1]);
  });
  it("tells the app once which way in was chosen, so unlocking it opens that page", async () => {
    for (const choice of ["connect", "pair"] as const) {
      const given: Array<string | undefined> = [];
      const Way = () => {
        const take = useWelcomeChoice();
        useEffect(() => void given.push(take(), take()), [take]);
        return null;
      };
      await mount(async () => ({ kind: "ok", hosts: [] }), createElement(Way));
      await click(`mobile-entry-${choice}`);
      expect(given).toEqual([choice, undefined]);
      await act(async () => root?.unmount());
      document.body.replaceChildren();
    }
  });
  it("preserves the normal vault route for a phone with a saved computer", async () => {
    const { mounted } = await mount(async () => ({
      kind: "ok",
      hosts: [
        {
          hostId: "sample-host",
          origin: "https://example.invalid",
          label: "Computer",
          keyId: "sample-key",
          credentialGeneration: 1,
          hostKeyFingerprint: "sample-fingerprint",
        },
      ],
    }));
    expect(mounted).toHaveBeenCalledTimes(1);
  });
  it("offers the offline choice when the saved-computer list is unavailable", async () => {
    const { mounted, container } = await mount(async () => {
      throw new Error("Storage unavailable");
    });
    expect(container.textContent).toContain("Explore offline demo");
    expect(mounted).not.toHaveBeenCalled();
  });
  it("keeps the offline choice available when storage initialization fails synchronously", async () => {
    const { mounted, container } = await mount(() => {
      throw new Error("Storage initialization unavailable");
    });
    expect(container.textContent).toContain("Explore offline demo");
    expect(mounted).not.toHaveBeenCalled();
  });
  it("keeps a late host read from replacing the demo after startup times out", async () => {
    vi.useFakeTimers();
    let complete: ((value: MobileHostRegistryRead) => void) | undefined;
    const read = new Promise<MobileHostRegistryRead>((resolve) => {
      complete = resolve;
    });
    const { mounted, container } = await mount(() => read);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(container.textContent).toContain("Explore offline demo");
    await click("mobile-entry-demo");
    await act(async () =>
      complete?.({
        kind: "ok",
        hosts: [
          {
            hostId: "saved",
            origin: "https://example.invalid",
            label: "Saved computer",
            keyId: "key",
            credentialGeneration: 1,
            hostKeyFingerprint: "fingerprint",
          },
        ],
      }),
    );
    expect(container.textContent).toContain("Offline sample");
    expect(mounted).not.toHaveBeenCalled();
  });
});

describe("a way back to the welcome choice", () => {
  it("leads from the unlock screen of a phone with no passcode back to the welcome", async () => {
    const readHosts = vi.fn(async (): Promise<MobileHostRegistryRead> => ({
      kind: "ok",
      hosts: [],
    }));
    const live = createElement(AppVaultGate, {
      authenticator: NO_PASSCODE,
      children: createElement("div", null, "Unlocked workspace"),
    });
    const { container } = await mount(readHosts, live);
    await click("mobile-entry-connect");
    expect(container.textContent).toContain("Set a device passcode or biometric");
    expect(container.textContent).not.toContain("Unlocked workspace");
    await click("mobile-vault-welcome-return");
    expect(shown("mobile-entry-connect")).toBe(true);
    expect(shown("mobile-entry-demo")).toBe(true);
    expect(shown("mobile-vault-locked")).toBe(false);
  });
  it("leads from the first-run pairing card back to the welcome", async () => {
    const { container } = await mount(
      async () => ({ kind: "ok", hosts: [] }),
      createElement(WelcomeReturnLink, { testID: "first-run-welcome-return" }),
    );
    await click("mobile-entry-connect");
    await click("first-run-welcome-return");
    expect(container.textContent).toContain("Explore offline demo");
  });
  it("offers no way back once this phone has a paired computer", async () => {
    let reads = 0;
    // The welcome was read with no computer; one was paired before the vault locked again.
    const readHosts = async (): Promise<MobileHostRegistryRead> => {
      reads += 1;
      return { kind: "ok", hosts: reads === 1 ? [] : [SAVED_COMPUTER] };
    };
    const live = createElement(AppVaultGate, {
      authenticator: NO_PASSCODE,
      children: createElement("div", null, "Unlocked workspace"),
    });
    await mount(readHosts, live);
    await click("mobile-entry-connect");
    expect(shown("mobile-vault-locked")).toBe(true);
    expect(reads).toBe(2);
    expect(shown("mobile-vault-welcome-return")).toBe(false);
  });
  it("offers no way back outside the entry choice, as in the sample workspace", async () => {
    const container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () =>
      root?.render(createElement(WelcomeReturnLink, { testID: "orphan-welcome-return" })),
    );
    expect(shown("orphan-welcome-return")).toBe(false);
  });
});
