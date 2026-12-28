import { movedThreadRoute } from "@octant/domain/thread-move-prompt";
import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import type {
  ComputerLinkRequestId,
  PersonalMoveCommand,
  PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";
import { describe, expect, it, vi } from "vitest";
import {
  moveContinuation,
  createMobileThreadMoveRequestClient,
  createThreadMoveRequestClient,
  movedFirstMessage,
  previewPromptedMove,
  readReceivedMoves,
  requestMobilePersonalMove,
  requestPersonalMove,
  sendMovedMessage,
  submitMovedCheckoutMessage,
} from "./threadMoveRequestClient";

const thread = { mode: "work", threadId: "00000000-0000-4000-8000-000000000021" } as const;
const requestId = "00000000-0000-4000-8000-000000000031" as ComputerLinkRequestId;

describe("reviewing a move from the composer", () => {
  const destination = "88888888-8888-4888-8888-888888888888";
  const projectId = "11111111-1111-4111-8111-111111111111";
  const bindingRevisionId = "22222222-2222-4222-8222-222222222222";
  const computer = { memberId: destination, name: "Studio Mac" };
  const subject = { threadId: thread.threadId };
  const inspect = { ...subject, kind: "inspect" };
  const preview = { ...subject, kind: "preview", destination };
  const answer = (result: PersonalMoveResult) => ({ kind: "result" as const, result });
  const available = answer({ status: "available", computers: [computer] });

  it("never guesses, resumes a held move or uses a previously granted name", async () => {
    for (const current of [
      answer({ status: "available", computers: [] }),
      answer({ status: "available", computers: [computer, { ...computer, memberId: projectId }] }),
      answer({ status: "pending", destination, name: computer.name, canCancel: true }),
      { kind: "not-allowed" as const },
    ]) {
      const read = vi.fn(async () => current);
      const reply = await previewPromptedMove(thread.threadId, { name: "studio mac" }, read);
      expect(read).toHaveBeenCalledExactlyOnceWith(inspect);
      expect(reply).not.toHaveProperty("refusedAt");
      if (current.kind === "result" && current.result.status === "available")
        expect(reply).toMatchObject({ result: { status: "refused" } });
      else expect(reply).toEqual(current);
    }
  });

  it("can only look up the source and preview the named destination", async () => {
    const refusal = answer({ status: "refused", message: "Finish the turn first." });
    const read = vi.fn(async (command: PersonalMoveCommand) =>
      command.kind === "inspect" ? available : refusal,
    );
    expect(await previewPromptedMove(thread.threadId, { name: "studio mac" }, read)).toEqual({
      ...refusal,
      refusedAt: computer,
    });
    expect(read.mock.calls).toEqual([[inspect], [preview]]);
  });

  it("uses the matching Project binding from the fresh list and refuses a substituted Project", async () => {
    const target = { memberId: destination, projectId };
    const choice = { projectId, bindingRevisionId };
    const read = vi.fn(async (command: PersonalMoveCommand) => {
      if (command.kind === "inspect") return available;
      if (command.kind === "preview" && !command.projectChoice)
        return answer({
          status: "projects",
          destination,
          name: computer.name,
          projects: [
            { name: "Design", projectId: destination, bindingRevisionId },
            { name: "Design", ...choice },
          ],
        });
      return answer({ status: "scratch", destination, name: computer.name });
    });
    const reply = await previewPromptedMove(thread.threadId, target, read);
    expect(reply).toMatchObject({ result: { status: "refused" } });
    expect(reply).not.toHaveProperty("refusedAt");
    expect(read.mock.calls).toEqual([
      [inspect],
      [preview],
      [{ ...preview, projectChoice: choice }],
    ]);
  });
});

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

it("retires a review that names a different destination", async () => {
  const destination = "88888888-8888-4888-8888-888888888888";
  const options = {
    baseUrl: "http://127.0.0.1:4100",
    fetch: async () => Response.json({ status: "scratch", name: "Other Mac", destination }),
    windowCapability: "cap",
  };
  const signal = new AbortController().signal;
  const preview = { kind: "preview", threadId: thread.threadId, destination } as const;
  expect(await requestPersonalMove(options, preview, signal)).toMatchObject({
    status: "scratch",
    destination,
  });
  expect(
    await requestPersonalMove(options, { ...preview, destination: thread.threadId }, signal),
  ).toMatchObject({ status: "refused" });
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
      await submitMovedCheckoutMessage({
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

describe("a move a paired phone asks its thread's computer for", () => {
  const destination = "88888888-8888-4888-8888-888888888888";
  const inspect = { kind: "inspect", threadId: thread.threadId } as const;
  const confirm = {
    kind: "confirm",
    threadId: thread.threadId,
    destination,
    review: "a".repeat(64),
  } as const;
  const phone = (respond: (input: { readonly path: string }) => Promise<Response>) => ({
    hostId: "host",
    authenticatedFetch: vi.fn(respond),
  });

  it("sends the command over its own pairing and reads fields a newer computer adds", async () => {
    const transport = phone(async () =>
      Response.json({ status: "available", computers: [], addedLater: true }),
    );
    expect(await requestMobilePersonalMove(transport, inspect)).toEqual({
      kind: "result",
      result: { status: "available", computers: [] },
    });
    expect(transport.authenticatedFetch).toHaveBeenCalledWith({
      method: "POST",
      path: "/api/thread-move-requests/transfer",
      body: JSON.stringify(inspect),
      contentType: "application/json",
    });
  });

  it.each([
    [404, "update-host"],
    [401, "not-allowed"],
    [403, "not-allowed"],
    [500, "unconfirmed"],
  ] as const)("reads a %s as %s", async (status, kind) => {
    const transport = phone(async () => new Response("", { status }));
    expect(await requestMobilePersonalMove(transport, confirm)).toEqual({ kind });
  });

  it("leaves a lost confirmation open and retires a preview whose files were not checked", async () => {
    const transport = phone(async () => {
      throw new Error("offline");
    });
    expect(await requestMobilePersonalMove(transport, confirm)).toEqual({ kind: "unconfirmed" });
    expect(
      await requestMobilePersonalMove(transport, {
        kind: "preview",
        threadId: thread.threadId,
        destination,
        selectedUntracked: [],
      }),
    ).toMatchObject({ kind: "result", result: { status: "refused" } });
  });

  it("sends one Chat message only to the computer the thread moved to", async () => {
    const preview: Extract<PersonalMoveResult, { status: "preview" }> = {
      status: "preview",
      review: "a".repeat(64),
      name: "Devbox",
      providerName: "Studio",
      destination,
      provider: destination,
      model: "balanced",
      turns: 1,
      bytes: 10,
    };
    const next = { expectedVersion: 3, submissionId: "99999999-9999-4999-8999-999999999999" };
    expect(movedThreadRoute(preview)).toBe("chat");
    const complete = {
      status: "complete",
      name: "Devbox",
      destination,
      destinationThreadId: thread.threadId,
      nextText: next,
    } as const;
    expect(movedFirstMessage("chat", complete)).toEqual(next);
    expect(movedFirstMessage("work", complete)).toBeUndefined();
    expect(movedFirstMessage("chat", { ...complete, nextFolder: next })).toBeUndefined();
    expect(movedFirstMessage("work", { ...complete, nextFolder: next })).toBeUndefined();
    expect(
      movedFirstMessage("code", {
        ...complete,
        nextCheckout: { ...next, checkoutId: destination },
      }),
    ).toBeUndefined();
    const there = { hostId: destination, authenticatedFetch: vi.fn(async () => Response.json({})) };
    const send = (hostId: string) =>
      sendMovedMessage({
        transport: () => ({ ...there, hostId }),
        preview,
        threadId: thread.threadId,
        next,
        instruction: "Carry on.",
        signal: new AbortController().signal,
      });
    expect(await send("another")).toBe(false);
    expect(there.authenticatedFetch).not.toHaveBeenCalled();
    expect(await send(destination)).toBe(true);
    expect(there.authenticatedFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        path: "/api/chat/commands",
        body: JSON.stringify({
          kind: WIRE_THREAD_COMMAND.text.sendTurn,
          threadId: thread.threadId,
          ...next,
          prompt: "Carry on.",
        }),
      }),
    );
  });
});

describe("continuing after a move", () => {
  it("requests exactly one start using the installed host's field for the selected route", () => {
    expect(moveContinuation("chat")).toEqual({ continueText: true });
    expect(moveContinuation("work")).toEqual({ continueFolder: true });
    expect(moveContinuation("code")).toEqual({ continueCheckout: true });
  });
});
