import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { createFolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import {
  decodeFolderlessSettings,
  type FolderlessThreadBootstrap,
} from "@octant/contracts/folderless-threads";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useAutomaticFolderlessDefault } from "./useAutomaticFolderlessDefault";
import {
  useFolderlessThreadController,
  type FolderlessThreadFailureListener,
} from "./useFolderlessThreadController";

const provider = "10000000-0000-4000-8000-000000000001";

/** The picker's groups with one provider and one model. */
const offering = (modelId: string) =>
  [
    {
      instance: { id: provider, displayName: "Codex" },
      readiness: "ready",
      sections: [{ label: "Models", models: [{ model: { id: modelId, displayName: modelId } }] }],
    },
  ] as never;

/** A host whose Chat has no default yet. `answer` decides each write to its settings. */
function hostAnswering(answer: () => Response | Promise<Response>) {
  const host = {
    answer,
    posts: [] as Array<{ readonly model: string; readonly version: number }>,
    settings: {
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: "Be calm.",
      version: 0,
      updatedAt: "2026-08-06T00:00:00.000Z",
    },
    reads: () => Promise.resolve(),
  };
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method !== "POST") {
      await host.reads();
      return Response.json(
        String(input).endsWith("/bootstrap")
          ? { settings: host.settings, threads: [] }
          : { threads: [] },
      );
    }
    const command = JSON.parse(String(init.body));
    host.posts.push({ model: command.defaultModelId, version: command.expectedVersion });
    return host.answer();
  });
  const client = createFolderlessThreadClient({
    baseUrl: "http://127.0.0.1:4310",
    fetch: fetch as never,
    windowCapability: "A".repeat(43),
  });
  return Object.assign(host, { client });
}

const refuse = () =>
  Response.json(
    { category: "unavailable", message: "The default Chat provider is not ready." },
    { status: 503 },
  );
const lost = () => Promise.reject(new TypeError("Failed to fetch"));

function open(first: ReturnType<typeof hostAnswering>, modelId = "model-a") {
  return renderHook(
    ({ client, groups }) => {
      const controller = useFolderlessThreadController({ client, navigationRefreshMs: 0 });
      useAutomaticFolderlessDefault({ host: client, controller, groups });
      return controller;
    },
    { initialProps: { client: first.client, groups: offering(modelId) } },
  );
}

/** Lets time pass. What `act` holds back until it ends is drawn before the clock moves. */
async function pass(ms: number) {
  for (const step of [0, 0, ms]) await act(() => vi.advanceTimersByTimeAsync(step));
}

