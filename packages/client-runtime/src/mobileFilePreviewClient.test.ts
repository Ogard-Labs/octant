import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  loadMobileFolderlessCitedFilePreview,
  loadMobileCitedFilePreview,
  loadMobileCodeFilePreview,
  loadMobileSentAttachmentPreview,
  loadMobileThreadImageArtifactBytes,
  loadMobileWorkCitedFilePreview,
} from "./mobileFilePreviewClient";

const CHECKOUT_THREAD_ID = "11111111-1111-4111-8111-111111111111";
const CHECKOUT_ID = "22222222-2222-4222-8222-222222222222";
const FILE_ID = "33333333-3333-4333-8333-333333333333";
const CONTENT_ID = "44444444-4444-4444-8444-444444444444";
const DIGEST = "a".repeat(64);

describe("mobile file preview client", () => {
  it("opens an editable Code file and downloads its bytes through existing host routes", async () => {
    const fileBytes = new TextEncoder().encode("export const ok = true;\n");
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async (req) => {
      if (req.path === "/api/code/files/open") {
        return new Response(
          JSON.stringify({
            kind: "code-file-open-result",
            result: {
              status: "editable",
              fileId: FILE_ID,
              metadata: {
                identity: { device: "1", inode: "42" },
                byteLength: fileBytes.byteLength,
                modifiedNanoseconds: "1700000000000000000",
                digest: DIGEST,
              },
              content: {
                contentId: CONTENT_ID,
                byteLength: fileBytes.byteLength,
                digest: DIGEST,
              },
            },
          }),
          { status: 200 },
        );
      }
      if (req.path === `/api/code/content/${CONTENT_ID}`) {
        return new Response(fileBytes, { status: 200 });
      }
      return new Response("not found", { status: 404 });
    });

    const result = await loadMobileCodeFilePreview({
      transport: { hostId: "h1", authenticatedFetch },
      threadId: CHECKOUT_THREAD_ID,
      checkoutId: CHECKOUT_ID,
      path: "src/ok.ts",
    });

    expect(result.status).toBe("ready-bytes");
    if (result.status !== "ready-bytes") throw new Error("Expected ready-bytes");
    expect(result.fileName).toBe("ok.ts");
    expect(new TextDecoder().decode(result.bytes)).toBe("export const ok = true;\n");
  });

  it("explains honestly when a Code file is binary and cannot be read via file-open", async () => {
    const result = await loadMobileCodeFilePreview({
      transport: {
        hostId: "h1",
        authenticatedFetch: async () =>
          new Response(
            JSON.stringify({
              kind: "code-file-open-result",
              result: {
                status: "read-only",
                fileId: FILE_ID,
                metadata: {
                  identity: { device: "1", inode: "43" },
                  byteLength: 2048,
                  modifiedNanoseconds: "1700000000000000000",
                  digest: DIGEST,
                },
                reason: "binary",
              },
            }),
            { status: 200 },
          ),
      },
      threadId: CHECKOUT_THREAD_ID,
      checkoutId: CHECKOUT_ID,
      path: "assets/logo.png",
    });

    expect(result.status).toBe("unavailable");
  });

  it("assembles a chunked generated thread image from /api/image/thread-artifact", async () => {
    const payload = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const result = await loadMobileThreadImageArtifactBytes({
      transport: {
        hostId: "h1",
        authenticatedFetch: async () =>
          new Response(payload, {
            status: 206,
            headers: {
              "content-type": "image/png",
              "content-range": `bytes 0-${payload.byteLength - 1}/${payload.byteLength}`,
            },
          }),
      },
      jobId: "job-1",
      attachmentId: "att-1",
    });

    expect(result.status).toBe("ready");
    if (result.status !== "ready") throw new Error("Expected ready image");
    expect(result.mediaType).toBe("image/png");
    expect(Array.from(result.bytes)).toEqual(Array.from(payload));
  });
});

