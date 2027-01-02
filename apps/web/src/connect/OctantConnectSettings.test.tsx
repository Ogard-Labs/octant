import type {
  CanvasPublicLinkSettings,
  CanvasPublicLinkSettingsCommand,
} from "@octant/contracts/canvas-public-share";
import { decodeHostId } from "@octant/contracts/host";
import { connectThreadSettingsPart } from "@octant/domain/octant-connect-policy";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import { decodeStableHostId } from "@octant/contracts/remote-access";
import { decodeUserProfile } from "@octant/contracts/user-profile";
import { octantSettingsRegistry } from "../settings/octantSettingsRegistry";
import { SettledThreadSettings } from "../settings/ThreadsSettings";
import { SHELL_SETTINGS_WRITTEN } from "../shell/shellSettingsNotifications";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HostFederationStackContext,
  type HostFederationStack,
} from "../host/useHostFederationLifecycle";
import {
  OctantConnect,
  OctantConnectElsewhere,
  type OctantConnectOptions,
} from "./OctantConnectSettings";
import {
  CONNECT_ADDRESS,
  JOIN,
  PHONE,
  PHONE_KIND,
  THIS_ENTRY,
  connectAdds,
  connectHub,
  connectStack,
  connectStatus,
  phoneAsks,
  signedInAs,
} from "./connectHub.test-support";
import { connectHostOf, ConnectHostStore } from "./useConnectHost";

// The address Octant comes with is not set yet; a test that needs one says so.
const octant = vi.hoisted(() => ({ address: undefined as string | undefined }));
vi.mock("@octant/domain/public-octant-connect", () => ({
  get PUBLIC_OCTANT_CONNECT() {
    return octant.address;
  },
  PUBLIC_OCTANT_CONNECT_PAGES: {
    terms: "https://octant.example.com/terms",
    privacy: "https://octant.example.com/privacy",
  },
}));

const PROFILE = decodeUserProfile({ accent: "indigo", avatar: { kind: "initials" } });
const REQUEST = "22222222-2222-4222-8222-222222222222";
const STUDIO = "44444444-4444-4444-8444-444444444444";
const STUDIO_HOST = "55555555-5555-4555-8555-555555555555";
const WORKSHOP = "66666666-6666-4666-8666-666666666666";
const PASSKEY = "88888888-8888-4888-8888-888888888888";
const NOW = Date.parse("2026-12-22T12:00:00.000Z");
const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

beforeEach(() => {
  localStorage.clear();
  octant.address = undefined;
});
afterEach(() => void vi.useRealTimers());

const NONE_PAIRED = () => undefined;

/** Every part of Connect, in the order Computers & devices draws them. */
function show(
  { hub, ...props }: Omit<Partial<OctantConnectOptions>, "hub"> & Pick<OctantConnectOptions, "hub">,
  stack?: HostFederationStack,
) {
  const onSettingsChange = vi.fn();
  render(
    <HostFederationStackContext.Provider value={stack}>
      <OctantConnect
        hub={hub}
        now={() => NOW}
        onSettingsChange={onSettingsChange}
        settings={{ userProfile: PROFILE }}
        {...props}
      >
        {({ accept, list, section }) => (
          <>
            {accept}
            {list?.rows(NONE_PAIRED)}
            {list?.problem}
            {list?.question}
            {section}
          </>
        )}
      </OctantConnect>
    </HostFederationStackContext.Provider>,
  );
  return { onSettingsChange };
}

/** What stands under Account, from the top. */
const accountRows = () =>
  within(screen.getByRole("group", { name: "Account" }))
    .getAllByRole("group", { name: / setting$/ })
    .map((row) => row.getAttribute("aria-label"));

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

/** What a passkey's sign-in or an added way in leaves while the browser has it. */
const inBrowser = (
  via: "passkey" | "provider",
  change: Partial<NonNullable<ConnectHostStatus["signIn"]>> = {},
) => {
  const openUrl = `${CONNECT_ADDRESS}/sign-in/${via}?request=${REQUEST}`;
  return waiting(
    via === "passkey" ? { kind: via, openUrl } : { kind: via, name: "Google" as never, openUrl },
    { returns: true, ...change },
  );
};