describe("useAutomaticFolderlessDefault", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("holds a refused choice until another model, changed settings or a restarted host", async () => {
    const host = hostAnswering(refuse);
    const { result, rerender } = open(host);
    await pass(3_600_000);
    expect(host.posts).toEqual([{ model: "model-a", version: 0 }]);
    // The person still sees why, where Chat already says it.
    expect(result.current.errorMessage).toBe("The default Chat provider is not ready.");

    // Reading the same settings again is not a change.
    await act(async () => void (await result.current.refreshNavigation()));
    rerender({ client: host.client, groups: offering("model-a") });
    await pass(3_600_000);
    expect(host.posts).toHaveLength(1);

    rerender({ client: host.client, groups: offering("model-b") });
    await pass(3_600_000);
    expect(host.posts.slice(1)).toEqual([{ model: "model-b", version: 0 }]);

    host.settings = { ...host.settings, version: 1 };
    await act(async () => void (await result.current.refreshNavigation()));
    await pass(3_600_000);
    expect(host.posts.slice(2)).toEqual([{ model: "model-b", version: 1 }]);

    const restarted = hostAnswering(refuse);
    rerender({ client: restarted.client, groups: offering("model-b") });
    await pass(3_600_000);
    expect(restarted.posts).toEqual([{ model: "model-b", version: 0 }]);
    expect(host.posts).toHaveLength(3);
  });

  it("tries a lost write again ever more slowly, and stops at the answer", async () => {
    const host = hostAnswering(lost);
    const { result } = open(host);
    await pass(15_000);
    expect(host.posts).toHaveLength(4);
    await pass(3_600_000 - 15_000);
    expect(host.posts.length).toBeLessThan(70);

    const before = host.posts.length;
    host.answer = () => {
      const settings = {
        ...host.settings,
        defaultProviderInstanceId: provider,
        defaultModelId: "model-a",
        version: 1,
      };
      host.settings = settings;
      return Response.json({ kind: "settings-updated", settings });
    };
    await pass(60_000);
    expect(result.current.bootstrap?.settings.defaultModelId).toBe("model-a");
    await pass(3_600_000);
    expect(host.posts).toHaveLength(before + 1);
  });

  it("does not write over a model the person saves while a lost write waits to be sent again", async () => {
    const host = hostAnswering(lost);
    const { result } = open(host);
    await pass(0);
    expect(host.posts).toHaveLength(1);

    // The person's own write is still out when the wait ends.
    let answer: (response: Response) => void = () => undefined;
    host.answer = () => new Promise((resolve) => (answer = resolve));
    const chosen = {
      ...host.settings,
      defaultPersonalityInstructions: "Be brief.",
      defaultProviderInstanceId: provider,
      defaultModelId: "model-mine",
    };
    const { updatedAt: _updatedAt, version: _version, ...choice } = chosen;
    act(() => {
      void result.current.updateSettings({
        kind: THREAD_COMMAND.text.updateSettings,
        expectedVersion: 0,
        ...choice,
      } as never);
    });
    await pass(60_000);
    host.settings = { ...chosen, version: 1 } as never;
    answer(Response.json({ kind: "settings-updated", settings: host.settings }));
    await pass(3_600_000);
    expect(host.posts.map(({ model }) => model)).toEqual(["model-a", "model-mine"]);
    expect(result.current.bootstrap?.settings.defaultModelId).toBe("model-mine");
  });

  it("asks a new host from its own settings, whatever the former one answers late", async () => {
    let fail: (error: Error) => void = () => undefined;
    const former = hostAnswering(() => new Promise((_resolve, reject) => (fail = reject)));
    const { rerender } = open(former);
    await pass(0);
    expect(former.posts).toHaveLength(1);

    const next = hostAnswering(refuse);
    next.settings = { ...next.settings, version: 7 };
    let read = () => undefined as void;
    next.reads = () => new Promise((resolve) => (read = resolve));
    rerender({ client: next.client, groups: offering("model-a") });
    await pass(60_000);
    fail(new TypeError("Failed to fetch"));
    await pass(3_600_000);
    expect(former.posts).toHaveLength(1);
    expect(next.posts).toEqual([]);

    read();
    await pass(3_600_000);
    expect(next.posts).toEqual([{ model: "model-a", version: 7 }]);
    expect(former.posts).toHaveLength(1);
  });

  it("keeps a refusal while the controller lets go of its settings and reads them again", async () => {
    const settings = decodeFolderlessSettings(hostAnswering(refuse).settings);
    const updateSettings = vi.fn(
      async (
        _command: unknown,
        automatic?: { readonly onFailure: FolderlessThreadFailureListener },
      ) => {
        automatic?.onFailure("unavailable", 503);
        return false;
      },
    );
    const host = {};
    const { rerender } = renderHook(
      ({ bootstrap }: { readonly bootstrap: FolderlessThreadBootstrap | undefined }) =>
        useAutomaticFolderlessDefault({
          host,
          controller: { bootstrap, updateSettings },
          groups: offering("model-a"),
        }),
      {
        initialProps: {
          bootstrap: { settings, threads: [] } as FolderlessThreadBootstrap | undefined,
        },
      },
    );
    await pass(0);
    rerender({ bootstrap: undefined });
    await pass(60_000);
    rerender({ bootstrap: { settings: { ...settings }, threads: [] } });
    await pass(60_000);
    expect(updateSettings).toHaveBeenCalledTimes(1);
  });

  it("stops trying once the window closes", async () => {
    const host = hostAnswering(lost);
    const { unmount } = open(host);
    await pass(0);
    unmount();
    await pass(3_600_000);
    expect(host.posts).toHaveLength(1);
  });
});