describe("opening a file a Code reply cites", () => {
  const cited = (result: unknown) =>
    new Response(JSON.stringify({ kind: "code-cited-file-result", result }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });

  it("asks the host to place the path as the reply wrote it, then opens a checkout file the usual way", async () => {
    const fileBytes = new TextEncoder().encode("export const app = 1;\n");
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async (req) => {
      if (req.path === "/api/code/files/cited") {
        return cited({ status: "checkout", relativePath: "src/app.ts" });
      }
      if (req.path === "/api/code/files/open") {
        return Response.json({
          kind: "code-file-open-result",
          result: {
            status: "editable",
            fileId: FILE_ID,
            metadata: {
              identity: { device: "1", inode: "42" },
              byteLength: fileBytes.byteLength,
              modifiedNanoseconds: "1700000000000000000",
              digest: DIGEST,
            },
            content: { contentId: CONTENT_ID, byteLength: fileBytes.byteLength, digest: DIGEST },
          },
        });
      }
      if (req.path === `/api/code/content/${CONTENT_ID}`) return new Response(fileBytes);
      return new Response("not found", { status: 404 });
    });

    const result = await loadMobileCitedFilePreview({
      transport: { hostId: "h1", authenticatedFetch },
      threadId: CHECKOUT_THREAD_ID,
      checkoutId: CHECKOUT_ID,
      path: "/Users/me/project/src/app.ts",
    });

    const citedCall = authenticatedFetch.mock.calls[0]?.[0];
    expect(citedCall?.path).toBe("/api/code/files/cited");
    expect(new URLSearchParams(citedCall?.query).get("path")).toBe("/Users/me/project/src/app.ts");
    expect(citedCall?.headers?.["x-octant-window-capability"]).toBeUndefined();
    expect(new URLSearchParams(authenticatedFetch.mock.calls[1]?.[0].query).get("path")).toBe(
      "src/app.ts",
    );
    expect(result).toMatchObject({ status: "ready-bytes", fileName: "app.ts" });
  });

  it("reads a file elsewhere on the host through the content the host named", async () => {
    const fileBytes = new TextEncoder().encode("<h1>Report</h1>");
    const digest = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", fileBytes)),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async (req) => {
      if (req.path === "/api/code/files/cited") {
        return cited({
          status: "host-file",
          path: "/private/tmp/report.html",
          content: { contentId: CONTENT_ID, byteLength: fileBytes.byteLength, digest },
        });
      }
      if (req.path === `/api/code/content/${CONTENT_ID}`) {
        // The bytes are checked against the length and digest the host names.
        return new Response(fileBytes, {
          headers: {
            "content-type": "application/octet-stream",
            "x-octant-content-length": String(fileBytes.byteLength),
            "x-octant-content-digest": digest,
          },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const result = await loadMobileCitedFilePreview({
      transport: { hostId: "h1", authenticatedFetch },
      threadId: CHECKOUT_THREAD_ID,
      checkoutId: CHECKOUT_ID,
      path: "/private/tmp/report.html",
    });

    expect(result).toMatchObject({
      status: "ready-bytes",
      fileName: "report.html",
      mediaType: "text/html",
    });
  });

  it("shows the host's own words when it refuses, and says why a file opens only on the computer", async () => {
    const answer = (result: unknown) =>
      loadMobileCitedFilePreview({
        transport: { hostId: "h1", authenticatedFetch: async () => cited(result) },
        threadId: CHECKOUT_THREAD_ID,
        checkoutId: CHECKOUT_ID,
        path: "~/.ssh/id_ed25519",
      });

    expect(
      await answer({
        status: "refused",
        reason: "protected",
        message: "This file holds credentials, so it stays on the computer.",
      }),
    ).toEqual({
      status: "refused",
      message: "This file holds credentials, so it stays on the computer.",
    });
    expect(
      await answer({
        status: "host-read-only",
        path: "/tmp/build.zip",
        byteLength: 10,
        reason: "binary",
      }),
    ).toMatchObject({ status: "unavailable", message: expect.stringContaining("computer") });
  });

  it("downloads verified image bytes for image and host-image preview results", async () => {
    const pngBytes = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d,
    ]);
    const digest = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", pngBytes)),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async (req) => {
      if (req.path === "/api/code/files/cited") {
        return cited({
          status: "host-image",
          path: "/private/tmp/diagram.png",
          mediaType: "image/png",
          content: { contentId: CONTENT_ID, byteLength: pngBytes.byteLength, digest },
        });
      }
      if (req.path === `/api/code/content/${CONTENT_ID}`) {
        return new Response(pngBytes, {
          headers: {
            "content-type": "application/octet-stream",
            "x-octant-content-length": String(pngBytes.byteLength),
            "x-octant-content-digest": digest,
          },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const result = await loadMobileCitedFilePreview({
      transport: { hostId: "h1", authenticatedFetch },
      threadId: CHECKOUT_THREAD_ID,
      checkoutId: CHECKOUT_ID,
      path: "/private/tmp/diagram.png",
    });

    expect(result).toMatchObject({
      status: "ready-bytes",
      fileName: "diagram.png",
      mediaType: "image/png",
    });
  });

  it("opens cited files from Work and Chat replies through their mode routes", async () => {
    const notesBytes = new TextEncoder().encode("# Notes\n");
    const digest = Array.from(
      new Uint8Array(await crypto.subtle.digest("SHA-256", notesBytes)),
      (byte) => byte.toString(16).padStart(2, "0"),
    ).join("");
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async (req) => {
      if (req.path === "/api/work/files/cited") {
        return Response.json({
          kind: "work-cited-file-result",
          result: {
            status: "host-file",
            path: "/Users/me/notes.md",
            content: { contentId: CONTENT_ID, byteLength: notesBytes.byteLength, digest },
          },
        });
      }
      if (req.path === `/api/work/files/cited-content/${CONTENT_ID}`) {
        return new Response(notesBytes, {
          headers: {
            "x-octant-content-length": String(notesBytes.byteLength),
            "x-octant-content-digest": digest,
          },
        });
      }
      if (req.path === "/api/chat/cited-file") {
        return Response.json({
          kind: "chat-cited-file-result",
          result: {
            status: "host-file",
            path: "/Users/me/summary.txt",
            content: { contentId: CONTENT_ID, byteLength: notesBytes.byteLength, digest },
          },
        });
      }
      if (req.path === `/api/chat/cited-file/content/${CONTENT_ID}`) {
        return new Response(notesBytes, {
          headers: {
            "x-octant-content-length": String(notesBytes.byteLength),
            "x-octant-content-digest": digest,
          },
        });
      }
      return new Response("not found", { status: 404 });
    });

    const workResult = await loadMobileWorkCitedFilePreview({
      transport: { hostId: "h1", authenticatedFetch },
      projectId: CHECKOUT_ID,
      threadId: CHECKOUT_THREAD_ID,
      path: "/Users/me/notes.md",
    });
    expect(workResult).toMatchObject({ status: "ready-bytes", fileName: "notes.md" });

    const chatResult = await loadMobileFolderlessCitedFilePreview({
      transport: { hostId: "h1", authenticatedFetch },
      threadId: CHECKOUT_THREAD_ID,
      path: "/Users/me/summary.txt",
    });
    expect(chatResult).toMatchObject({ status: "ready-bytes", fileName: "summary.txt" });
  });

  it("downloads sent Chat and Work non-image attachments and explains Code attachments honestly", async () => {
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46]);
    const calls: Array<{ readonly path: string; readonly query?: string }> = [];
    const transport: MobileRemoteTransport = {
      hostId: "h1",
      authenticatedFetch: async (req) => {
        calls.push({ path: req.path, ...(req.query === undefined ? {} : { query: req.query }) });
        return new Response(pdfBytes, {
          status: 200,
          headers: { "content-type": "application/pdf" },
        });
      },
    };

    const chatPdf = await loadMobileSentAttachmentPreview({
      transport,
      mode: "chat",
      threadId: CHECKOUT_THREAD_ID,
      attachmentId: FILE_ID,
      displayName: "spec.pdf",
      mediaType: "application/pdf",
      byteLength: pdfBytes.byteLength,
      digest: DIGEST,
    });
    expect(chatPdf).toMatchObject({
      status: "ready-bytes",
      fileName: "spec.pdf",
      mediaType: "application/pdf",
    });
    expect(calls[0]?.path).toBe(`/api/chat/attachments/${FILE_ID}`);

    const workPdf = await loadMobileSentAttachmentPreview({
      transport,
      mode: "work",
      threadId: CHECKOUT_THREAD_ID,
      attachmentId: FILE_ID,
      displayName: "brief.pdf",
      mediaType: "application/pdf",
      byteLength: pdfBytes.byteLength,
      digest: DIGEST,
    });
    expect(workPdf).toMatchObject({ status: "ready-bytes", fileName: "brief.pdf" });
    expect(calls[1]?.path).toBe("/api/work/attachments/file");

    const codePdf = await loadMobileSentAttachmentPreview({
      transport,
      mode: "code",
      threadId: CHECKOUT_THREAD_ID,
      attachmentId: FILE_ID,
      displayName: "trace.pdf",
      mediaType: "application/pdf",
      byteLength: pdfBytes.byteLength,
      digest: DIGEST,
    });
    expect(codePdf).toMatchObject({
      status: "unavailable",
      message: expect.stringContaining("computer"),
    });
  });
});
