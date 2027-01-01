import { describe, expect, it, vi } from "vitest";
import type { CodeCheckoutId, CodeRelativePath, ThreadId } from "@octant/contracts";
import {
  createCodeFileListingClient,
  CodeFileListingClientFailure,
  isRefusedCodeFileWatch,
} from "./codeFileListingClient";

const capability = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const threadId = "00000000-0000-4000-8000-000000000903" as ThreadId;
const checkoutId = "00000000-0000-4000-8000-000000000902" as CodeCheckoutId;

const listedResult = {
  status: "listed",
  listing: {
    kind: "code-file-listing",
    threadId,
    checkoutId,
    entries: [{ kind: "directory", path: "apps" }],
    truncated: false,
    observedAt: "2026-08-14T08:00:00.000Z",
  },
};

function client(fetchImpl: typeof globalThis.fetch) {
  return createCodeFileListingClient({
    baseUrl: "http://127.0.0.1:4319",
    fetch: fetchImpl,
    windowCapability: capability,
  });
}

describe("code file listing client", () => {
  it("multiplexes sixteen extra folders and duplicate panes through one connection", async () => {
    let output: ReadableStreamDefaultController<Uint8Array> | undefined;
    const fetchImpl = vi.fn(
      async (_input: RequestInfo | URL) =>
        new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              output = controller;
            },
          }),
        ),
    );
    const shared = client(fetchImpl);
    const folders = [
      undefined,
      ...Array.from({ length: 16 }, (_, index) => `/approved/folder-${index}`),
      undefined,
    ];
    const signals = folders.map(() => new AbortController());
    const streams = folders.map((folder, index) =>
      shared.watch(
        { threadId, checkoutId, ...(folder === undefined ? {} : { folder }) },
        signals[index]?.signal ?? AbortSignal.abort(),
      ),
    );
    const initial = await Promise.all(streams.map((stream) => stream.next()));
    expect(initial.every((frame) => frame.value?.truncated)).toBe(true);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const url = new URL(String(fetchImpl.mock.calls[0]?.[0]));
    expect(JSON.parse(url.searchParams.get("folders") ?? "[]")).toHaveLength(17);
    const target = streams[16];
    if (target === undefined) throw new Error("Missing fixture reader");
    const next = target.next();
    output?.enqueue(
      new TextEncoder().encode(
        `${JSON.stringify({ kind: "code-file-change", threadId, checkoutId, folder: folders[16], paths: ["changed.txt"], truncated: false, observedAt: "2026-11-06T12:00:00.000Z" })}\n`,
      ),
    );
    expect((await next).value).toMatchObject({ folder: folders[16], paths: ["changed.txt"] });
    signals[0]?.abort();
    await streams[0]?.return(undefined);
    expect(fetchImpl).toHaveBeenCalledOnce();
    for (const signal of signals) signal.abort();
    await Promise.all(streams.map((stream) => stream.return(undefined)));
  });
  it("requests the listing for a thread checkout and decodes it", async () => {
    const fetchImpl = vi.fn(async () => Response.json(listedResult));
    const result = await client(fetchImpl as unknown as typeof globalThis.fetch).list({
      threadId,
      checkoutId,
    });

    expect(result.status).toBe("listed");
    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    expect(url).toContain("/api/code/files/listing?");
    expect(url).toContain(`threadId=${String(threadId)}`);
    expect(url).toContain(`checkoutId=${String(checkoutId)}`);
  });

  it("uses a root listing and retries the same checkout on an older host", async () => {
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) =>
      String(url).includes("rootOnly=1")
        ? new Response(null, { status: 400 })
        : Response.json(listedResult),
    );
    const result = await client(fetchImpl as unknown as typeof globalThis.fetch).list({
      threadId,
      checkoutId,
      rootOnly: true,
    });
    expect(result.status).toBe("listed");
    const urls = fetchImpl.mock.calls.map(([url]) => String(url));
    expect(urls).toHaveLength(2);
    expect(urls[0]).toBe(String(urls[1]) + "&rootOnly=1");
    expect(urls[1]).toContain("threadId=" + threadId + "&checkoutId=" + checkoutId);
  });

  it("does not retry a refused root listing", async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 403 }));
    await expect(
      client(fetchImpl as unknown as typeof globalThis.fetch).list({
        threadId,
        checkoutId,
        rootOnly: true,
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("passes a subdirectory through when one is requested", async () => {
    const fetchImpl = vi.fn(async () => Response.json(listedResult));
    await client(fetchImpl as unknown as typeof globalThis.fetch).list({
      threadId,
      checkoutId,
      directory: "apps/web" as CodeRelativePath,
    });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toContain("directory=apps%2Fweb");
  });

  it("returns a typed failure result rather than throwing", async () => {
    const failed = {
      status: "failed",
      failure: { category: "unavailable", message: "File listing is unavailable." },
    };
    const result = await client(
      vi.fn(async () => Response.json(failed)) as unknown as typeof globalThis.fetch,
    ).list({ threadId, checkoutId });
    expect(result).toEqual(failed);
  });

  it("surfaces the server message on an HTTP failure", async () => {
    const failing = vi.fn(async () =>
      Response.json({ message: "Code request is unauthorized." }, { status: 401 }),
    );
    await expect(
      client(failing as unknown as typeof globalThis.fetch).list({ threadId, checkoutId }),
    ).rejects.toMatchObject({ status: 401, message: "Code request is unauthorized." });
  });

  it("shares requests by watch depth and keeps the recursive checkout separate", async () => {
    const fetchImpl = vi.fn(
      async (_url: RequestInfo | URL) => new Response(new ReadableStream<Uint8Array>()),
    );
    const shared = client(fetchImpl as unknown as typeof globalThis.fetch);
    const abort = new AbortController();
    const streams = [true, true, false].map((rootOnly) =>
      shared.watch({ threadId, checkoutId, rootOnly }, abort.signal),
    );
    try {
      const initial = await Promise.all(streams.map((stream) => stream.next()));
      expect(initial.every((frame) => frame.value?.truncated)).toBe(true);
      const urls = fetchImpl.mock.calls.map(([url]) => new URL(String(url)));
      expect(urls.map((url) => url.searchParams.get("rootOnly"))).toEqual(["1", null]);
    } finally {
      abort.abort();
      await Promise.all(streams.map((stream) => stream.return(undefined)));
    }
  });

  it("retries root watches on HTTP 400 only, with the same checkout and capability", async () => {
    const fetchImpl = vi.fn(
      async (_url: RequestInfo | URL, _options?: RequestInit) => new Response("", { status: 403 }),
    );
    fetchImpl.mockResolvedValueOnce(new Response("", { status: 400 }));
    const shared = client(fetchImpl as unknown as typeof globalThis.fetch);
    const open = () =>
      shared.watch({ threadId, checkoutId, rootOnly: true }, new AbortController().signal).next();
    await expect(open()).rejects.toMatchObject({ status: 403 });
    const urls = fetchImpl.mock.calls.map(([url]) => String(url));
    expect(urls).toHaveLength(2);
    expect(urls[0]).toBe(String(urls[1]) + "&rootOnly=1");
    expect(urls[1]).toContain(
      "/api/code/files/watch?threadId=" + threadId + "&checkoutId=" + checkoutId,
    );
    for (const [, options] of fetchImpl.mock.calls) {
      expect(options?.headers).toEqual({ "x-octant-window-capability": capability });
    }
    await expect(open()).rejects.toMatchObject({ status: 403 });
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it("asks the host to watch an extra folder by its absolute path", async () => {
    const fetchImpl = vi.fn(async () => new Response("", { status: 200 }));
    await client(fetchImpl as unknown as typeof globalThis.fetch)
      .watch({ threadId, checkoutId, folder: "/Users/me/notes" }, new AbortController().signal)
      .next();

    const url = new URL(String((fetchImpl.mock.calls[0] as unknown as [string])[0]));
    expect(url.searchParams.get("folder")).toBe("/Users/me/notes");
  });

  it("tells a refused watch apart from a dropped one", async () => {
    const unauthorized = new Response("", { status: 401 });
    const unavailable = new Response("", { status: 503 });
    const dropped = new Response("", { status: 200 });
    const controller = new AbortController();

    const refusal = await client((async () => unauthorized) as unknown as typeof globalThis.fetch)
      .watch({ threadId, checkoutId }, controller.signal)
      .next()
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    // The host said no. Reopening the watch would only be refused again, so
    // the caller has to be able to see that rather than reconnect forever.
    expect(refusal).toBeInstanceOf(CodeFileListingClientFailure);
    expect(isRefusedCodeFileWatch(refusal)).toBe(true);
    expect((refusal as CodeFileListingClientFailure).status).toBe(401);

    const missing = await client((async () => unavailable) as unknown as typeof globalThis.fetch)
      .watch({ threadId, checkoutId }, controller.signal)
      .next()
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(isRefusedCodeFileWatch(missing)).toBe(true);
    expect((missing as CodeFileListingClientFailure).status).toBe(503);

    // The same status, from a host that has not looked at the checkout yet: it
    // can open the watch a moment later.
    const waiting = await client((async () =>
      Response.json(
        { category: "waiting", message: "Checkout is unavailable." },
        { status: 503 },
      )) as unknown as typeof globalThis.fetch)
      .watch({ threadId, checkoutId }, controller.signal)
      .next()
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(waiting).toBeInstanceOf(CodeFileListingClientFailure);
    expect(isRefusedCodeFileWatch(waiting)).toBe(false);

    // A stream that opened and ended is an ordinary drop, unchanged.
    const stream = client((async () => dropped) as unknown as typeof globalThis.fetch).watch(
      { threadId, checkoutId },
      controller.signal,
    );
    expect((await stream.next()).value).toMatchObject({ truncated: true, paths: [] });
    const drop = await stream.next();
    expect(drop.done).toBe(true);
    expect(isRefusedCodeFileWatch(drop.value)).toBe(false);
  });

  it("refuses a base URL that is not loopback", () => {
    expect(() =>
      createCodeFileListingClient({
        baseUrl: "https://example.com",
        fetch: globalThis.fetch,
        windowCapability: capability,
      }),
    ).toThrow(CodeFileListingClientFailure);
  });
});
