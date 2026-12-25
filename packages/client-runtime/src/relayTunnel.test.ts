import { describe, expect, it } from "vitest";
import { openRelayTunnel } from "./relayTunnel";

describe("a device's tunnel through a hub", () => {
  it("closes once a hub that does not answer, though the socket says error from inside close", async () => {
    const closed: Array<number | undefined> = [];
    class UnansweredSocket extends EventTarget {
      readonly CONNECTING = 0;
      readonly OPEN = 1;
      readyState = 0;
      binaryType = "";
      close(code?: number): void {
        closed.push(code);
        // As in Node: still connecting while it tells of the error.
        if (closed.length < 5) this.dispatchEvent(new Event("error"));
        this.readyState = 3;
        this.dispatchEvent(new Event("close"));
      }
    }
    const tunnel = await openRelayTunnel(
      {
        url: "wss://hub.example.com/relay",
        targetMemberId: "3f0e7a52-6e0f-4c57-9c3b-0a1f9f1f2a11",
        admit: async () => {
          throw new Error("not asked");
        },
        timeoutMs: 1,
      },
      { data: () => undefined, end: () => undefined },
      UnansweredSocket as never,
    );
    expect(tunnel).toBeUndefined();
    expect(closed).toEqual([undefined]);
  });
});
