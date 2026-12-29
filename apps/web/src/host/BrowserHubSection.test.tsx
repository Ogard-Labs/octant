import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { NO_LISTENER_PIN, decodeSignedHubRoster, type HubMemberId } from "@octant/contracts";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { createInMemoryDeviceKeyStore } from "@octant/client-runtime";
import { BrowserHubSection } from "./BrowserHubSection";
import type { BrowserGuestState, BrowserGuestStore } from "./browserHubGuest";
import type { PasskeyCredentials } from "./ownerPasskey";

const PAGE = "https://hub.tail1234.ts.net:8443";
const HUB_ID = "00000000-0000-4000-8000-000000000001" as HubMemberId;
function memoryStore(): BrowserGuestStore & { saved: () => BrowserGuestState | undefined } {
  let held: BrowserGuestState | undefined;
  return {
    load: async () => held,
    save: async (state) => {
      held = state;
    },
    clear: async () => {
      held = undefined;
    },
    saved: () => held,
  };
}

describe("BrowserHubSection", () => {
  it("opens the chosen computer's own pairing page without sending an invitation or code", async () => {
    const user = userEvent.setup();
    render(
      <BrowserHubSection credentials={null} hubAdministration={undefined} store={memoryStore()} />,
    );
    const input = screen.getByRole("textbox", { name: "Computer address" });
    expect(screen.queryByLabelText("Hub join code")).toBeNull();
    expect(screen.queryByText("Use an existing group invitation")).toBeNull();
    for (const address of [
      "http://192.168.0.10",
      "https://example.org",
      "https://studio.test.ts.net/#pairing",
    ]) {
      await user.type(input, address);
      expect(screen.queryByRole("link", { name: "Open pairing page" })).toBeNull();
      await user.clear(input);
    }
    await user.type(input, "https://studio.test.ts.net/");
    const open = screen.getByRole("link", { name: "Open pairing page" });
    expect(open).toHaveAttribute("href", "https://studio.test.ts.net");
    expect(open).toHaveAttribute("rel", "noopener noreferrer");
    await user.clear(input);
    await user.type(input, "https://192.168.0.10:8443/");
    expect(screen.getByRole("link", { name: "Open pairing page" })).toHaveAttribute(
      "href",
      "https://192.168.0.10:8443",
    );
  });

  it("marks an address it cannot use, once the person has finished typing it", async () => {
    const user = userEvent.setup();
    render(
      <BrowserHubSection credentials={null} hubAdministration={undefined} store={memoryStore()} />,
    );
    const input = screen.getByRole("textbox", { name: "Computer address" });
    await user.type(input, "hello");
    expect(input).not.toHaveAttribute("aria-invalid");

    await user.keyboard("{Enter}");

    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription(
      "Use a private HTTPS address without a path, pairing link or code.",
    );
  });

  it("shows nothing in a desktop window, which administers its hub directly", () => {
    render(
      <BrowserHubSection
        credentials={null}
        hubAdministration={{ hubAdministrationRequest: vi.fn() }}
        store={memoryStore()}
      />,
    );
    expect(screen.queryByText("Join the hub as a guest")).toBeNull();
  });
});

