import { describe, expect, it, vi } from "vitest";
import { createRequestCoordinator } from "./requestCoordinator";

describe("createRequestCoordinator", () => {
  it("delivers each terminal reader live output before the shell stops", async () => {
    const streams: ReadableStreamDefaultController<Uint8Array>[] = [];
    const signals: (AbortSignal | null | undefined)[] = [];
    const fetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      signals.push(init?.signal);
      return new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            streams.push(controller);
            controller.enqueue(new TextEncoder().encode("prompt\n"));
          },
        }),
        { headers: { "content-type": "application/x-ndjson" } },
      );
    });
    const coordinated = createRequestCoordinator({ fetch: fetch as typeof globalThis.fetch });
    const first = new AbortController();
    const second = new AbortController();
    const output: string[] = [];
    const url = "http://127.0.0.1/api/code/terminals/live?terminalId=shell";
    const reads = [first, second].map(async (controller) => {
      const response = await coordinated(url, { signal: controller.signal });
      const reader = response.body!.getReader();
      try {
        const frame = await reader.read();
        output.push(new TextDecoder().decode(frame.value));
      } finally {
        reader.releaseLock();
      }
    });
    try {
      await vi.waitFor(() => expect(output).toEqual(["prompt\n", "prompt\n"]));
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(signals).toEqual([first.signal, second.signal]);
      first.abort();
      expect(signals[0]?.aborted).toBe(true);
      expect(signals[1]?.aborted).toBe(false);
    } finally {
      // Closing here lets a buffering regression settle instead of leaking
      // pending reads after the assertion that output arrived while open.
      for (const stream of streams) stream.close();
      await Promise.all(reads);
    }
  });

  it("keeps the live browser fetch bound to its realm", async () => {
    const original = globalThis.fetch;
    try {
      const realmFetch = vi.fn(function (this: unknown) {
        if (this !== globalThis) throw new TypeError("Illegal invocation");
        return Promise.resolve(Response.json({ ok: true }));
      }) as unknown as typeof globalThis.fetch;
      globalThis.fetch = realmFetch;
      const coordinated = createRequestCoordinator({ fetch: globalThis.fetch });

      await expect(coordinated("http://127.0.0.1/api/code/navigation")).resolves.toMatchObject({
        status: 200,
      });
    } finally {
      globalThis.fetch = original;
    }
  });

  it("rejects concurrency settings that could deadlock reads", () => {
    const fetch = vi.fn() as unknown as typeof globalThis.fetch;

    expect(() => createRequestCoordinator({ fetch, maxConcurrent: 0 })).toThrow(
      "Request concurrency must be positive.",
    );
    expect(() => createRequestCoordinator({ fetch, maxBackground: 0 })).toThrow(
      "Background request concurrency must be positive.",
    );
  });

  it("coalesces simultaneous identical reads and gives each caller its own response", async () => {
    const release = deferred<Response>();
    const fetch = vi.fn(() => release.promise);
    const coordinated = createRequestCoordinator({ fetch: fetch as typeof globalThis.fetch });

    const first = coordinated("http://127.0.0.1/api/code/navigation");
    const second = coordinated("http://127.0.0.1/api/code/navigation");
    expect(fetch).toHaveBeenCalledOnce();
    const response = Response.json({ value: 1 });
    const bodyRead = vi.spyOn(response, "arrayBuffer");
    release.resolve(response);

    await expect((await first).json()).resolves.toEqual({ value: 1 });
    await expect((await second).json()).resolves.toEqual({ value: 1 });
    expect(bodyRead).toHaveBeenCalledOnce();
  });

  it("coalesces identical conversation evidence batches as foreground reads", async () => {
    const release = deferred<Response>();
    const fetch = vi.fn(() => release.promise);
    const coordinated = createRequestCoordinator({ fetch: fetch as typeof globalThis.fetch });
    const init = {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ threadId: "thread", items: [] }),
    };

    const first = coordinated("http://127.0.0.1/api/code/evidence/batch", init);
    const second = coordinated("http://127.0.0.1/api/code/evidence/batch", init);
    expect(fetch).toHaveBeenCalledOnce();
    release.resolve(Response.json({ threadId: "thread", items: [] }));

    await expect((await first).json()).resolves.toMatchObject({ threadId: "thread" });
    await expect((await second).json()).resolves.toMatchObject({ threadId: "thread" });
  });

  it("coalesces identical schema-declared POST queries without treating mutations as reads", async () => {
    const boardRelease = deferred<Response>();
    const fetch = vi.fn((input: RequestInfo | URL) =>
      String(input).endsWith("/api/work/board")
        ? boardRelease.promise
        : Promise.resolve(Response.json({ status: "accepted" })),
    );
    const coordinated = createRequestCoordinator({ fetch: fetch as typeof globalThis.fetch });
    const query = { method: "POST", body: JSON.stringify({ projectId: "project" }) };

    const first = coordinated("http://127.0.0.1/api/work/board", query);
    const second = coordinated("http://127.0.0.1/api/work/board", query);
    const mutation = coordinated("http://127.0.0.1/api/work/threads/commands", query);
    expect(fetch).toHaveBeenCalledTimes(2);
    boardRelease.resolve(Response.json({ cards: [] }));

    await Promise.all([first, second, mutation]);
    expect(
      fetch.mock.calls.filter(([input]) => String(input).endsWith("/api/work/board")),
    ).toHaveLength(1);
  });

  it("starts a foreground transcript before queued background observations", async () => {
    const active = deferred<Response>();
    const fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      return url.endsWith("/first") ? active.promise : Promise.resolve(new Response(url));
    });
    const coordinated = createRequestCoordinator({
      fetch: fetch as typeof globalThis.fetch,
      maxConcurrent: 1,
    });

    const first = coordinated("http://127.0.0.1/api/code/first");
    const background = coordinated("http://127.0.0.1/api/code/navigation");
    const foreground = coordinated("http://127.0.0.1/api/code/threads/thread/conversation");
    active.resolve(new Response("first"));
    await first;
    await foreground;
    await background;

    expect(fetch.mock.calls.map(([input]) => String(input))).toEqual([
      "http://127.0.0.1/api/code/first",
      "http://127.0.0.1/api/code/threads/thread/conversation",
      "http://127.0.0.1/api/code/navigation",
    ]);
  });

  it("prioritizes navigation refreshes ahead of queued background reads while staying behind foreground reads", async () => {
    const active = deferred<Response>();
    const fetch = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      return url.endsWith("/first") ? active.promise : Promise.resolve(new Response(url));
    });
    const coordinated = createRequestCoordinator({
      fetch: fetch as typeof globalThis.fetch,
      maxConcurrent: 1,
      maxBackground: 1,
    });

    const first = coordinated("http://127.0.0.1/api/code/first");
    const followUp = coordinated("http://127.0.0.1/api/code/threads/thread-1/follow-up");
    const batchFollowUps = coordinated("http://127.0.0.1/api/code/follow-ups");
    const navigation = coordinated("http://127.0.0.1/api/code/navigation");
    const foreground = coordinated("http://127.0.0.1/api/code/threads/thread-1/conversation");
    active.resolve(new Response("first"));
    await Promise.all([first, followUp, batchFollowUps, navigation, foreground]);

    expect(fetch.mock.calls.map(([input]) => String(input))).toEqual([
      "http://127.0.0.1/api/code/first",
      "http://127.0.0.1/api/code/threads/thread-1/conversation",
      "http://127.0.0.1/api/code/navigation",
      "http://127.0.0.1/api/code/threads/thread-1/follow-up",
      "http://127.0.0.1/api/code/follow-ups",
    ]);
  });

  it("does not start a queued read after its only caller aborts", async () => {
    const active = deferred<Response>();
    const fetch = vi.fn((input: RequestInfo | URL) =>
      String(input).endsWith("/first")
        ? active.promise
        : Promise.resolve(new Response("unexpected")),
    );
    const coordinated = createRequestCoordinator({
      fetch: fetch as typeof globalThis.fetch,
      maxConcurrent: 1,
    });
    const controller = new AbortController();

    const first = coordinated("http://127.0.0.1/api/code/first");
    const queued = coordinated("http://127.0.0.1/api/code/second", {
      signal: controller.signal,
    });
    expect(fetch).toHaveBeenCalledOnce();
    controller.abort();
    await expect(queued).rejects.toMatchObject({ name: "AbortError" });

    active.resolve(new Response("first"));
    await first;
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("keeps a shared Request read alive while another caller still needs it", async () => {
    const release = deferred<Response>();
    const fetch = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const signal = init?.signal ?? (input instanceof Request ? input.signal : undefined);
      return new Promise<Response>((resolve, reject) => {
        const abort = () => reject(new DOMException("The request was aborted.", "AbortError"));
        if (signal?.aborted === true) {
          abort();
          return;
        }
        signal?.addEventListener("abort", abort, { once: true });
        release.promise.then((response) => {
          signal?.removeEventListener("abort", abort);
          resolve(response);
        }, reject);
      });
    });
    const coordinated = createRequestCoordinator({ fetch: fetch as typeof globalThis.fetch });
    const controller = new AbortController();
    const url = "http://127.0.0.1/api/code/navigation";

    const cancelled = coordinated(new Request(url, { signal: controller.signal }));
    const remaining = coordinated(url);
    expect(fetch).toHaveBeenCalledOnce();
    controller.abort();
    await expect(cancelled).rejects.toMatchObject({ name: "AbortError" });

    release.resolve(Response.json({ value: 1 }));
    await expect((await remaining).json()).resolves.toEqual({ value: 1 });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("coalesces unauthorized renewal without replaying mutations", async () => {
    const renew = deferred<void>();
    const onUnauthorized = vi.fn(() => renew.promise);
    const fetch = vi.fn(async () => new Response(null, { status: 401 }));
    const coordinated = createRequestCoordinator({
      fetch: fetch as typeof globalThis.fetch,
      onUnauthorized,
    });

    const first = coordinated("http://127.0.0.1/api/code/commands", { method: "POST" });
    const second = coordinated("http://127.0.0.1/api/work/turns", { method: "POST" });
    await Promise.resolve();
    expect(onUnauthorized).toHaveBeenCalledOnce();
    renew.resolve();

    await expect(first).resolves.toMatchObject({ status: 401 });
    await expect(second).resolves.toMatchObject({ status: 401 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("returns the original unauthorized response when renewal itself fails", async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 401 }));
    const coordinated = createRequestCoordinator({
      fetch: fetch as typeof globalThis.fetch,
      onUnauthorized: () => {
        throw new Error("host is restarting");
      },
    });

    await expect(coordinated("http://127.0.0.1/api/code/navigation")).resolves.toMatchObject({
      status: 401,
    });
  });

  it("does not buffer long-lived /stream responses through singleflight", async () => {
    let closeStream!: () => void;
    const fetch = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode("event: open\n\n"));
              closeStream = () => controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "text/event-stream" } },
        ),
    );
    const coordinated = createRequestCoordinator({
      fetch: fetch as typeof globalThis.fetch,
    });

    const response = await coordinated("http://127.0.0.1/api/agent-runs/conversation/stream");
    expect(response.status).toBe(200);
    expect(response.body).not.toBeNull();
    closeStream();
  });

  it("streams binary downloads directly without buffering the whole payload in RAM", async () => {
    let closeClip!: () => void;
    const fetch = vi.fn(
      async () =>
        new Response(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array([1, 2, 3, 4]));
              closeClip = () => controller.close();
            },
          }),
          { status: 200, headers: { "content-type": "video/mp4" } },
        ),
    );
    const coordinated = createRequestCoordinator({
      fetch: fetch as typeof globalThis.fetch,
    });

    const response = await coordinated("http://127.0.0.1/api/video/clip?id=clip-1");
    expect(response.status).toBe(200);
    expect(response.body).not.toBeNull();
    closeClip();
  });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}
