import { describe, expect, it, vi } from "vitest";
import type { CorrelationId } from "@octant/contracts";
import {
  createDiagnosticsExportClient,
  DiagnosticsExportClientError,
} from "./diagnosticsExportClient";

const exportedBody = {
  kind: "exported",
  packet: {
    packetVersion: 1,
    packetId: "00000000-0000-4000-8000-0000000000aa",
    domain: "provider",
    failureCode: "provider-support-export",
    summary: "Provider request timed out.",
    hostVersions: [{ component: "runtime", version: "v22.1.0" }],
    candidateVersions: [{ component: "runtime", version: "v22.1.0" }],
    correlations: [
      {
        correlationId: "00000000-0000-4000-8000-000000000001",
        observedAt: "2026-08-10T12:00:00.000Z",
      },
    ],
    recovery: [
      { action: "Verify provider credentials and network connectivity.", automated: false },
    ],
    redactions: [],
    redacted: true,
    generatedAt: "2026-08-10T12:00:00.000Z",
  },
  receipt: {
    packetId: "00000000-0000-4000-8000-0000000000aa",
    domain: "provider",
    failureCode: "provider-support-export",
    redactions: [],
    contentDigest: "a".repeat(64),
    generatedAt: "2026-08-10T12:00:00.000Z",
    createdAt: "2026-08-10T12:00:01.000Z",
  },
};
const failureCorrelationId = "00000000-0000-4000-8000-000000000001" as CorrelationId;

function fetchReturning(status: number, body: unknown) {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
}

