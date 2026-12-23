import type {
  CanvasPublicLinkSettings,
  CanvasPublicLinkSettingsCommand,
} from "@octant/contracts/canvas-public-share";
import { connectThreadSettingsPart } from "@octant/domain/octant-connect-policy";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import { decodeUserProfile } from "@octant/contracts/user-profile";
import { SHELL_SETTINGS_WRITTEN } from "../shell/shellSettingsNotifications";
import { connectHostOf, ConnectHostStore } from "./useConnectHost";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  HostFederationStackContext,
  type HostFederationStack,
} from "../host/useHostFederationLifecycle";
import OctantConnectSettings, { type OctantConnectSettingsProps } from "./OctantConnectSettings";
import {
  CONNECT_ADDRESS,
  THIS_ENTRY,
  connectAdds,
  connectHub,
  connectStack,
  connectStatus,
  signedInAs,
} from "./connectHub.test-support";

const PROFILE = decodeUserProfile({ accent: "indigo", avatar: { kind: "initials" } });
const REQUEST = "22222222-2222-4222-8222-222222222222";
const PHONE = "33333333-3333-4333-8333-333333333333";
const JOIN = "77777777-7777-4777-8777-777777777777";
const STUDIO = "44444444-4444-4444-8444-444444444444";
const STUDIO_HOST = "55555555-5555-4555-8555-555555555555";
const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

beforeEach(() => localStorage.clear());

