import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WindowNoticeContext } from "../shell/windowNotice";
import ConnectInWindow from "./ConnectInWindow";
import {
  THIS_ENTRY,
  connectAdds,
  connectHub,
  connectStack,
  connectStatus,
  signedInAs,
} from "./connectHub.test-support";
import { connectHostOf } from "./useConnectHost";

const JOIN = "77777777-7777-4777-8777-777777777777";
const STUDIO = "44444444-4444-4444-8444-444444444444";
const STUDIO_HOST = "55555555-5555-4555-8555-555555555555";
const FINGERPRINT = "ab".repeat(32);

const phoneAsks = {
  joinId: JOIN,
  entryId: "33333333-3333-4333-8333-333333333333",
  name: "Ada's phone",
  platform: "ios",
  computer: false,
  code: "123 456",
} as unknown as ConnectHostStatus["asking"][number];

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
  accepted: [THIS_ENTRY, STUDIO],
  removedHere: [],
  leftBehind: [],
  entries: [studio],
};

beforeEach(() => localStorage.clear());

describe("Octant Connect in a window", () => {
  it("asks once whether a phone is the person's own, with the code it must show", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs(), asking: [phoneAsks] }),
      answer: (_command, status) => ({ status: "ok", connect: { ...status, asking: [] } }),
    });
    const say = vi.fn();
    render(
      <WindowNoticeContext.Provider value={say}>
        <ConnectInWindow addComputerThroughConnect={undefined} hub={hub} stack={undefined} />
      </WindowNoticeContext.Provider>,
    );
    const asks = await screen.findByRole("status");
    expect(asks).toHaveTextContent(/Accept Ada's phone\?/);
    expect(asks).toHaveTextContent(/123 456/);
    await userEvent.click(within(asks).getByRole("button", { name: "Accept" }));
    expect(commands).toEqual([{ kind: "accept", joinId: JOIN, code: "123 456" }]);
    await waitFor(() => expect(screen.queryByText("Accept Ada's phone?")).toBeNull());
    expect(say).toHaveBeenCalledWith(expect.objectContaining({ title: "Ada's phone accepted" }));
  });

  it("leaves the question to Settings while its page is open, and stays away once put away", async () => {
    const { commands, hub } = connectHub({
      status: connectStatus({ signedIn: signedInAs(), asking: [phoneAsks] }),
    });
    const close = connectHostOf(hub).openPage();
    render(<ConnectInWindow addComputerThroughConnect={undefined} hub={hub} stack={undefined} />);
    await waitFor(() => expect(connectHostOf(hub).current().status).toBeDefined());
    expect(screen.queryByText("Accept Ada's phone?")).toBeNull();
    close();
    await screen.findByText("Accept Ada's phone?");
    await userEvent.click(screen.getByRole("button", { name: "Dismiss notification" }));
    expect(screen.queryByText("Accept Ada's phone?")).toBeNull();
    expect(commands).toEqual([]);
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
