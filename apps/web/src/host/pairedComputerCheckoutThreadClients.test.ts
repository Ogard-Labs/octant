import { describe, expect, it } from "vitest";
import { ORIGIN, readyPairedBridge } from "./pairedComputerTestBridge.test-support";
import { createPairedComputerCheckoutThreadClients } from "./pairedComputerCheckoutThreadClients";

describe("a paired computer's Code clients", () => {
  it("watches the host Browser over the paired session and honours its refusal", async () => {
    const sent: URL[] = [];
    const clients = createPairedComputerCheckoutThreadClients(
      await readyPairedBridge(sent, {
        handleProductRequest: ({ path }) =>
          path === "/api/browser/remote-control/watch"
            ? Response.json(
                { status: "refused", reason: "remote-control-not-person" },
                { status: 403 },
              )
            : undefined,
      }),
    );
    const result = await clients.browserAutomation.pairedControl?.watch({
      threadId: "a1b2c3d4-0000-4000-8000-000000000001",
      onEvent: () => {
        throw new Error("No frames were authorized");
      },
    });
    expect(result).toEqual({ status: "refused", reason: "remote-control-not-person" });
    expect(
      sent.some(
        (url) => url.origin === ORIGIN && url.pathname === "/api/browser/remote-control/watch",
      ),
    ).toBe(true);
  });

  it("send Code reads over that computer's session and read thread events without waiting", async () => {
    const sent: URL[] = [];
    const clients = createPairedComputerCheckoutThreadClients(await readyPairedBridge(sent));
    const thread = "a1b2c3d4-0000-4000-8000-000000000001";

    for await (const frame of clients.code.subscribe(
      thread as never,
      4,
      new AbortController().signal,
    )) {
      void frame;
    }

    expect(clients.code.threadEvents).toBe("poll");
    const read = sent.find((url) => url.pathname === `/api/code/threads/${thread}/events`);
    // The read goes to the paired computer's origin over its signed session and
    // asks it not to hold the read open.
    expect(read?.origin).toBe(ORIGIN);
    expect(read?.searchParams.get("wait")).toBe("0");
    expect(read?.searchParams.get("afterSequence")).toBe("4");
  });
});
