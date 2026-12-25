import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  createOwnerClient,
  type OwnerDevicesHost,
  type PinnedListenerTransportPort,
} from "@octant/client-runtime";
import { OWNER_UNLOCK_HEADER } from "@octant/contracts";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import { BrowserOwnerDevicesSection } from "./BrowserOwnerDevicesSection";
import { passkeyUnlockSigner, type PasskeyCredentials } from "./ownerPasskey";

const HOST_ID = "00000000-0000-4000-8000-000000000002";
const BROWSER_ID = "00000000-0000-4000-8000-000000000003";
const PHONE_ID = "00000000-0000-4000-8000-000000000004";
const CHALLENGE_ID = "00000000-0000-4000-8000-000000000006";
const bytes = (...values: number[]) => new Uint8Array(values).buffer;

/** A passkey that records what it was asked, and declines when told to. */
function fakePasskeys(options: { cancel?: boolean } = {}) {
  const asked: string[] = [];
  const credentials: PasskeyCredentials = {
    create: async () => null,
    get: async () => {
      asked.push("passkey");
      if (options.cancel === true) throw new DOMException("declined", "NotAllowedError");
      return {
        rawId: bytes(1, 2, 3),
        response: {
          authenticatorData: bytes(4, 5),
          clientDataJSON: bytes(6, 7),
          signature: bytes(10, 11),
        },
      } as unknown as Credential;
    },
  };
  return { credentials, asked };
}

/** This page's computer: it lists two owner devices and takes or refuses a change. */
function computerHere(
  credentials: PasskeyCredentials,
  refuse?: string,
  windowActsAsPerson?: string,
) {
  const order: string[] = [];
  const changes: Array<{ readonly body: unknown; readonly proved: boolean }> = [];
  const required = new Map([
    [BROWSER_ID, false],
    [PHONE_ID, true],
  ]);
  const transport: PinnedListenerTransportPort = () => ({
    status: "available",
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      order.push(path);
      if (path === "/api/hub/owner/owners") {
        return Response.json({
          owners: [
            [BROWSER_ID, "Work browser"],
            [PHONE_ID, "Pocket"],
          ].map(([memberId, name]) => ({
            memberId,
            name,
            identityKeyFingerprint: "a".repeat(64),
            unlockKeyFingerprint: "b".repeat(64),
            ...(required.get(String(memberId)) === true ? { requiresUnlock: true } : {}),
            ...(memberId === windowActsAsPerson ? { windowActsAsPerson: true } : {}),
          })),
        });
      }
      if (path === "/api/hub/owner/challenge") {
        return Response.json({
          challenge: { challengeId: CHALLENGE_ID, nonce: "nonce", expiresAt: 1_900_000_000_000 },
        });
      }
      const body = JSON.parse(String(init?.body)) as { memberId: string; required: boolean };
      changes.push({
        body,
        proved: new Headers(init?.headers).get(OWNER_UNLOCK_HEADER) !== null,
      });
      if (refuse !== undefined) {
        return Response.json({ status: "refused", kind: refuse }, { status: 403 });
      }
      required.set(body.memberId, body.required);
      return Response.json({ status: "changed", owners: [] });
    }) as typeof globalThis.fetch,
  });
  const computer: OwnerDevicesHost = {
    memberId: HOST_ID,
    name: "Mac mini",
    client: createOwnerClient({
      target: { memberId: HOST_ID, origin: "https://mac-mini.example.ts.net" },
      identity: { memberId: BROWSER_ID, publicKey: "AAAA", sign: async () => "AA" },
      unlock: passkeyUnlockSigner({
        credentials,
        passkey: { credentialId: "AQID", publicKey: "CQgH" },
      }),
      transport,
    }),
  };
  return { computer, order, changes };
}

const requirement = (name: string) =>
  screen.findByRole("switch", { name: `Require an unlock on ${name}` });

