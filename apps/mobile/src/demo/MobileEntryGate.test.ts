// @vitest-environment jsdom
import { act, createElement, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileHostRegistration, MobileHostRegistryRead } from "../hosts/HostRegistry";
import { AppVaultGate } from "../security/AppVaultGate";
import type { DeviceAuthenticator } from "../security/AppVault";
import { MobileEntryGate, useWelcomeChoice, WelcomeReturnLink } from "./MobileEntryGate";

interface ElementProps {
  readonly children?: ReactNode;
  readonly testID?: string;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
}
vi.mock("react-native", () => ({
  AppState: { currentState: "active", addEventListener: () => ({ remove: () => undefined }) },
  ScrollView: (props: ElementProps) =>
    createElement("div", { "data-testid": props.testID }, props.children),
  Text: (props: ElementProps) => createElement("span", null, props.children),
  Pressable: (props: ElementProps) =>
    createElement(
      "button",
      { "data-testid": props.testID, onClick: props.onPress, disabled: props.disabled },
      props.children,
    ),
  View: (props: ElementProps) =>
    createElement("div", { "data-testid": props.testID }, props.children),
  ActivityIndicator: () => createElement("span", null, "Checking"),
  Platform: { OS: "ios" },
  StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
vi.mock("../ui/Icon", () => ({ Icon: () => null }));
vi.mock("../../design-system", async () => ({
  useTheme: () => ({ colors: {} }),
  GlassSurface: (props: ElementProps) => createElement("div", null, props.children),
  // The real scales: the screen names its sizes and corners by role.
  ...(await import("../../design-system/tokens")),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
afterEach(async () => {
  await act(async () => root?.unmount());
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
          createElement(
            "button",
            { "data-testid": "leave-demo", onClick: leave },
            "Offline sample",
          ),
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

describe("public offline entry", () => {
  it("never mounts a live session while browsing or leaving the demo", async () => {
    const readHosts = vi.fn(async () => ({ kind: "ok" as const, hosts: [] }));
    const { container, mounted } = await mount(readHosts);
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
    const readHosts = vi.fn(
      async (): Promise<MobileHostRegistryRead> => ({ kind: "ok", hosts: [] }),
    );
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
