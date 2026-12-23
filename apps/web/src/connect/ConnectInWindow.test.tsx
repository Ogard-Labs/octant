import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WindowNoticeContext } from "../shell/windowNotice";
import ConnectInWindow from "./ConnectInWindow";
import {
  JOIN,
  THIS_ENTRY,
  connectAdds,
  connectHub,
  connectStack,
  connectStatus,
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
    render(
      <WindowNoticeContext.Provider value={say}>
        <ConnectInWindow addComputerThroughConnect={undefined} hub={host.hub} stack={undefined} />
      </WindowNoticeContext.Provider>,
    );
    return { ...host, say };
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
        accepted: { name: "Ada's phone", computer: false },
      }),
    });
    const asks = await screen.findByRole("status");
    expect(asks).toHaveTextContent(/Accept Ada's phone\?/);
    expect(asks).toHaveTextContent(
      /It asked 2 minutes ago\. Accept it only if you have it with you/,
    );
    expect(within(asks).queryByRole("button", { name: "Accept" })).toBeNull();
    await userEvent.click(within(asks).getByRole("button", { name: "Enter its code…" }));
    const dialog = await screen.findByRole("dialog", { name: "Accept Ada's phone?" });
    expect(document.body.textContent).not.toMatch(/\d{3} \d{3}/);
    await userEvent.type(within(dialog).getByLabelText("Code on its screen"), "123456");
    await waitFor(() => expect(screen.queryByText("Accept Ada's phone?")).toBeNull());
    expect(commands).toEqual([{ kind: "accept", code: "123 456" }]);
    expect(say).toHaveBeenCalledWith(expect.objectContaining({ title: "Ada's phone is accepted" }));
  });

  it("leaves the question to Settings while its page is open, and stays away once put away", async () => {
    const { commands, hub } = connectHub({ status: asking() });
    const { openPage } = connectHostOf(hub);
    const close = openPage();
    render(<ConnectInWindow addComputerThroughConnect={undefined} hub={hub} stack={undefined} />);
    await waitFor(() => expect(connectHostOf(hub).current().status).toBeDefined());
    expect(screen.queryByText("Accept Ada's phone?")).toBeNull();
    act(close);
    await screen.findByText("Accept Ada's phone?");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByText("Accept Ada's phone?")).toBeNull();
    // Looking at the page and leaving it again is no reason to ask once more.
    act(() => openPage()());
    expect(screen.queryByText("Accept Ada's phone?")).toBeNull();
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
        expect.objectContaining({ title: "Ada's phone is signed out" }),
      ),
    );
    expect(commands).toEqual([{ kind: "decline", joinId: JOIN }]);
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
        status: standing({ kind: "confirm", code: "482 915" as never }),
        answer: () => ({ status: "ok", connect: after }),
      });
      const asks = await screen.findByRole("status");
      expect(asks).toHaveTextContent(/Did you just accept this computer\?/);
      expect(asks).toHaveTextContent(/only if you typed the code 482 915 on one of your other/);
      await userEvent.click(within(asks).getByRole("button", { name: label }));
      await waitFor(() => expect(say).toHaveBeenCalledWith(expect.objectContaining({ title })));
      expect(commands).toEqual([{ kind: "confirm", code: "482 915", matches }]);
      expect(screen.queryByRole("status")).toBeNull();
    },
  );

  it.each([
    [
      "Yes, it was me",
      true,
      { kind: "waiting" },
      "Type this computer's code on the computer that started over.",
    ],
    [
      "No",
      false,
      { kind: "replaced", at: minutesAgo(1) as never, kept: true },
      "Someone else can sign in as you. Check who can open your mail, then put your list back in Settings › Octant Connect.",
    ],
  ] as const)(
    "asks before another list takes the place of this computer's: %s",
    async (label, mine, after, detail) => {
      const { commands, say } = open({
        status: standing({ kind: "replaced", at: minutesAgo(1) as never, kept: false }),
        answer: () => ({ status: "ok", connect: standing(after) }),
      });
      const asks = await screen.findByRole("status");
      expect(asks).toHaveTextContent(/Your list of computers was started over/);
      expect(asks).toHaveTextContent(/Another computer did it .* at .*\. Was it you\?/);
      expect(commands).toEqual([]);
      await userEvent.click(within(asks).getByRole("button", { name: label }));
      await waitFor(() => expect(say).toHaveBeenCalledWith(expect.objectContaining({ detail })));
      expect(commands).toEqual([{ kind: "answer-replaced", mine }]);
      expect(screen.queryByRole("status")).toBeNull();
    },
  );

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
