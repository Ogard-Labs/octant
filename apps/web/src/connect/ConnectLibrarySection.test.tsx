import type { ConnectLibraryHostStatus } from "@octant/contracts/connect-library-host";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsDisplayMaskContext } from "../privacy/displayMask";
import {
  CONNECT_ADDRESS,
  THIS_ENTRY,
  connectHub,
  connectStatus,
  libraryStatus,
  signedInAs,
} from "./connectHub.test-support";
import { ConnectLibrarySection, type ConnectLibrarySectionProps } from "./ConnectLibrarySection";
import { connectDay, connectMoment } from "./connectWindowWords";
import { useConnectLibrary } from "./useConnectLibrary";

const NOW = Date.parse("2026-12-27T12:00:00.000Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString() as never;
const MEGABYTE = 1024 ** 2;
const OWN = { member: "aa".repeat(32), entryId: THIS_ENTRY, own: true, standing: "in-step" };
const STUDIO = "bb".repeat(32);
const CODE = "ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345";

const here = (...others: ReadonlyArray<object>) =>
  [{ ...OWN, sentAt: ago(3) }, ...others] as unknown as ConnectLibraryHostStatus["computers"];

function Section(props: Omit<ConnectLibrarySectionProps, "library">) {
  const library = useConnectLibrary(props.hub);
  return library === undefined ? null : <ConnectLibrarySection {...props} library={library} />;
}

function show(
  options: Partial<Parameters<typeof connectHub>[0]>,
  props: Partial<ConnectLibrarySectionProps> = {},
  hidesNames = false,
) {
  const fake = connectHub({ status: connectStatus({ signedIn: signedInAs() }), ...options });
  render(
    <SettingsDisplayMaskContext value={{ enabled: hidesNames }}>
      <Section {...props} hub={fake.hub} now={() => NOW} />
    </SettingsDisplayMaskContext>,
  );
  return fake;
}
const row = (name: string) => screen.findByRole("group", { name: `${name} setting` });
const press = async (within_: HTMLElement, name: string) =>
  await userEvent.click(within(within_).getByRole("button", { name }));

describe("Sync through Octant Connect", () => {
  it("sends a person who is not signed in to where that is done", async () => {
    const onOpenConnect = vi.fn();
    const { address: _address, offered: _offered, ...library } = libraryStatus();
    show({ library }, { onOpenConnect });
    expect(await screen.findByText("Sign in to Octant Connect first.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Open Octant Connect" }));
    expect(onOpenConnect).toHaveBeenCalledOnce();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("offers nothing where Octant Connect keeps no artifacts", async () => {
    const { offered: _offered, ...unasked } = libraryStatus();
    const { libraryCommands } = show({
      library: unasked,
      libraryAnswer: () => ({ library: libraryStatus({ offered: false }) }),
    });
    expect(await screen.findByText(/^This Octant Connect does not keep artifacts\./)).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(libraryCommands).toEqual([{ kind: "look" }]);
  });

  it("says why it cannot tell what is there, and asks again", async () => {
    const { offered: _offered, ...unasked } = libraryStatus();
    let isBack = false;
    show({
      library: unasked,
      libraryAnswer: () =>
        isBack ? { library: libraryStatus() } : { status: "refused", kind: "unreachable" },
    });
    const again = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByText(/did not answer/)).toBeVisible();
    expect(screen.queryByRole("switch")).toBeNull();
    isBack = true;
    await userEvent.click(again);
    expect(await screen.findByRole("switch")).not.toBeChecked();
  });

  it("asks again once it is turned off before anything was read", async () => {
    const {
      offered: _offered,
      space: _space,
      ...unread
    } = libraryStatus({
      standing: "trouble",
      problem: "unreachable",
      code: { kind: "unread" },
    });
    let isBack = false;
    const { libraryCommands } = show({
      library: unread,
      libraryAnswer: (command, library) => {
        if (command.kind === "turn-off") return { library: { ...library, standing: "off" } };
        if (library.standing !== "off") return undefined;
        return isBack ? { library: libraryStatus() } : { status: "refused", kind: "unreachable" };
      },
    });
    await userEvent.click(await screen.findByRole("switch"));
    const again = await screen.findByRole("button", { name: "Try again" });
    expect(screen.getByText(/did not answer/)).toBeVisible();
    expect(libraryCommands.map(({ kind }) => kind)).toEqual(["look", "turn-off", "look"]);
    isBack = true;
    await userEvent.click(again);
    expect(await screen.findByRole("switch")).not.toBeChecked();
  });

  it("asks again after Octant was started anew, with sync off", async () => {
    const { offered: _, ...unasked } = libraryStatus();
    const { changeLibrary, libraryCommands } = show({
      library: libraryStatus(),
      libraryAnswer: (_command, library) =>
        library.offered === undefined ? { status: "refused", kind: "unreachable" } : undefined,
    });
    expect(await screen.findByRole("switch")).not.toBeChecked();
    changeLibrary(unasked);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(await screen.findByRole("button", { name: "Try again" })).toBeVisible();
    expect(libraryCommands).toEqual([{ kind: "look" }, { kind: "look" }]);
  });

  it("says that a code which has not got there is not in use", async () => {
    show({ library: libraryStatus({ standing: "trouble", code: { kind: "waits" } }) });
    const code = await row("Recovery code");
    expect(within(code).getByText("Not in use yet")).toBeVisible();
    await press(code, "Make a new one…");
    expect(await screen.findByRole("dialog", { name: "Make a new recovery code" })).toBeVisible();
  });

  it("does not say that there is no recovery code before that was read", async () => {
    const { changeLibrary } = show({
      library: libraryStatus({
        standing: "trouble",
        problem: "unreachable",
        code: { kind: "unread" },
      }),
    });
    expect(await screen.findByText("Not syncing")).toBeVisible();
    expect(screen.queryByRole("group", { name: "Recovery code setting" })).toBeNull();
    changeLibrary(libraryStatus({ standing: "in-step" }));
    document.dispatchEvent(new Event("visibilitychange"));
    expect(within(await row("Recovery code")).getByText("None")).toBeVisible();
  });

  it("asks what to send, chooses nothing beforehand, and then offers a recovery code", async () => {
    const { libraryCommands } = show(
      {
        library: libraryStatus(),
        libraryAnswer: (command, library) => {
          switch (command.kind) {
            case "count":
              return { count: { versions: 1_204, bytes: 38 * MEGABYTE } };
            case "turn-on":
              return { library: { ...library, standing: "sending", computers: here() } };
            case "make-code":
              return { code: CODE };
            case "keep-code":
              return command.typed === "yz01 2345"
                ? {
                    library: {
                      ...library,
                      code: { kind: "stands", here: true, at: ago(0), reaches: true },
                    },
                  }
                : { status: "refused", kind: "code-mistyped" };
            default:
              return undefined;
          }
        },
      },
      { instead: "your folder" },
    );
    await userEvent.click(await screen.findByRole("switch"));
    const asks = await screen.findByRole("dialog", {
      name: "Sync artifacts through Octant Connect",
    });
    expect(asks).toHaveTextContent(/Whoever runs Octant Connect cannot\./);
    expect(asks).toHaveTextContent("Sync through your folder stops.");
    expect(await within(asks).findByText("1,204 versions, 38.0 MB.")).toBeVisible();
    for (const choice of within(asks).getAllByRole("radio")) expect(choice).not.toBeChecked();
    expect(within(asks).getByRole("button", { name: "Turn on" })).toBeDisabled();
    await userEvent.click(within(asks).getByRole("radio", { name: /Everything already here too/ }));
    await press(asks, "Turn on");

    const offers = await screen.findByRole("dialog", { name: "Make a recovery code" });
    await press(offers, "Make a code");
    const shown = await screen.findByRole("dialog", { name: "Keep this code" });
    expect(shown).toHaveTextContent("ABCD EFGH JKMN PQRS TVWX YZ01 2345");
    // Whoever cannot see it hears it from there.
    const copy = within(shown).getByRole("button", { name: "Copy" });
    expect(copy).toHaveFocus();
    expect(copy).toHaveAccessibleDescription("ABCD EFGH JKMN PQRS TVWX YZ01 2345");
    const end = within(shown).getByLabelText("The last two groups");
    await userEvent.type(end, "abcd efgh{Enter}");
    expect(
      await within(shown).findByText("Those are not the last two groups of the code above."),
    ).toBeVisible();
    await userEvent.clear(end);
    await userEvent.type(end, "yz01 2345{Enter}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      await screen.findByText(`Made on this computer, ${connectDay(ago(0), NOW)}.`),
    ).toBeVisible();
    expect(libraryCommands).toEqual([
      { kind: "look" },
      { kind: "count" },
      { kind: "turn-on", send: "everything" },
      { kind: "make-code" },
      { kind: "keep-code", typed: "abcd efgh" },
      { kind: "keep-code", typed: "yz01 2345" },
    ]);
  });

  it("says that there is less room than what is here", async () => {
    show({
      library: libraryStatus({ space: { bytes: 1_000 * MEGABYTE, mostBytes: 1_024 * MEGABYTE } }),
      libraryAnswer: (command) =>
        command.kind === "count" ? { count: { versions: 1, bytes: 38 * MEGABYTE } } : undefined,
    });
    await userEvent.click(await screen.findByRole("switch"));
    const asks = await screen.findByRole("dialog");
    await within(asks).findByText("1 version, 38.0 MB.");
    expect(within(asks).queryByRole("alert")).toBeNull();
    await userEvent.click(within(asks).getByRole("radio", { name: /Everything already here too/ }));
    expect(within(asks).getByRole("alert")).toHaveTextContent(
      "There is room for 24.0 MB. What does not fit waits on this computer.",
    );
  });

  it("goes to the room that is used when a link asks for it", async () => {
    const space = { bytes: 82 * MEGABYTE, mostBytes: 100 * MEGABYTE };
    const library = libraryStatus({ standing: "in-step", space, code: { kind: "unread" } });
    show({ library }, { focusedSetting: "sync-connect-space" });
    const used = await row("Space used");
    expect(used).toHaveAttribute("data-focused", "true");
    expect(within(used).getByRole("button", { name: "What takes room…" })).toHaveFocus();
  });

  it("shows the person's computers by the names they have on the list", async () => {
    show({
      library: libraryStatus({
        standing: "needs-digits",
        space: { bytes: 5 * MEGABYTE, mostBytes: 1024 * MEGABYTE },
        computers: here(
          {
            member: STUDIO,
            entryId: "22222222-2222-4222-8222-222222222222",
            name: "studio.local",
            standing: "needs-digits",
          },
          { member: "cc".repeat(32), name: "Workshop", standing: "none" },
        ),
      }),
      account: () => ({
        status: "ok",
        email: "ada@example.com",
        providerLinks: [],
        accepted: [],
        removedHere: [],
        leftBehind: [],
        entries: [
          {
            entryId: "22222222-2222-4222-8222-222222222222",
            name: "Studio",
            platform: "macos",
            role: "desktop",
            current: false,
            signedInAt: ago(500),
            signedInBy: "email",
            lastUsedAt: ago(5),
          },
        ],
      }),
    });
    const studio = await row("Studio");
    expect(within(studio).getByText("Needs you")).toBeVisible();
    expect(within(await row("Sync artifacts")).getByText(/This computer and Studio/)).toBeVisible();
    expect(within(await row("Workshop")).getByText("Does not sync artifacts.")).toBeVisible();
    // It may be that the other is gone, and then the code is the only way.
    expect(
      within(await row("Recovery code")).getByRole("button", { name: "Use a code…" }),
    ).toBeEnabled();
  });

  it("opens what is there with a code, and asks which computers the person kept", async () => {
    const asks = [
      { member: STUDIO, name: "Studio", offAt: ago(60), offBy: "Laptop" },
      { member: "cc".repeat(32) },
    ];
    const { libraryCommands } = show(
      {
        library: libraryStatus({ earlier: 2 }),
        libraryAnswer: (command, library) => {
          if (command.kind !== "use-code") return undefined;
          return command.had === undefined
            ? { asks }
            : {
                library: {
                  ...library,
                  standing: "reading",
                  earlier: 0,
                  computers: here(),
                  code: { kind: "none", gone: "used" },
                },
              };
        },
      },
      { instead: "your bucket" },
    );
    await press(await row("Older artifacts"), "Use a code…");
    const dialog = await screen.findByRole("dialog", { name: "Use a recovery code" });
    expect(dialog).toHaveTextContent(
      "turns sync on here. Sync through your bucket stops. The code",
    );
    await userEvent.type(within(dialog).getByLabelText("Recovery code"), `${CODE}{Enter}`);
    const which = await screen.findByRole("dialog", { name: "Which of these did you keep?" });
    const studio = `Studio, taken off on Laptop, ${connectDay(ago(60), NOW)}`;
    expect(within(which).getByLabelText(studio)).toHaveFocus();
    await userEvent.click(within(which).getByLabelText(studio));
    expect(within(which).getByLabelText("A computer with no name")).not.toBeChecked();
    await press(which, "Open");
    const offers = await screen.findByRole("dialog", { name: "Make a recovery code" });
    expect(libraryCommands.slice(1)).toEqual([
      { kind: "use-code", code: CODE },
      { kind: "use-code", code: CODE, had: [STUDIO] },
    ]);
    // What was pressed went with what could not be opened.
    await press(offers, "Not now");
    await waitFor(() => expect(screen.getByRole("switch")).toHaveFocus());
  });

  it("deletes everything at once from a computer that takes part, after one question", async () => {
    const { libraryCommands } = show({
      library: libraryStatus({
        standing: "in-step",
        space: { bytes: 5 * MEGABYTE, mostBytes: 1024 * MEGABYTE },
        computers: here(),
      }),
      libraryAnswer: (command) =>
        command.kind === "delete-everything"
          ? { library: libraryStatus({ deleted: { at: ago(0), here: true } }) }
          : undefined,
    });
    expect(await screen.findByText("5.0 MB of 1.0 GB")).toBeVisible();
    expect(
      screen.getByText(
        "This computer is the only way in. If you lose it, nobody can open your artifacts there.",
      ),
    ).toBeVisible();
    await press(await row("Delete everything on Octant Connect"), "Delete everything…");
    await press(
      await screen.findByRole("dialog", { name: "Delete everything on Octant Connect?" }),
      "Delete everything",
    );
    expect(
      await screen.findByText(/^You deleted everything on Octant Connect today at/),
    ).toBeVisible();
    expect(libraryCommands).toEqual([{ kind: "look" }, { kind: "delete-everything" }]);
  });

  it("orders what it cannot open for later, says why it may not, and can stop it", async () => {
    let isProven = false;
    const { libraryCommands } = show({
      library: libraryStatus({ earlier: 1 }),
      libraryAnswer: (command, library) => {
        if (command.kind === "stop-deletion") return { library: libraryStatus({ earlier: 1 }) };
        if (command.kind !== "order-deletion") return undefined;
        if (!isProven) return { status: "refused", kind: "needs-proof" };
        return { library: { ...library, goesAt: "2027-01-03T12:00:00.000Z" } };
      },
    });
    const order = async () => {
      await press(await row("Older artifacts"), "Delete…");
      const asks = { name: "Delete everything on Octant Connect?" };
      await press(await screen.findByRole("dialog", asks), "Delete in seven days");
    };
    await order();
    expect(await screen.findByText(/^Sign in to Octant Connect again first/)).toBeVisible();
    isProven = true;
    await order();
    await userEvent.click(await screen.findByRole("button", { name: "Stop it" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Stop it" })).toBeNull());
    expect(libraryCommands.slice(1).map(({ kind }) => kind)).toEqual([
      "order-deletion",
      "order-deletion",
      "stop-deletion",
    ]);
  });

  it("says who deleted everything, and warns when that is none of the person's computers", async () => {
    const { changeLibrary } = show({
      library: libraryStatus({ deleted: { at: ago(60 * 24), on: "Laptop" } }),
    });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      `Everything on Octant Connect was deleted on Laptop ${connectMoment(ago(60 * 24), NOW)},`,
    );
    changeLibrary(libraryStatus({ deleted: { at: ago(5), doubted: true } }));
    document.dispatchEvent(new Event("visibilitychange"));
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(/If it was not you, turn sync on/),
    );
  });

  it("shows no name of a computer while Settings hides names", async () => {
    const code = { kind: "stands", by: STUDIO, on: "Studio", reaches: true } as const;
    const { changeLibrary } = show(
      {
        library: libraryStatus({
          standing: "in-step",
          code: code as never,
          computers: here({ member: STUDIO, name: "Studio", standing: "in-step" }),
        }),
        libraryAnswer: (command) =>
          command.kind === "use-code"
            ? { asks: [{ member: STUDIO, name: "Studio", by: OWN.member, offBy: "Laptop" }] }
            : undefined,
      },
      {},
      true,
    );
    expect(await screen.findByText("Made on Connect device 2.")).toBeVisible();
    expect(await row("Connect device 2")).toBeVisible();
    changeLibrary(
      libraryStatus({
        earlier: 1,
        deleted: { at: ago(5), by: "cc".repeat(32) as never, on: "Studio" },
      }),
    );
    document.dispatchEvent(new Event("visibilitychange"));
    expect(await screen.findByRole("alert")).toHaveTextContent("deleted on Connect device 3 today");
    await press(await row("Older artifacts"), "Use a code…");
    await userEvent.type(await screen.findByLabelText("Recovery code"), `${CODE}{Enter}`);
    expect(
      await screen.findByLabelText("Connect device 1, taken off on Connect device 2"),
    ).toBeVisible();
    expect(document.body).not.toHaveTextContent(/Studio|Laptop/);
  });

  it("asks before it goes on without a change that another computer saw", async () => {
    const { libraryCommands } = show({
      library: libraryStatus({ standing: "needs-list", address: CONNECT_ADDRESS }),
    });
    await press(await row("Sync artifacts"), "Go on without it…");
    await press(await screen.findByRole("dialog", { name: "Go on without the change?" }), "Go on");
    await waitFor(() => expect(libraryCommands.at(-1)).toEqual({ kind: "go-on" }));
  });
});
