import type {
  CanvasPublicLinkSettings,
  CanvasPublicLinkSettingsCommand,
} from "@octant/contracts/canvas-public-share";
import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import { decodeUserProfile } from "@octant/contracts/user-profile";
import { createInMemoryDeviceKeyStore } from "@octant/client-runtime/remote-pairing-client";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  HostFederationStackContext,
  type HostFederationStack,
} from "../host/useHostFederationLifecycle";
import OctantConnectSettings, { type OctantConnectSettingsProps } from "./OctantConnectSettings";
import {
  CONNECT_ADDRESS,
  THIS_ENTRY,
  connectHub,
  connectStatus,
  signedInAs,
} from "./connectHub.test-support";

const PROFILE = decodeUserProfile({ accent: "indigo", avatar: { kind: "initials" } });
const REQUEST = "22222222-2222-4222-8222-222222222222";
const PHONE = "33333333-3333-4333-8333-333333333333";
const STUDIO = "44444444-4444-4444-8444-444444444444";
const STUDIO_HOST = "55555555-5555-4555-8555-555555555555";
const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

function show(
  props: Partial<OctantConnectSettingsProps>,
  stack?: Pick<HostFederationStack, "registry" | "deviceKeyStore">,
) {
  const onSettingsChange = vi.fn();
  render(
    <HostFederationStackContext.Provider value={stack as HostFederationStack | undefined}>
      <OctantConnectSettings
        now={() => NOW}
        onSettingsChange={onSettingsChange}
        settings={{ userProfile: PROFILE }}
        {...props}
      />
    </HostFederationStackContext.Provider>,
  );
  return { onSettingsChange };
}

const waiting = (
  via: NonNullable<ConnectHostStatus["signIn"]>["via"],
  change: Partial<NonNullable<ConnectHostStatus["signIn"]>> = {},
) =>
  ({
    address: CONNECT_ADDRESS,
    requestId: REQUEST,
    expiresAt: "2026-12-22T12:10:00.000Z",
    triesLeft: 5,
    via,
    ...change,
  }) as NonNullable<ConnectHostStatus["signIn"]>;

const account = {
  status: "ok",
  email: "ada@example.com",
  providerLinks: [],
  entries: [
    {
      entryId: THIS_ENTRY,
      name: "Laptop",
      platform: "macos",
      role: "desktop",
      current: true,
      signedInAt: minutesAgo(500),
      signedInBy: "email",
      lastUsedAt: minutesAgo(0),
    },
    {
      entryId: PHONE,
      name: "Ada's phone",
      platform: "ios",
      role: "device",
      current: false,
      signedInAt: minutesAgo(500),
      signedInBy: "email",
      lastUsedAt: minutesAgo(3),
    },
    {
      entryId: STUDIO,
      name: "Anything it says",
      platform: "linux",
      role: "computer",
      current: false,
      signedInAt: minutesAgo(500),
      signedInBy: "server",
      lastUsedAt: minutesAgo(0),
      computer: {
        hostId: STUDIO_HOST,
        identityFingerprint: "ab".repeat(32),
        online: true,
        reachable: true,
      },
    },
  ],
};

