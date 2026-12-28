import {
  decodeImageGenerationScopeId,
  decodeVideoJob,
  type ImageGenerationScopeId,
  type VideoJob,
} from "@octant/contracts";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createPairedComputerCheckoutThreadClients } from "../host/pairedComputerCheckoutThreadClients";
import { createPairedComputerFetch } from "../host/pairedComputerFetch";
import { readyPairedBridge } from "../host/pairedComputerTestBridge.test-support";
import { ThreadVideoClips, VideoClientContext } from "./ThreadVideoClips";

const scopeId = "f4000000-0000-4000-8000-000000000002" as ImageGenerationScopeId;

function job(status: VideoJob["status"], id: string): VideoJob {
  return decodeVideoJob({
    id,
    status,
    threadKind: "thread.folder",
    scopeId,
    profileInstanceId: "f4000000-0000-4000-8000-000000000001",
    driverKind: "gemini-video",
    modelId: "gemini-omni-1.2-flash",
    promptHash: "a".repeat(64),
    options: { durationSeconds: 10, resolution: "720p", aspectRatio: "16:9", audio: true },
    imageCount: 0,
    estimatedCostUsdMicros: 695_040,
    ...(status === "completed"
      ? {
          clip: {
            clipId: "f4000000-0000-4000-8000-000000000009",
            hash: "b".repeat(64),
            size: 2048,
            durationSeconds: 10,
            resolution: "720p",
            aspectRatio: "16:9",
          },
        }
      : {}),
    providerCopy: status === "completed" ? "removed" : "held",
    version: 2,
    createdAt: "2026-11-22T12:00:00.000Z",
    updatedAt: "2026-11-22T12:00:00.000Z",
  });
}

