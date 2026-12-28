import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WindowNoticeContext, type WindowNotice } from "../shell/windowNotice";
import ConnectInWindow from "./ConnectInWindow";
import {
  JOIN,
  PHONE_KIND,
  THIS_ENTRY,
  connectAdds,
  connectHub,
  connectStack,
  connectStatus,
  libraryStatus,
  phoneAsks,
  signedInAs,
} from "./connectHub.test-support";
import { connectHostOf } from "./useConnectHost";

const STUDIO = "44444444-4444-4444-8444-444444444444";
const STUDIO_HOST = "55555555-5555-4555-8555-555555555555";
const FINGERPRINT = "ab".repeat(32);

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const studio = {
  entryId: STUDIO,
  name: "Studio",
  platform: "linux",
  role: "computer",
  current: false,
  signedInAt: "2026-12-22T10:00:00.000Z",
  signedInBy: "email",
  lastUsedAt: "2026-12-22T12:00:00.000Z",
  computer: {
    hostId: STUDIO_HOST,
    identityFingerprint: FINGERPRINT,
    online: true,
    reachable: true,
  },
};
const account = {
  status: "ok",
  email: "ada@example.com",
  providerLinks: [],
  accepted: [THIS_ENTRY, STUDIO].map((entryId) => ({ entryId, at: "2026-12-22T10:00:00.000Z" })),
  removedHere: [],
  leftBehind: [],
  entries: [studio],
};

beforeEach(() => localStorage.clear());