function show(props: Partial<OctantConnectSettingsProps>, stack?: HostFederationStack) {
  const onSettingsChange = vi.fn();
  render(
    <HostFederationStackContext.Provider value={stack}>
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
  accepted: [THIS_ENTRY, PHONE, STUDIO],
  removedHere: [] as string[],
  leftBehind: [],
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
        return {
          status: "ok",
          connect: connectStatus({
            signedIn: signedInAs(),
            standing: { kind: "waiting", code: "123 456" },
          }),
        };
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
    expect(await screen.findByText("octant.example.com · In contact")).toBeVisible();
    expect(commands).toEqual([
      { kind: "ask-email-code", address: CONNECT_ADDRESS, email: "ada@example.com" },
      { kind: "enter-code", code: "0000 0000" },
      { kind: "enter-code", code: "1234 5678" },
    ]);
    // Signing in alone opens nothing: a computer already in use accepts this one.
    const waits = screen.getByRole("group", { name: "Waiting to be accepted setting" });
    expect(within(waits).getByText("123 456")).toBeVisible();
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

  it("accepts a phone by the code it shows, or signs it out", async () => {
    const asking = [
      { joinId: JOIN, entryId: PHONE, name: "Ada's phone", platform: "ios", computer: false },
    ].map((each) => ({ ...each, code: "123 456" })) as never;
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs(), asking }),
      account: () => ({ ...account, accepted: [THIS_ENTRY, STUDIO] }),
    });
    show({ hub });
    const asks = await screen.findByRole("group", { name: "Accept Ada's phone? setting" });
    expect(within(asks).getByText("123 456")).toBeVisible();
    const listed = await screen.findByRole("group", { name: "Ada's phone setting" });
    expect(within(listed).getByText(/Not accepted yet/)).toBeVisible();
    await userEvent.click(within(asks).getByRole("button", { name: "Accept" }));
    await userEvent.click(within(asks).getByRole("button", { name: "Not mine" }));
    expect(commands).toEqual([
      { kind: "accept", joinId: JOIN, code: "123 456" },
      { kind: "decline", joinId: JOIN },
    ]);
  });

  it("asks an accepted computer whether both showed one code, and starts over only when told", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({
        signedIn: signedInAs(),
        standing: { kind: "confirm", code: "123 456" },
      }),
      account: () => account,
      answer: (_command, status) => ({
        status: "ok",
        connect: { ...status, standing: { kind: "waiting" } },
      }),
    });
    show({ hub });
    await userEvent.click(await screen.findByRole("button", { name: "Not the same" }));
    await userEvent.click(await screen.findByRole("button", { name: "Start over…" }));
    const question = await screen.findByRole("dialog");
    expect(commands).toEqual([{ kind: "confirm", code: "123 456", matches: false }]);
    await userEvent.click(within(question).getByRole("button", { name: "Start over" }));
    await waitFor(() => expect(commands.at(-1)).toEqual({ kind: "start-over" }));
  });

  it("says when a service is older than the app, and when remote access is off", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({
        signedIn: signedInAs(),
        standing: { kind: "service-older" },
        remoteAccess: "off",
        threadSettings: { kind: "off" },
      }),
      account: () => ({ ...account, accepted: [] }),
    });
    show({ hub });
    expect(await screen.findByText(/older than this app/)).toBeVisible();
    expect(screen.queryByText(/Not accepted yet/)).toBeNull();
    expect(screen.getByText(/Turn it on in Settings › Remote access/)).toBeVisible();
    expect(screen.getByRole("switch", { name: "Sync thread settings" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.click(
      screen.getByRole("switch", { name: "Reach this computer through Connect" }),
    );
    expect(commands).toEqual([{ kind: "reach", reachable: false }]);
  });

  it("refreshes open settings once per changed sync timestamp, even during a choice or pause", async () => {
    let at = minutesAgo(3);
    let kind: "in-step" | "choose" | "paused" = "in-step";
    const conflict = {
      mine: [connectThreadSettingsPart(defaultShellSettings(), "archive")],
      theirs: [{ group: "archive", completedThreadArchiveAfterDays: null }],
      revision: 7,
    };
    const store = new ConnectHostStore(async () => ({
      status: 200,
      body: {
        ...connectStatus(),
        threadSettings: {
          kind,
          at,
          groups: ["settle", "archive"],
          ...(kind === "choose" ? conflict : kind === "paused" ? { problem: "unreachable" } : {}),
        },
      },
    }));
    const refresh = vi.fn();
    window.addEventListener(SHELL_SETTINGS_WRITTEN, refresh);
    try {
      await store.refresh();
      await store.refresh();
      expect(refresh).not.toHaveBeenCalled();
      for (const [index, next] of (["in-step", "choose", "paused"] as const).entries()) {
        kind = next;
        await store.refresh();
        expect(refresh).toHaveBeenCalledTimes(index);
        at = minutesAgo(2 - index);
        await store.refresh();
        await store.refresh();
        expect(refresh).toHaveBeenCalledTimes(index + 1);
      }
    } finally {
      window.removeEventListener(SHELL_SETTINGS_WRITTEN, refresh);
    }
  });

  it("keeps a draft private until enabled, syncs each change and stops when the last group is removed", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs(), threadSettings: { kind: "off" } }),
      account: () => account,
      answer: (command, status) => ({
        status: "ok",
        connect: {
          ...status,
          threadSettings:
            command.kind === "sync-thread-settings" && command.enabled
              ? { kind: "in-step", groups: command.groups }
              : { kind: "off" },
        },
      }),
    });
    show({ hub });
    const toggle = await screen.findByRole("switch", { name: "Sync thread settings" });
    const settle = screen.getByRole("checkbox", { name: "Settle rules" });
    const archive = screen.getByRole("checkbox", { name: "Archive timing" });
    const limits = screen.getByRole("checkbox", { name: "Stalled-turn limits" });
    const compaction = screen.getByRole("checkbox", { name: "Compaction defaults" });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(
      /whoever runs Octant Connect can read the checked settings/,
    );
    expect(settle).toBeChecked();
    expect(archive).toBeChecked();
    expect(limits).not.toBeChecked();
    expect(compaction).not.toBeChecked();
    expect(compaction).toHaveAccessibleDescription(/paid model calls/);
    expect(screen.getByText(/paid model calls/)).toBeVisible();
    await userEvent.click(settle);
    await userEvent.click(archive);
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(compaction);
    expect(commands).toEqual([]);
    await userEvent.click(toggle);
    await userEvent.click(limits);
    await userEvent.click(compaction);
    await userEvent.click(limits);
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAttribute("aria-disabled", "true");
    expect(screen.queryAllByRole("checkbox", { checked: true })).toHaveLength(0);
    await userEvent.click(archive);
    expect(commands).toHaveLength(4);
    await userEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(commands).toEqual([
      { kind: "sync-thread-settings", enabled: true, groups: ["compaction"] },
      { kind: "sync-thread-settings", enabled: true, groups: ["limits", "compaction"] },
      { kind: "sync-thread-settings", enabled: true, groups: ["limits"] },
      { kind: "sync-thread-settings", enabled: false },
      { kind: "sync-thread-settings", enabled: true, groups: ["archive"] },
    ]);
  });

  it("starts a fresh selection when another account signs in", async () => {
    const { hub, commands } = connectHub({
      status: connectStatus({ signedIn: signedInAs(), threadSettings: { kind: "off" } }),
      account: () => account,
    });
    const send = vi.spyOn(hub, "hubAdministrationRequest");
    show({ hub });
    await userEvent.click(await screen.findByRole("checkbox", { name: "Compaction defaults" }));
    expect(screen.getByRole("checkbox", { name: "Compaction defaults" })).toBeChecked();
    send.mockResolvedValueOnce({
      status: 200,
      body: connectStatus({
        signedIn: signedInAs({ entryId: STUDIO as never, email: "other@example.com" as never }),
        threadSettings: { kind: "off" },
      }),
    });
    await act(async () => {
      await connectHostOf(hub).refresh();
    });
    expect(screen.getByRole("checkbox", { name: "Compaction defaults" })).not.toBeChecked();
    expect(commands).toEqual([]);
  });

  it("retries the host's selected groups and keeps its selection when a change is refused", async () => {
    const groups = ["limits"] as const;
    const { hub, commands } = connectHub({
      status: connectStatus({
        signedIn: signedInAs(),
        threadSettings: { kind: "paused", groups, problem: "unreachable" },
      }),
      account: () => account,
      answer: (_command, status) =>
        commands.length === 1
          ? { status: "refused", kind: "unreachable", connect: status }
          : { status: "ok", connect: { ...status, threadSettings: { kind: "in-step", groups } } },
    });
    show({ hub });
    const settle = await screen.findByRole("checkbox", { name: "Settle rules" });
    expect(settle).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Stalled-turn limits" })).toBeChecked();
    await userEvent.click(settle);
    expect(settle).not.toBeChecked();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(commands).toEqual([
      { kind: "sync-thread-settings", enabled: true, groups: ["settle", "limits"] },
      { kind: "sync-thread-settings", enabled: true, groups },
    ]);
    expect(screen.queryByText("Sync paused")).toBeNull();
  });

  it("shows only the differing rules and applies a choice to the reviewed copies", async () => {
    const settings = defaultShellSettings();
    const groups = ["settle", "archive"];
    const mine = [connectThreadSettingsPart(settings, "archive")];
    const theirs = [{ group: "archive", completedThreadArchiveAfterDays: null }];
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs(), threadSettings: { kind: "off" } }),
      account: () => account,
      answer: (command, status) => ({
        status: "ok",
        connect: {
          ...status,
          threadSettings:
            command.kind === "sync-thread-settings" && command.enabled
              ? { kind: "choose", groups, mine, theirs, revision: 5 }
              : command.kind === "choose-thread-settings"
                ? { kind: "in-step", groups, at: minutesAgo(1) }
                : { kind: "off" },
        },
      }),
    });
    show({ hub });
    await userEvent.click(await screen.findByRole("switch", { name: "Sync thread settings" }));
    expect(await screen.findByText("Archive settled threads")).toBeVisible();
    expect(screen.getByText(/Octant Connect · Never/)).toBeVisible();
    expect(screen.queryByText("Settle automatically")).toBeNull();
    expect(screen.queryByText("Stalled-turn limit")).toBeNull();
    const refresh = vi.fn();
    window.addEventListener(SHELL_SETTINGS_WRITTEN, refresh, { once: true });
    await userEvent.click(screen.getByRole("button", { name: "Use Octant Connect" }));
    expect(await screen.findByText(/Last synced/)).toBeVisible();
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("switch", { name: "Sync my profile" })).not.toBeChecked();
    await userEvent.click(screen.getByRole("switch", { name: "Sync thread settings" }));
    expect(commands).toEqual([
      { kind: "sync-thread-settings", enabled: true, groups },
      { kind: "choose-thread-settings", keep: "connect", mine, revision: 5 },
      { kind: "sync-thread-settings", enabled: false },
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Delete settings copy…" }));
    expect(commands).toHaveLength(3);
    expect(await screen.findByText(/even those unchecked here/)).toBeVisible();
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Delete copy" }),
    );
    expect(commands.at(-1)).toEqual({ kind: "delete-thread-settings-copy" });
  });

  it("matches conflicting groups by name and submits only the reviewed settings when keeping this computer", async () => {
    const here = defaultShellSettings();
    const there = {
      ...here,
      putAwayThreadsWhenDone: false,
      stalledTurnLimitMinutes: null,
      autoCompactOctantWindowPercent: null,
    };
    const groups = ["settle", "archive", "limits", "compaction"] as const;
    const conflicts = ["settle", "limits", "compaction"] as const;
    const mine = conflicts.map((group) => connectThreadSettingsPart(here, group));
    const theirs = conflicts.map((group) => connectThreadSettingsPart(there, group)).reverse();
    const { commands, hub } = connectHub({
      status: connectStatus({
        signedIn: signedInAs(),
        threadSettings: { kind: "choose", groups, mine, theirs, revision: 9 },
      }),
      account: () => account,
    });
    show({ hub });
    expect(await screen.findByText("Settle automatically")).toBeVisible();
    expect(screen.getByText("Stalled-turn limit")).toBeVisible();
    expect(screen.getByText("Octant compaction")).toBeVisible();
    expect(screen.queryByText("Archive settled threads")).toBeNull();
    expect(screen.queryByText("Marked Done")).toBeNull();
    expect(screen.queryByText("Idle compaction")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Use this computer" }));
    expect(commands).toEqual([
      { kind: "choose-thread-settings", keep: "this-computer", mine, revision: 9 },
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

  it("shows a computer of the person's in this app until it is turned off", async () => {
    const { hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => account,
    });
    const stack = connectStack();
    const addComputerThroughConnect = connectAdds({
      name: "Studio",
      identityFingerprint: "ab".repeat(32),
    });
    show({ hub, addComputerThroughConnect }, stack);
    // Named as it named itself, not as the list does.
    const studio = await screen.findByRole("group", { name: "Studio setting" });
    expect(within(studio).getByText("Linux · Online · In this app")).toBeVisible();
    expect(screen.queryByText("Anything it says")).toBeNull();
    expect(await stack.registry.get(STUDIO_HOST)).toMatchObject({ displayName: "Studio" });
    await userEvent.click(screen.getByRole("switch", { name: "Show Studio in this app" }));
    expect(await screen.findByText("Linux · Online · Not in this app")).toBeVisible();
    expect(await stack.registry.get(STUDIO_HOST)).toBeUndefined();
  });

  it("signs one device out, and lets one back in that was removed here", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => ({ ...account, removedHere: [PHONE] }),
    });
    show({ hub });
    const phone = await screen.findByRole("group", { name: "Ada's phone setting" });
    expect(
      within(phone).getByText(
        "iPhone or iPad · Last used 3 minutes ago · Removed on this computer",
      ),
    ).toBeVisible();
    await userEvent.click(within(phone).getByRole("button", { name: "Let Ada's phone back in" }));
    await userEvent.click(within(phone).getByRole("button", { name: "Sign out Ada's phone" }));
    const question = await screen.findByRole("dialog");
    expect(commands).toEqual([{ kind: "let-back-in", entryId: PHONE }]);
    await userEvent.click(within(question).getByRole("button", { name: "Sign out" }));
    await waitFor(() =>
      expect(commands.at(-1)).toEqual({ kind: "sign-out-entry", entryId: PHONE }),
    );
  });

  it("takes off who signed out but is still accepted", async () => {
    const [MEMBER, OTHER] = ["cd".repeat(32), "ef".repeat(32)];
    const acceptedAt = minutesAgo(5);
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => ({
        ...account,
        leftBehind: [
          { member: MEMBER, computer: false, acceptedAt, name: "Old phone" },
          { member: OTHER, computer: true, acceptedAt },
        ],
      }),
    });
    show({ hub });
    expect(await screen.findByText("Earlier computer")).toBeInTheDocument();
    expect(screen.getAllByText(/^Signed out, but your computers still accept it/)).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Take off Old phone" }));
    const dialog = screen.getByRole("dialog", { name: "Take Old phone off?" });
    expect(commands).toEqual([]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Take off" }));
    await waitFor(() => expect(commands).toEqual([{ kind: "take-off", member: MEMBER }]));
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
      status: connectStatus({ signedIn: signedInAs({ contact: "ended" }) }),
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
