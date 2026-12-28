import { describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "./mobileInboxClient";
import { listMobileThreadDirectory, listMobileThreadMentionFiles } from "./mobileFileMentionClient";

const CHECKOUT_THREAD_ID = "11111111-1111-4111-8111-111111111111";
const CHECKOUT_ID = "22222222-2222-4222-8222-222222222222";
const FILE_ID_A = "33333333-3333-4333-8333-333333333333";
const FILE_ID_B = "44444444-4444-4444-8444-444444444444";
const FOLDER_THREAD_ID = "55555555-5555-4555-8555-555555555555";
const PROJECT_ID = "66666666-6666-4666-8666-666666666666";

describe("mobile thread file mentions and directory listing", () => {
  it("searches Code checkout paths via the existing code search route and hides external folders", async () => {
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async () => {
      return new Response(
        JSON.stringify({
          status: "searched",
          search: {
            kind: "code-search",
            threadId: CHECKOUT_THREAD_ID,
            checkoutId: CHECKOUT_ID,
            scope: "path",
            query: "app",
            matches: [
              { scope: "path", fileId: FILE_ID_A, path: "src/App.tsx" },
              {
                scope: "path",
                fileId: FILE_ID_B,
                path: "outside.ts",
                folder: "/Users/example/extra",
              },
            ],
            truncated: false,
            observedAt: "2026-11-29T10:00:00.000Z",
          },
        }),
        { status: 200 },
      );
    });

    const result = await listMobileThreadMentionFiles({
      transport: { hostId: "h1", authenticatedFetch },
      scope: { mode: "code", threadId: CHECKOUT_THREAD_ID, checkoutId: CHECKOUT_ID },
      query: "app",
    });

    expect(authenticatedFetch).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "GET",
        path: "/api/code/files/search",
        query: `?threadId=${CHECKOUT_THREAD_ID}&checkoutId=${CHECKOUT_ID}&scope=path&query=app`,
      }),
    );
    expect(result).toEqual({
      status: "ready",
      files: [{ kind: "file", path: "src/App.tsx" }],
      truncated: false,
    });
  });

  it("filters Work folder entries case-insensitively through the existing Work listing route", async () => {
    const authenticatedFetch = vi.fn<MobileRemoteTransport["authenticatedFetch"]>(async () => {
      return new Response(
        JSON.stringify({
          status: "listed",
          listing: {
            kind: "work-file-listing",
            threadId: FOLDER_THREAD_ID,
            projectId: PROJECT_ID,
            entries: [
              { kind: "directory", path: "notes" },
              { kind: "file", path: "README.md", byteLength: 120, origin: "untouched" },
              { kind: "file", path: "notes/plan.md", byteLength: 320, origin: "authored" },
            ],
            truncated: false,
            observedAt: "2026-11-29T10:00:00.000Z",
          },
        }),
        { status: 200 },
      );
    });

    const result = await listMobileThreadMentionFiles({
      transport: { hostId: "h1", authenticatedFetch },
      scope: { mode: "work", threadId: FOLDER_THREAD_ID, projectId: PROJECT_ID },
      query: "PLAN",
    });

    expect(result).toEqual({
      status: "ready",
      files: [{ kind: "file", path: "notes/plan.md", byteLength: 320 }],
      truncated: false,
    });
  });

  it("reports host refusal honestly when files cannot be read by this phone", async () => {
    const result = await listMobileThreadDirectory({
      transport: {
        hostId: "h1",
        authenticatedFetch: async () => new Response("{}", { status: 403 }),
      },
      scope: { mode: "code", threadId: CHECKOUT_THREAD_ID, checkoutId: CHECKOUT_ID },
    });

    expect(result.status).toBe("refused");
  });
});
