import { describe, expect, it, vi } from "vitest";

// A window left open across an update can no longer have the file that holds
// the operation event schemas, which load with the first operation stream.
vi.mock("@octant/contracts/code-operation-events", () => {
  throw new Error("chunk unavailable");
});

import { createCheckoutThreadClient } from "./checkoutThreadClient";

const threadId = "10000000-0000-4000-8000-000000000001";
const operationId = "70000000-0000-4000-8000-000000000001";

describe("operation stream when its schemas cannot load", () => {
  it("ends the stream with the load failure and releases the response body", async () => {
    const cancel = vi.fn(async () => undefined);
    const body = new ReadableStream<Uint8Array>({ cancel });
    const client = createCheckoutThreadClient({
      baseUrl: "http://127.0.0.1:4310",
      fetch: vi
        .fn()
        .mockResolvedValue(
          new Response(body, { headers: { "content-type": "application/x-ndjson" } }),
        ),
      windowCapability: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    });

    await expect(async () => {
      for await (const _frame of client.subscribeOperation(
        threadId as never,
        operationId as never,
        0,
        new AbortController().signal,
      )) {
        // No frame can be read without the schemas.
      }
    }).rejects.toThrow();
    expect(cancel).toHaveBeenCalled();
  });
});
