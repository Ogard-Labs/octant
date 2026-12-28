import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { describe, expect, it, vi } from "vitest";
import { decodeBrowserDownloadsResponse } from "@octant/contracts";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { canPreviewDownload, readDownloadPreview } from "./browserDownloadPreview";

const threadId = "11111111-1111-4111-8111-111111111111";
const checkoutId = "22222222-2222-4222-8222-222222222222";
const projectId = "33333333-3333-4333-8333-333333333333";
const fileId = "44444444-4444-4444-8444-444444444444";
const contentId = "55555555-5555-4555-8555-555555555555";
const hostId = "66666666-6666-4666-8666-666666666666";
const observedAt = "2026-11-20T10:00:00.000Z";
const sha256 = "a".repeat(64);
const path = "downloads/report.txt";
const code = { mode: THREAD_ROUTE.checkout, threadId, checkoutId } as const;
const work = { mode: THREAD_ROUTE.folder, threadId, projectId } as const;
const listing = { threadId, directory: "downloads", truncated: false, observedAt };
const file = { kind: "file", path, byteLength: 5 };
const receipt = (overrides: Record<string, unknown> = {}) =>
  decodeBrowserDownloadsResponse({
    downloads: [
      {
        kind: "saved",
        origin: "https://example.com",
        threadId,
        path,
        sizeBytes: 5,
        savedAt: observedAt,
        mediaType: "text/plain",
        sha256,
        ...overrides,
      },
    ],
  }).downloads[0]!;

describe("opening a saved Browser download", () => {
  it("keeps selected roots, other threads, active formats and noncanonical paths location-only", async () => {
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>();
    for (const entry of [
      receipt({
        destination: {
          approvedFolderId: `folder_${"a".repeat(64)}`,
          label: "Invoices",
          pathBase: "selected-root",
        },
      }),
      receipt({ threadId: projectId }),
      receipt({ path: "downloads/../report.txt" }),
      receipt({ path: "downloads/private/report.txt" }),
      receipt({ path: "report.txt" }),
      receipt({ path: "downloads/page.html" }),
      receipt({ mediaType: "text/html" }),
      receipt({ path: "downloads/file.command" }),
      receipt({ sizeBytes: 0 }),
    ]) {
      expect(canPreviewDownload(entry, code)).toBe(false);
      const read = await readDownloadPreview(
        { hostId, authenticatedFetch },
        code,
        entry,
        new AbortController().signal,
      );
      expect(read.status).toBe("unavailable");
    }
    expect(authenticatedFetch).not.toHaveBeenCalled();
    const pdf = receipt({ path: "downloads/invoice.pdf", mediaType: "application/pdf" });
    expect(canPreviewDownload(pdf, code)).toBe(false);
    expect(canPreviewDownload(pdf, work)).toBe(true);
  });

  it("re-lists the Code checkout and fetches only matching, available file content", async () => {
    let availability: { status: string; reason?: string } = { status: "available" };
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(
      async ({ path }) => {
        if (path === "/api/code/files/listing")
          return Response.json({
            status: "listed",
            listing: {
              ...listing,
              kind: "code-file-listing",
              checkoutId,
              entries: [{ ...file, fileId, availability }],
            },
          });
        if (path === "/api/code/files/open")
          return Response.json({
            kind: "code-file-open-result",
            result: {
              status: "editable",
              fileId,
              metadata: {
                identity: { device: "1", inode: "3" },
                byteLength: 5,
                modifiedNanoseconds: "3",
                digest: sha256,
              },
              content: { contentId, byteLength: 5, digest: sha256 },
            },
          });
        return new Response("hello");
      },
    );
    const read = (digest: string) =>
      readDownloadPreview(
        { hostId, authenticatedFetch },
        code,
        receipt({ sha256: digest }),
        new AbortController().signal,
      );
    expect(await read(sha256)).toMatchObject({
      status: "ready-bytes",
      fileName: "report.txt",
      bytes: new TextEncoder().encode("hello"),
    });
    expect(authenticatedFetch.mock.calls.map(([req]) => req.path)).toEqual([
      "/api/code/files/listing",
      "/api/code/files/open",
      `/api/code/content/${contentId}`,
    ]);
    expect(authenticatedFetch.mock.calls[0]?.[0].query).toContain("directory=downloads");
    expect(authenticatedFetch.mock.calls[1]?.[0].query).toContain("path=downloads%2Freport.txt");
    authenticatedFetch.mockClear();
    expect((await read("b".repeat(64))).status).toBe("unavailable");
    expect(authenticatedFetch).toHaveBeenCalledTimes(2);
    authenticatedFetch.mockClear();
    availability = { status: "unavailable", reason: "not available" };
    expect((await read(sha256)).status).toBe("unavailable");
    expect(authenticatedFetch).toHaveBeenCalledTimes(1);
  });

  it("uses only the opaque Work target and rejects a replaced source before reading chunks", async () => {
    const preview = { targetId: fileId, opaqueRef: "opaque-ref-1" };
    const sourceVersion = { contentSha256: sha256, byteSize: 5, observedAt };
    const target = { hostId, projectId, ...preview, kind: "file", displayName: "report.txt" };
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(
      async ({ path }) => {
        if (path === "/api/work/files/listing")
          return Response.json({
            status: "listed",
            listing: {
              ...listing,
              kind: "work-file-listing",
              projectId,
              previewHostId: hostId,
              entries: [{ ...file, origin: "untouched", preview }],
            },
          });
        if (path === "/api/preview/open")
          return Response.json({
            kind: "ready",
            manifest: {
              target,
              sourceVersion,
              kind: "text",
              sniffedMediaType: "text/plain",
              byteSize: 5,
              fidelity: { level: "full" },
              capabilities: {
                canSearch: true,
                canSelect: true,
                canZoom: true,
                canRevealInFinder: true,
                canOpenExternally: true,
                canQuickLook: true,
                canEditInMonaco: false,
              },
              bounds: {},
              producedAt: observedAt,
            },
          });
        return Response.json({
          kind: "chunks",
          chunks: [
            {
              chunkId: contentId,
              targetId: fileId,
              sourceVersion,
              kind: "text",
              sequence: 1,
              isFinal: true,
              descriptor: { kind: "text", startLine: 1, endLine: 1 },
              payload: { kind: "text", text: "hello", encoding: "utf-8" },
            },
          ],
        });
      },
    );
    const read = (digest: string) =>
      readDownloadPreview(
        { hostId, authenticatedFetch },
        work,
        receipt({ sha256: digest }),
        new AbortController().signal,
      );
    expect(await read(sha256)).toMatchObject({
      status: "ready-bytes",
      fileName: "report.txt",
      bytes: new TextEncoder().encode("hello"),
    });
    expect(authenticatedFetch.mock.calls.map(([req]) => req.path)).toEqual([
      "/api/work/files/listing",
      "/api/preview/open",
      "/api/preview/chunks",
    ]);
    expect(JSON.parse(String(authenticatedFetch.mock.calls[1]?.[0].body))).toEqual({ target });
    authenticatedFetch.mockClear();
    expect((await read("b".repeat(64))).status).toBe("unavailable");
    expect(authenticatedFetch).toHaveBeenCalledTimes(2);
  });
});
