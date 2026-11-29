import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import {
  loadMobileCodeFilePreview,
  loadMobileThreadImageArtifactBytes,
} from "./mobileFilePreviewClient";

const CODE_THREAD_ID = "11111111-1111-4111-8111-111111111111";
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
      threadId: CODE_THREAD_ID,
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
      threadId: CODE_THREAD_ID,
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