describe("Settings › Octant Connect", () => {
  it("signs in with a mailed code, and contacts nothing before Continue", async () => {
    const { commands, hub, operations } = connectHub({
      status: connectStatus(),
      account: () => account,
      answer: (command) => {
        if (command.kind === "ask-email-code") {
          return {
            status: "ok",
            connect: connectStatus({
              signIn: waiting({ kind: "email", email: command.email, delivery: "mail" }),
            }),
          };
        }
        if (command.kind === "enter-code" && command.code !== "1234 5678") {
          return {
            status: "refused",
            kind: "code-refused",
            connect: connectStatus({
              signIn: waiting(
                { kind: "email", email: "ada@example.com" as never, delivery: "mail" },
                { triesLeft: 4 },
              ),
            }),
          };
        }
        return { status: "ok", connect: connectStatus({ signedIn: signedInAs() }) };
      },
    });
    show({ hub });
    await userEvent.type(
      await screen.findByRole("textbox", { name: "Address" }),
      "octant.example.com",
    );
    expect(operations.filter((operation) => operation !== "connect-status")).toEqual([]);
    await userEvent.click(screen.getByRole("button", { name: "Continue" }));
    await userEvent.type(await screen.findByLabelText("Email address"), "ada@example");
    await userEvent.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByText("That is not an email address.")).toBeVisible();
    await userEvent.type(screen.getByLabelText("Email address"), ".com{Enter}");
    // The service never says whether an address may sign in, so neither does the app.
    expect(await screen.findByText(/If ada@example.com may sign in/)).toBeVisible();
    await userEvent.type(screen.getByLabelText("Code"), "0000 0000{Enter}");
    expect(await screen.findByText(/That code did not work/)).toBeVisible();
    await userEvent.clear(screen.getByLabelText("Code"));
    await userEvent.type(screen.getByLabelText("Code"), "1234 5678{Enter}");
    expect(await screen.findByText("octant.example.com · Signed in")).toBeVisible();
    expect(commands).toEqual([
      { kind: "ask-email-code", address: CONNECT_ADDRESS, email: "ada@example.com" },
      { kind: "enter-code", code: "0000 0000" },
      { kind: "enter-code", code: "1234 5678" },
    ]);
    // Signing in alone lets nothing through and lists nothing.
    for (const choice of await screen.findAllByRole("switch")) {
      expect(choice).toHaveAttribute("aria-checked", "false");
    }
  });

  it("says why an address is not usable, and asks for a name alone", async () => {
    const { hub } = connectHub({ status: connectStatus() });
    const answers: ReadonlyArray<readonly [string, unknown]> = [
      ["other-address", /set up with another address/],
      ["unreachable", /did not answer/],
    ];
    let kind = "";
    const send = hub.hubAdministrationRequest;
    show({
      hub: {
        hubAdministrationRequest: async (operation, body) =>
          operation === "connect-look"
            ? { status: 200, body: { status: "refused", kind } }
            : await send(operation, body),
      },
    });
    const address = await screen.findByRole("textbox", { name: "Address" });
    await userEvent.type(address, "octant.example.com/settings{Enter}");
    expect(await screen.findByText(/Enter the name alone/)).toBeVisible();
    await userEvent.clear(address);
    await userEvent.type(address, "octant.example.com");
    for (const [refusal, words] of answers) {
      kind = refusal;
      await userEvent.click(screen.getByRole("button", { name: "Continue" }));
      expect(await screen.findByText(words as RegExp)).toBeVisible();
    }
  });

  it("opens the account provider in the person's own browser and takes its code", async () => {
    const openUrl = `${CONNECT_ADDRESS}/sign-in/provider?request=${REQUEST}`;
    const { commands, hub } = connectHub({
      status: connectStatus(),
      about: { provider: { name: "Google" } },
      answer: () => ({
        status: "ok",
        connect: connectStatus({ signIn: waiting({ kind: "provider", name: "Google", openUrl }) }),
      }),
    });
    const openBrowserExternal = vi.fn(async () => {});
    show({ hub, externalUrlHost: { openBrowserExternal } });
    await userEvent.type(
      await screen.findByRole("textbox", { name: "Address" }),
      "octant.example.com{Enter}",
    );
    await userEvent.click(await screen.findByRole("button", { name: "Sign in with Google" }));
    expect(await screen.findByText(/type the code it shows/)).toBeVisible();
    expect(openBrowserExternal).toHaveBeenCalledExactlyOnceWith(openUrl);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(commands.map((command) => command.kind)).toEqual(["ask-provider", "stop-sign-in"]);
  });

  it("says why an account could not be linked once its code is over", async () => {
    const signedIn = signedInAs({ provider: { name: "Google" } as never });
    const openUrl = `${CONNECT_ADDRESS}/sign-in/provider?request=${REQUEST}`;
    const { hub } = connectHub({
      status: connectStatus({ signedIn }),
      account: () => account,
      answer: (command) =>
        command.kind === "link-provider"
          ? {
              status: "ok",
              connect: connectStatus({
                signedIn,
                signIn: waiting({ kind: "provider", name: "Google", openUrl }, { linking: true }),
              }),
            }
          : { status: "refused", kind: "no-sign-in", connect: connectStatus({ signedIn }) },
    });
    show({ hub, externalUrlHost: { openBrowserExternal: async () => {} } });
    await userEvent.click(await screen.findByRole("button", { name: "Link Google" }));
    await userEvent.type(await screen.findByLabelText("Code"), "12345678{Enter}");
    expect(await screen.findByText(/or it ran out/)).toBeVisible();
    expect(screen.queryByLabelText("Code")).toBeNull();
  });

  it("lets through only the devices the person ticks, and says when remote access is off", async () => {
    const devices = [{ deviceId: PHONE, label: "Ada's phone", allowed: false }];
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs(), devices, remoteAccess: "off" }),
      account: () => account,
      answer: (command, status) => ({
        status: "ok",
        connect: {
          ...status,
          ...(command.kind === "reach" ? { listed: true, reachable: command.reachable } : {}),
          ...(command.kind === "allow-device"
            ? { devices: [{ ...devices[0], allowed: command.allowed }] }
            : {}),
        },
      }),
    });
    show({ hub });
    expect(
      await screen.findByText(/Turn on the listener in Settings › Remote access first/),
    ).toBeVisible();
    expect(screen.queryByRole("switch", { name: /Ada's phone/ })).toBeNull();
    await userEvent.click(
      screen.getByRole("switch", { name: "Reach this computer through Connect" }),
    );
    const phone = await screen.findByRole("switch", {
      name: "Let Ada's phone connect through Connect",
    });
    expect(phone).toHaveAttribute("aria-checked", "false");
    // Reaching a computer needs a place on the list, so that went on with it.
    expect(screen.getByRole("switch", { name: "Show this computer on your list" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    await userEvent.click(phone);
    expect(commands).toEqual([
      { kind: "reach", reachable: true },
      { kind: "allow-device", deviceId: PHONE, allowed: true },
    ]);
  });

  it("asks which profile to keep, and offers the account's name to one without", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({
        signedIn: signedInAs({
          provider: { name: "Google" as never },
          suggestedName: "Ada Lovelace" as never,
        }),
        profile: {
          kind: "choose",
          theirs: { ...PROFILE, displayName: "Ada" as never },
        },
      }),
      account: () => account,
      answer: (_command, status) => ({
        status: "ok",
        connect: { ...status, profile: { kind: "in-step" } },
      }),
    });
    const { onSettingsChange } = show({ hub });
    await userEvent.click(await screen.findByRole("button", { name: "Use this name" }));
    expect(onSettingsChange).toHaveBeenCalledWith({
      userProfile: { ...PROFILE, displayName: "Ada Lovelace" },
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Use the profile from Octant Connect, Ada" }),
    );
    expect(commands).toEqual([{ kind: "choose-profile", keep: "connect" }]);
    await waitFor(() => expect(screen.queryByText("Choose a profile")).toBeNull());
  });

  it("names a computer from this app's own pairing, and signs one device out", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => account,
    });
    const deviceKeyStore = createInMemoryDeviceKeyStore();
    const origin = "https://100.64.0.5:8443";
    vi.spyOn(deviceKeyStore, "findByOrigin").mockResolvedValue({
      hostKeyFingerprint: "ab".repeat(32),
    } as never);
    show(
      { hub },
      {
        deviceKeyStore,
        registry: {
          list: async () => [
            { kind: "remote", hostId: STUDIO_HOST, displayName: "Studio", origin },
          ],
        } as never,
      },
    );
    const studio = await screen.findByRole("group", { name: "Studio setting" });
    expect(
      within(studio).getByText(/Linux · Online · Reachable through Connect · Paired/),
    ).toBeVisible();
    expect(screen.queryByText("Anything it says")).toBeNull();
    const phone = screen.getByRole("group", { name: "Ada's phone setting" });
    expect(within(phone).getByText("iPhone or iPad · Last used 3 minutes ago")).toBeVisible();
    await userEvent.click(within(phone).getByRole("button", { name: "Sign out Ada's phone" }));
    const question = await screen.findByRole("dialog");
    // Signing out ends nothing on the computers it is paired with.
    expect(question).toHaveTextContent(/stays paired with your computers/);
    expect(commands).toEqual([]);
    await userEvent.click(within(question).getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(commands).toEqual([{ kind: "sign-out-entry", entryId: PHONE }]));
  });

  it("does not take a listed name for a computer it is paired with", async () => {
    const { hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => account,
    });
    const deviceKeyStore = createInMemoryDeviceKeyStore();
    vi.spyOn(deviceKeyStore, "findByOrigin").mockResolvedValue({
      hostKeyFingerprint: "cd".repeat(32),
    } as never);
    show(
      { hub },
      {
        deviceKeyStore,
        registry: {
          list: async () => [
            {
              kind: "remote",
              hostId: STUDIO_HOST,
              displayName: "Studio",
              origin: "https://100.64.0.5:8443",
            },
          ],
        } as never,
      },
    );
    const listed = await screen.findByRole("group", { name: "Anything it says setting" });
    expect(within(listed).getByText(/Not paired\. Pair it on the same network/)).toBeVisible();
    expect(screen.queryByText("Studio")).toBeNull();
  });

  it("says when signing out did not reach Octant Connect", async () => {
    const { hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => account,
      answer: () => ({ status: "refused", kind: "unreachable", connect: connectStatus() }),
    });
    show({ hub });
    await userEvent.click(await screen.findByRole("button", { name: "Sign out…" }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sign out" }),
    );
    expect(await screen.findByText(/may still be on your list/)).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Address" })).toBeVisible();
  });

  it("offers its share service without turning public links on or replacing one unasked", async () => {
    const { hub } = connectHub({
      status: connectStatus({
        signedIn: signedInAs({ shareAddress: "https://share.octant.example.com" as never }),
      }),
      account: () => account,
    });
    let settings: CanvasPublicLinkSettings = {
      kind: "canvas-public-link-settings",
      enabled: false,
      serviceUrl: "https://links.example.org",
      version: 3 as never,
    };
    const write = vi.fn(async (command: CanvasPublicLinkSettingsCommand) => {
      settings = { ...settings, serviceUrl: command.serviceUrl, version: 4 as never };
      return { kind: "canvas-public-link-settings", settings } as never;
    });
    show({
      hub,
      publicLinks: { publicLinkSettings: async () => settings, setPublicLinkSettings: write },
    });
    expect(await screen.findByText(/instead of links\.example\.org/)).toBeVisible();
    expect(write).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Use this address" }));
    expect(write).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        enabled: false,
        expectedVersion: 3,
        serviceUrl: "https://share.octant.example.com",
      }),
    );
    expect(await screen.findByText("In use")).toBeVisible();
  });

  it("keeps the choices in reach when a sign-in ended, from the same address", async () => {
    const { hub } = connectHub({
      status: connectStatus({ listed: true, signedIn: signedInAs({ contact: "ended" }) }),
    });
    show({ hub });
    expect(await screen.findByRole("textbox", { name: "Address" })).toHaveValue(
      "octant.example.com",
    );
    expect(screen.getByText(/has ended/)).toBeVisible();
  });

  it("reads no list on a computer signed in from its command line", async () => {
    const { hub, operations } = connectHub({
      status: connectStatus({ signedIn: signedInAs({ role: "computer" }) }),
    });
    show({ hub });
    expect(await screen.findByText(/signed in from the command line/)).toBeVisible();
    expect(operations).not.toContain("connect-account");
  });

  it("leaves signing in to the computer itself in a paired browser", async () => {
    show({});
    expect(await screen.findByText(/Sign a computer in on that computer/)).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
