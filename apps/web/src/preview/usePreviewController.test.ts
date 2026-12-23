import { describe, expect, it, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import type { PreviewClient } from "@octant/client-runtime/preview-client";
import { PreviewClientFailure } from "@octant/client-runtime/preview-client";
import {
  decodePreviewChunk,
  decodePreviewHostId,
  decodePreviewOpaqueRef,
  decodePreviewOutcome,
  decodePreviewTargetId,
  decodePreviewSourceVersion,
  type PreviewChunksReply,
  type PreviewOutcome,
  type PreviewTarget,
} from "@octant/contracts/previews";
import { decodeProjectId } from "@octant/contracts/projects";
import { decodeCodeThreadId } from "@octant/contracts/code";
import { usePreviewController } from "./usePreviewController";

const targetId = decodePreviewTargetId("11111111-1111-4111-8111-111111111111");
const projectId = decodeProjectId("22222222-2222-4222-8222-222222222222");
const hostId = decodePreviewHostId("33333333-3333-4333-8333-333333333333");
const threadId = decodeCodeThreadId("77777777-7777-4777-8777-777777777777");

const stableTarget: PreviewTarget = {
  targetId,
  projectId,
  hostId,
  kind: "file",
  opaqueRef: "opaque-token-1" as never,
  displayName: "notes.md",
} as PreviewTarget;

function makeManifest() {
  return {
    target: stableTarget,
    kind: "markdown" as const,
    sourceVersion: decodePreviewSourceVersion({
      contentSha256: "0".repeat(64),
      byteSize: 12,
      observedAt: "2026-07-22T08:00:00.000Z",
    }),
    byteSize: 12,
    fidelity: { level: "full" as const },
    capabilities: {
      canSearch: false,
      canSelect: true,
      canZoom: false,
      canRevealInFinder: false,
      canOpenExternally: false,
      canQuickLook: false,
      canEditInMonaco: false,
    },
    sniffedMediaType: "text/markdown",
    bounds: {},
    producedAt: "2026-07-22T08:00:00.000Z",
  };
}

function readyOutcome(): PreviewOutcome {
  return { kind: "ready", manifest: makeManifest() } as PreviewOutcome;
}

function textChunk(sequence: number, text: string, isFinal: boolean) {
  return decodePreviewChunk({
    chunkId: "66666666-6666-4666-8666-666666666666",
    targetId,
    sourceVersion: makeManifest().sourceVersion,
    kind: "markdown",
    sequence,
    descriptor: { kind: "markdown", startLine: sequence + 1, endLine: sequence + 1 },
    payload: { kind: "markdown", text, encoding: "utf-8" },
    isFinal,
  });
}

function makeClient(overrides: Partial<PreviewClient> = {}): PreviewClient {
  return {
    open: vi.fn(async () => readyOutcome()),
    refresh: vi.fn(async () => readyOutcome()),
    readChunks: vi.fn(
      async () => ({ kind: "chunks", chunks: [] }) as unknown as PreviewChunksReply,
    ),
    cancel: vi.fn(async () => ({ kind: "cancelled" as const })),
    handoff: vi.fn(async () => ({ kind: "done" as const, handoffKind: "open-external" as const })),
    ...overrides,
  } as PreviewClient;
}

describe("usePreviewController", () => {
  it("keeps the last complete view through overlapping reads and ignores a late version", async () => {
    const pending = Promise.withResolvers<PreviewChunksReply>();
    const first = textChunk(0, "original", true);
    const current = textChunk(0, "current", true);
    const readChunks = vi
      .fn<PreviewClient["readChunks"]>()
      .mockResolvedValueOnce({ kind: "chunks", chunks: [first] })
      .mockResolvedValueOnce({ kind: "chunks", chunks: [textChunk(0, "partial", false)] })
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ kind: "chunks", chunks: [current] });
    const client = makeClient({ readChunks });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.chunks).toEqual([first]));
    act(() => result.current.retry());
    await waitFor(() => expect(readChunks).toHaveBeenCalledTimes(3));
    expect(result.current.model.chunks).toEqual([first]);
    await act(async () => result.current.handoff("quick-look"));
    expect(client.handoff).not.toHaveBeenCalled();
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.model.chunks).toEqual([current]));
    await act(async () =>
      pending.resolve({ kind: "chunks", chunks: [textChunk(1, "late", true)] }),
    );
    expect(result.current.model.chunks).toEqual([current]);
  });

  it.each(["client", "target", "thread", "scope", "disabled"])(
    "never renders the old view after changing %s",
    async (change) => {
      const client = makeClient();
      const seen: Array<string | undefined> = [];
      const { result, rerender } = renderHook(
        (options) => {
          const controller = usePreviewController(options);
          seen.push(controller.model.manifest?.target.displayName);
          return controller;
        },
        { initialProps: { client, target: stableTarget, scope: "first", enabled: true } },
      );
      await waitFor(() => expect(result.current.model.status).toBe("ready"));
      seen.length = 0;
      const open = vi.fn<PreviewClient["open"]>().mockReturnValue(new Promise(() => undefined));
      const next = makeClient({ open });
      vi.mocked(client.open).mockImplementation(open);
      rerender({
        client: change === "client" ? next : client,
        target:
          change === "target"
            ? { ...stableTarget, opaqueRef: decodePreviewOpaqueRef("other") }
            : change === "thread"
              ? { ...stableTarget, boundCodeThreadId: threadId }
              : stableTarget,
        scope: change === "scope" ? "second" : "first",
        enabled: change !== "disabled",
      });
      expect(seen).not.toContain(stableTarget.displayName);
    },
  );

  it("keeps the requested Code thread on chunk reads when the host omits it from the manifest", async () => {
    const target = { ...stableTarget, boundCodeThreadId: threadId };
    const client = makeClient();
    const { result } = renderHook(() => usePreviewController({ client, target, enabled: true }));
    await waitFor(() => expect(result.current.model.status).toBe("ready"));
    expect(client.readChunks).toHaveBeenCalledWith(
      target,
      makeManifest().sourceVersion,
      0,
      expect.any(AbortSignal),
    );
  });

  it.each([
    { displayName: "brief", targetKind: "file", kind: "pdf", includeSource: true },
    { displayName: "brief.bin", targetKind: "file", kind: "pdf", includeSource: true },
    { displayName: "brief.pdf", targetKind: "file", kind: "image", includeSource: false },
    { displayName: "brief.pdf", targetKind: "attachment", kind: "pdf", includeSource: false },
  ] as const)(
    "uses the host's $kind manifest for $targetKind $displayName to decide whether to request PDF source",
    async ({ displayName, targetKind, kind, includeSource }) => {
      const target = { ...stableTarget, kind: targetKind, displayName };
      const base = makeManifest();
      const manifest = {
        ...base,
        target,
        kind,
        sniffedMediaType: kind === "pdf" ? "application/pdf" : "image/png",
        capabilities: { ...base.capabilities, canZoom: true },
      };
      const client = makeClient({
        open: async () => decodePreviewOutcome({ kind: "ready", manifest }),
      });
      const { result } = renderHook(() => usePreviewController({ client, target, enabled: true }));
      await waitFor(() => expect(result.current.model.status).toBe("ready"));
      expect(client.readChunks).toHaveBeenCalledWith(
        target,
        manifest.sourceVersion,
        0,
        expect.any(AbortSignal),
        ...(includeSource ? [true] : []),
      );
    },
  );

  it("drops the prior view and partial replacement on a refused chunk", async () => {
    const readChunks = vi
      .fn<PreviewClient["readChunks"]>()
      .mockResolvedValueOnce({ kind: "chunks", chunks: [textChunk(0, "original", true)] })
      .mockResolvedValueOnce({ kind: "chunks", chunks: [textChunk(0, "first", false)] })
      .mockResolvedValueOnce({ kind: "unauthorized", targetId });
    const client = makeClient({ readChunks });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.status).toBe("ready"));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.model.status).toBe("unauthorized"));
    expect(result.current.model.chunks).toEqual([]);
    expect(result.current.model.manifest).toBeUndefined();
  });

  it.each(["manifest", "thread", "target", "version", "sequence"])(
    "rejects a mismatched %s before publishing chunks",
    async (mismatch) => {
      const otherId = decodePreviewTargetId("44444444-4444-4444-8444-444444444444");
      const chunk = textChunk(mismatch === "sequence" ? 1 : 0, "wrong file", true);
      const client = makeClient({
        open: async () =>
          decodePreviewOutcome({
            kind: "ready",
            manifest: {
              ...makeManifest(),
              target:
                mismatch === "manifest"
                  ? { ...stableTarget, targetId: otherId }
                  : mismatch === "thread"
                    ? { ...stableTarget, boundCodeThreadId: threadId }
                    : stableTarget,
            },
          }),
        readChunks: vi.fn<PreviewClient["readChunks"]>().mockResolvedValue({
          kind: "chunks",
          chunks: [
            {
              ...chunk,
              targetId: mismatch === "target" ? otherId : targetId,
              sourceVersion:
                mismatch === "version"
                  ? { ...chunk.sourceVersion, byteSize: 42 }
                  : chunk.sourceVersion,
            },
          ],
        }),
      });
      const { result } = renderHook(() =>
        usePreviewController({ client, target: stableTarget, enabled: true }),
      );
      await waitFor(() => expect(result.current.model.status).toBe("stale"));
      expect(result.current.model.chunks).toEqual([]);
      expect(result.current.model.manifest).toBeUndefined();
      if (mismatch === "manifest" || mismatch === "thread")
        expect(client.readChunks).not.toHaveBeenCalled();
    },
  );

  it("ignores an open result arriving after cancellation", async () => {
    const pending = Promise.withResolvers<PreviewOutcome>();
    const client = makeClient({ open: () => pending.promise });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    act(() => result.current.cancel());
    await act(async () => pending.resolve(readyOutcome()));
    expect(result.current.model.status).toBe("interrupted");
    expect(result.current.model.manifest).toBeUndefined();
    expect(client.readChunks).not.toHaveBeenCalled();
  });

  it("opens a ready target and streams text chunks to ready", async () => {
    const client = makeClient({
      readChunks: vi.fn(
        async () =>
          ({
            kind: "chunks",
            chunks: [textChunk(0, "hello\n", false), textChunk(1, "world\n", true)],
          }) as unknown as PreviewChunksReply,
      ),
    });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.status).toBe("ready"));
    expect(result.current.model.chunks).toHaveLength(2);
    expect(result.current.model.manifestKind).toBe("markdown");
  });

  it("surfaces unauthorized when open returns unauthorized", async () => {
    const client = makeClient({
      open: vi.fn(async () => ({ kind: "unauthorized", targetId }) as PreviewOutcome),
    });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.status).toBe("unauthorized"));
    expect(result.current.model.canRetry).toBe(false);
  });

  it("surfaces unsupported with canOpenExternally", async () => {
    const client = makeClient({
      open: vi.fn(
        async () =>
          ({
            kind: "unsupported",
            target: stableTarget,
            mediaType: "application/vnd.ms-word",
            canOpenExternally: true,
          }) as PreviewOutcome,
      ),
    });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.status).toBe("unsupported"));
    expect(result.current.model.canOpenExternally).toBe(true);
  });

  it("surfaces too-large with byte size and limit", async () => {
    const client = makeClient({
      open: vi.fn(
        async () =>
          ({
            kind: "too-large",
            target: stableTarget,
            byteSize: 2048,
            limit: 1024,
            canOpenExternally: true,
          }) as PreviewOutcome,
      ),
    });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.status).toBe("too-large"));
    expect(result.current.model.message).toContain("2048");
  });

  it("surfaces failure when open throws a PreviewClientFailure", async () => {
    const client = makeClient({
      open: vi.fn(async () => {
        throw new PreviewClientFailure("Preview request is unauthorized.", 401);
      }),
    });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.status).toBe("unauthorized"));
  });

  it("surfaces interrupted when readChunks is aborted", async () => {
    const client = makeClient({
      readChunks: vi.fn(async (_target, _version, _after, signal) => {
        // Wait for the abort signal, then throw so the controller surfaces
        // interrupted. A real abort arrives via the controller's AbortController.
        return new Promise<PreviewChunksReply>((_, reject) => {
          if (signal?.aborted) {
            reject(new PreviewClientFailure("aborted", 0));
            return;
          }
          signal?.addEventListener("abort", () => {
            reject(new PreviewClientFailure("aborted", 0));
          });
        });
      }) as unknown as PreviewClient["readChunks"],
    });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.status).toBe("streaming"));
    await act(async () => {
      result.current.cancel();
    });
    await waitFor(() => expect(result.current.model.status).toBe("interrupted"));
    expect(result.current.model.canRetry).toBe(true);
  });

  it("cancels the previous stream when the target changes", async () => {
    let oldSignal: AbortSignal | undefined;
    const client = makeClient({
      readChunks: vi.fn(async (target, _version, _after, signal) => {
        if (target.opaqueRef === stableTarget.opaqueRef) {
          oldSignal = signal;
          return new Promise<PreviewChunksReply>(() => undefined);
        }
        return { kind: "chunks", chunks: [] } as unknown as PreviewChunksReply;
      }) as unknown as PreviewClient["readChunks"],
    });
    const nextTarget = { ...stableTarget, opaqueRef: "opaque-token-2" as never };
    const { result, rerender } = renderHook(
      ({ target }: { target: PreviewTarget }) =>
        usePreviewController({ client, target, enabled: true }),
      { initialProps: { target: stableTarget } },
    );

    await waitFor(() => expect(result.current.model.status).toBe("streaming"));
    await act(async () => {
      rerender({ target: nextTarget });
    });

    await waitFor(() => expect(oldSignal?.aborted).toBe(true));
    expect(client.cancel).toHaveBeenCalledWith(stableTarget);
  });

  it("surfaces stale when readChunks returns stale", async () => {
    const client = makeClient({
      readChunks: vi.fn(
        async () =>
          ({
            kind: "stale",
            target: stableTarget,
            knownVersion: makeManifest().sourceVersion,
          }) as unknown as PreviewChunksReply,
      ),
    });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.status).toBe("stale"));
    expect(result.current.model.canRetry).toBe(true);
  });

  it("returns idle when disabled", async () => {
    const client = makeClient();
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: false }),
    );
    expect(result.current.model.status).toBe("idle");
  });

  it("propagates manifest handoff capabilities on ready", async () => {
    const client = makeClient({
      open: vi.fn(async () => {
        const manifest = makeManifest();
        return {
          kind: "ready",
          manifest: {
            ...manifest,
            capabilities: {
              ...manifest.capabilities,
              canRevealInFinder: true,
              canQuickLook: true,
              canOpenExternally: true,
            },
          },
        } as PreviewOutcome;
      }),
    });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.status).toBe("ready"));
    expect(result.current.model.canRevealInFinder).toBe(true);
    expect(result.current.model.canQuickLook).toBe(true);
    expect(result.current.model.canOpenExternally).toBe(true);
  });

  it("calls previewClient.handoff and surfaces a path-free done message", async () => {
    const handoff = vi.fn(async () => ({
      kind: "done" as const,
      handoffKind: "reveal-in-finder" as const,
    }));
    const client = makeClient({ handoff });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.status).toBe("ready"));
    await act(async () => {
      await result.current.handoff("reveal-in-finder");
    });
    expect(handoff).toHaveBeenCalledWith(stableTarget, "reveal-in-finder", expect.any(AbortSignal));
    expect(result.current.handoffMessage).toBe("Revealed in Finder.");
    expect(result.current.handoffPending).toBe(false);
  });

  it("fails closed on unauthorized handoff replies without disclosing a path", async () => {
    const handoff = vi.fn(async () => ({
      kind: "unauthorized" as const,
      targetId,
    }));
    const client = makeClient({ handoff });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.status).toBe("ready"));
    await act(async () => {
      await result.current.handoff("open-external");
    });
    expect(result.current.handoffMessage).toBe("Octant could not complete the preview handoff.");
    expect(result.current.handoffMessage).not.toMatch(/\//);
    expect(result.current.model.status).toBe("unauthorized");
    expect(result.current.model.chunks).toEqual([]);
  });

  it("cancels an in-flight handoff and ignores superseded completion", async () => {
    let resolveHandoff!: (value: {
      readonly kind: "done";
      readonly handoffKind: "open-external";
    }) => void;
    const handoff = vi.fn(
      (_target, _kind, signal?: AbortSignal) =>
        new Promise<{ readonly kind: "done"; readonly handoffKind: "open-external" }>(
          (resolve, reject) => {
            resolveHandoff = resolve;
            signal?.addEventListener("abort", () => {
              reject(new PreviewClientFailure("aborted", 0));
            });
          },
        ),
    );
    const client = makeClient({ handoff });
    const { result } = renderHook(() =>
      usePreviewController({ client, target: stableTarget, enabled: true }),
    );
    await waitFor(() => expect(result.current.model.status).toBe("ready"));

    let firstDone = false;
    await act(async () => {
      void result.current.handoff("open-external").then(() => {
        firstDone = true;
      });
    });
    await waitFor(() => expect(result.current.handoffPending).toBe(true));

    await act(async () => {
      result.current.cancelHandoff();
    });
    expect(result.current.handoffPending).toBe(false);
    expect(result.current.handoffMessage).toBe("Handoff cancelled.");

    await act(async () => {
      resolveHandoff({ kind: "done", handoffKind: "open-external" });
      await Promise.resolve();
    });
    expect(firstDone).toBe(true);
    expect(result.current.handoffMessage).toBe("Handoff cancelled.");
  });
});
