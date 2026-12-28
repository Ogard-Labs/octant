// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MobileRemoteTransport } from "@octant/client-runtime";
import { useCitedFiles } from "./useCitedFiles";

const { alerts } = vi.hoisted(() => ({
  alerts: [] as Array<{ readonly title: string; readonly message?: string }>,
}));

vi.mock("react-native", async () => {
  const actual = await vi.importActual<Record<string, unknown>>("react-native-web");
  return {
    ...actual,
    Alert: {
      alert: (title: string, message?: string) => {
        alerts.push({ title, ...(message === undefined ? {} : { message }) });
      },
    },
  };
});
vi.mock("../ui/octantNativeUi", () => ({ presentNativeFilePreview: async () => "presented" }));
// The phone's file cache is native; a refusal never reaches it.
vi.mock("./filePreviewCache", () => ({
  bytesFromImageDataUrl: () => undefined,
  imageDataUriFromBytes: () => "",
  isPreviewImage: () => false,
  writeFilePreviewCache: () => ({ uri: "", cleanup: () => undefined }),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const threadId = "c1000000-0000-4000-8000-000000000001";
const checkoutId = "c1000000-0000-4000-8000-000000000002";
const roots: Root[] = [];

afterEach(() => {
  alerts.length = 0;
  while (roots.length > 0) {
    const root = roots.pop();
    act(() => root?.unmount());
  }
});

async function openWith(transport: MobileRemoteTransport, path: string) {
  let open: ((path: string) => Promise<void>) | undefined;
  function Harness() {
    open = useCitedFiles({ transport, threadId, checkoutId }).open;
    return null;
  }
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  await act(async () => root.render(createElement(Harness)));
  await act(async () => {
    await open?.(path);
  });
}

describe("a file a Code reply cites, opened from the phone", () => {
  it("asks the host through the cited-file route and shows its refusal in its own words", async () => {
    const asked: string[] = [];
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ path, query }) => {
        asked.push(`${path}${query ?? ""}`);
        return Response.json({
          kind: "code-cited-file-result",
          result: {
            status: "refused",
            reason: "person-only",
            message: "Files outside the project open only for the computer's own person.",
          },
        });
      },
    };

    await openWith(transport, "/Users/me/notes/plan.md");

    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain("/api/code/files/cited?");
    expect(asked[0]).toContain(encodeURIComponent("/Users/me/notes/plan.md"));
    expect(alerts).toEqual([
      {
        title: "plan.md",
        message: "Files outside the project open only for the computer's own person.",
      },
    ]);
  });

  it("opens cited files on folder and text threads through their mode routes", async () => {
    const asked: string[] = [];
    const transport: MobileRemoteTransport = {
      hostId: "host-1",
      authenticatedFetch: async ({ method, path, query }) => {
        asked.push(`${method} ${path}${query ?? ""}`);
        if (path === "/api/work/files/cited") {
          return Response.json({
            kind: "work-cited-file-result",
            result: { status: "refused", reason: "not-found", message: "Not found in Work." },
          });
        }
        return Response.json({
          kind: "chat-cited-file-result",
          result: { status: "refused", reason: "not-found", message: "Not found in Chat." },
        });
      },
    };

    const projectId = "c1000000-0000-4000-8000-000000000009";
    let openWork: ((path: string) => Promise<void>) | undefined;
    let openChat: ((path: string) => Promise<void>) | undefined;
    function Harness() {
      openWork = useCitedFiles({ transport, mode: "work", threadId, projectId }).open;
      openChat = useCitedFiles({ transport, mode: "chat", threadId }).open;
      return null;
    }
    const root = createRoot(document.createElement("div"));
    roots.push(root);
    await act(async () => root.render(createElement(Harness)));
    await act(async () => {
      await openWork?.("notes.md");
      await openChat?.("~/plan.md");
    });

    expect(asked[0]).toContain("GET /api/work/files/cited?");
    expect(asked[1]).toBe("POST /api/chat/cited-file");
    expect(alerts).toEqual([
      { title: "notes.md", message: "Not found in Work." },
      { title: "plan.md", message: "Not found in Chat." },
    ]);
  });
});
