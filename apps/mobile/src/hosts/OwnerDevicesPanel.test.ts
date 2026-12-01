// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  OwnerActionResult,
  OwnerDevice,
  OwnerDevicesHost,
  OwnerDevicesResult,
} from "@octant/client-runtime";
import { ThemeProvider } from "../../design-system/theme";
import { OwnerDevicesPanel } from "./OwnerDevicesPanel";
vi.mock("react-native", () => vi.importActual("react-native-web"));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const roots: Root[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const PHONE_ID = "00000000-0000-4000-8000-000000000009";
const TABLET_ID = "00000000-0000-4000-8000-000000000008";
const LAPTOP_ID = "00000000-0000-4000-8000-000000000007";
const device = (
  memberId: string,
  name: string,
  requiresUnlock: boolean,
  windowActsAsPerson = false,
): OwnerDevice => ({
  memberId,
  name,
  identityKeyFingerprint: "a".repeat(64),
  unlockKeyFingerprint: "b".repeat(64),
  requiresUnlock,
  windowActsAsPerson,
});

function computer(
  name: string,
  owners: () => OwnerDevicesResult,
  change: (memberId: string, required: boolean) => Promise<OwnerActionResult> = async () => ({
    status: "done",
    body: {},
  }),
) {
  const setOwnerRequiresUnlock = vi.fn(change);
  const host: OwnerDevicesHost = {
    memberId: name,
    name,
    client: { owners: async () => owners(), setOwnerRequiresUnlock },
  };
  return { host, setOwnerRequiresUnlock };
}

async function mount(computers: ReadonlyArray<OwnerDevicesHost>) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  roots.push(root);
  await act(async () =>
    root.render(
      createElement(ThemeProvider, {
        preference: "light",
        children: createElement(OwnerDevicesPanel, { computers, selfMemberId: PHONE_ID }),
      }),
    ),
  );
  return container;
}

const requirement = (label: string) => {
  const found = document.querySelector<HTMLInputElement>(`[aria-label="${label}"]`);
  if (found === null) throw new Error(`No switch labelled ${label}`);
  return found;
};

describe("a phone's list of each computer's owner devices", () => {
  it("lists each computer's owner devices with whether each must unlock there", async () => {
    const studio = computer("Studio", () => ({
      status: "read",
      owners: [device(PHONE_ID, "Pocket", false), device(TABLET_ID, "Tablet", true)],
    }));
    const devbox = computer("Devbox", () => ({ status: "unreachable" }));
    const laptop = computer("Laptop", () => ({ status: "refused", kind: "not-an-owner" }));

    const view = await mount([studio.host, devbox.host, laptop.host]);

    expect(requirement("Require an unlock on Pocket for Studio").checked).toBe(false);
    expect(requirement("Require an unlock on Tablet for Studio").checked).toBe(true);
    expect(view.textContent).toContain("Pocket (this phone)");
    expect(view.textContent).toContain("No answer from Devbox.");
    expect(view.textContent).toContain(
      "Laptop: This computer does not list this device as an owner.",
    );
  });

  it("says an owner computer's desktop window acts as you there too while that computer honors it", async () => {
    const studio = computer("Studio", () => ({
      status: "read",
      owners: [device(LAPTOP_ID, "Laptop", false, true), device(TABLET_ID, "Tablet", false)],
    }));
    const view = await mount([studio.host]);

    expect(view.textContent).toContain(
      "Acts as you here, with no unlock. So does its desktop window.",
    );
    expect(view.textContent?.match(/desktop window/g)).toHaveLength(1);
  });

  it("sends the change to that computer and shows the state it then reads", async () => {
    let required = false;
    const studio = computer(
      "Studio",
      () => ({ status: "read", owners: [device(TABLET_ID, "Tablet", required)] }),
      async (_memberId, next) => {
        required = next;
        return { status: "done", body: {} };
      },
    );
    const view = await mount([studio.host]);

    await act(async () => requirement("Require an unlock on Tablet for Studio").click());

    expect(studio.setOwnerRequiresUnlock).toHaveBeenCalledWith(TABLET_ID, true);
    expect(requirement("Require an unlock on Tablet for Studio").checked).toBe(true);
    expect(view.textContent).toContain("Tablet now unlocks for each action on Studio.");
  });

  it.each([
    [
      "the unlock was cancelled",
      { status: "not-unlocked", reason: "cancelled" } as const,
      "Nothing changed. The unlock was cancelled.",
    ],
    [
      "the unlock ran out",
      { status: "refused", kind: "unlock-expired" } as const,
      "The unlock ran out after 60 seconds. Unlock again.",
    ],
    [
      "the computer does not list this phone as an owner",
      { status: "refused", kind: "not-an-owner" } as const,
      "This computer does not list this device as an owner.",
    ],
  ])("says so in plain words and leaves the switch as it was when %s", async (_, result, said) => {
    const studio = computer(
      "Studio",
      () => ({ status: "read", owners: [device(TABLET_ID, "Tablet", true)] }),
      async () => result,
    );
    const view = await mount([studio.host]);

    await act(async () => requirement("Require an unlock on Tablet for Studio").click());

    expect(view.textContent).toContain(said);
    expect(requirement("Require an unlock on Tablet for Studio").checked).toBe(true);
  });
});
