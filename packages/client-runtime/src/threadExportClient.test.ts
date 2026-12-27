import { THREAD_EXPORT_FORMAT } from "@octant/contracts/thread-export";
import { describe, expect, it, vi } from "vitest";
import {
  createThreadExportClient,
  shareMobileThreadSnapshot,
  ThreadExportClientError,
} from "./threadExportClient";

const threadId = "00000000-0000-4000-8000-000000000901";
const exportedBody = {
  kind: "exported",
  bundle: {
    octant: {
      format: THREAD_EXPORT_FORMAT,
      threadId,
      mode: "chat",
      title: "Launch plan",
      hostId: "local",
      version: 1,
      sequence: 1,
      generatedAt: "2026-08-19T12:00:00.000Z",
    },
    transcript: { entries: [], activeCount: 0, revisedCount: 0 },
    evidence: { artifacts: [], attachments: [], citations: [] },
    provenance: {
      mode: "chat",
      threadId,
      hostId: "local",
      providerInstanceId: "10000000-0000-4000-8000-000000000001",
      modelId: "model-a",
      createdAt: "2026-08-19T12:00:00.000Z",
      updatedAt: "2026-08-19T12:00:00.000Z",
    },
    omissions: [],
  },
};

function fetchReturning(status: number, body: unknown) {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
}

describe("a private copy asked for by a phone", () => {
  const request = { mode: "chat" as const, threadId };
  const share = (response: Response) => {
    const authenticatedFetch = vi.fn(async (_request: { readonly path: string }) => response);
    return {
      authenticatedFetch,
      answer: shareMobileThreadSnapshot(
        { hostId: "local", authenticatedFetch } as never,
        request as never,
      ),
    };
  };

  it("sends only the mode and thread and passes the computer's refusal on", async () => {
    const refusal = {
      kind: "denied",
      denialCode: "unavailable",
      message: "This thread has no messages to share.",
    };
    const { answer, authenticatedFetch } = share(Response.json(refusal));
    expect(await answer).toEqual(refusal);
    expect(authenticatedFetch).toHaveBeenCalledWith({
      method: "POST",
      path: "/api/threads/share-snapshot",
      body: JSON.stringify(request),
      contentType: "application/json",
    });
  });

  it("tells an older computer, a refused phone and a lost reply apart", async () => {
    expect(await share(new Response("", { status: 404 })).answer).toBe("update-host");
    expect(await share(new Response("", { status: 403 })).answer).toBe("not-allowed");
    await expect(share(new Response("", { status: 500 })).answer).rejects.toBeInstanceOf(
      ThreadExportClientError,
    );
  });
});

describe("a turn's tool-call records", () => {
  const request = {
    mode: "work" as const,
    threadId,
    turnId: "00000000-0000-4000-8000-000000000a01",
  };
  const client = (fetchImpl: typeof globalThis.fetch) =>
    createThreadExportClient({
      baseUrl: "http://127.0.0.1:4100",
      fetch: fetchImpl,
      windowCapability: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0",
    });

  it("posts the turn with the window capability and decodes its records", async () => {
    const record = {
      toolCallId: "call-1",
      toolName: "Bash",
      input: { text: "ls", truncated: false },
      recordedAt: "2026-08-19T12:00:00.000Z",
    };
    const fetchImpl = fetchReturning(200, { kind: "records", records: [record] });
    expect(await client(fetchImpl).readToolCallRecords(request)).toEqual({
      kind: "records",
      records: [record],
    });
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit] | undefined;
    if (call === undefined) throw new Error("expected a tool-call records request");
    expect(call[0]).toContain("/api/threads/tool-call-records");
    expect(JSON.parse(String(call[1].body))).toEqual(request);
  });

  it("answers a refusal as a value and throws on a response it cannot read", async () => {
    expect(
      await client(
        fetchReturning(401, { kind: "refused", reason: "unauthorized" }),
      ).readToolCallRecords(request),
    ).toEqual({ kind: "refused", reason: "unauthorized" });
    await expect(
      client(fetchReturning(200, { kind: "records" })).readToolCallRecords(request),
    ).rejects.toBeInstanceOf(ThreadExportClientError);
  });
});

describe("createThreadExportClient", () => {
  it("posts the request with the window capability and decodes the cut", async () => {
    const fetchImpl = fetchReturning(200, exportedBody);
    const client = createThreadExportClient({
      baseUrl: "http://127.0.0.1:4100",
      fetch: fetchImpl,
      windowCapability: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0",
    });

    const outcome = await client.exportThread({ mode: "chat", threadId });
    expect(outcome.kind).toBe("exported");
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit] | undefined;
    if (call === undefined) throw new Error("expected a thread export request");
    expect(call[0]).toContain("/api/threads/export");
    expect(new Headers(call[1].headers).get("x-octant-window-capability")).toBe(
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0",
    );
  });

  it("decodes a closed refusal without throwing", async () => {
    const client = createThreadExportClient({
      baseUrl: "http://127.0.0.1:4100",
      fetch: fetchReturning(404, { kind: "refused", reason: "not-found" }),
      windowCapability: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0",
    });
    await expect(client.exportThread({ mode: "chat", threadId })).resolves.toEqual({
      kind: "refused",
      reason: "not-found",
    });
  });

  it("fails closed when the host is unreachable", async () => {
    const client = createThreadExportClient({
      baseUrl: "http://127.0.0.1:4100",
      fetch: vi.fn(async () => {
        throw new Error("offline");
      }),
      windowCapability: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0",
    });
    await expect(client.exportThread({ mode: "chat", threadId })).rejects.toBeInstanceOf(
      ThreadExportClientError,
    );
  });
});