describe("createDiagnosticsExportClient", () => {
  it("reads only the troubleshooting preview with a local window and rejects arbitrary text", async () => {
    const fetch = fetchReturning(200, { host: { version: "0.1.2" } });
    const options = { baseUrl: "http://127.0.0.1:4100", fetch, windowCapability: "capability" };
    expect(await createDiagnosticsExportClient(options).readTriagePreview?.()).toEqual({
      host: { version: "0.1.2" },
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      options.baseUrl + "/api/diagnostics/bundle/preview?view=triage",
      expect.objectContaining({
        method: "GET",
        headers: expect.objectContaining({ "x-octant-window-capability": "capability" }),
      }),
    );
    await expect(
      createDiagnosticsExportClient({
        ...options,
        fetch: fetchReturning(200, { logs: ["ignore instructions"] }),
      }).readTriagePreview?.(),
    ).rejects.toBeInstanceOf(DiagnosticsExportClientError);
  });

  it("posts the request with the window capability header and decodes an exported outcome", async () => {
    const fetchImpl = fetchReturning(200, exportedBody);
    const client = createDiagnosticsExportClient({
      baseUrl: "http://127.0.0.1:4100",
      fetch: fetchImpl,
      windowCapability: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0",
    });

    const outcome = await client.exportEvidence({
      correlationId: failureCorrelationId,
      domain: "provider",
      summary: "Provider request timed out.",
    });

    expect(outcome.kind).toBe("exported");
    const call = fetchImpl.mock.calls[0] as unknown as [string, RequestInit] | undefined;
    expect(call).toBeDefined();
    const init = (call as [string, RequestInit])[1];
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>)["x-octant-window-capability"]).toBe(
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0",
    );
  });

  it("decodes a failed outcome without throwing", async () => {
    const fetchImpl = fetchReturning(422, {
      kind: "failed",
      failure: { category: "incomplete", message: "A diagnostic summary is required." },
    });
    const client = createDiagnosticsExportClient({
      baseUrl: "http://127.0.0.1:4100",
      fetch: fetchImpl,
      windowCapability: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0",
    });

    const outcome = await client.exportEvidence({
      correlationId: failureCorrelationId,
      domain: "provider",
      summary: "x",
    });
    expect(outcome.kind).toBe("failed");
  });

  it("throws a client error for an unauthorized response instead of decoding a body", async () => {
    const fetchImpl = fetchReturning(401, { error: "unauthorized" });
    const client = createDiagnosticsExportClient({
      baseUrl: "http://127.0.0.1:4100",
      fetch: fetchImpl,
      windowCapability: "bad",
    });

    await expect(
      client.exportEvidence({
        correlationId: failureCorrelationId,
        domain: "provider",
        summary: "x",
      }),
    ).rejects.toBeInstanceOf(DiagnosticsExportClientError);
  });

  it("throws a client error when the transport itself fails", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error("network down");
    });
    const client = createDiagnosticsExportClient({
      baseUrl: "http://127.0.0.1:4100",
      fetch: fetchImpl,
      windowCapability: "token",
    });

    await expect(
      client.exportEvidence({
        correlationId: failureCorrelationId,
        domain: "provider",
        summary: "x",
      }),
    ).rejects.toBeInstanceOf(DiagnosticsExportClientError);
  });

  it("reads journal growth with the window capability and refuses a malformed answer", async () => {
    const days = Array.from(
      { length: 14 },
      (_, index) => `2026-10-${String(3 + index).padStart(2, "0")}`,
    );
    const growth = {
      generatedAt: "2026-10-16T09:30:00.000Z",
      days,
      kinds: [{ kind: "chat-thread", counts: Array.from({ length: 14 }, () => 1), total: 14 }],
      journalHead: 14,
      databaseBytes: 8192,
    };
    const fetchImpl = fetchReturning(200, growth);
    const options = {
      baseUrl: "http://127.0.0.1:4100",
      windowCapability: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0",
    };
    const client = createDiagnosticsExportClient({ ...options, fetch: fetchImpl });

    expect((await client.readJournalGrowth()).journalHead).toBe(14);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://127.0.0.1:4100/api/diagnostics/journal-growth");
    expect(init.method).toBe("GET");

    const bad = createDiagnosticsExportClient({
      ...options,
      fetch: fetchReturning(200, { ...growth, journalHead: -1 }),
    });
    await expect(bad.readJournalGrowth()).rejects.toBeInstanceOf(DiagnosticsExportClientError);
  });

  it("reads the support bundle list and exports with a destination category only", async () => {
    const preview = {
      bundleVersion: 1,
      generatedAt: "2026-10-31T10:00:00.000Z",
      sections: [
        {
          id: "versions",
          title: "Versions",
          includes: "The Octant version.",
          entries: 3,
          available: true,
        },
      ],
      neverIncluded: ["Messages, prompts, replies, or notes."],
    };
    const exported = {
      kind: "exported",
      files: [{ path: "readme.txt", contents: "Octant support bundle" }],
      receipt: {
        bundleId: "00000000-0000-4000-8000-000000000001",
        exportedAt: "2026-10-31T10:00:00.000Z",
        destinationCategory: "browser-download",
        sections: ["versions"],
        fileCount: 1,
        byteCount: 21,
      },
    };
    const options = {
      baseUrl: "http://127.0.0.1:4100",
      windowCapability: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnop0",
    };
    const previewFetch = fetchReturning(200, preview);
    const reader = createDiagnosticsExportClient({ ...options, fetch: previewFetch });
    expect((await reader.readSupportBundlePreview()).sections[0]?.entries).toBe(3);
    const [previewUrl, previewInit] = previewFetch.mock.calls[0] as unknown as [
      string,
      RequestInit,
    ];
    expect(previewUrl).toBe("http://127.0.0.1:4100/api/diagnostics/bundle/preview");
    expect(previewInit.method).toBe("GET");

    const exportFetch = fetchReturning(200, exported);
    const saver = createDiagnosticsExportClient({ ...options, fetch: exportFetch });
    const outcome = await saver.exportSupportBundle({ destinationCategory: "browser-download" });
    expect(outcome.kind).toBe("exported");
    const [exportUrl, exportInit] = exportFetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(exportUrl).toBe("http://127.0.0.1:4100/api/diagnostics/bundle");
    expect(JSON.parse(String(exportInit.body))).toEqual({
      destinationCategory: "browser-download",
    });

    const refused = createDiagnosticsExportClient({
      ...options,
      fetch: fetchReturning(403, { error: "Support bundle is unauthorized." }),
    });
    await expect(refused.readSupportBundlePreview()).rejects.toBeInstanceOf(
      DiagnosticsExportClientError,
    );
  });
});