describe("BrowserHubSection computers on the hub", () => {
  const STUDIO_ID = "00000000-0000-4000-8000-000000000021";
  const LAPTOP_ID = "00000000-0000-4000-8000-000000000022";
  const SELF_ID = "00000000-0000-4000-8000-000000000009";
  const digest = (character: string) => character.repeat(64);

  async function joinedState(): Promise<{
    readonly state: BrowserGuestState;
    readonly deviceKeyStore: ReturnType<typeof createInMemoryDeviceKeyStore>;
  }> {
    const deviceKeyStore = createInMemoryDeviceKeyStore();
    const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]);
    const deviceKeyId = await deviceKeyStore.set(keyPair, {
      origin: PAGE,
      hostId: decodeStableHostId(String(HUB_ID)),
    });
    const spoke = (id: string, name: string, reach: object) => ({
      memberId: id,
      name,
      role: "spoke" as const,
      identityKeyFingerprint: digest("b"),
      listenerPin: digest("c"),
      privateNames: [],
      addresses: [],
      owner: false,
      ...reach,
    });
    const state: BrowserGuestState = {
      deviceLabel: "Octant browser",
      record: {
        hub: {
          memberId: String(HUB_ID),
          name: "Mac mini",
          origin: PAGE,
          pin: "sha256-AAAA",
          rosterSigningPublicKey: "key",
        },
        selfMemberId: SELF_ID,
        deviceKeyId,
        roster: decodeSignedHubRoster({
          roster: {
            sequence: 4,
            members: [
              {
                ...spoke(String(HUB_ID), "Mac mini", {
                  privateNames: ["hub.tail1234.ts.net"],
                  listenerPort: 8443,
                }),
                role: "hub",
              },
              spoke(STUDIO_ID, "Studio", { privateNames: ["studio.tail1234.ts.net"] }),
              spoke(LAPTOP_ID, "Laptop", { addresses: ["100.101.102.104"] }),
              {
                ...spoke(SELF_ID, "Octant browser", {}),
                role: "guest",
                identityKeyFingerprint: digest("d"),
                listenerPin: NO_LISTENER_PIN,
              },
            ],
            standbyOrder: [],
            failoverAfterSeconds: 300,
          },
          signedBy: { kind: "hub", memberId: String(HUB_ID) },
          signature: "c2lnbmF0dXJl",
        }),
      },
    };
    return { state, deviceKeyStore };
  }

  async function renderJoined(owner?: PasskeyCredentials) {
    const joined = await joinedState();
    const { deviceKeyStore } = joined;
    const state: BrowserGuestState =
      owner === undefined
        ? joined.state
        : { ...joined.state, ownerPasskey: { credentialId: "AQID", publicKey: "CQgH" } };
    const store = memoryStore();
    await store.save(state);
    render(
      <BrowserHubSection
        credentials={owner ?? null}
        deviceKeyStore={deviceKeyStore}
        hubAdministration={undefined}
        pageOrigin={PAGE}
        store={store}
      />,
    );
    await screen.findByText("Joined Mac mini");
  }

  it("links each spoke that serves a web app to that spoke's own origin, and says so for the rest", async () => {
    await renderJoined();

    const list = await screen.findByRole("list", { name: "Computers on the hub" });
    const studio = within(list).getByRole("link", { name: "Open Studio" });
    expect(studio).toHaveAttribute("href", "https://studio.tail1234.ts.net");
    expect(studio).toHaveAttribute("rel", "noopener noreferrer");
    expect(within(list).getAllByRole("link")).toHaveLength(1);
    expect(within(list).getByText("This page")).toBeVisible();
    expect(within(list).getByText(/No web app to open/)).toBeVisible();
  });

  it("reads the owner devices of the computer whose page it is on, and of no other computer", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
      const url = String(input);
      asked.push(url);
      return url.endsWith("/api/hub/owner/owners")
        ? Response.json({
            owners: [
              {
                memberId: SELF_ID,
                name: "Octant browser",
                identityKeyFingerprint: digest("d"),
                unlockKeyFingerprint: digest("e"),
              },
            ],
          })
        : Response.json({ status: "refused", kind: "not-a-spoke" }, { status: 403 });
    });
    try {
      await renderJoined({ create: async () => null, get: async () => null });

      const list = await screen.findByRole("list", { name: "Owner devices of Mac mini" });
      expect(
        within(list).getByRole("switch", {
          name: "Require an unlock on Octant browser (this browser)",
        }),
      ).toHaveAttribute("aria-checked", "false");
      expect(asked.filter((url) => url.includes("/owner/owners"))).toEqual([
        `${PAGE}/api/hub/owner/owners`,
      ]);
      // An owner browser also reads each spoke's alerts and holds; let those
      // finish here so none is still in flight when the next test starts.
      await waitFor(() =>
        expect(asked.some((url) => url.endsWith("/api/hub/owner/held-members"))).toBe(true),
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps direct pairing available with an old membership and never offers admission through another computer", async () => {
    await renderJoined();
    expect(screen.getByRole("textbox", { name: "Computer address" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Connect this browser to Studio" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Leave the hub" }));
    await waitFor(() => expect(screen.queryByText("Joined Mac mini")).toBeNull());
    expect(screen.getByRole("textbox", { name: "Computer address" })).toBeVisible();
  });
});
