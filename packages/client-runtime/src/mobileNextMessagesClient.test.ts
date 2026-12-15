import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { readMobileNextMessages } from "./mobileNextMessagesClient";

const threadId = "00000000-0000-4000-8000-000000000001";
const turnId = "00000000-0000-4000-8000-000000000002";
const prediction = { turnId, messages: ["Show the diff", "Run tests", "Explain it"] };
const answer = { mode: "code", threadId, prediction };

describe("a paired phone's next message", () => {
  it("reads the ranked choices in order with one cancellable request", async () => {
    const signal = new AbortController().signal;
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async () =>
      Response.json(answer),
    );
    const port = { hostId: "host", authenticatedFetch };
    expect(await readMobileNextMessages(port, "code", threadId, signal)).toEqual(prediction);
    expect(authenticatedFetch).toHaveBeenCalledExactlyOnceWith({
      method: "GET",
      path: "/api/thread-next-messages",
      query: `?mode=code&threadId=${threadId}`,
      signal,
    });
  });

  it("leaves the draft alone for another thread or mode, absent, invalid or unavailable choices", async () => {
    for (const response of [
      Response.json({ ...answer, threadId: turnId }),
      Response.json({ ...answer, mode: "work" }),
      Response.json({ ...answer, prediction: null }),
      Response.json({ ...answer, prediction: { turnId, messages: ["One\nTwo"] } }),
      Response.json({ ...answer, prediction: { turnId, messages: [] } }),
      Response.json(answer, { status: 403 }),
      new Response("Not found", { status: 404 }),
    ]) {
      const port = { hostId: "host", authenticatedFetch: async () => response };
      expect(await readMobileNextMessages(port, "code", threadId)).toBeUndefined();
    }
  });
});
