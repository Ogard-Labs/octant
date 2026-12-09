import { decodeThreadMoveThreadStatus, type MovedThreadReference } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThreadComposer } from "../../composer/ThreadComposer";
import type { ThreadMoveClient } from "./threadMoveClient";

vi.mock("./ThreadMoveFrozenBar", () => ({
  ThreadMoveFrozenBar: () => {
    throw new Error("chunk unavailable");
  },
}));

import { ThreadMoveHold } from "./ThreadMoveHold";

const THREAD: MovedThreadReference = {
  mode: "code",
  threadId: "77777777-7777-4777-8777-777777777777",
};

describe("a held thread pane whose move controls cannot load", () => {
  afterEach(() => vi.restoreAllMocks());

  it("keeps the transcript and says the move's controls could not load, with Retry", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const status = decodeThreadMoveThreadStatus({
      status: "read",
      sending: {
        moveId: "66666666-6666-4666-8666-666666666666",
        destinationMemberId: "11111111-1111-4111-8111-111111111111",
        destinationName: "Desktop",
        state: "offered",
        bytesSent: 1_024,
        bytesTotal: 4_096,
        startedAt: "2026-11-09T09:00:00.000Z",
      },
    });
    // The pane reads only the thread's move status.
    const client = { status: async () => status } as Partial<ThreadMoveClient> as ThreadMoveClient;
    render(
      <ThreadMoveHold client={client} hostName="Laptop" thread={THREAD}>
        <p>The transcript</p>
        <ThreadComposer
          input={<textarea aria-label="Message" className="composer-input" />}
          presentation="follow-up"
          row={{ actions: { kind: "send", send: { ariaLabel: "Send", onSend: vi.fn() } } }}
        />
      </ThreadMoveHold>,
    );

    expect(
      await screen.findByText("The move's controls could not load.", {}, { timeout: 5_000 }),
    ).toBeVisible();
    expect(screen.getByText("The transcript")).toBeVisible();
    expect(screen.getByRole("button", { name: "Retry" })).toBeVisible();
    expect(screen.queryByRole("textbox", { name: "Message" })).not.toBeInTheDocument();
  });
});
