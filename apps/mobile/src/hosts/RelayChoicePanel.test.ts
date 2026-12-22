// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decodeRelayAddress } from "@octant/contracts";
import { ThemeProvider } from "../../design-system/theme";
import { createInMemoryMobileHostRegistryStorage } from "./HostRegistry";
import { RelayChoicePanel } from "./RelayChoicePanel";
import { createRelayChoiceStore, type RelayChoiceStore } from "./relayChoiceStore";

vi.mock("react-native", async () => await vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await vi.importActual<Record<string, unknown>>("../../design-system/theme")),
  ...(await vi.importActual<Record<string, unknown>>("../../design-system/tokens")),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const ORIGIN = "https://100.101.102.103:8443";
const ADDRESS = decodeRelayAddress({
  hubMemberId: "11111111-1111-4111-8111-111111111111",
  relayUrl: "wss://hub.example.com/relay/v1",
});

afterEach(() => {
  document.body.replaceChildren();
});

async function show(
  choices: RelayChoiceStore,
  connect?: Parameters<typeof RelayChoicePanel>[0]["connect"],
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const onSignIn = vi.fn<() => void>();
  await act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(RelayChoicePanel, {
          hostLabel: "Studio Mac",
          origin: ORIGIN,
          choices,
          connect,
          onSignIn,
          testIdSuffix: "studio",
        }),
      }),
    ),
  );
  const row = (label: string) =>
    container.querySelector<HTMLElement>(`[aria-label="Reach Studio Mac when away: ${label}"]`);
  return {
    container,
    onSignIn,
    row,
    pick: async (label: string) => {
      const found = row(label);
      if (found === null) throw new Error(`No ${label} row.`);
      await act(async () => found.click());
      await act(async () => Promise.resolve());
    },
  };
}

const signedInTo = (address: string | undefined) => ({
  status: async () =>
    address === undefined
      ? {}
      : { signedIn: { address, email: "me@example.com", entryId: "e" as never, ended: false } },
  subscribe: () => () => undefined,
});

describe("the phone’s choice of how to reach a computer when away", () => {
  it("is the private network until the person picks another way, and keeps the address the computer told it", async () => {
    const choices = createRelayChoiceStore(createInMemoryMobileHostRegistryStorage());
    await choices.rememberAddress(ORIGIN, ADDRESS);
    expect(await choices.read(ORIGIN)).toEqual({ enabled: false, address: ADDRESS });
    const { container, pick } = await show(choices);
    expect(container.textContent).toContain("the same network or Tailscale only");
    await pick("Its public entrance");
    expect(await choices.read(ORIGIN)).toEqual({ enabled: true, address: ADDRESS });
    expect(container.textContent).toContain("tries its public entrance");
    await pick("Private network only");
    expect(await choices.read(ORIGIN)).toEqual({ enabled: false, address: ADDRESS });
  });

  it("offers Octant Connect where the phone can sign in, and says when it has not", async () => {
    const choices = createRelayChoiceStore(createInMemoryMobileHostRegistryStorage());
    const without = await show(choices);
    expect(without.row("Octant Connect")).toBeNull();
    const signedOut = await show(choices, signedInTo(undefined));
    await signedOut.pick("Octant Connect");
    expect(await choices.read(ORIGIN)).toEqual({ enabled: true, via: "connect" });
    expect(signedOut.container.textContent).toContain("Sign in under Settings › Octant Connect");
    expect(signedOut.onSignIn).toHaveBeenCalledOnce();
    const signedIn = await show(choices, signedInTo("https://connect.example.com"));
    await signedIn.pick("Octant Connect");
    expect(signedIn.onSignIn).not.toHaveBeenCalled();
    expect(signedIn.container.textContent).toContain("Allow this phone on that computer too");
  });

  it("shows the address as soon as it is learned, without reopening the list", async () => {
    const choices = createRelayChoiceStore(createInMemoryMobileHostRegistryStorage());
    await choices.setAwayRoute(ORIGIN, "entrance");
    const { container } = await show(choices);
    expect(container.textContent).toContain("Connect directly once");
    await act(async () => choices.rememberAddress(ORIGIN, ADDRESS));
    await act(async () => Promise.resolve());
    expect(container.textContent).toContain("tries its public entrance");
  });

  it("forgets an address the computer no longer names, and keeps the choice itself", async () => {
    const choices = createRelayChoiceStore(createInMemoryMobileHostRegistryStorage());
    await choices.rememberAddress(ORIGIN, ADDRESS);
    await choices.setAwayRoute(ORIGIN, "entrance");
    await choices.rememberAddress(ORIGIN, undefined);
    expect(await choices.read(ORIGIN)).toEqual({ enabled: true });
    await choices.forget(ORIGIN);
    expect(await choices.read(ORIGIN)).toBeUndefined();
  });
});
