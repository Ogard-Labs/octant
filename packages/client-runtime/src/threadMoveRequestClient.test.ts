import type { ComputerLinkRequestId } from "@octant/contracts/thread-move-requests";
import { describe, expect, it, vi } from "vitest";
import {
  createMobileThreadMoveRequestClient,
  createThreadMoveRequestClient,
  readReceivedMoves,
  requestPersonalMove,
  submitMovedCodeMessage,
} from "./threadMoveRequestClient";

const thread = { mode: "work", threadId: "00000000-0000-4000-8000-000000000021" } as const;
const requestId = "00000000-0000-4000-8000-000000000031" as ComputerLinkRequestId;

it("keeps received thread lookups local to the window and rejects extra content", async () => {
  const item = { ...thread, from: "Laptop" };
  const fetch = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(Response.json([item]))
    .mockResolvedValueOnce(Response.json([{ ...item, history: ["secret"] }]));
  try {
    const baseUrl = "http://127.0.0.1:4100";
    const options = { fetch: globalThis.fetch, baseUrl, windowCapability: "cap" };
    const signal = new AbortController().signal;
    expect(await readReceivedMoves(options, signal)).toEqual([item]);
    expect(fetch).toHaveBeenCalledWith(new URL("/api/thread-move-requests/received", baseUrl), {
      signal,
      redirect: "error",
      headers: { "x-octant-window-capability": "cap" },
    });
    expect(await readReceivedMoves(options, signal)).toBeUndefined();
  } finally {
    fetch.mockRestore();
  }
});

it("shows repository setup only on a fresh preview for the selected computer", async () => {
  const destination = "88888888-8888-4888-8888-888888888888";
  const reply = {
    status: "refused",
    message: "Check the repository.",
    setup: { destination, name: "Devbox", projectId: "11111111-1111-4111-8111-111111111111" },
  };
  const options = {
    baseUrl: "http://127.0.0.1:4100",
    fetch: async () => Response.json(reply),
    windowCapability: "cap",
  };
  const signal = new AbortController().signal;
  const preview = { kind: "preview", threadId: thread.threadId, destination } as const;
  expect(await requestPersonalMove(options, preview, signal)).toEqual(reply);
  for (const action of [
    { ...preview, destination: "99999999-9999-4999-8999-999999999999" },
    { ...preview, selectedUntracked: [] },
    { ...preview, kind: "confirm", review: "a".repeat(64) },
  ] as const) {
    const result = await requestPersonalMove(options, action, signal);
    expect(result?.status).toBe("refused");
    expect(result).not.toHaveProperty("setup");
  }
});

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

describe("a thread's computer-link card on its own host", () => {
  it("reads the agent's computer-link request for that thread alone", async () => {
    const answer = {
      status: "read",
      link: {
        requestId,
        name: "Office iMac",
        reason: "Run tests on the office computer.",
        joined: [],
        requestedAt: "2026-11-25T10:00:00.000Z",
      },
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
      Response.json({ status: "refused", reason: "no-such-request" }),
    );
    expect(
      await moves.answer({ kind: "link-answer", thread, requestId, answer: "declined" }),
    ).toEqual({
      status: "refused",
      reason: "no-such-request",
    });
    expect(fetch.mock.calls[0]?.[1]).toMatchObject({
      method: "POST",
      body: JSON.stringify({ kind: "link-answer", thread, requestId, answer: "declined" }),
    });
  });

  it("shows no card when the host cannot answer or does not know the read", async () => {
    expect(await client(async () => new Response("", { status: 404 })).moves.read(thread)).toBe(
      "unavailable",
    );
    expect(
      await client(async () => {
        throw new Error("offline");
      }).moves.answer({ kind: "link-answer", thread, requestId, answer: "declined" }),
    ).toBe("unavailable");
  });

  it("reads and answers from a phone over its paired session with the thread's host", async () => {
    const sent: unknown[] = [];
    const moves = createMobileThreadMoveRequestClient({
      hostId: "host",
      authenticatedFetch: async (request) => {
        sent.push(request);
        return Response.json(
          request.method === "GET" ? { status: "read" } : { status: "answered" },
        );
      },
    });
    expect(await moves.read(thread)).toEqual({ status: "read" });
    expect(
      await moves.answer({ kind: "link-answer", thread, requestId, answer: "declined" }),
    ).toEqual({ status: "answered" });
    expect(sent).toEqual([
      {
        method: "GET",
        path: "/api/thread-move-requests",
        query: `?mode=work&threadId=${thread.threadId}`,
      },
      {
        method: "POST",
        path: "/api/thread-move-requests/commands",
        body: JSON.stringify({ kind: "link-answer", thread, requestId, answer: "declined" }),
        contentType: "application/json",
      },
    ]);
  });
});
it.each(["wrong text", "truncated", "unrelated operation", "provider refused"] as const)(
  "never confirms an inconsistent Code continuation after a move (%s)",
  async (problem) => {
    const hostId = "00000000-0000-4000-8000-000000000025";
    const submissionId = "00000000-0000-4000-8000-000000000026";
    const checkoutId = "00000000-0000-4000-8000-000000000027";
    const prompt = {
      contentId: "00000000-0000-4000-8000-000000000028",
      byteLength: 16,
      digest:
        problem === "wrong text"
          ? "a".repeat(64)
          : "d7cbe9ec3adb889e8e961a5ac3acd69d6dcd91a6730f2b7283f2f33012c0d085",
      ...(problem === "truncated" ? { truncated: true } : {}),
    };
    const authenticatedFetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json(prompt))
      .mockResolvedValueOnce(
        Response.json({
          kind: "provider-turn-state",
          operationId: problem === "unrelated operation" ? hostId : submissionId,
          state: problem === "provider refused" ? "failed" : "running",
        }),
      );
    expect(
      await submitMovedCodeMessage({
        transport: () => ({ hostId, authenticatedFetch }),
        destination: hostId,
        threadId: thread.threadId,
        next: { checkoutId, submissionId, expectedVersion: 1 },
        instruction: "Review the draft",
        signal: new AbortController().signal,
      }),
    ).toBe(false);
    expect(authenticatedFetch).toHaveBeenCalledTimes(
      problem === "wrong text" || problem === "truncated" ? 1 : 2,
    );
    expect(authenticatedFetch.mock.calls[0]?.[0]).toMatchObject({
      contentType: "text/plain; charset=utf-8",
      path: "/api/code/evidence",
    });
  },
);
