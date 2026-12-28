import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { encodeThreadCommand, THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { decodeFolderlessRouteCommand } from "@octant/contracts/folderless-threads";
import { describe, expect, it, vi } from "vitest";
import {
  FolderlessThreadClientFailure,
  createFolderlessThreadClient,
  MAX_FOLDERLESS_NDJSON_LINE_BYTES,
} from "./folderlessThreadClient";
import { createRequestCoordinator } from "./requestCoordinator";

const baseUrl = "http://127.0.0.1:4310";
const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const threadId = "00000000-0000-4000-8000-000000000802";
const now = "2026-07-19T12:00:00.000Z";

describe("chat client", () => {
  it.each([
    ["Chat thread was not found.", "Thread was not found."],
    ["Chat thread is being deleted.", "Thread is being deleted."],
  ])("displays a host reply without an internal thread type: %s", (message, display) => {
    expect(new FolderlessThreadClientFailure({ category: "invalid", message }, 400)).toMatchObject({
      category: "invalid",
      status: 400,
      message: display,
    });
  });

  it("posts exact Tools off commands from a local window without downgrading a refusal", async () => {
    const create = decodeFolderlessRouteCommand({
      kind: THREAD_COMMAND.text.createToolsOff,
      toolsOff: true,
      title: "Planning",
      reviewedEndpointDigest: "b".repeat(64),
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-a",
    });
    const send = decodeFolderlessRouteCommand({
      kind: THREAD_COMMAND.text.sendToolsOffTurn,
      threadId,
      expectedVersion: 1,
      submissionId: "00000000-0000-4000-8000-000000000803",
      prompt: "Hello",
    });
    const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      Response.json({ category: "invalid", message: "Unknown command." }, { status: 400 }),
    );
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });
    const paired = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: "" });
    expect(paired.toolsOffReadOnly).toBe(true);
    for (const command of [create, send]) {
      await expect(paired.execute(command)).rejects.toMatchObject({ category: "unauthorized" });
      await expect(client.execute(command)).rejects.toThrow("Unknown command.");
      expect(fetch).toHaveBeenLastCalledWith(
        `${baseUrl}/api/chat/commands`,
        expect.objectContaining({
          method: "POST",
          headers: expect.objectContaining({ "x-octant-window-capability": capability }),
        }),
      );
      expect(JSON.parse(String(fetch.mock.calls.at(-1)?.[1]?.body))).toEqual(
        encodeThreadCommand(command),
      );
    }
    if (
      create.kind !== THREAD_COMMAND.text.createToolsOff ||
      send.kind !== THREAD_COMMAND.text.sendToolsOffTurn
    )
      throw new Error("Expected Tools off commands.");
    const withProject = { ...create, projectId: threadId };
    const withFiles = { ...send, attachmentIds: [] };
    const withClaim = { ...send, typedByPerson: true as const };
    for (const invalid of [withProject, withFiles, withClaim]) {
      await expect(client.execute(invalid)).rejects.toThrow("Thread command is invalid.");
    }
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("sends a Chat answer with files through the scoped route and keeps plain replies on commands", async () => {
    const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      Response.json({ category: "stale", message: "No longer pending." }, { status: 409 }),
    );
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });
    const command = {
      kind: THREAD_COMMAND.text.answerTurnQuestion,
      threadId: threadId as never,
      turnId: "00000000-0000-4000-8000-000000000803" as never,
      attemptId: "00000000-0000-4000-8000-000000000804" as never,
      expectedVersion: 1 as never,
      requestId: "q1",
      answer: "answer",
    };
    const file = {
      threadId,
      requestId: "q1",
      questionId: "item",
      mediaType: "text/plain",
      displayName: "notes.txt",
      data: "YWJj",
    };
    await expect(client.execute({ ...command, attachments: [file] })).rejects.toBeInstanceOf(
      FolderlessThreadClientFailure,
    );
    // The status tells a refusal from a host that never answered.
    await expect(client.execute(command)).rejects.toMatchObject({ category: "stale", status: 409 });
    expect(fetch.mock.calls.map((call) => call[0])).toEqual([
      `${baseUrl}/api/chat/question-files`,
      `${baseUrl}/api/chat/commands`,
    ]);
    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toEqual({
      ...command,
      kind: WIRE_THREAD_COMMAND.text.answerTurnQuestion,
      attachments: [file],
    });
  });

  it("releases a coordinated navigation request when its window cancels the read", async () => {
    let requestedSignal: AbortSignal | null | undefined;
    const fetch = vi.fn<typeof globalThis.fetch>((_url, init) => {
      requestedSignal = init?.signal;
      return new Promise((_resolve, reject) => {
        requestedSignal?.addEventListener(
          "abort",
          () => reject(new DOMException("Cancelled", "AbortError")),
          { once: true },
        );
      });
    });
    const client = createFolderlessThreadClient({
      baseUrl,
      fetch: createRequestCoordinator({ fetch }),
      windowCapability: capability,
    });
    const lifetime = new AbortController();
    const reading = client.navigation(lifetime.signal);
    const rejected = expect(reading).rejects.toBeDefined();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    lifetime.abort();
    await rejected;
    expect(requestedSignal?.aborted).toBe(true);
  });

  it("discards an unsent attachment through the authenticated attachment boundary", async () => {
    const attachmentId = "00000000-0000-4000-8000-000000000803";
    const purged = {
      id: attachmentId,
      threadId,
      displayName: "draft.png",
      mediaType: "image/png",
      byteLength: 5,
      digest: "a".repeat(64),
      status: "purged",
      createdAt: now,
    } as const;
    const fetch = vi.fn().mockResolvedValue(Response.json(purged));
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(
      client.discard({ threadId: threadId as never, attachmentId: attachmentId as never }),
    ).resolves.toEqual(purged);
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/chat/attachments/${attachmentId}`,
      expect.objectContaining({
        method: "DELETE",
        headers: expect.objectContaining({
          "x-octant-window-capability": capability,
          "x-octant-chat-thread-id": threadId,
        }),
      }),
    );
  });

  it("reads a sent attachment and its small picture from the thread named in the header", async () => {
    const attachmentId = "00000000-0000-4000-8000-000000000803";
    const fetch = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });
    const input = { threadId: threadId as never, attachmentId: attachmentId as never };
    const read = expect.objectContaining({
      method: "GET",
      headers: expect.objectContaining({
        "x-octant-window-capability": capability,
        "x-octant-chat-thread-id": threadId,
      }),
    });

    await expect(client.attachment(input)).resolves.toHaveProperty("size", 3);
    expect(fetch).toHaveBeenLastCalledWith(`${baseUrl}/api/chat/attachments/${attachmentId}`, read);
    await expect(client.attachmentThumbnail(input)).resolves.toHaveProperty("size", 3);
    expect(fetch).toHaveBeenLastCalledWith(
      `${baseUrl}/api/chat/attachments/${attachmentId}/picture?size=small`,
      read,
    );
  });

  it("preserves structured extension selections as typed command data", async () => {
    const extensionSelection = {
      kind: "plugin" as const,
      extensionId: "30000000-0000-4000-8000-000000000001" as never,
      packageId: "31000000-0000-4000-8000-000000000001" as never,
      componentId: "instructions" as never,
      packageVersion: "1.2.3" as never,
      packageDigest: `sha256:${"a".repeat(64)}` as never,
      catalogEpoch: `sha256:${"c".repeat(64)}` as never,
      origin: { kind: "draft" as const, reference: "draft-1" },
    };
    const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      Response.json({
        kind: "turn-created",
        turn: {
          id: "00000000-0000-4000-8000-000000000803",
          threadId,
          sequence: 1,
          userMessageRef: {
            contentId: "00000000-0000-4000-8000-000000000804",
            digest: "a".repeat(64),
            byteLength: 5,
          },
          attachmentIds: [],
          extensionSelections: [
            {
              ...extensionSelection,
              origin: {
                kind: "turn",
                reference: "00000000-0000-4000-8000-000000000803",
              },
            },
          ],
          attempts: [],
          createdAt: now,
        },
      }),
    );
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });

    await client.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: threadId as never,
      expectedVersion: 1 as never,
      prompt: "Build this",
      extensionSelections: [extensionSelection],
    });

    expect(JSON.parse(String(fetch.mock.calls[0]?.[1]?.body))).toMatchObject({
      kind: WIRE_THREAD_COMMAND.text.sendTurn,
      extensionSelections: [extensionSelection],
    });
  });

  it("delivers a typed message to a host that refuses the claim, as an older client would send it", async () => {
    const turn = {
      id: "00000000-0000-4000-8000-000000000813",
      threadId,
      sequence: 1,
      userMessageRef: {
        contentId: "00000000-0000-4000-8000-000000000814",
        digest: "a".repeat(64),
        byteLength: 5,
      },
      attachmentIds: [],
      attempts: [],
      createdAt: now,
    };
    const fetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) =>
      String(init?.body).includes("typedByPerson")
        ? Response.json(
            { category: "invalid", message: "Thread command is invalid." },
            { status: 400 },
          )
        : Response.json({ kind: "turn-created", turn }),
    );
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });

    const result = await client.execute({
      kind: THREAD_COMMAND.text.sendTurn,
      threadId: threadId as never,
      expectedVersion: 1 as never,
      prompt: "I prefer short answers.",
      typedByPerson: true,
    });

    expect(result.kind).toBe("turn-created");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetch.mock.calls[1]?.[1]?.body))).not.toHaveProperty("typedByPerson");
  });

  it("reads a thread window with its page size and anchor in the query", async () => {
    const turnId = "00000000-0000-4000-8000-000000000805";
    const fetch = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
      Response.json({
        version: 1,
        view: {
          thread: {
            id: threadId,
            title: "Windowed",
            lifecycle: "active",
            providerInstanceId: "10000000-0000-4000-8000-000000000001",
            modelId: "model-a",
            researchEnabled: false,
            researchRouting: "automatic",
            personalityInstructions: "Be calm.",
            version: 2,
            createdAt: now,
            updatedAt: now,
          },
          turns: [],
          lastSequence: 4,
          contents: [],
          attachments: [],
          citations: [],
          workItems: [],
          workListVersion: 0,
          followUpVersion: 0,
        },
        hasEarlier: true,
        hasLater: false,
        supersededTurnCount: 1,
      }),
    );
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });

    const window = await client.threadWindow(threadId as never, {
      limit: 30,
      through: turnId as never,
    });

    expect(window).toMatchObject({ hasEarlier: true, supersededTurnCount: 1 });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/chat/threads/${threadId}/window?limit=30&through=${turnId}`,
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ "x-octant-window-capability": capability }),
      }),
    );
  });

  it("reports a host without the window route as a 404 and asks nothing it would refuse", async () => {
    const fetch = vi.fn(async () => new Response("Not Found", { status: 404 }));
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.threadWindow(threadId as never, { limit: 30 })).rejects.toMatchObject({
      status: 404,
    });
    await expect(client.threadWindow(threadId as never, { limit: 51 })).rejects.toMatchObject({
      category: "invalid",
    });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("strictly decodes bootstrap success and failure payloads", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          settings: {
            defaultProviderInstanceId: "10000000-0000-4000-8000-000000000001",
            defaultModelId: "model-a",
            defaultResearchEnabled: false,
            defaultResearchRouting: "automatic",
            defaultPersonalityInstructions: "Be calm.",
            version: 1,
            updatedAt: now,
          },
          threads: [],
        }),
      )
      .mockResolvedValueOnce(
        Response.json(
          { category: "unauthorized", message: "Chat request is unauthorized." },
          { status: 401 },
        ),
      );
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });
    await expect(client.bootstrap()).resolves.toMatchObject({
      settings: { defaultModelId: "model-a" },
      threads: [],
    });
    await expect(client.thread(threadId as never)).rejects.toBeInstanceOf(
      FolderlessThreadClientFailure,
    );
  });

  it("reads bounded navigation metadata through one authenticated request", async () => {
    const fetch = vi.fn().mockResolvedValue(
      Response.json({
        threads: [
          {
            id: threadId,
            title: "Replay",
            providerInstanceId: "10000000-0000-4000-8000-000000000001",
            updatedAt: now,
            lastSequence: 7,
            followUpOpen: true,
          },
        ],
      }),
    );
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.navigation()).resolves.toMatchObject({
      threads: [{ id: threadId, lastSequence: 7, followUpOpen: true }],
    });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/chat/navigation`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
  });

  it("reads a page of archived text threads by cursor from the archive route", async () => {
    const archived = {
      id: threadId,
      title: "Replay",
      lifecycle: "archived",
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Be calm.",
      version: 3,
      createdAt: now,
      updatedAt: now,
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ threads: [archived], nextCursor: "cursor-2" }))
      // A host built before the route has no answer for it.
      .mockResolvedValueOnce(new Response("Not found", { status: 404 }));
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });

    await expect(client.archivedThreads?.({ before: "cursor-1", limit: 25 })).resolves.toEqual({
      threads: [archived],
      nextCursor: "cursor-2",
    });
    expect(fetch).toHaveBeenCalledWith(
      `${baseUrl}/api/chat/archived?limit=25&before=cursor-1`,
      expect.objectContaining({
        method: "GET",
        headers: { "x-octant-window-capability": capability },
      }),
    );
    await expect(client.archivedThreads?.()).rejects.toBeInstanceOf(FolderlessThreadClientFailure);
  });

  it("rejects malformed oversized cross-thread and regressed NDJSON frames", async () => {
    const frames = [
      `${JSON.stringify({
        threadId,
        sequence: 42,
        event: {
          kind: "thread-updated",
          thread: {
            id: threadId,
            title: "Replay",
            lifecycle: "active",
            providerInstanceId: "10000000-0000-4000-8000-000000000001",
            modelId: "model-a",
            researchEnabled: false,
            researchRouting: "automatic",
            personalityInstructions: "Be calm.",
            version: 2,
            createdAt: now,
            updatedAt: now,
          },
        },
      })}\n`,
      `${JSON.stringify({
        threadId: "00000000-0000-4000-8000-000000000999",
        sequence: 43,
        event: {
          kind: "thread-updated",
          thread: {
            id: "00000000-0000-4000-8000-000000000999",
            title: "Other",
            lifecycle: "active",
            providerInstanceId: "10000000-0000-4000-8000-000000000001",
            modelId: "model-a",
            researchEnabled: false,
            researchRouting: "automatic",
            personalityInstructions: "Be calm.",
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
        },
      })}\n`,
    ].join("");
    const fetch = vi.fn().mockResolvedValue(
      new Response(frames, {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      }),
    );
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });
    const collected: number[] = [];
    await expect(async () => {
      for await (const frame of client.subscribe(
        threadId as never,
        41,
        new AbortController().signal,
      )) {
        collected.push(frame.sequence);
      }
    }).rejects.toBeInstanceOf(FolderlessThreadClientFailure);
    expect(collected).toEqual([42]);

    const regressed = `${JSON.stringify({
      threadId,
      sequence: 41,
      event: {
        kind: "thread-updated",
        thread: {
          id: threadId,
          title: "Replay",
          lifecycle: "active",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          researchEnabled: false,
          researchRouting: "automatic",
          personalityInstructions: "Be calm.",
          version: 2,
          createdAt: now,
          updatedAt: now,
        },
      },
    })}\n`;
    const regressedFetch = vi.fn().mockResolvedValue(
      new Response(regressed, {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      }),
    );
    const regressedClient = createFolderlessThreadClient({
      baseUrl,
      fetch: regressedFetch,
      windowCapability: capability,
    });
    await expect(async () => {
      for await (const frame of regressedClient.subscribe(
        threadId as never,
        41,
        new AbortController().signal,
      )) {
        void frame;
      }
    }).rejects.toBeInstanceOf(FolderlessThreadClientFailure);

    const duplicateFetch = vi.fn().mockResolvedValue(
      new Response(
        `${frames}${JSON.stringify({
          threadId,
          sequence: 42,
          event: JSON.parse(frames.split("\n")[0]!).event,
        })}\n`,
        { status: 200, headers: { "content-type": "application/x-ndjson" } },
      ),
    );
    const duplicateClient = createFolderlessThreadClient({
      baseUrl,
      fetch: duplicateFetch,
      windowCapability: capability,
    });
    await expect(async () => {
      for await (const frame of duplicateClient.subscribe(
        threadId as never,
        41,
        new AbortController().signal,
      )) {
        void frame;
      }
    }).rejects.toBeInstanceOf(FolderlessThreadClientFailure);

    const oversizedFetch = vi.fn().mockResolvedValue(
      new Response(`${"x".repeat(MAX_FOLDERLESS_NDJSON_LINE_BYTES + 1)}\n`, {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      }),
    );
    const oversizedClient = createFolderlessThreadClient({
      baseUrl,
      fetch: oversizedFetch,
      windowCapability: capability,
    });
    await expect(async () => {
      for await (const frame of oversizedClient.subscribe(
        threadId as never,
        41,
        new AbortController().signal,
      )) {
        void frame;
      }
    }).rejects.toBeInstanceOf(FolderlessThreadClientFailure);

    const multibyteChar = "\u00e9";
    const multibyteLine = `${multibyteChar.repeat(Math.floor(MAX_FOLDERLESS_NDJSON_LINE_BYTES / 2) + 1)}\n`;
    expect(multibyteLine.length).toBeLessThan(MAX_FOLDERLESS_NDJSON_LINE_BYTES);
    const multibyteFetch = vi.fn().mockResolvedValue(
      new Response(multibyteLine, {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      }),
    );
    const multibyteClient = createFolderlessThreadClient({
      baseUrl,
      fetch: multibyteFetch,
      windowCapability: capability,
    });
    await expect(async () => {
      for await (const frame of multibyteClient.subscribe(
        threadId as never,
        41,
        new AbortController().signal,
      )) {
        void frame;
      }
    }).rejects.toBeInstanceOf(FolderlessThreadClientFailure);
  });

  it("cancels the response reader on abort and early consumer return", async () => {
    let cancelCount = 0;
    const frameLine = `${JSON.stringify({
      threadId,
      sequence: 42,
      event: {
        kind: "thread-updated",
        thread: {
          id: threadId,
          title: "Replay",
          lifecycle: "active",
          providerInstanceId: "10000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          researchEnabled: false,
          researchRouting: "automatic",
          personalityInstructions: "Be calm.",
          version: 2,
          createdAt: now,
          updatedAt: now,
        },
      },
    })}\n`;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(frameLine));
      },
      cancel() {
        cancelCount += 1;
      },
    });
    const fetch = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      }),
    );
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });
    const controller = new AbortController();
    const sequences: number[] = [];
    const task = (async () => {
      for await (const frame of client.subscribe(threadId as never, 41, controller.signal)) {
        sequences.push(frame.sequence);
        break;
      }
    })();
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    await task.catch(() => undefined);
    expect(sequences).toEqual([42]);
    expect(cancelCount).toBeGreaterThan(0);
  });

  it("cancels a response reader when abort happens during a blocked read", async () => {
    let cancelCount = 0;
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
      },
      pull() {
        return new Promise(() => undefined);
      },
      cancel() {
        cancelCount += 1;
      },
    });
    const fetch = vi.fn().mockResolvedValue(
      new Response(stream, {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      }),
    );
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });
    const controller = new AbortController();
    const iterator = client
      .subscribe(threadId as never, 41, controller.signal)
      [Symbol.asyncIterator]();
    const pending = iterator.next();
    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();

    const outcome = await Promise.race([
      pending.then(() => "cancelled"),
      new Promise<string>((resolve) => setTimeout(() => resolve("blocked"), 100)),
    ]);
    if (outcome === "blocked") streamController?.close();
    await pending;
    expect(outcome).toBe("cancelled");
    expect(cancelCount).toBeGreaterThan(0);
  });

  it("accepts sparse ascending global sequences from interleaved journal writes", async () => {
    const body = [
      JSON.stringify({
        threadId,
        sequence: 42,
        event: {
          kind: "thread-updated",
          thread: {
            id: threadId,
            title: "Replay",
            lifecycle: "active",
            providerInstanceId: "10000000-0000-4000-8000-000000000001",
            modelId: "model-a",
            researchEnabled: false,
            researchRouting: "automatic",
            personalityInstructions: "Be calm.",
            version: 2,
            createdAt: now,
            updatedAt: now,
          },
        },
      }),
      JSON.stringify({
        threadId,
        sequence: 44,
        event: {
          kind: "thread-updated",
          thread: {
            id: threadId,
            title: "Replay",
            lifecycle: "active",
            providerInstanceId: "10000000-0000-4000-8000-000000000001",
            modelId: "model-a",
            researchEnabled: false,
            researchRouting: "automatic",
            personalityInstructions: "Be calm.",
            version: 3,
            createdAt: now,
            updatedAt: now,
          },
        },
      }),
    ].join("\n");
    const fetch = vi.fn().mockResolvedValue(
      new Response(`${body}\n`, {
        status: 200,
        headers: { "content-type": "application/x-ndjson" },
      }),
    );
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });
    const sequences: number[] = [];
    for await (const frame of client.subscribe(
      threadId as never,
      41,
      new AbortController().signal,
    )) {
      sequences.push(frame.sequence);
    }
    expect(sequences).toEqual([42, 44]);
  });
  it("asks for compaction outcomes on the thread's stream and decodes one", async () => {
    const compaction = {
      status: "failed",
      compactionId: "00000000-0000-4000-8000-0000000008c1",
      executor: {
        kind: "host",
        providerInstanceId: "10000000-0000-4000-8000-000000000001",
        modelId: "model-a",
      },
      reason: "summary-failed",
      sessionMayHaveChanged: false,
      failedAt: now,
    } as const;
    const fetch = vi.fn().mockResolvedValue(
      new Response(
        `${JSON.stringify({
          threadId,
          sequence: 42,
          event: { kind: "compaction-settled", threadId, compaction },
        })}\n`,
        { status: 200, headers: { "content-type": "application/x-ndjson" } },
      ),
    );
    const client = createFolderlessThreadClient({ baseUrl, fetch, windowCapability: capability });
    const events = [];
    for await (const frame of client.subscribe(
      threadId as never,
      41,
      new AbortController().signal,
    )) {
      events.push(frame.event);
    }
    expect(events).toEqual([{ kind: "compaction-settled", threadId, compaction }]);
    const requested = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(requested.searchParams.get("compaction")).toBe("1");
  });
});