describe("ThreadVideoClips", () => {
  it("stops waiting for the paired clip when switching threads during a native range read", async () => {
    const finished = {
      ...job("completed", "f4000000-0000-4000-8000-000000000003"),
      threadKind: "thread.checkout" as const,
    };
    const nextScope = decodeImageGenerationScopeId("f4000000-0000-4000-8000-000000000007");
    const running = {
      ...job("running", "f4000000-0000-4000-8000-000000000008"),
      scopeId: nextScope,
      threadKind: finished.threadKind,
    };
    const releaseRange = Promise.withResolvers<void>();
    const rangeReturned = Promise.withResolvers<void>();
    const ranges: string[] = [];
    const bridge = await readyPairedBridge([], {
      wrapFetch: (hostFetch) => {
        const fetch = createPairedComputerFetch({
          async requestPairedComputer(request) {
            const body = request.body;
            const response = await hostFetch(request.origin + request.path, {
              method: request.method,
              headers: request.headers ?? {},
              body: body instanceof Uint8Array ? Uint8Array.from(body) : (body ?? null),
            });
            const answer = {
              status: "answered" as const,
              httpStatus: response.status,
              headers: Array.from(response.headers.entries()),
              body: new Uint8Array(await response.arrayBuffer()),
            };
            const range = request.headers?.range;
            if (range !== undefined) {
              expect(response.status).toBe(206);
              ranges.push(range);
              if (ranges.length === 1) {
                await releaseRange.promise;
                rangeReturned.resolve();
              }
            }
            return answer;
          },
        });
        return (input, init) => {
          const body = init?.body;
          // The test runner's TextEncoder returns Node-realm bytes. Electron
          // creates these bytes in the same renderer realm as its fetch port.
          return ArrayBuffer.isView(body)
            ? fetch(input, {
                ...init,
                body: new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
              })
            : fetch(input, init);
        };
      },
    });
    const client = {
      ...createPairedComputerCheckoutThreadClients(bridge).videoResults,
      list: async (input: { readonly scopeId: ImageGenerationScopeId }) => ({
        jobs: [input.scopeId === scopeId ? finished : running],
      }),
    };
    const loadClip = vi.spyOn(client, "clipUrl");
    const viewer = (activeScope: ImageGenerationScopeId) => (
      <VideoClientContext.Provider value={client}>
        <ThreadVideoClips scopeId={activeScope} threadKind="thread.checkout" />
      </VideoClientContext.Provider>
    );
    const { rerender } = render(viewer(scopeId));
    try {
      await waitFor(() => expect(ranges).toEqual(["bytes=0-"]));
      const pending = loadClip.mock.results[0]?.value;
      if (pending === undefined) throw new Error("The original clip was never requested.");
      const settled = vi.fn();
      void pending.then(settled, settled);

      rerender(viewer(nextScope));
      expect(await screen.findByText("Making the clip…")).toBeVisible();
      await waitFor(() =>
        expect(settled).toHaveBeenCalledWith(expect.objectContaining({ name: "AbortError" })),
      );
      await act(async () => {
        releaseRange.resolve();
        await rangeReturned.promise;
      });
      expect(ranges).toEqual(["bytes=0-"]);
    } finally {
      releaseRange.resolve();
      bridge.disconnect();
    }
  });

  it("lets a person try again after a clip fails to load", async () => {
    const finished = job("completed", "f4000000-0000-4000-8000-000000000003");
    const url = "http://127.0.0.1:3100/api/video/clip?ticket=fresh";
    const client = {
      list: vi.fn(async () => ({ jobs: [finished] })),
      clipUrl: vi
        .fn(async () => ({ url, expiresAt: new Date(Date.now() + 600_000).toISOString() }))
        .mockRejectedValueOnce(new Error("The connection closed")),
    };
    const { container } = render(
      <VideoClientContext.Provider value={client}>
        <ThreadVideoClips scopeId={scopeId} threadKind="thread.folder" />
      </VideoClientContext.Provider>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(container.querySelector("video")).toHaveAttribute("src", url));
    expect(client.clipUrl).toHaveBeenCalledTimes(2);
  });

  it("plays a finished clip on demand from its ticket and lets the person stop a running one", async () => {
    const finished = job("completed", "f4000000-0000-4000-8000-000000000003");
    const running = job("running", "f4000000-0000-4000-8000-000000000004");
    const stop = vi.fn(async () => running);
    const client = {
      list: vi.fn(async () => ({ jobs: [finished, running] })),
      clipUrl: vi.fn(async () => ({
        url: "http://127.0.0.1:3100/api/video/clip?ticket=t",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })),
      stop,
    };
    const { container } = render(
      <VideoClientContext.Provider value={client}>
        <ThreadVideoClips scopeId={scopeId} threadKind="thread.folder" />
      </VideoClientContext.Provider>,
    );
    await waitFor(() => expect(container.querySelector("video")).not.toBeNull());
    const video = container.querySelector("video");
    expect(video?.getAttribute("src")).toBe("http://127.0.0.1:3100/api/video/clip?ticket=t");
    expect(video?.getAttribute("preload")).toBe("metadata");
    expect(video?.hasAttribute("autoplay")).toBe(false);
    expect(video?.hasAttribute("controls")).toBe(true);
    expect(client.clipUrl).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(stop).toHaveBeenCalledWith(running.id);
  });

  it("downloads a clip through a same-origin blob the way the image card does", async () => {
    const finished = job("completed", "f4000000-0000-4000-8000-000000000003");
    const client = {
      list: vi.fn(async () => ({ jobs: [finished] })),
      clipUrl: vi.fn(async () => ({
        url: "http://127.0.0.1:3100/api/video/clip?ticket=t",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })),
    };
    // A Blob body here fails Node's undici on some runtimes ("object.stream is
    // not a function"), so the fake answer carries plain bytes.
    const clipFetch = vi.fn(
      async () => new Response("clip-bytes", { headers: { "content-type": "video/mp4" } }),
    );
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:http://localhost/clip");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    vi.stubGlobal("fetch", clipFetch);
    try {
      render(
        <VideoClientContext.Provider value={client}>
          <ThreadVideoClips scopeId={scopeId} threadKind="thread.folder" />
        </VideoClientContext.Provider>,
      );
      await waitFor(() =>
        expect(screen.getByRole("link", { name: "Download" })).toBeInTheDocument(),
      );
      await userEvent.click(screen.getByRole("link", { name: "Download" }));
      await waitFor(() => expect(anchorClick).toHaveBeenCalled());
      expect(clipFetch).toHaveBeenCalledWith("http://127.0.0.1:3100/api/video/clip?ticket=t");
      const saved = createObjectURL.mock.calls[0]?.[0];
      if (saved === undefined || !("text" in saved))
        throw new Error("the download did not save a Blob");
      expect(saved.type).toBe("video/mp4");
      expect(await saved.text()).toBe("clip-bytes");
      expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/clip");
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it("renews a refused ticket once for the download and saves the retry", async () => {
    const finished = job("completed", "f4000000-0000-4000-8000-000000000003");
    const tickets = [
      { url: "http://127.0.0.1:3100/api/video/clip?ticket=stale", expiresAt: "" },
      { url: "http://127.0.0.1:3100/api/video/clip?ticket=fresh", expiresAt: "" },
    ];
    const client = {
      list: vi.fn(async () => ({ jobs: [finished] })),
      clipUrl: vi.fn(async () => ({
        ...(tickets.shift() ?? tickets[0])!,
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })),
    };
    let first = true;
    const clipFetch = vi.fn(async () => {
      if (first) {
        first = false;
        return new Response(null, { status: 410 });
      }
      return new Response("clip-bytes");
    });
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    vi.stubGlobal("fetch", clipFetch);
    try {
      render(
        <VideoClientContext.Provider value={client}>
          <ThreadVideoClips scopeId={scopeId} threadKind="thread.folder" />
        </VideoClientContext.Provider>,
      );
      await waitFor(() =>
        expect(screen.getByRole("link", { name: "Download" })).toBeInTheDocument(),
      );
      await userEvent.click(screen.getByRole("link", { name: "Download" }));
      await waitFor(() => expect(anchorClick).toHaveBeenCalled());
      expect(client.clipUrl).toHaveBeenCalledTimes(2);
      expect(clipFetch).toHaveBeenLastCalledWith(
        "http://127.0.0.1:3100/api/video/clip?ticket=fresh",
      );
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it("says the download failed when the renewed ticket also refuses, and saves nothing", async () => {
    const finished = job("completed", "f4000000-0000-4000-8000-000000000003");
    const client = {
      list: vi.fn(async () => ({ jobs: [finished] })),
      clipUrl: vi.fn(async () => ({
        url: "http://127.0.0.1:3100/api/video/clip?ticket=t",
        expiresAt: new Date(Date.now() + 600_000).toISOString(),
      })),
    };
    const clipFetch = vi.fn(async () => new Response(null, { status: 410 }));
    const anchorClick = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    vi.stubGlobal("fetch", clipFetch);
    try {
      render(
        <VideoClientContext.Provider value={client}>
          <ThreadVideoClips scopeId={scopeId} threadKind="thread.folder" />
        </VideoClientContext.Provider>,
      );
      await waitFor(() =>
        expect(screen.getByRole("link", { name: "Download" })).toBeInTheDocument(),
      );
      await userEvent.click(screen.getByRole("link", { name: "Download" }));
      await waitFor(() =>
        expect(screen.getByText("The clip could not be downloaded.")).toBeInTheDocument(),
      );
      expect(anchorClick).not.toHaveBeenCalled();
      expect(client.clipUrl).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it("revokes a blob clip that resolves after the card unmounts", async () => {
    const finished = job("completed", "f4000000-0000-4000-8000-000000000003");
    let resolveTicket: (ticket: { url: string; expiresAt: string }) => void = () => undefined;
    const ticketReady = new Promise<{ url: string; expiresAt: string }>((resolve) => {
      resolveTicket = resolve;
    });
    const client = {
      list: vi.fn(async () => ({ jobs: [finished] })),
      clipUrl: vi.fn(async () => ticketReady),
    };
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => undefined);
    try {
      const view = render(
        <VideoClientContext.Provider value={client}>
          <ThreadVideoClips scopeId={scopeId} threadKind="thread.folder" />
        </VideoClientContext.Provider>,
      );
      await waitFor(() => expect(client.clipUrl).toHaveBeenCalled());
      view.unmount();
      resolveTicket({ url: "blob:http://localhost/late", expiresAt: "2027-01-01T00:00:00Z" });
      await waitFor(() =>
        expect(revokeObjectURL).toHaveBeenCalledWith("blob:http://localhost/late"),
      );
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("shows nothing for a thread with no clips", async () => {
    const client = { list: vi.fn(async () => ({ jobs: [] })), clipUrl: vi.fn() };
    const { container } = render(
      <VideoClientContext.Provider value={client}>
        <ThreadVideoClips scopeId={scopeId} threadKind="thread.folder" />
      </VideoClientContext.Provider>,
    );
    await waitFor(() => expect(client.list).toHaveBeenCalled());
    expect(container.querySelector("section")).toBeNull();
  });
});
