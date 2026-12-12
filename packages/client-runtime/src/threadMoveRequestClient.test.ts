import type { ThreadMoveRequestId } from "@octant/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  createMobileThreadMoveRequestClient,
  createThreadMoveRequestClient,
} from "./threadMoveRequestClient";

const thread = { mode: "work", threadId: "00000000-0000-4000-8000-000000000021" } as const;
const requestId = "00000000-0000-4000-8000-000000000031" as ThreadMoveRequestId;

function client(respond: () => Promise<Response>) {
  const fetch = vi.fn((_url: string, _init: RequestInit) => respond());
  return {
    fetch,
    moves: createThreadMoveRequestClient({
      baseUrl: "http://127.0.0.1:4100",
      fetch: fetch as unknown as typeof globalThis.fetch,
      windowCapability: "cap",
    }),
  };
}

describe("a thread's move cards on its own host", () => {
  it("reads the agent's request with its text and the limited arrival, for that thread alone", async () => {
    const answer = {
      status: "read",
      requests: [
        {
          requestId,
          thread,
          memberName: "Office iMac",
          continuation: "Run the migration tests there.",
          requestedAt: "2026-11-25T10:00:00.000Z",
        },
      ],
      limited: { memberName: "Laptop", level: "ask-first" },
    };
    const { fetch, moves } = client(async () => Response.json(answer));
    expect(await moves.read(thread)).toEqual(answer);
    expect(fetch).toHaveBeenCalledWith(
      `http://127.0.0.1:4100/api/thread-move-requests?mode=work&threadId=${thread.threadId}`,
      { method: "GET", headers: { "x-octant-window-capability": "cap" } },
    );
  });

  it("answers a card and reads the host's refusal as an outcome", async () => {
    const { fetch, moves } = client(async () =>
      Response.json({ status: "refused", reason: "no-suggestion" }),
    );
    expect(await moves.answer({ kind: "accept", thread, requestId })).toEqual({
      status: "refused",
      reason: "no-suggestion",
    });
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ kind: "accept", thread, requestId }),
    });
  });

  it("shows no card when the host cannot answer or does not know the read", async () => {
    expect(await client(async () => new Response("", { status: 404 })).moves.read(thread)).toBe(
      "unavailable",
    );
    expect(
      await client(async () => {
        throw new Error("offline");
      }).moves.answer({ kind: "adopt", thread }),
    ).toBe("unavailable");
  });

  it("reads and answers from a phone over its paired session with the thread's host", async () => {
    const sent: unknown[] = [];
    const moves = createMobileThreadMoveRequestClient({
      hostId: "host",
      authenticatedFetch: async (request) => {
        sent.push(request);
        return Response.json(
          request.method === "GET" ? { status: "read", requests: [] } : { status: "adopted" },
        );
      },
    });
    expect(await moves.read(thread)).toEqual({ status: "read", requests: [] });
    expect(await moves.answer({ kind: "adopt", thread })).toEqual({ status: "adopted" });
    expect(sent).toEqual([
      {
        method: "GET",
        path: "/api/thread-move-requests",
        query: `?mode=work&threadId=${thread.threadId}`,
      },
      {
        method: "POST",
        path: "/api/thread-move-requests/commands",
        body: JSON.stringify({ kind: "adopt", thread }),
        contentType: "application/json",
      },
    ]);
  });
});