describe("an owner browser's list of this computer's owner devices", () => {
  it("projects the host, owner switches and completed unlock without changing the passkey action", async () => {
    const { credentials, asked } = fakePasskeys();
    const { computer, changes } = computerHere(credentials);
    const view = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <BrowserOwnerDevicesSection computer={computer} selfMemberId={BROWSER_ID} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(view(false));
    expect(await requirement("Pocket")).toBeVisible();
    mounted.rerender(view(true));
    expect(screen.getByRole("list", { name: "Owner devices of this computer" })).toBeVisible();
    expect(await requirement("Owner device 1 (this browser)")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    await userEvent.click(await requirement("Owner device 2"));
    const answer = "Owner device 2 now acts as you on this computer, with no unlock.";
    expect(await screen.findByText(answer)).toBeVisible();
    expect(await requirement("Owner device 2")).toHaveAttribute("aria-checked", "false");
    const privateDetails = /Mac mini|Work browser|Pocket|00000000/;
    expect(mounted.container.innerHTML).not.toMatch(privateDetails);
    mounted.rerender(view(false));
    expect(screen.getByText("Pocket now acts as you on Mac mini, with no unlock.")).toBeVisible();
    mounted.rerender(view(true));
    expect(screen.getByText(answer)).toBeVisible();
    expect(mounted.container.innerHTML).not.toMatch(privateDetails);
    expect(asked).toEqual(["passkey"]);
    expect(changes).toEqual([{ body: { memberId: PHONE_ID, required: false }, proved: true }]);
  });

  it("keeps the original member when masking starts during a passkey prompt", async () => {
    const { credentials } = fakePasskeys();
    const prompt = Promise.withResolvers<void>();
    const unlock = Promise.withResolvers<void>();
    const { computer, changes } = computerHere({
      ...credentials,
      get: async (request) => {
        prompt.resolve();
        await unlock.promise;
        return credentials.get(request);
      },
    });
    const view = (enabled: boolean) => (
      <SettingsDisplayMaskContext value={{ enabled }}>
        <BrowserOwnerDevicesSection computer={computer} selfMemberId={BROWSER_ID} />
      </SettingsDisplayMaskContext>
    );
    const mounted = render(view(false));
    await userEvent.click(await requirement("Pocket"));
    await prompt.promise;
    mounted.rerender(view(true));
    expect(changes).toEqual([]);
    const privateDetails = /Mac mini|Work browser|Pocket|00000000/;
    expect(mounted.container.innerHTML).not.toMatch(privateDetails);
    unlock.resolve();
    expect(
      await screen.findByText("Owner device 2 now acts as you on this computer, with no unlock."),
    ).toBeVisible();
    expect(changes).toEqual([{ body: { memberId: PHONE_ID, required: false }, proved: true }]);
    expect(mounted.container.innerHTML).not.toMatch(privateDetails);
  });

  it("shows nothing to a browser that is not an owner of the computer whose page it is on", () => {
    const { container } = render(
      <BrowserOwnerDevicesSection computer={undefined} selfMemberId={BROWSER_ID} />,
    );

    expect(container.textContent).toBe("");
  });

  it("lists this computer's owner devices with whether each must unlock here", async () => {
    const { credentials, asked } = fakePasskeys();
    const { computer } = computerHere(credentials);

    render(<BrowserOwnerDevicesSection computer={computer} selfMemberId={BROWSER_ID} />);

    expect(await requirement("Work browser (this browser)")).toHaveAttribute(
      "aria-checked",
      "false",
    );
    expect(await requirement("Pocket")).toHaveAttribute("aria-checked", "true");
    expect(asked).toEqual([]);
  });

  it("says an owner computer's desktop window acts as you here too while this computer honors it", async () => {
    const { credentials } = fakePasskeys();
    const { computer } = computerHere(credentials, undefined, BROWSER_ID);

    render(<BrowserOwnerDevicesSection computer={computer} selfMemberId={BROWSER_ID} />);

    expect(
      await screen.findByText(
        "Work browser acts as you on Mac mini, with no unlock. So does its desktop window. Turn this on to ask for Face ID, Touch ID, a passcode or a passkey before each action.",
      ),
    ).toBeVisible();
  });

  it("asks for the passkey before it sends the change, then shows what the computer now says", async () => {
    const { credentials, asked } = fakePasskeys();
    const { computer, order, changes } = computerHere(credentials);
    render(<BrowserOwnerDevicesSection computer={computer} selfMemberId={BROWSER_ID} />);

    await userEvent.click(await requirement("Pocket"));

    await waitFor(() =>
      expect(screen.getByText("Pocket now acts as you on Mac mini, with no unlock.")).toBeVisible(),
    );
    expect(asked).toEqual(["passkey"]);
    expect(changes).toEqual([{ body: { memberId: PHONE_ID, required: false }, proved: true }]);
    expect(order.indexOf("/api/hub/owner/challenge")).toBeLessThan(
      order.indexOf("/api/hub/owner/owners/unlock-requirement"),
    );
    expect(await requirement("Pocket")).toHaveAttribute("aria-checked", "false");
  });

  it("sends nothing and says so when the person declines the passkey", async () => {
    const { credentials } = fakePasskeys({ cancel: true });
    const { computer, changes } = computerHere(credentials);
    render(<BrowserOwnerDevicesSection computer={computer} selfMemberId={BROWSER_ID} />);

    await userEvent.click(await requirement("Pocket"));

    await waitFor(() =>
      expect(screen.getByText("Nothing changed. The unlock was cancelled.")).toBeVisible(),
    );
    expect(changes).toEqual([]);
    expect(await requirement("Pocket")).toHaveAttribute("aria-checked", "true");
  });

  it.each([
    ["unlock-expired", "The unlock ran out after 60 seconds. Unlock again."],
    ["not-an-owner", "This computer does not list this device as an owner."],
  ])("says a %s refusal in plain words and leaves the switch as it was", async (kind, said) => {
    const { credentials } = fakePasskeys();
    const { computer } = computerHere(credentials, kind);
    render(<BrowserOwnerDevicesSection computer={computer} selfMemberId={BROWSER_ID} />);

    await userEvent.click(await requirement("Pocket"));

    await waitFor(() => expect(screen.getByText(said)).toBeVisible());
    expect(await requirement("Pocket")).toHaveAttribute("aria-checked", "true");
  });
});