describe("Octant Connect in a window", () => {
  /** A window with no computers of its own, and what it says once something is done. */
  function open(options: Parameters<typeof connectHub>[0]) {
    const host = connectHub(options);
    const say = vi.fn();
    const onOpenSettings = vi.fn();
    const onOpenRoom = vi.fn();
    render(
      <WindowNoticeContext.Provider value={say}>
        <ConnectInWindow
          addComputerThroughConnect={undefined}
          hub={host.hub}
          onOpenRoom={onOpenRoom}
          onOpenSettings={onOpenSettings}
          stack={undefined}
        />
      </WindowNoticeContext.Provider>,
    );
    return { ...host, onOpenRoom, onOpenSettings, say };
  }
  const asking = () =>
    connectStatus({ signedIn: signedInAs(), asking: [phoneAsks(minutesAgo(2))] });
  const standing = (now: ConnectHostStatus["standing"]) =>
    connectStatus({ signedIn: signedInAs(), standing: now });

  it("asks for the code on a new phone's own screen, and has none to show", async () => {
    const { commands, say } = open({
      status: asking(),
      answer: (_command, status) => ({
        status: "ok",
        connect: { ...status, asking: [] },
        accepted: { name: PHONE_KIND, computer: false },
      }),
    });
    const asks = await screen.findByRole("status");
    expect(asks).toHaveTextContent(/Accept a new iPhone or iPad\?/);
    expect(asks).toHaveTextContent(
      /It asked 2 minutes ago\. Accept it only if you have it with you/,
    );
    expect(within(asks).queryByRole("button", { name: "Accept" })).toBeNull();
    await userEvent.click(within(asks).getByRole("button", { name: "Enter its code…" }));
    const dialog = await screen.findByRole("dialog", { name: "Accept a new iPhone or iPad?" });
    expect(document.body.textContent).not.toMatch(/\d{4} \d{4}/);
    await userEvent.type(within(dialog).getByLabelText("Code on its screen"), "12345607{Enter}");
    await waitFor(() => expect(screen.queryByText("Accept a new iPhone or iPad?")).toBeNull());
    expect(commands).toEqual([{ kind: "accept", code: "1234 5607" }]);
    expect(say).toHaveBeenCalledWith(
      expect.objectContaining({ title: "The new iPhone or iPad is accepted" }),
    );
  });

  it("leaves the question to Settings while its page is open, and stays away once put away", async () => {
    const { commands, hub } = connectHub({ status: asking() });
    const { openPage } = connectHostOf(hub);
    const close = openPage();
    render(
      <ConnectInWindow
        addComputerThroughConnect={undefined}
        hub={hub}
        onOpenRoom={() => undefined}
        onOpenSettings={() => undefined}
        stack={undefined}
      />,
    );
    await waitFor(() => expect(connectHostOf(hub).current().status).toBeDefined());
    expect(screen.queryByText("Accept a new iPhone or iPad?")).toBeNull();
    act(close);
    await screen.findByText("Accept a new iPhone or iPad?");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByText("Accept a new iPhone or iPad?")).toBeNull();
    // Looking at the page and leaving it again is no reason to ask once more.
    act(() => openPage()());
    expect(screen.queryByText("Accept a new iPhone or iPad?")).toBeNull();
    expect(commands).toEqual([]);
  });

  it("signs out a device that is not the person's, straight from the question", async () => {
    const { commands, say } = open({
      status: asking(),
      answer: () => ({ status: "ok", connect: connectStatus({ signedIn: signedInAs() }) }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Not mine" }));
    await waitFor(() =>
      expect(say).toHaveBeenCalledWith(
        expect.objectContaining({ title: "The new iPhone or iPad is signed out" }),
      ),
    );
    expect(commands).toEqual([{ kind: "decline", joinId: JOIN }]);
  });

  it("says that a device is still signed in when it could not be signed out", async () => {
    const { say } = open({
      status: asking(),
      answer: (_command, status) => ({ status: "refused", kind: "unreachable", connect: status }),
    });
    await userEvent.click(await screen.findByRole("button", { name: "Not mine" }));
    await waitFor(() =>
      expect(say).toHaveBeenCalledWith(
        expect.objectContaining({ title: "The new iPhone or iPad is still signed in" }),
      ),
    );
  });

  it.each([
    ["Yes", true, standing({ kind: "in" }), "This computer is accepted"],
    [
      "No, sign out",
      false,
      connectStatus({ standing: { kind: "unknown" } }),
      "This computer is signed out",
    ],
  ] as const)(
    "asks an accepted computer whether its person typed its code: %s",
    async (label, matches, after, title) => {
      const { commands, say } = open({
        status: standing({ kind: "confirm", code: "4829 1507" as never }),
        answer: () => ({ status: "ok", connect: after }),
      });
      const asks = await screen.findByRole("status");
      expect(asks).toHaveTextContent(/Did you just accept this computer\?/);
      expect(asks).toHaveTextContent(/only if you typed the code 4829 1507 on one of your other/);
      await userEvent.click(within(asks).getByRole("button", { name: label }));
      await waitFor(() => expect(say).toHaveBeenCalledWith(expect.objectContaining({ title })));
      expect(commands).toEqual([{ kind: "confirm", code: "4829 1507", matches }]);
      expect(screen.queryByRole("status")).toBeNull();
    },
  );

  it("asks before another list takes the place of this computer's", async () => {
    const at = minutesAgo(1) as never;
    const { commands, say } = open({
      status: standing({ kind: "replaced", at, kept: false }),
      answer: () => ({ status: "ok", connect: standing({ kind: "replaced", at, kept: true }) }),
    });
    const asks = await screen.findByRole("status");
    expect(asks).toHaveTextContent(/Your list of computers was started over/);
    expect(asks).toHaveTextContent(/Another computer did it .* at .*\. Was it you\?/);
    expect(commands).toEqual([]);
    await userEvent.click(within(asks).getByRole("button", { name: "No" }));
    await waitFor(() =>
      expect(say).toHaveBeenCalledWith(
        expect.objectContaining({
          detail:
            "Someone else can sign in as you. Check who can open your mail, then put your list back in Settings › Computers & devices.",
        }),
      ),
    );
    expect(commands).toEqual([{ kind: "answer-replaced", mine: false }]);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it.each([
    [
      "its code",
      { kind: "waiting", code: "4829 1507" as never },
      "Waiting to be accepted",
      "This computer's code is in Settings › Computers & devices. Type it on the computer that started over.",
    ],
    [
      "its code, before there is one",
      { kind: "waiting" },
      "Waiting to be accepted",
      "This computer's code will be in Settings › Computers & devices once another of your computers answers. Type it on the computer that started over.",
    ],
    [
      "the way on where nobody is left to answer",
      { kind: "waiting", nobody: true },
      "No computer is on your list",
      "Start a new list with this one in Settings › Computers & devices.",
    ],
    [
      "both ways on where nobody is left to answer and it still has its own list",
      { kind: "waiting", nobody: true, ownList: true },
      "No computer is on your list",
      "This computer still has your earlier list. Put it back, or start a new one, in Settings › Computers & devices.",
    ],
    [
      "the way on once codes are shown no more",
      { kind: "stopped" },
      "The code kept changing",
      "Octant stopped showing codes. Try again in Settings › Computers & devices.",
    ],
  ] as const)(
    "tells who started over where to find %s, and opens it",
    async (_what, after, title, detail) => {
      const { commands, onOpenSettings, say } = open({
        status: standing({ kind: "replaced", at: minutesAgo(1) as never, kept: false }),
        answer: () => ({ status: "ok", connect: standing(after) }),
      });
      await userEvent.click(await screen.findByRole("button", { name: "Yes, it was me" }));
      await waitFor(() => expect(say).toHaveBeenCalledOnce());
      const notice = say.mock.calls[0]?.[0] as WindowNotice;
      expect(notice).toMatchObject({ title, detail, action: { label: "Open Octant Connect" } });
      expect(commands).toEqual([{ kind: "answer-replaced", mine: true }]);
      expect(onOpenSettings).not.toHaveBeenCalled();
      notice.action?.onSelect();
      expect(onOpenSettings).toHaveBeenCalledOnce();
    },
  );

  it("asks about an earlier list that was put back without saying when, until put away", async () => {
    const { say } = open({
      status: standing({ kind: "replaced", kept: false }),
      answer: () => ({
        status: "ok",
        connect: standing({ kind: "waiting", code: "4829 1507" as never }),
      }),
    });
    const asks = await screen.findByRole("status");
    expect(asks).toHaveTextContent(
      /An earlier list of your computers was put back\s*Another computer did it\. Was it you\?/,
    );
    await userEvent.click(within(asks).getByRole("button", { name: "Yes, it was me" }));
    await waitFor(() =>
      expect(say).toHaveBeenCalledWith(
        expect.objectContaining({
          detail:
            "This computer's code is in Settings › Computers & devices. Type it on the computer that put the list back.",
        }),
      ),
    );
    cleanup();
    open({ status: standing({ kind: "replaced", kept: false }) });
    await userEvent.click(await screen.findByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it.each([
    ["an earlier list", {}],
    ["a list started over", { at: minutesAgo(65) as never }],
  ])(
    "asks about %s again when it happens again, though it was put away before",
    async (_what, by) => {
      const replaced = standing({ kind: "replaced", kept: false, ...by });
      const { change, hub } = open({ status: replaced });
      const now = async (next: ConnectHostStatus) => {
        change(next);
        await act(async () => void (await connectHostOf(hub).refresh()));
      };
      await userEvent.click(await screen.findByRole("button", { name: "Dismiss notification" }));
      await now({ ...replaced });
      expect(screen.queryByRole("status")).toBeNull();
      // This computer's own list was put back, and then the other one once more.
      await now(standing({ kind: "in" }));
      await now(replaced);
      expect(screen.getByRole("status")).toHaveTextContent(/Was it you\?/);
    },
  );

  it("asks nothing about a list once this computer's own cannot be put back", async () => {
    const { hub } = open({ status: standing({ kind: "replaced", kept: false, ownEnded: true }) });
    await waitFor(() => expect(connectHostOf(hub).current().status).toBeDefined());
    expect(screen.queryByRole("status")).toBeNull();
  });

  describe("room for artifacts", () => {
    const signedIn = connectStatus({ signedIn: signedInAs() });
    const used = (bytes: number, more: object = {}) =>
      libraryStatus({
        standing: "in-step",
        space: { bytes, mostBytes: 100 * 1024 ** 2, ...more },
      });
    const LOW = used(82 * 1024 ** 2, { level: "low" });
    const FULL = used(100 * 1024 ** 2, { level: "full" });
    /** Remembers what was said, as this computer does. */
    const remembers: NonNullable<Parameters<typeof connectHub>[0]["libraryAnswer"]> = (
      command,
      library,
    ) =>
      command.kind === "room-said" && library.space !== undefined
        ? { library: { ...library, space: { ...library.space, isSaid: true } } }
        : undefined;
    const looksAgain = async () =>
      await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    const dismiss = async () =>
      await userEvent.click(await screen.findByRole("button", { name: "Dismiss notification" }));

    it("says nothing while there is enough, or once it was said", async () => {
      const { changeLibrary, operations } = open({
        status: signedIn,
        library: used(1024),
        libraryAnswer: remembers,
      });
      await waitFor(() => expect(operations).toContain("connect-library"));
      changeLibrary(used(82 * 1024 ** 2, { level: "low", isSaid: true }));
      await looksAgain();
      expect(screen.queryByRole("status")).toBeNull();
    });

    it("says it once when little is left, and once when nothing is", async () => {
      const { changeLibrary, libraryCommands } = open({
        status: signedIn,
        library: LOW,
        libraryAnswer: remembers,
      });
      expect(await screen.findByRole("status")).toHaveTextContent(
        /Little room left on Octant Connect\s*18\.0 MB is left for your artifacts\./,
      );
      await dismiss();
      expect(screen.queryByRole("status")).toBeNull();
      await looksAgain();
      expect(screen.queryByRole("status")).toBeNull();
      changeLibrary(FULL);
      await looksAgain();
      expect(await screen.findByRole("status")).toHaveTextContent(/No room left on Octant Connect/);
      await dismiss();
      expect(libraryCommands).toEqual([
        { kind: "room-said", level: "low" },
        { kind: "room-said", level: "full" },
      ]);
    });

    it("is put away at once, and comes back when it runs out anew", async () => {
      const { changeLibrary } = open({
        status: signedIn,
        library: LOW,
        // This computer does not answer that it was said.
        libraryAnswer: () => ({ status: "refused", kind: "library-busy" }),
      });
      await dismiss();
      await looksAgain();
      expect(screen.queryByRole("status")).toBeNull();
      changeLibrary(used(1024));
      await looksAgain();
      changeLibrary(LOW);
      await looksAgain();
      expect(await screen.findByRole("status")).toHaveTextContent(/Little room left/);
    });

    it("opens what takes room", async () => {
      const { libraryCommands, onOpenRoom } = open({
        status: signedIn,
        library: FULL,
        libraryAnswer: remembers,
      });
      const notice = await screen.findByRole("status");
      await userEvent.click(within(notice).getByRole("button", { name: "What takes room" }));
      expect(onOpenRoom).toHaveBeenCalledOnce();
      expect(libraryCommands).toEqual([{ kind: "room-said", level: "full" }]);
      expect(screen.queryByRole("status")).toBeNull();
    });

    it("is not asked about on a computer that is not signed in", async () => {
      const { hub, operations } = open({ status: connectStatus(), library: LOW });
      await waitFor(() => expect(connectHostOf(hub).current().status).toBeDefined());
      await looksAgain();
      expect(operations).not.toContain("connect-library");
      expect(screen.queryByRole("status")).toBeNull();
    });
  });

  it("adds the person's other computers by itself, and takes them off on sign-out", async () => {
    const { hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs() }),
      account: () => account,
      answer: () => ({ status: "ok", connect: connectStatus({ standing: { kind: "unknown" } }) }),
    });
    const stack = connectStack();
    render(
      <ConnectInWindow
        addComputerThroughConnect={connectAdds({
          name: "Studio",
          identityFingerprint: FINGERPRINT,
        })}
        hub={hub}
        onOpenRoom={() => undefined}
        onOpenSettings={() => undefined}
        stack={stack}
      />,
    );
    await waitFor(async () =>
      expect(await stack.registry.get(STUDIO_HOST)).toMatchObject({
        displayName: "Studio",
        credential: { hostKeyFingerprint: FINGERPRINT },
      }),
    );
    await connectHostOf(hub).current().run({ kind: "sign-out" });
    await waitFor(async () => expect(await stack.registry.get(STUDIO_HOST)).toBeUndefined());
  });
});