const account = {
  status: "ok",
  email: "ada@example.com",
  providerLinks: [],
  accepted: [
    { entryId: THIS_ENTRY, at: minutesAgo(5), by: THIS_ENTRY },
    { entryId: PHONE, at: minutesAgo(3), by: THIS_ENTRY },
    { entryId: STUDIO, at: minutesAgo(4), by: THIS_ENTRY },
  ],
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

describe("Octant Connect on Settings › Computers & devices", () => {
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
            standing: { kind: "waiting", code: "1234 5607" },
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
    expect(screen.getByLabelText("Email address")).not.toHaveAttribute("data-secret");
    await userEvent.type(screen.getByLabelText("Email address"), ".com{Enter}");
    // The service never says whether an address may sign in, so neither does the app.
    expect(await screen.findByText(/If ada@example.com may sign in/)).toBeVisible();
    const code = () => screen.getByLabelText("Type the code from the mail");
    // The code signs in, so Settings never keeps it as unsaved text; the address it may keep.
    expect(code()).toHaveAttribute("data-secret");
    await userEvent.type(code(), "0000 0000{Enter}");
    expect(await screen.findByText(/That code did not work/)).toBeVisible();
    await userEvent.clear(code());
    await userEvent.type(code(), "1234 5678{Enter}");
    expect(await screen.findByText("octant.example.com · In contact")).toBeVisible();
    expect(commands).toEqual([
      { kind: "ask-email-code", address: CONNECT_ADDRESS, email: "ada@example.com" },
      { kind: "enter-code", code: "0000 0000" },
      { kind: "enter-code", code: "1234 5678" },
    ]);
    // Signing in alone opens nothing: a computer already in use accepts this one.
    const waits = screen.getByRole("group", { name: "Waiting to be accepted setting" });
    expect(within(waits).getByText("1234 5607")).toBeVisible();
    // Until then it reads nobody's names, and offers no choice that depends on being in.
    expect(operations).not.toContain("connect-account");
    expect(accountRows()).toEqual(["Delete account setting"]);
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("asks which Connect to use before either service is contacted", async () => {
    octant.address = "https://connect.octant.example";
    const { commands, hub, operations } = connectHub({
      status: connectStatus(),
      answer: (command) => ({
        status: "ok",
        connect: connectStatus(
          command.kind === "ask-email-code"
            ? { signIn: waiting({ kind: "email", email: command.email, delivery: "mail" }) }
            : {},
        ),
      }),
    });
    show({ hub });
    const cloud = await screen.findByRole("button", { name: "Octant Cloud" });
    expect(screen.getByRole("button", { name: "Use your own Connect" })).toBeVisible();
    expect(screen.queryByLabelText("Email address")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Address" })).toBeNull();
    expect(operations.filter((operation) => operation !== "connect-status")).toEqual([]);
    await userEvent.click(cloud);
    await userEvent.type(await screen.findByLabelText("Email address"), "ada@example.com");
    expect(screen.queryByRole("textbox", { name: "Address" })).toBeNull();
    expect(screen.getByText("connect.octant.example mails you an eight-digit code.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Use a passkey" })).toBeEnabled();
    expect(screen.queryByText(/A service you run yourself/)).toBeNull();
    expect(operations.filter((operation) => operation !== "connect-status")).toEqual([]);

    await userEvent.click(screen.getByRole("button", { name: "Use another server" }));
    expect(
      screen.getByText(/Phone notifications still go through connect.octant.example/),
    ).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Use Octant Cloud" }));
    await userEvent.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByText(/If ada@example.com may sign in/)).toBeVisible();
    expect(commands).toEqual([
      { kind: "ask-email-code", address: octant.address, email: "ada@example.com" },
    ]);
  });

  it("starts a sign-in that ended at another server from that server", async () => {
    octant.address = "https://connect.octant.example";
    const { hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs({ contact: "ended" }) }),
    });
    show({ hub });
    expect(await screen.findByRole("textbox", { name: "Address" })).toHaveValue(
      "octant.example.com",
    );
    expect(screen.queryByLabelText("Email address")).toBeNull();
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

  it("signs in with a provider in the person's own browser, with nothing to type here", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus(),
      about: { provider: { name: "Google" } },
      answer: (command) => ({
        status: "ok",
        connect: connectStatus(
          command.kind === "ask-provider" ? { signIn: inBrowser("provider") } : {},
        ),
      }),
    });
    const openBrowserExternal = vi.fn(async () => {});
    show({ hub, externalUrlHost: { openBrowserExternal } });
    await userEvent.type(
      await screen.findByRole("textbox", { name: "Address" }),
      "octant.example.com{Enter}",
    );
    // No passkey can sign in at this address, so none is offered.
    expect(await screen.findByRole("button", { name: "Sign in with Google" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Use a passkey" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Sign in with Google" }));
    const row = await screen.findByRole("group", { name: "Finish in your browser setting" });
    expect(within(row).getByText("Octant goes on by itself when you are done.")).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
    await userEvent.click(within(row).getByRole("button", { name: "Open it again" }));
    const { openUrl } = inBrowser("provider").via as { readonly openUrl: string };
    expect(openBrowserExternal.mock.calls).toEqual([[openUrl], [openUrl]]);
    await userEvent.click(within(row).getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: "Sign in with Google" })).toBeVisible();
    // Stopped here, it did not fail.
    expect(screen.queryByText("That did not work. Start again.")).toBeNull();
    expect(commands.map((command) => command.kind)).toEqual(["ask-provider", "stop-sign-in"]);
  });

  it("offers a passkey where one can sign in, and says when the browser did not", async () => {
    const { change, commands, hub } = connectHub({
      status: connectStatus(),
      passkeys: true,
      answer: () => ({ status: "ok", connect: connectStatus({ signIn: inBrowser("passkey") }) }),
    });
    show({ hub, externalUrlHost: { openBrowserExternal: async () => {} } });
    await userEvent.type(
      await screen.findByRole("textbox", { name: "Address" }),
      "octant.example.com{Enter}",
    );
    await userEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
    expect(await screen.findByText("Finish in your browser")).toBeVisible();
    expect(commands).toEqual([{ kind: "ask-passkey", address: CONNECT_ADDRESS }]);
    change(connectStatus());
    await act(async () => void (await connectHostOf(hub).refresh()));
    expect(screen.getByText("That did not work. Start again.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Use a passkey" })).toBeVisible();
  });

  it("adds a way to sign in through the browser, and says when none was added", async () => {
    const signedIn = signedInAs({ provider: { name: "Google" } as never });
    const link = { linkId: PASSKEY, name: "Google", linkedAt: minutesAgo(0) };
    let providerLinks: ReadonlyArray<typeof link> = [];
    const { change, commands, hub } = connectHub({
      status: connectStatus({ signedIn }),
      account: () => ({ ...account, providerLinks }),
      answer: () => ({
        status: "ok",
        connect: connectStatus({ signedIn, signIn: inBrowser("provider", { linking: true }) }),
      }),
    });
    show({ hub, externalUrlHost: { openBrowserExternal: async () => {} } });
    const browserIsDone = async () => {
      await screen.findByText("Finish in your browser");
      change(connectStatus({ signedIn }));
      await act(async () => void (await connectHostOf(hub).refresh()));
      expect(screen.queryByText("Finish in your browser")).toBeNull();
    };
    await userEvent.click(await screen.findByRole("button", { name: "Link Google" }));
    await browserIsDone();
    expect(await screen.findByText("That did not work. Start again.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Link Google" }));
    providerLinks = [link];
    await browserIsDone();
    expect(await screen.findByRole("button", { name: "Unlink Google" })).toBeVisible();
    expect(screen.queryByText("That did not work. Start again.")).toBeNull();
    expect(commands).toEqual([{ kind: "link-provider" }, { kind: "link-provider" }]);
  });

  it("accepts a phone by the code typed off its screen, or signs it out", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs(), asking: [phoneAsks(minutesAgo(2))] }),
      account: () => ({
        ...account,
        accepted: account.accepted.filter(({ entryId }) => entryId !== PHONE),
        entries: account.entries.map((entry) =>
          entry.entryId === PHONE ? { ...entry, name: PHONE_KIND } : entry,
        ),
      }),
      answer: (command, status) =>
        command.kind === "accept"
          ? { status: "refused", kind: "wrong-code", connect: status }
          : { status: "ok", connect: { ...status, asking: [] } },
    });
    show({ hub });
    const asks = await screen.findByRole("group", {
      name: "Accept a new iPhone or iPad? setting",
    });
    expect(
      within(asks).getByText("It asked 2 minutes ago; accept it only if you have it with you."),
    ).toBeVisible();
    // What it is stands in the question, so the rest says only what accepting does.
    expect(
      within(asks).getByText(
        "Accepted, it can use all your computers, the ones you add later too. Not mine signs it out.",
      ),
    ).toBeInTheDocument();
    const listed = await screen.findByRole("group", { name: "iPhone or iPad setting" });
    expect(within(listed).getByText(/Not accepted yet/)).toBeVisible();
    // This computer cannot tell anyone the code: it is on the phone alone.
    expect(document.body.textContent).not.toMatch(/\d{4} \d{4}/);
    await userEvent.click(within(asks).getByRole("button", { name: "Enter its code…" }));
    const dialog = await screen.findByRole("dialog", { name: "Accept a new iPhone or iPad?" });
    await userEvent.type(within(dialog).getByLabelText("Code on its screen"), "12345607{Enter}");
    expect(await within(dialog).findByText(/^That is not the code on its screen\./)).toBeVisible();
    await userEvent.click(within(dialog).getByRole("button", { name: "Not now" }));
    await userEvent.click(within(asks).getByRole("button", { name: "Not mine" }));
    await waitFor(() => expect(asks).not.toBeInTheDocument());
    expect(commands).toEqual([
      { kind: "accept", code: "1234 5607" },
      { kind: "decline", joinId: JOIN },
    ]);
  });

  it("asks an accepted computer whether its person typed its code", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({
        signedIn: signedInAs(),
        standing: { kind: "confirm", code: "1234 5607" },
      }),
      account: () => account,
      answer: (_command, status) => ({
        status: "ok",
        connect: { ...status, standing: { kind: "in" } },
      }),
    });
    show({ hub });
    const asks = await screen.findByRole("group", {
      name: "Did you just accept this computer? setting",
    });
    expect(within(asks).getByText(/only if you typed the code 1234 5607 on one of/)).toBeVisible();
    expect(screen.queryByText("Ada's phone")).toBeNull();
    expect(accountRows()).toEqual(["Delete account setting"]);
    await userEvent.click(within(asks).getByRole("button", { name: "Yes" }));
    expect(await screen.findByText("Ada's phone")).toBeVisible();
    expect(accountRows()).toContain("Profile copy setting");
    expect(commands).toEqual([{ kind: "confirm", code: "1234 5607", matches: true }]);
  });

  it.each([
    ["what needs it to be in lands on being accepted", "connect-devices", "connect-accept"],
    ["the sign-in stays there", "connect-address", "connect-address"],
    ["another part of the page is left alone", "remote-listener", undefined],
  ])("while this computer waits, a link to %s", async (_what, focusedSetting, row) => {
    const { hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs(), standing: { kind: "waiting" } }),
    });
    show({ hub, focusedSetting });
    await screen.findByRole("group", { name: "Waiting to be accepted setting" });
    const landed = document.querySelector('[data-focused="true"]');
    expect(landed?.getAttribute("data-setting-id") ?? undefined).toBe(row);
  });

  /** A computer whose host wants to know who asks before it replaces a list. */
  function needsProof(
    standing: ConnectHostStatus["standing"],
    options: Pick<Parameters<typeof connectHub>[0], "passkeys"> = {},
  ) {
    const status = connectStatus({ signedIn: signedInAs(), standing });
    const host = connectHub({
      status,
      ...options,
      answer: (command) => {
        switch (command.kind) {
          case "start-over":
          case "put-list-back":
            return { status: "refused", kind: "needs-proof", connect: status };
          case "ask-passkey":
            return { status: "ok", connect: { ...status, signIn: inBrowser("passkey") } };
          case "ask-email-code":
            return {
              status: "ok",
              connect: {
                ...status,
                signIn: waiting({ kind: "email", email: command.email, delivery: "mail" }),
              },
            };
          case "answer-replaced":
            return { status: "ok", connect: { ...status, standing: { ...standing, kept: true } } };
          default:
            return { status: "ok", connect: connectStatus({ signedIn: signedInAs() }) };
        }
      },
    });
    const openBrowserExternal = vi.fn(async () => {});
    show({ hub: host.hub, externalUrlHost: { openBrowserExternal } });
    return { ...host, openBrowserExternal };
  }

  it("starts over only when told, and then by a code the person's mail does not hold", async () => {
    const { commands } = needsProof({ kind: "waiting" });
    await userEvent.click(await screen.findByRole("button", { name: "Start over…" }));
    const question = await screen.findByRole("dialog");
    expect(question).toHaveTextContent(
      "Do this only if none of your computers can accept this one. Every computer and device must be accepted again. Passkeys stay. Afterwards, remove any you do not know.",
    );
    expect(commands).toEqual([]);
    await userEvent.click(within(question).getByRole("button", { name: "Start over" }));
    const proof = await screen.findByRole("dialog", {
      description: "Sign in again to show that this is you.",
    });
    expect(within(proof).queryByRole("button", { name: "Use a passkey" })).toBeNull();
    await userEvent.click(
      await within(proof).findByRole("button", { name: "Code from the server" }),
    );
    const field = await within(proof).findByLabelText("Code from the server");
    // It signs in, so Settings empties it when it is left with the code typed.
    expect(field).toHaveAttribute("data-secret");
    expect(proof).toHaveTextContent(
      "Run connect code ada@example.com where octant.example.com runs, or ask whoever runs it, and type what it prints. A mailed code is not enough while another of your computers is signed in.",
    );
    const asked = [
      { kind: "start-over" },
      {
        kind: "ask-email-code",
        address: CONNECT_ADDRESS,
        email: "ada@example.com",
        then: "start-over",
      },
    ];
    // The code from the mail would sign in and prove nothing, so it is not spent.
    await userEvent.type(field, "1234 5678{Enter}");
    expect(within(proof).getByRole("alert")).toHaveTextContent("A mailed code is not enough");
    expect(commands).toEqual(asked);
    await userEvent.clear(field);
    await userEvent.type(field, "ABCD-EFGH-JKMN-PQRS{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(commands).toEqual([...asked, { kind: "enter-code", code: "ABCD-EFGH-JKMN-PQRS" }]);
  });

  it("puts the person's own list back once a passkey showed that it is them", async () => {
    const at = minutesAgo(65) as never;
    const { change, commands, hub, openBrowserExternal } = needsProof(
      { kind: "replaced", at, kept: false },
      { passkeys: true },
    );
    const row = await screen.findByRole("group", {
      name: "Your list of computers was started over setting",
    });
    expect(within(row).getByText(/^Another computer did it .*\. Was it you\?/)).toBeVisible();
    await userEvent.click(within(row).getByRole("button", { name: "No" }));
    expect(await within(row).findByText(/^Nothing changed on this computer\./)).toBeVisible();
    await userEvent.click(within(row).getByRole("button", { name: "Put my list back" }));
    const proof = await screen.findByRole("dialog", { name: "Put your list back?" });
    await userEvent.click(await within(proof).findByRole("button", { name: "Use a passkey" }));
    expect(await within(proof).findByText(/^Finish in your browser\./)).toBeVisible();
    expect(openBrowserExternal).toHaveBeenCalledOnce();
    expect(commands).toEqual([
      { kind: "answer-replaced", mine: false },
      { kind: "put-list-back" },
      { kind: "ask-passkey", address: CONNECT_ADDRESS, then: "put-list-back" },
    ]);
    // The browser answers the host, which goes on by itself under a new sign-in.
    change(connectStatus({ signedIn: signedInAs({ entryId: WORKSHOP as never }) }));
    await act(async () => void (await connectHostOf(hub).refresh()));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("starts a new list by a mailed code where no computer is left on the old one", async () => {
    const { commands } = needsProof({ kind: "waiting", nobody: true });
    const row = await screen.findByRole("group", { name: "No computer is on your list setting" });
    expect(
      within(row).getByText(
        "Start a new list with this one. Your other computers and devices are then accepted again.",
      ),
    ).toBeVisible();
    // Nobody is there to ask, so it does not send the person to a computer.
    expect(screen.queryByText("Asking your computers…")).toBeNull();
    expect(within(row).getAllByRole("button")).toHaveLength(1);
    await userEvent.click(within(row).getByRole("button", { name: "Start a new list…" }));
    const question = await screen.findByRole("dialog");
    expect(question).toHaveTextContent("Every computer and device must be accepted again.");
    expect(question).not.toHaveTextContent("only if none of your computers can accept this one");
    await userEvent.click(within(question).getByRole("button", { name: "Start over" }));
    const proof = await screen.findByRole("dialog", {
      description: "Sign in again to show that this is you.",
    });
    await userEvent.click(await within(proof).findByRole("button", { name: "Use a code" }));
    const field = await within(proof).findByLabelText("Code");
    expect(proof).toHaveTextContent(
      "If ada@example.com may sign in to octant.example.com, an eight-digit code is on its way to that address.",
    );
    expect(proof).not.toHaveTextContent("A mailed code is not enough");
    await userEvent.type(field, "1234 5678{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(commands.map(({ kind }) => kind)).toEqual([
      "start-over",
      "ask-email-code",
      "enter-code",
    ]);
    expect(commands.at(-1)).toEqual({ kind: "enter-code", code: "1234 5678" });
  });

  it.each([
    [
      "while it waits",
      { kind: "waiting", ownList: true },
      "Waiting to be accepted",
      ["Put my list back", "Start over…"],
      "Asking your computers…",
    ],
    [
      "though nobody is left on the other one",
      { kind: "waiting", nobody: true, ownList: true },
      "No computer is on your list",
      ["Put my list back", "Start a new list…"],
      "This computer still has your earlier list. After starting a new one, your other computers and devices are accepted again.",
    ],
    [
      "once its person said no",
      { kind: "replaced", at: minutesAgo(65) as never, kept: true },
      "Your list of computers was started over",
      ["Put my list back", "Use the other list"],
      "Nothing changed on this computer. Someone else can sign in as you.",
    ],
  ] as const)(
    "puts a computer's own list back by the server's code and no mailed one, %s",
    async (_when, standing, label, buttons, words) => {
      const { commands } = needsProof(standing);
      const row = await screen.findByRole("group", { name: `${label} setting` });
      expect(
        within(row)
          .getAllByRole("button")
          .map(({ textContent }) => textContent),
      ).toEqual(buttons);
      expect(row).toHaveTextContent(words);
      await userEvent.click(within(row).getByRole("button", { name: "Put my list back" }));
      const proof = await screen.findByRole("dialog", {
        name: "Put your list back?",
        description:
          "Sign in again to show that this is you. Passkeys and linked accounts added since your list was replaced are removed.",
      });
      await userEvent.click(within(proof).getByRole("button", { name: "Code from the server" }));
      const field = await within(proof).findByLabelText("Code from the server");
      expect(proof).toHaveTextContent(
        "and type what it prints. A mailed code is not enough to put a list back.",
      );
      const asked = ["put-list-back", "ask-email-code"];
      await userEvent.type(field, "1234 5678{Enter}");
      expect(within(proof).getByRole("alert")).toHaveTextContent(
        /^A mailed code is not enough to put a list back\.$/,
      );
      // Nothing is said of other computers, since none may be signed in.
      expect(proof).not.toHaveTextContent("is signed in");
      expect(commands.map(({ kind }) => kind)).toEqual(asked);
      await userEvent.clear(field);
      await userEvent.type(field, "ABCD-EFGH-JKMN-PQRS{Enter}");
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(commands.map(({ kind }) => kind)).toEqual([...asked, "enter-code"]);
    },
  );

  it("offers only the other list once this computer's own cannot be put back", async () => {
    const { commands } = needsProof({
      kind: "replaced",
      at: minutesAgo(65) as never,
      kept: true,
      ownEnded: true,
    });
    const row = await screen.findByRole("group", {
      name: "Your list of computers was started over setting",
    });
    expect(
      within(row).getByText(
        "This computer was signed out of your own list, so it cannot be put back. Use the other list, or sign out here.",
      ),
    ).toBeVisible();
    const [use, ...more] = within(row).getAllByRole("button");
    expect(more).toEqual([]);
    expect(use).toHaveTextContent("Use the other list");
    await userEvent.click(use!);
    expect(commands).toEqual([{ kind: "answer-replaced", mine: true }]);
  });

  it("says what to do when no computer has answered for a while", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    needsProof({ kind: "waiting" });
    expect(await screen.findByText("Asking your computers…")).toBeVisible();
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(
      screen.getByText(
        "No computer has answered yet. Open Octant on one you already use. After several tries, a new code can take ten minutes.",
      ),
    ).toBeVisible();
  });

  /** Goes on to where the browser has the passkey that shows who this is. */
  async function proveInBrowser(started: ReturnType<typeof needsProof>) {
    await userEvent.click(await screen.findByRole("button", { name: "Put my list back" }));
    const proof = await screen.findByRole("dialog", { name: "Put your list back?" });
    await userEvent.click(await within(proof).findByRole("button", { name: "Use a passkey" }));
    await within(proof).findByText(/^Finish in your browser\./);
    const shown: string[] = [];
    // What was added and gone again within one moment is in the records alone.
    const watch = new MutationObserver((records) => {
      for (const { addedNodes } of records) {
        addedNodes.forEach((node) => shown.push(node.textContent ?? ""));
      }
    });
    watch.observe(document.body, { childList: true, subtree: true });
    return {
      proof,
      /** Whatever the page has shown since, for a moment too. */
      shown,
      browserIsDone: async (next: Partial<ConnectHostStatus>) => {
        started.change(connectStatus({ signedIn: signedInAs(), ...next }));
        await act(async () => void (await connectHostOf(started.hub).refresh()));
      },
    };
  }
  const PUT_BY_OTHERS = { kind: "replaced", at: minutesAgo(65) as never, kept: true } as const;

  it("shows no failure where the browser signed the person in, however soon it looks", async () => {
    const started = needsProof(PUT_BY_OTHERS, { passkeys: true });
    const { browserIsDone, shown } = await proveInBrowser(started);
    // Signed in, and the host has not put the list back yet.
    await browserIsDone({
      signedIn: signedInAs({ entryId: WORKSHOP as never }),
      standing: PUT_BY_OTHERS,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(shown.join("\n")).not.toContain("That did not work");
  });

  it("says that the list was not changed, and why, once the person signed in for it", async () => {
    const started = needsProof(PUT_BY_OTHERS, { passkeys: true });
    const { browserIsDone } = await proveInBrowser(started);
    await browserIsDone({
      signedIn: signedInAs({ entryId: WORKSHOP as never }),
      standing: { kind: "unknown" },
      notDone: "list-ended",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      screen.getByText(
        "You are signed in, but your list was not changed. This computer was signed out of that list, so it cannot be put back.",
      ),
    ).toBeVisible();
  });

  it("says that another account changed nothing, in the dialog that still stands", async () => {
    const started = needsProof(PUT_BY_OTHERS, { passkeys: true });
    const { browserIsDone, proof } = await proveInBrowser(started);
    await browserIsDone({ standing: PUT_BY_OTHERS, notDone: "another-account" });
    const words =
      "That is another account than the one this computer uses, so nothing was changed. To change account, sign out here first.";
    expect(within(proof).getByRole("alert")).toHaveTextContent(words);
    expect(within(proof).getByRole("button", { name: "Use a passkey" })).toBeVisible();
    await userEvent.click(within(proof).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    // The person did not sign in here, so the row says nothing of that either.
    expect(screen.getByText(words)).toBeVisible();
  });

  it("leaves the dialog for the row when a typed code signed in and the list stayed", async () => {
    const status = connectStatus({ signedIn: signedInAs(), standing: PUT_BY_OTHERS });
    const { hub } = connectHub({
      status,
      answer: (command) =>
        command.kind === "put-list-back"
          ? { status: "refused", kind: "needs-proof", connect: status }
          : command.kind === "ask-email-code"
            ? {
                status: "ok",
                connect: {
                  ...status,
                  signIn: waiting({ kind: "email", email: command.email, delivery: "not-set-up" }),
                },
              }
            : {
                status: "refused",
                kind: "unavailable",
                connect: {
                  ...status,
                  signedIn: signedInAs({ entryId: WORKSHOP as never }),
                  notDone: "unavailable",
                },
              },
    });
    show({ hub });
    await userEvent.click(await screen.findByRole("button", { name: "Put my list back" }));
    const proof = await screen.findByRole("dialog", { name: "Put your list back?" });
    await userEvent.click(within(proof).getByRole("button", { name: "Code from the server" }));
    await userEvent.type(
      await within(proof).findByLabelText("Code from the server"),
      "ABCD-EFGH-JKMN-PQRS{Enter}",
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      screen.getByText(
        "You are signed in, but your list was not changed. Octant Connect cannot do that right now. Try again later.",
      ),
    ).toBeVisible();
  });

  it("asks about an earlier list that was put back, and says no time", async () => {
    needsProof({ kind: "replaced", kept: false });
    const row = await screen.findByRole("group", {
      name: "An earlier list of your computers was put back setting",
    });
    expect(within(row).getByText("Another computer did it. Was it you?")).toBeVisible();
    await userEvent.click(within(row).getByRole("button", { name: "No" }));
    expect(await within(row).findByRole("button", { name: "Put my list back" })).toBeVisible();
  });

  it("takes the other list when the person says it is theirs after all", async () => {
    const { commands } = needsProof({ kind: "replaced", at: minutesAgo(65) as never, kept: true });
    await userEvent.click(await screen.findByRole("button", { name: "Use the other list" }));
    expect(commands).toEqual([{ kind: "answer-replaced", mine: true }]);
  });

  it("shows codes again only when told, once it stopped", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs(), standing: { kind: "stopped" } }),
      answer: (_command, status) => ({
        status: "ok",
        connect: { ...status, standing: { kind: "waiting" } },
      }),
    });
    show({ hub });
    expect(await screen.findByText("The code kept changing")).toBeVisible();
    expect(
      screen.getByText("Octant stopped showing codes, because they kept changing."),
    ).toBeVisible();
    expect(
      screen.getByText(/ask whoever runs your Octant Connect to look at that server\.$/),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Asking your computers…")).toBeVisible();
    expect(commands).toEqual([{ kind: "ask-again" }]);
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
    expect(screen.getByText(/Turn it on under Remote access/)).toBeVisible();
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

  it("shows nothing of the account that another one took the place of", async () => {
    let read = account;
    const { hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => read,
    });
    const send = vi.spyOn(hub, "hubAdministrationRequest");
    show({ hub });
    await userEvent.click(await screen.findByRole("button", { name: "Sign out Ada's phone" }));
    expect(screen.getByRole("dialog")).toBeVisible();
    read = { ...account, entries: account.entries.filter(({ current }) => current) };
    send.mockResolvedValueOnce({
      status: 200,
      body: connectStatus({ signedIn: signedInAs({ email: "other@example.com" as never }) }),
    });
    await act(async () => {
      await connectHostOf(hub).refresh();
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(screen.queryByText("Ada's phone")).toBeNull());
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
    expect(screen.queryByText("Settle threads automatically")).toBeNull();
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
    expect(await screen.findByText("Settle threads automatically")).toBeVisible();
    expect(screen.getByText("Stalled-turn limit")).toBeVisible();
    expect(screen.getByText("Compact threads on Octant Harness")).toBeVisible();
    expect(screen.queryByText("Archive settled threads")).toBeNull();
    expect(screen.queryByText("Marked Done")).toBeNull();
    expect(screen.queryByText("Compact quiet threads")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Use this computer" }));
    expect(commands).toEqual([
      { kind: "choose-thread-settings", keep: "this-computer", mine, revision: 9 },
    ]);
  });

  it("calls each differing rule what its row in Settings is called", async () => {
    const here = defaultShellSettings();
    const there = {
      ...here,
      putAwayThreadsWhenDone: !here.putAwayThreadsWhenDone,
      threadSettleRules: {
        whenPullRequestMerges: false,
        whenPullRequestClosesUnmerged: false,
        keepWithOpenPullRequest: true,
      },
      completedThreadArchiveAfterDays: null,
      stalledTurnLimitMinutes: null,
      fullAccessStalledTurnLimitMinutes: 5,
      providerToolCallPauseLimitMinutes: null,
      backgroundSessionIdleLimitMinutes: null,
      autoCompactOctantWindowPercent: null,
      autoCompactRuntimeWindowPercent: 70,
      autoCompactIdleMinutes: 30,
      autoCompactLimitPercent: 90,
      claudeQuietCompaction: "before-cache-expiry" as const,
      claudeScheduleCompaction: true,
      backgroundCompaction: true,
    };
    const groups = ["settle", "archive", "limits", "compaction"] as const;
    const { hub } = connectHub({
      status: connectStatus({
        signedIn: signedInAs(),
        threadSettings: {
          kind: "choose",
          groups,
          mine: groups.map((group) => connectThreadSettingsPart(here, group)),
          theirs: groups.map((group) => connectThreadSettingsPart(there, group)),
          revision: 9,
        },
      }),
      account: () => account,
    });
    show({ hub });
    expect(await screen.findByText("Settle threads automatically")).toBeVisible();

    const named = [...document.querySelectorAll(".settings-fact-list dt")].map(
      (term) => term.textContent,
    );
    expect(named).toHaveLength(17);
    // The settle rules share one entry in search, so their names come from the page.
    const { container: page } = render(
      <SettledThreadSettings
        focusedSetting={undefined}
        onSettingsChange={() => undefined}
        settings={here}
      />,
    );
    const rows = [
      ...octantSettingsRegistry.sections.flatMap((section) =>
        section.settings.map((setting) => setting.label),
      ),
      ...[...page.querySelectorAll("[aria-label]")].map((row) => row.getAttribute("aria-label")),
    ];
    expect(named.filter((label) => !rows.includes(label ?? ""))).toEqual([]);
    const quiet = screen.getByText("Compact quiet threads").parentElement;
    expect(quiet).toHaveTextContent("This computer · Never / Octant Connect · 30 min");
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
    expect(within(studio).getByText("Paired · Linux")).toBeVisible();
    // Its state stands as a word at the row's end, as every other computer's does.
    expect(within(studio).getByText("Online")).toBeVisible();
    expect(screen.queryByText("Anything it says")).toBeNull();
    expect(await stack.registry.get(STUDIO_HOST)).toMatchObject({ displayName: "Studio" });
    // The switch says in visible words what it does, and a press on them works too.
    const shown = screen.getByRole("switch", { name: "Show in this app: Studio" });
    expect(shown).toBeChecked();
    await userEvent.click(within(studio).getByText("Show in this app"));
    expect(await screen.findByText("Listed on Octant Connect · Linux")).toBeVisible();
    expect(shown).not.toBeChecked();
    expect(await stack.registry.get(STUDIO_HOST)).toBeUndefined();
  });

  it("says what a computer waits for while its switch is on and it is not added yet", async () => {
    const entries = account.entries.map((entry) =>
      entry.computer === undefined
        ? entry
        : { ...entry, computer: { ...entry.computer, online: false } },
    );
    const { hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => ({ ...account, entries }),
    });
    const addComputerThroughConnect = vi.fn(
      connectAdds({ name: "Studio", identityFingerprint: "ab".repeat(32) }),
    );
    show({ hub, addComputerThroughConnect }, connectStack());
    expect(await screen.findByText(/ · Added when it is next online$/)).toBeVisible();
    expect(screen.getByRole("switch", { name: /^Show in this app: / })).toBeChecked();
    expect(addComputerThroughConnect).not.toHaveBeenCalled();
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
        "Listed on Octant Connect · iPhone or iPad · Last used 3 minutes ago · Removed on this computer",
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

  it("asks once more where it cannot tell what a computer sent last", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => ({
        ...account,
        leftBehind: [{ member: "cd".repeat(32), computer: true, acceptedAt: minutesAgo(5) }],
      }),
      answer: (command, status) =>
        "anyway" in command
          ? { status: "ok", connect: status }
          : {
              status: "refused",
              kind: command.kind === "take-off" ? "library-last" : "library-no-end",
              connect: status,
            },
    });
    show({ hub });
    await userEvent.click(await screen.findByRole("button", { name: "Sign out Anything it says" }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sign out" }),
    );
    const anyway = await screen.findByRole("dialog", { name: "Sign out Anything it says anyway?" });
    expect(anyway).toHaveTextContent(
      "This computer cannot check what that one sent last. Another of your computers that syncs artifacts can. If you go on here, the last artifacts Anything it says sent may be left out on your other computers.",
    );
    await userEvent.click(within(anyway).getByRole("button", { name: "Sign out anyway" }));
    await waitFor(() =>
      expect(commands).toEqual([
        { kind: "sign-out-entry", entryId: STUDIO },
        { kind: "sign-out-entry", entryId: STUDIO, anyway: true },
      ]),
    );

    await userEvent.click(screen.getByRole("button", { name: "Take off Earlier computer" }));
    await userEvent.click(
      within(await screen.findByRole("dialog", { name: "Take Earlier computer off?" })).getByRole(
        "button",
        { name: "Take off" },
      ),
    );
    const last = await screen.findByRole("dialog", { name: "Take Earlier computer off anyway?" });
    expect(last).toHaveTextContent(
      "Only that one can open the artifacts on Octant Connect. After this, nobody can without a recovery code.",
    );
    expect(last).not.toHaveTextContent("may be left out");
    await userEvent.click(within(last).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(commands.slice(2)).toEqual([{ kind: "take-off", member: "cd".repeat(32) }]);
  });

  it("keeps library and sharing take-off confirmations independent and offers forced local sign-out recovery", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => ({
        ...account,
        leftBehind: [{ member: "cd".repeat(32), computer: true, acceptedAt: minutesAgo(5) }],
      }),
      answer: (command, status) => {
        if (command.kind === "take-off") {
          if (command.anyway !== true) {
            return { status: "refused", kind: "library-last", connect: status };
          }
          if (command.sharesAnyway !== true) {
            return { status: "refused", kind: "shares-unchecked", connect: status };
          }
          return { status: "ok", connect: status };
        }
        if (command.kind === "sign-out") {
          if (command.sharesAnyway !== true) {
            return { status: "refused", kind: "shares-incomplete", connect: status };
          }
          return { status: "ok", connect: connectStatus({}) };
        }
        return { status: "ok", connect: status };
      },
    });
    show({ hub });

    // Confirming the library warning sends `anyway: true` ONLY, then surfaces the separate sharing warning.
    await userEvent.click(await screen.findByRole("button", { name: "Take off Earlier computer" }));
    await userEvent.click(
      within(await screen.findByRole("dialog", { name: "Take Earlier computer off?" })).getByRole(
        "button",
        { name: "Take off" },
      ),
    );
    const libWarn = await screen.findByRole("dialog", {
      name: "Take Earlier computer off anyway?",
    });
    await userEvent.click(within(libWarn).getByRole("button", { name: "Take off anyway" }));

    // Now the separate `shares-unchecked` prompt appears with Try again + Take off anyway.
    const shareWarn = await screen.findByRole("dialog", {
      name: "Take Earlier computer off anyway?",
    });
    expect(within(shareWarn).getByRole("button", { name: "Try again" })).toBeVisible();
    await userEvent.click(within(shareWarn).getByRole("button", { name: "Take off anyway" }));
    await waitFor(() =>
      expect(commands.slice(0, 3)).toEqual([
        { kind: "take-off", member: "cd".repeat(32) },
        { kind: "take-off", member: "cd".repeat(32), anyway: true },
        { kind: "take-off", member: "cd".repeat(32), anyway: true, sharesAnyway: true },
      ]),
    );

    // Local sign-out dialog discloses last-computer shares even before shares are cached,
    // and failure offers Try again and Sign out here anyway.
    await userEvent.click(screen.getByRole("button", { name: "Sign out…" }));
    const signOutConfirm = await screen.findByRole("dialog", { name: "Sign this computer out?" });
    expect(signOutConfirm).toHaveTextContent(
      /Any shared artifact where this is your only computer will be closed or left/,
    );
    await userEvent.click(within(signOutConfirm).getByRole("button", { name: "Sign out" }));
    const recovery = await screen.findByRole("dialog", {
      name: "Sign out without finishing shares?",
    });
    expect(within(recovery).getByRole("button", { name: "Try again" })).toBeVisible();
    await userEvent.click(within(recovery).getByRole("button", { name: "Sign out here anyway" }));
    await waitFor(() =>
      expect(commands.slice(3)).toEqual([
        { kind: "sign-out" },
        { kind: "sign-out", sharesAnyway: true },
      ]),
    );
  });

  it("says when a device it signed out may still be accepted by the others", async () => {
    const { hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => account,
      answer: (_command, status) => ({
        status: "refused",
        kind: "still-accepted",
        connect: status,
      }),
    });
    show({ hub });
    await userEvent.click(await screen.findByRole("button", { name: "Sign out Ada's phone" }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sign out" }),
    );
    expect(
      await screen.findByText(
        "Ada's phone is signed out of Octant Connect, but your other computers may still accept it. Take it off on one of them.",
      ),
    ).toBeVisible();
  });

  it("tells where each one was accepted, and whom a computer let in before it is signed out", async () => {
    const [, phone, studio] = account.entries;
    const workshop = { ...studio, entryId: WORKSHOP, name: "Workshop" };
    const passkey = {
      passkeyId: PASSKEY,
      addedOn: "Workshop",
      addedBy: "ef".repeat(32),
      addedAt: minutesAgo(5),
    };
    let entries: ReadonlyArray<object> = [account.entries[0]!, phone!, workshop];
    const link = { linkId: PASSKEY, name: "Google", linkedAt: minutesAgo(5) };
    let accepted: ReadonlyArray<object> = [
      { entryId: THIS_ENTRY, at: minutesAgo(5), by: THIS_ENTRY },
      { entryId: WORKSHOP, at: minutesAgo(4) },
      { entryId: PHONE, at: minutesAgo(3), by: WORKSHOP },
    ];
    const { hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => ({
        ...account,
        accepted,
        entries,
        passkeys: [passkey],
        providerLinks: [link],
      }),
    });
    show({ hub });
    const row = async (name: string) =>
      await screen.findByRole("group", { name: `${name} setting` });
    expect(within(await row("Laptop")).getByText(/^First computer, .*22.*\.$/)).toBeInTheDocument();
    // Nobody is named where the one that accepted it is on the list no longer.
    expect(within(await row("Workshop")).getByText(/^Accepted [^o].*22.*\.$/)).toBeInTheDocument();
    expect(
      within(await row("Ada's phone")).getByText(/^Accepted on Workshop, .*22.*\.$/),
    ).toBeInTheDocument();
    const question = async () => {
      await userEvent.click(await screen.findByRole("button", { name: "Sign out Workshop" }));
      return await screen.findByRole("dialog", { name: "Sign out Workshop?" });
    };
    const dialog = await question();
    expect(dialog).toHaveTextContent(
      "It accepted Ada's phone, which stays accepted. Sign it out too if it is not yours. The passkey it added goes too. Google stays linked. Unlink it under Account if it is not yours.",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    // Many are counted rather than listed, the newest named.
    const others = ["B", "C", "D"].map((letter, place) => ({
      entry: {
        ...phone,
        entryId: `9999999${String(place)}-9999-4999-8999-999999999999`,
        name: letter,
      },
      at: minutesAgo(2 - place),
    }));
    entries = [...entries, ...others.map(({ entry }) => entry)];
    accepted = [
      ...accepted,
      ...others.map(({ at, entry }) => ({ entryId: entry.entryId, at, by: WORKSHOP })),
    ];
    cleanup();
    show({ hub });
    await screen.findByRole("group", { name: "D setting" });
    expect(await question()).toHaveTextContent(
      "It accepted D, C, and 2 others, which stay accepted. Sign them out too if they are not yours.",
    );
  });

  it("says that a passkey came from a computer off the list, and not what that one was called", async () => {
    const passkey = {
      passkeyId: PASSKEY,
      addedOn: "Anything it says",
      addedBy: "ef".repeat(32),
      addedAt: minutesAgo(5),
      lastUsedAt: minutesAgo(3 * 24 * 60),
      notOnList: true,
    };
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => ({ ...account, passkeys: [passkey] }),
    });
    show({ hub });
    const row = await screen.findByRole("group", { name: "Passkey setting" });
    expect(
      within(row).getByText(
        /^Added on a computer that is not on your list, .*22.*\. Remove it if you do not know it\. Last used 3 days ago\.$/,
      ),
    ).toBeVisible();
    expect(within(row).queryByText(/Anything it says/)).toBeNull();
    // The one on the list with that same name did not add it, so it does not go with that one.
    await userEvent.click(screen.getByRole("button", { name: "Sign out Anything it says" }));
    const question = await screen.findByRole("dialog");
    expect(question).not.toHaveTextContent("passkey");
    await userEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    await userEvent.click(
      within(row).getByRole("button", {
        name: "Remove the passkey added on a computer that is not on your list",
      }),
    );
    await userEvent.click(
      within(await screen.findByRole("dialog", { name: "Remove this passkey?" })).getByRole(
        "button",
        { name: "Remove" },
      ),
    );
    await waitFor(() => expect(commands).toEqual([{ kind: "remove-passkey", passkeyId: PASSKEY }]));
  });

  it("offers a passkey only where there can be one, and lists and removes the ones there are", async () => {
    const passkey = {
      passkeyId: PASSKEY,
      addedOn: "Studio",
      addedBy: "ef".repeat(32),
      addedAt: minutesAgo(5),
      lastUsedAt: minutesAgo(3 * 24 * 60),
    };
    let passkeys: ReadonlyArray<typeof passkey> | undefined;
    const signedIn = signedInAs();
    const { change, commands, hub } = connectHub({
      status: connectStatus({ signedIn }),
      account: () => ({ ...account, ...(passkeys === undefined ? {} : { passkeys }) }),
      answer: (command) => {
        if (command.kind === "remove-passkey") passkeys = [];
        return {
          status: "ok",
          connect: connectStatus({
            signedIn,
            ...(command.kind === "add-passkey"
              ? { signIn: inBrowser("passkey", { linking: true }) }
              : {}),
          }),
        };
      },
    });
    const openBrowserExternal = vi.fn(async () => {});
    const openPage = () => show({ hub, externalUrlHost: { openBrowserExternal } });
    openPage();
    await screen.findByRole("group", { name: "Laptop setting" });
    expect(screen.queryByText("Passkey")).toBeNull();
    passkeys = [];
    cleanup();
    openPage();
    await userEvent.click(await screen.findByRole("button", { name: "Add a passkey" }));
    expect(await screen.findByText("Finish in your browser")).toBeVisible();
    expect(openBrowserExternal).toHaveBeenCalledOnce();
    passkeys = [passkey];
    change(connectStatus({ signedIn }));
    await act(async () => void (await connectHostOf(hub).refresh()));
    expect(
      await screen.findByText(/^Added on Studio, .*22.*\. Last used 3 days ago\.$/),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Add another" })).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "Remove the passkey added on Studio" }),
    );
    const question = await screen.findByRole("dialog", { name: "Remove this passkey?" });
    expect(commands).toEqual([{ kind: "add-passkey" }]);
    await userEvent.click(within(question).getByRole("button", { name: "Remove" }));
    expect(await screen.findByRole("button", { name: "Add a passkey" })).toBeVisible();
    expect(commands.at(-1)).toEqual({ kind: "remove-passkey", passkeyId: PASSKEY });
  });

  it("replaces a computer that has another key than the one paired with only when told", async () => {
    const { hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => account,
    });
    const stack = connectStack();
    const origin = "https://100.64.0.5:8443";
    const before = "cd".repeat(32);
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ]);
    const keyId = await stack.deviceKeyStore.set(pair as CryptoKeyPair, {
      origin,
      hostId: decodeStableHostId(STUDIO_HOST),
      deviceId: "device-1",
    });
    const listenerTrust = {
      current: { kind: "pinned" as const, pin: `sha256-${"A".repeat(43)}` as never },
    };
    await stack.deviceKeyStore.updateMetadata(keyId, {
      deviceId: "device-1",
      credentialGeneration: 1,
      hostKeyFingerprint: before,
      listenerTrust,
    });
    await stack.registry.upsertRemote({
      hostId: decodeHostId(STUDIO_HOST),
      kind: "remote",
      displayName: "Studio",
      origin,
      enabled: true,
      credential: {
        keyId,
        credentialGeneration: 1,
        hostKeyFingerprint: before,
        deviceId: "device-1",
        listenerTrust,
      },
    });
    const addComputerThroughConnect = vi.fn(
      connectAdds({ name: "Studio", identityFingerprint: "ab".repeat(32) }),
    );
    show({ hub, addComputerThroughConnect }, stack);
    expect(await screen.findByText(/Not the computer you paired with$/)).toBeVisible();
    expect(addComputerThroughConnect).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: /^Replace / }));
    const question = await screen.findByRole("dialog");
    expect(question).toHaveTextContent(
      "This computer is not the one you paired with. Replace it only if you reinstalled Octant there.",
    );
    await userEvent.click(within(question).getByRole("button", { name: "Replace" }));
    expect(await screen.findByText(/^Paired · Linux/)).toBeVisible();
    expect(await stack.registry.get(STUDIO_HOST)).toMatchObject({
      credential: { hostKeyFingerprint: "ab".repeat(32) },
    });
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
    expect(
      screen.getAllByText(/^Signed out of Octant Connect, but your computers still accept it/),
    ).toHaveLength(2);
    await userEvent.click(screen.getByRole("button", { name: "Take off Old phone" }));
    const dialog = screen.getByRole("dialog", { name: "Take Old phone off?" });
    expect(commands).toEqual([]);
    await userEvent.click(within(dialog).getByRole("button", { name: "Take off" }));
    await waitFor(() => expect(commands).toEqual([{ kind: "take-off", member: MEMBER }]));
  });

  it("signs everything out from a row of the account, and asks first", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => account,
    });
    show({ hub });
    const group = await screen.findByRole("group", { name: "Account" });
    expect(accountRows().slice(-3)).toEqual([
      "Lost a computer or a phone? setting",
      "Your data setting",
      "Delete account setting",
    ]);
    const everywhere = within(group).getByRole("group", {
      name: "Lost a computer or a phone? setting",
    });
    const button = within(everywhere).getByRole("button", { name: "Sign out everywhere…" });
    expect(button).toHaveAttribute("data-variant", "destructive");
    await userEvent.click(button);
    const question = await screen.findByRole("dialog", { name: "Sign everything out?" });
    expect(question).toHaveTextContent(
      /Any artifacts you shared with other people will be closed, and you will leave artifacts others shared with you\./,
    );
    expect(commands).toEqual([]);
    await userEvent.click(within(question).getByRole("button", { name: "Sign out everywhere" }));
    await waitFor(() => expect(commands).toEqual([{ kind: "sign-out-everywhere" }]));
  });

  it.each([
    ["unreachable", /may still be on your list/],
    [
      "still-accepted",
      "Signed out here. Your other computers may still accept this one. Take it off on one of them.",
    ],
  ])("says what is left once it signed itself out: %s", async (kind, words) => {
    const { hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => account,
      answer: () => ({ status: "refused", kind, connect: connectStatus() }),
    });
    show({ hub });
    await userEvent.click(await screen.findByRole("button", { name: "Sign out…" }));
    await userEvent.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Sign out" }),
    );
    expect(await screen.findByText(words)).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Address" })).toBeVisible();
  });

  const ONLY =
    "This is the only computer on your list. If you sign in again, it starts a new list, and you accept your other devices again.";
  const AGAIN =
    "What you paired with a code stays paired. If you sign in again, you accept it again.";
  const alone = {
    ...account,
    accepted: account.accepted.filter(({ entryId }) => entryId !== STUDIO),
  };
  it.each([
    ["its phone alone beside it", alone, ONLY],
    ["another computer on the list", account, AGAIN],
    [
      "another computer that signed out and is still accepted",
      {
        ...alone,
        leftBehind: [{ member: "ef".repeat(32), computer: true, acceptedAt: minutesAgo(5) }],
      },
      AGAIN,
    ],
    ["an account that cannot be read", { status: "refused", kind: "unreachable" }, AGAIN],
  ])("says before signing out how it comes back, with %s", async (_with, read, words) => {
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => read,
    });
    show({ hub });
    await screen.findByText(
      /^(Listed on Octant Connect · iPhone or iPad · |Octant Connect did not answer)/,
    );
    await userEvent.click(screen.getByRole("button", { name: "Sign out…" }));
    const question = await screen.findByRole("dialog", { name: "Sign this computer out?" });
    expect(question).toHaveTextContent(words);
    expect(question.textContent?.match(/If you sign in again/g)).toHaveLength(1);
    expect(commands).toEqual([]);
  });

  it("offers its share service without turning public links on or replacing one unasked", async () => {
    const { hub } = connectHub({
      status: connectStatus({
        signedIn: signedInAs({
          shareAddress: "https://share.octant.example.com" as never,
          links: { most: 5, mostDays: 30 } as never,
        }),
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
    expect(
      screen.getByText(
        "Links you publish go to share.octant.example.com. Your account may have 5 at once, each for 30 days at most.",
      ),
    ).toBeVisible();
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

  it.each(["passkey", "code"])(
    "says that a %s for another account changed nothing, and signs out for it",
    async (way) => {
      const status = connectStatus({ signedIn: signedInAs({ contact: "ended" }) });
      const refused = { ...status, notDone: "another-account" } as const;
      const { change, commands, hub } = connectHub({
        status,
        passkeys: true,
        answer: (command) => {
          switch (command.kind) {
            case "ask-passkey":
              return { status: "ok", connect: { ...status, signIn: inBrowser("passkey") } };
            case "ask-email-code":
              return {
                status: "ok",
                connect: {
                  ...status,
                  signIn: waiting({ kind: "email", email: command.email, delivery: "mail" }),
                },
              };
            case "enter-code":
              return { status: "refused", kind: "another-account", connect: refused };
            default:
              return { status: "refused", kind: "still-accepted", connect: connectStatus() };
          }
        },
      });
      show({ hub, externalUrlHost: { openBrowserExternal: async () => {} } });
      await userEvent.click(await screen.findByRole("button", { name: "Continue" }));
      if (way === "passkey") {
        await userEvent.click(await screen.findByRole("button", { name: "Use a passkey" }));
        await screen.findByText("Finish in your browser");
        change(refused);
        await act(async () => void (await connectHostOf(hub).refresh()));
        expect(screen.queryByText("That did not work. Start again.")).toBeNull();
      } else {
        await userEvent.type(
          await screen.findByLabelText("Email address"),
          "eve@example.com{Enter}",
        );
        await userEvent.type(
          await screen.findByLabelText("Type the code from the mail"),
          "1234 5678{Enter}",
        );
      }
      // Said once, and where the way to sign in was chosen.
      expect(
        await screen.findByText(
          "That is another account than the one this computer uses, so nothing was changed. To change account, sign out here first.",
        ),
      ).toBeVisible();
      expect(screen.getByLabelText("Email address")).not.toHaveAttribute("aria-invalid");
      const uses = screen.getByRole("group", { name: "ada@example.com setting" });
      await userEvent.click(within(uses).getByRole("button", { name: "Sign out…" }));
      const question = await screen.findByRole("dialog", { name: "Sign this computer out?" });
      expect(commands).toHaveLength(way === "passkey" ? 1 : 2);
      await userEvent.click(within(question).getByRole("button", { name: "Sign out" }));
      expect(
        await screen.findByText(
          "Signed out here. Your other computers may still accept this one. Take it off on one of them.",
        ),
      ).toBeVisible();
      expect(commands.at(-1)).toEqual({ kind: "sign-out" });
      expect(screen.getByRole("textbox", { name: "Address" })).toHaveValue("");
      expect(screen.queryByText("ada@example.com")).toBeNull();
    },
  );

  it("reads no list on a computer signed in from its command line", async () => {
    const { hub, operations } = connectHub({
      status: connectStatus({ signedIn: signedInAs({ role: "computer" }) }),
    });
    show({ hub });
    expect(await screen.findByText(/signed in from the command line/)).toBeVisible();
    expect(operations).not.toContain("connect-account");
  });

  it("preserves confirmShares: false on Try again when initial sign-out omitted the share disclosure", async () => {
    let calls = 0;
    const signed = connectStatus({ signedIn: signedInAs() });
    const { commands, hub } = connectHub({
      status: signed,
      account: () => account,
      shares: {
        address: CONNECT_ADDRESS,
        takes: false,
        lookedAt: minutesAgo(1) as never,
        own: [],
        others: [],
        asks: [],
        asked: [],
      } as never,
      answer: (command) => {
        if (command.kind !== "sign-out") return { status: "ok", connect: signed };
        calls += 1;
        if (calls === 1) return { status: "refused", kind: "shares-unchecked", connect: signed };
        if (calls === 2) return { status: "refused", kind: "shares-last", connect: signed };
        return { status: "ok", connect: connectStatus() };
      },
    });
    show({ hub });
    await userEvent.click(await screen.findByRole("button", { name: "Sign out…" }));
    const first = await screen.findByRole("dialog", { name: "Sign this computer out?" });
    expect(first).not.toHaveTextContent(/shared artifact/i);
    await userEvent.click(within(first).getByRole("button", { name: "Sign out" }));

    const recovery = await screen.findByRole("dialog", {
      name: "Sign out without finishing shares?",
    });
    expect(commands).toEqual([{ kind: "sign-out", confirmShares: false }]);

    // Clicking Try again MUST keep confirmShares: false instead of silently closing shares.
    await userEvent.click(within(recovery).getByRole("button", { name: "Try again" }));
    const confirmLast = await screen.findByRole("dialog", {
      name: "Close shared artifacts and sign out?",
    });
    expect(screen.queryByRole("dialog", { name: "Sign out without finishing shares?" })).toBeNull();
    expect(commands).toEqual([
      { kind: "sign-out", confirmShares: false },
      { kind: "sign-out", confirmShares: false },
    ]);

    await userEvent.click(
      within(confirmLast).getByRole("button", { name: "Close shares and sign out" }),
    );
    await waitFor(() =>
      expect(commands).toEqual([
        { kind: "sign-out", confirmShares: false },
        { kind: "sign-out", confirmShares: false },
        { kind: "sign-out" },
      ]),
    );
  });

  it("leaves signing in to the computer itself in a paired browser", () => {
    render(<OctantConnectElsewhere />);
    expect(screen.getByText(/Each computer signs itself in/)).toBeVisible();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});
