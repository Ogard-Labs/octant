import type { ThreadRoute } from "@octant/contracts/thread-route";
import {
  LOCAL_HOST_ID,
  decodeBindingRevisionId,
  decodeMemoryEntryId,
  decodeProject,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  type AggregateVersion,
  type MemoryCommandResult,
  type ProjectBootstrap,
  type ProjectCommand,
  type ProjectCommandResult,
  type ProjectId,
  type ProjectSummary,
} from "@octant/contracts";
import type {
  CreateScratchProjectInput,
  ProjectClient,
  ProjectClientFailure,
} from "@octant/client-runtime/project-client";
import { act, renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useProjectController } from "./useProjectController";

const folderlessThreadId = decodeProjectId("00000000-0000-4000-8000-000000000801");
const codeId = decodeProjectId("00000000-0000-4000-8000-000000000802");
const memoryId = decodeMemoryEntryId("00000000-0000-4000-8000-000000000821");
const revisionId = decodeBindingRevisionId("00000000-0000-4000-8000-000000000822");

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, reject, resolve };
}

function project(
  id: ProjectId,
  type: ThreadRoute,
  overrides: Partial<ProjectSummary> = {},
): ProjectSummary {
  const common = {
    id,
    type,
    name: type === "chat" ? "Research" : "Octant",
    lifecycle: "active" as const,
    pinned: type === "code",
    rank: "0/1" as ProjectSummary["rank"],
    version: 1 as ProjectSummary["version"],
    createdAt: "2026-07-14T08:00:00.000Z" as ProjectSummary["createdAt"],
    updatedAt: "2026-07-14T08:00:00.000Z" as ProjectSummary["updatedAt"],
    ...overrides,
  };
  if (type === "chat") return common as ProjectSummary;
  return {
    ...common,
    binding: { canonicalRoot: "/Users/example/Dev/Repos/octant" },
    ...(type === "code" ? { codeAccessPersistence: "current-session" as const } : {}),
  } as ProjectSummary;
}

function bootstrap(): ProjectBootstrap {
  return {
    active: [project(folderlessThreadId, "chat"), project(codeId, "code")],
    archived: [],
    availability: [
      {
        projectId: codeId,
        status: "unavailable",
        reason: "The repository root could not be found.",
        observedAt:
          "2026-07-14T09:00:00.000Z" as ProjectBootstrap["availability"][number]["observedAt"],
      },
    ],
    memory: [],
  };
}

function boundProject(id: ProjectId, type: "work" | "code") {
  const summary = project(id, type);
  if (summary.type === "chat") throw new Error("Expected a folder.");
  const bound = decodeProject({
    ...summary,
    bindingHistory: [
      {
        revisionId,
        revision: 1,
        currentBinding: summary.binding,
        actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000001" },
        changedAt: summary.createdAt,
      },
    ],
  });
  if (bound.type === "chat") throw new Error("Expected a bound Project.");
  return bound;
}

function client(initial = bootstrap()) {
  let state = initial;
  const api: ProjectClient = {
    bootstrap: vi.fn(async () => state),
    search: vi.fn(async (query: string) =>
      state.active.filter((candidate) =>
        candidate.name.toLowerCase().includes(query.toLowerCase()),
      ),
    ),
    executeProject: vi.fn(async (command: ProjectCommand): Promise<ProjectCommandResult> => {
      if (command.kind === "rename-project") {
        const current = state.active.find((candidate) => candidate.id === command.projectId)!;
        const renamed = { ...current, name: command.name, version: 2 as typeof current.version };
        state = {
          ...state,
          active: state.active.map((candidate) =>
            candidate.id === renamed.id ? renamed : candidate,
          ),
        };
        return { kind: "project-renamed", project: renamed as never };
      }
      throw new Error(`Unhandled ${command.kind}`);
    }),
    memory: vi.fn(),
    environment: vi.fn(async () => {
      throw new Error("Unexpected environment request.");
    }),
    environmentForThread: vi.fn(async () => {
      throw new Error("Unexpected thread environment request.");
    }),
    executeMemory: vi.fn(),
    listMemoryProposals: vi.fn(async () => []),
    decideMemoryProposal: vi.fn(),
    listDesignSystems: vi.fn(),
    readDesignSystem: vi.fn(),
    saveDesignSystem: vi.fn(),
  };
  return { api, read: () => state };
}

describe("useProjectController", () => {
  it.each(["image", "video"] as const)(
    "clears only the Project's kept %s choice",
    async (media) => {
      const choice = {
        profileInstanceId: decodeProviderInstanceId("00000000-0000-4000-8000-000000000813"),
        modelId: decodeProviderModelId("kept-model"),
      };
      const initial = bootstrap();
      const kept = decodeProject(
        project(folderlessThreadId, "chat", {
          imageGenerationChoice: choice,
          videoGenerationChoice: choice,
        }),
      );
      if (kept.type !== "chat") throw new Error("Expected a Chat Project.");
      const server = client({ ...initial, active: [kept] });
      vi.mocked(server.api.executeProject).mockResolvedValueOnce({
        kind: "project-image-generation-choice-changed",
        project: kept,
      });
      const { result } = renderHook(() =>
        useProjectController({
          activeMode: "chat",
          activeProjectId: folderlessThreadId,
          client: server.api,
        }),
      );
      await waitFor(() => expect(result.current.status).toBe("ready"));
      await act(async () => result.current.askAgainForGeneration(folderlessThreadId, media));
      expect(server.api.executeProject).toHaveBeenCalledExactlyOnceWith({
        kind: "change-project-image-generation-choice",
        projectId: folderlessThreadId,
        expectedVersion: kept.version,
        ...(media === "video" ? { media } : {}),
      });
    },
  );

  it("exposes the authoritative Project client to composed Project views", async () => {
    const server = client();
    const { result } = renderHook(() =>
      useProjectController({
        activeMode: "chat",
        activeProjectId: folderlessThreadId,
        client: server.api,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.client).toBe(server.api);
  });

  it("loads memory on demand and sends authoritative versioned mutations without source content", async () => {
    const server = client();
    vi.mocked(server.api.memory).mockResolvedValue({
      projectId: folderlessThreadId,
      active: [
        {
          id: memoryId,
          projectId: folderlessThreadId,
          kind: "decision",
          content: "Keep memory explicit.",
          provenance: { kind: "user-authored" },
          author: { kind: "local-user", actorId: folderlessThreadId as never },
          status: "active",
          version: 3 as never,
          createdAt: "2026-07-14T08:00:00.000Z" as never,
          updatedAt: "2026-07-14T08:00:00.000Z" as never,
        },
      ],
      history: [],
    });
    vi.mocked(server.api.executeMemory).mockResolvedValue({
      kind: "memory-entry-transferred",
      entry: {} as never,
    });
    const { result } = renderHook(() =>
      useProjectController({
        activeMode: "chat",
        activeProjectId: folderlessThreadId,
        client: server.api,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.loadMemory(folderlessThreadId));
    expect(result.current.memory?.active[0]?.content).toBe("Keep memory explicit.");

    await act(async () => result.current.transferMemory(memoryId, codeId));
    expect(server.api.memory).toHaveBeenCalledWith(codeId);
    const command = vi.mocked(server.api.executeMemory).mock.calls[0]?.[0];
    expect(command).toMatchObject({
      kind: "transfer-memory-entry",
      sourceProjectId: folderlessThreadId,
      sourceEntryId: memoryId,
      destinationProjectId: codeId,
      expectedVersion: 3,
    });
    expect(command).not.toHaveProperty("content");
  });

  it("reloads memory on conflict, suppresses double submit, and discards stale project loads", async () => {
    const server = client();
    const older = deferred<Awaited<ReturnType<ProjectClient["memory"]>>>();
    vi.mocked(server.api.memory)
      .mockImplementationOnce(() => older.promise)
      .mockResolvedValueOnce({ projectId: codeId, active: [], history: [] });
    const mutation = deferred<MemoryCommandResult>();
    vi.mocked(server.api.executeMemory).mockImplementationOnce(() => mutation.promise);
    const { result } = renderHook(() =>
      useProjectController({
        activeMode: "chat",
        activeProjectId: folderlessThreadId,
        client: server.api,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let oldLoad!: Promise<void>;
    act(() => {
      oldLoad = result.current.loadMemory(folderlessThreadId);
    });
    await act(async () => result.current.loadMemory(codeId));
    await act(async () =>
      older.resolve({ projectId: folderlessThreadId, active: [], history: [] }),
    );
    await oldLoad;
    expect(result.current.memory?.projectId).toBe(codeId);

    vi.mocked(server.api.memory).mockResolvedValue({
      projectId: folderlessThreadId,
      active: [],
      history: [],
    });
    await act(async () => result.current.loadMemory(folderlessThreadId));
    let first!: Promise<boolean>;
    act(() => {
      first = result.current.createMemory("fact", "Local-first.");
    });
    expect(await result.current.createMemory("fact", "Duplicate.")).toBe(false);
    await act(async () =>
      mutation.reject({ category: "conflict", message: "Changed.", currentVersion: 1 }),
    );
    await first;
    expect(result.current.announcement).toMatch(/memory changed elsewhere, so it was reloaded/i);
    expect(server.api.executeMemory).toHaveBeenCalledTimes(1);
  });

  it("suppresses a second transfer while destination memory is still loading", async () => {
    const server = client();
    const source = { projectId: folderlessThreadId, active: [], history: [] };
    const destination = deferred<Awaited<ReturnType<ProjectClient["memory"]>>>();
    vi.mocked(server.api.memory)
      .mockResolvedValueOnce(source)
      .mockImplementationOnce(() => destination.promise)
      .mockResolvedValue(source);
    vi.mocked(server.api.executeMemory).mockResolvedValue({
      kind: "memory-entry-transferred",
      entry: {} as never,
    });
    const { result } = renderHook(() =>
      useProjectController({
        activeMode: "chat",
        activeProjectId: folderlessThreadId,
        client: server.api,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => result.current.loadMemory(folderlessThreadId));

    let first!: Promise<boolean>;
    act(() => {
      first = result.current.transferMemory(memoryId, codeId);
    });
    expect(await result.current.transferMemory(memoryId, codeId)).toBe(false);
    expect(server.api.memory).toHaveBeenCalledTimes(2);
    await act(async () => destination.resolve({ projectId: codeId, active: [], history: [] }));
    await first;
    expect(server.api.executeMemory).toHaveBeenCalledTimes(1);
  });

  it("keeps an explicitly opened memory transfer bound to its source Project across pane focus changes", async () => {
    const server = client();
    const destination = deferred<Awaited<ReturnType<ProjectClient["memory"]>>>();
    vi.mocked(server.api.memory)
      .mockResolvedValueOnce({ projectId: folderlessThreadId, active: [], history: [] })
      .mockImplementationOnce(() => destination.promise)
      .mockResolvedValue({ projectId: folderlessThreadId, active: [], history: [] });
    vi.mocked(server.api.executeMemory).mockResolvedValue({
      kind: "memory-entry-transferred",
      entry: {} as never,
    });
    const { result, rerender } = renderHook(
      ({ activeProjectId }: { activeProjectId: ProjectId }) =>
        useProjectController({ activeMode: "chat", activeProjectId, client: server.api }),
      { initialProps: { activeProjectId: folderlessThreadId } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => result.current.loadMemory(folderlessThreadId));

    let transfer!: Promise<boolean>;
    act(() => {
      transfer = result.current.transferMemory(memoryId, codeId);
    });
    rerender({ activeProjectId: codeId });
    await act(async () => destination.resolve({ projectId: codeId, active: [], history: [] }));

    expect(await transfer).toBe(true);
    expect(server.api.executeMemory).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "transfer-memory-entry",
        sourceProjectId: folderlessThreadId,
        destinationProjectId: codeId,
      }),
    );
    expect(result.current.memory?.projectId).toBe(folderlessThreadId);
    expect(result.current.memoryStatus).toBe("ready");
    expect(result.current.announcement).toBe("Project memory transferred with provenance.");
  });

  it("keeps an already dispatched command honest but suppresses memory updates after disclosure closes", async () => {
    const server = client();
    const mutation = deferred<MemoryCommandResult>();
    vi.mocked(server.api.memory).mockResolvedValue({
      projectId: folderlessThreadId,
      active: [],
      history: [],
    });
    vi.mocked(server.api.executeMemory).mockImplementationOnce(() => mutation.promise);
    const { result } = renderHook(() =>
      useProjectController({
        activeMode: "chat",
        activeProjectId: folderlessThreadId,
        client: server.api,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    await act(async () => result.current.loadMemory(folderlessThreadId));

    let command!: Promise<boolean>;
    act(() => {
      command = result.current.createMemory("fact", "Explicit fact.");
    });
    act(() => result.current.clearMemory());
    await act(async () => mutation.resolve({ kind: "memory-entry-created", entry: {} as never }));
    expect(await command).toBe(true);
    expect(server.api.executeMemory).toHaveBeenCalledOnce();
    expect(result.current.memoryStatus).toBe("idle");
    expect(result.current.memory).toBeUndefined();
  });
  it("loads authoritative Projects, filters the active mode, and resolves the active Project", async () => {
    const server = client();
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "code", activeProjectId: codeId, client: server.api }),
    );

    expect(result.current.status).toBe("loading");
    await waitFor(() => expect(result.current.status).toBe("ready"));
    expect(result.current.projects.map((candidate) => candidate.id)).toEqual([codeId]);
    expect(result.current.activeProject?.id).toBe(codeId);
    expect(result.current.availabilityByProject.get(codeId)?.status).toBe("unavailable");
  });

  it("keeps the current Project list visible while a Machine revision reloads it", async () => {
    const initial = bootstrap();
    const server = client(initial);
    const revision = deferred<ProjectBootstrap>();
    vi.mocked(server.api.bootstrap)
      .mockResolvedValueOnce(initial)
      .mockImplementationOnce(() => revision.promise);
    const { result, rerender } = renderHook(
      ({ changeRevision }) =>
        useProjectController({
          activeMode: "code",
          activeProjectId: codeId,
          changeRevision,
          client: server.api,
        }),
      { initialProps: { changeRevision: 0 } },
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    rerender({ changeRevision: 1 });
    await waitFor(() => expect(server.api.bootstrap).toHaveBeenCalledTimes(2));
    expect(result.current.status).toBe("ready");
    expect(result.current.activeProject?.id).toBe(codeId);

    revision.resolve(initial);
    await act(async () => revision.promise);
    expect(result.current.status).toBe("ready");
  });

  it("uses server-backed search and clears stale results", async () => {
    const server = client();
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "chat", client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.search("Research"));
    expect(server.api.search).toHaveBeenCalledWith("Research");
    expect(result.current.searchStatus).toBe("success");
    expect(result.current.searchResults.map((candidate) => candidate.id)).toEqual([
      folderlessThreadId,
    ]);
    await act(async () => result.current.search("  "));
    expect(result.current.searchStatus).toBe("idle");
    expect(result.current.searchResults).toEqual([]);
  });

  it("distinguishes a pending search from a completed empty search", async () => {
    const server = client();
    const pending = deferred<ReadonlyArray<ProjectSummary>>();
    vi.mocked(server.api.search).mockImplementationOnce(() => pending.promise);
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "chat", client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let search!: Promise<void>;
    act(() => {
      search = result.current.search("missing");
    });
    expect(result.current.searchStatus).toBe("searching");
    expect(result.current.searchResults).toEqual([]);

    await act(async () => pending.resolve([]));
    await search;
    expect(result.current.searchStatus).toBe("success");
    expect(result.current.searchResults).toEqual([]);
  });

  it("clears old results for a new query and ignores an older late success", async () => {
    const server = client();
    const older = deferred<ReadonlyArray<ProjectSummary>>();
    const newer = deferred<ReadonlyArray<ProjectSummary>>();
    vi.mocked(server.api.search)
      .mockResolvedValueOnce([project(folderlessThreadId, "chat")])
      .mockImplementationOnce(() => older.promise)
      .mockImplementationOnce(() => newer.promise);
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "chat", client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.search("Initial"));
    expect(result.current.searchResults.map((candidate) => candidate.id)).toEqual([
      folderlessThreadId,
    ]);
    let olderSearch!: Promise<void>;
    act(() => {
      olderSearch = result.current.search("Research");
    });
    let newerSearch!: Promise<void>;
    act(() => {
      newerSearch = result.current.search("Octant");
    });
    expect(result.current.searchResults).toEqual([]);

    await act(async () => newer.resolve([project(codeId, "code")]));
    await newerSearch;
    expect(result.current.searchResults.map((candidate) => candidate.id)).toEqual([codeId]);
    await act(async () => older.resolve([project(folderlessThreadId, "chat")]));
    await olderSearch;
    expect(result.current.searchResults.map((candidate) => candidate.id)).toEqual([codeId]);
  });

  it("ignores a stale search rejection and blank search clears error and announcement", async () => {
    const server = client();
    const older = deferred<ReadonlyArray<ProjectSummary>>();
    const newer = deferred<ReadonlyArray<ProjectSummary>>();
    vi.mocked(server.api.search)
      .mockImplementationOnce(() => older.promise)
      .mockImplementationOnce(() => newer.promise)
      .mockRejectedValueOnce({ message: "Current search failed." });
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "chat", client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let olderSearch!: Promise<void>;
    act(() => {
      olderSearch = result.current.search("Research");
    });
    let newerSearch!: Promise<void>;
    act(() => {
      newerSearch = result.current.search("Octant");
    });
    await act(async () => newer.resolve([project(codeId, "code")]));
    await newerSearch;
    await act(async () => older.reject({ message: "Stale search failed." }));
    await olderSearch;
    expect(result.current.searchStatus).toBe("success");
    expect(result.current.searchErrorMessage).toBeUndefined();
    expect(result.current.errorMessage).toBeUndefined();
    expect(result.current.announcement).not.toContain("Stale search failed");

    await act(async () => result.current.search("current"));
    expect(result.current.searchStatus).toBe("error");
    expect(result.current.searchErrorMessage).toBe(
      "Project search is unavailable. Try again or enter a new query.",
    );
    expect(result.current.errorMessage).toBeUndefined();
    expect(result.current.announcement).toBe("");
    await act(async () => result.current.search("  "));
    expect(result.current.searchResults).toEqual([]);
    expect(result.current.searchStatus).toBe("idle");
    expect(result.current.searchErrorMessage).toBeUndefined();
    expect(result.current.announcement).not.toContain("Current search failed.");
  });

  it("reloads authoritative state after a version conflict and announces recovery", async () => {
    const server = client();
    vi.mocked(server.api.executeProject).mockRejectedValueOnce({
      category: "conflict",
      message: "Project changed.",
      currentVersion: 2 as ProjectSummary["version"],
    } satisfies Partial<ProjectClientFailure>);
    const { result } = renderHook(() =>
      useProjectController({
        activeMode: "chat",
        activeProjectId: folderlessThreadId,
        client: server.api,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.rename(folderlessThreadId, "New name"));

    expect(server.api.bootstrap).toHaveBeenCalledTimes(2);
    expect(result.current.activeProject?.name).toBe("Research");
    expect(result.current.announcement).toMatch(/changed elsewhere, so it was reloaded/i);
  });

  it("renames with the authoritative expected version and reloads the committed Project", async () => {
    const server = client();
    const { result } = renderHook(() =>
      useProjectController({
        activeMode: "chat",
        activeProjectId: folderlessThreadId,
        client: server.api,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => result.current.rename(folderlessThreadId, "Field notes"));

    expect(server.api.executeProject).toHaveBeenCalledWith({
      kind: "rename-project",
      projectId: folderlessThreadId,
      expectedVersion: 1,
      name: "Field notes",
    });
    expect(result.current.activeProject?.name).toBe("Field notes");
    expect(result.current.announcement).toMatch(/renamed/i);
  });

  it("sets and clears a Project colour with the authoritative expected version", async () => {
    const server = client();
    vi.mocked(server.api.executeProject).mockResolvedValue({} as never);
    const { result } = renderHook(() =>
      useProjectController({
        activeMode: "chat",
        activeProjectId: folderlessThreadId,
        client: server.api,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.setColor(folderlessThreadId, "blue");
    });
    expect(server.api.executeProject).toHaveBeenLastCalledWith({
      kind: "change-project-color",
      projectId: folderlessThreadId,
      expectedVersion: 1,
      color: "blue",
    });

    // Choosing the colour the Project already has sends nothing.
    vi.mocked(server.api.executeProject).mockClear();
    await act(async () => {
      await result.current.setColor(folderlessThreadId, null);
    });
    expect(server.api.executeProject).not.toHaveBeenCalled();
  });

  /**
   * A habit only counts once it survives the journal. The controller
   * must send the versioned Project command and refuse to send one for a
   * non-Code Project.
   */
  it("records a checkout Project's new-thread workspace habit as a versioned command", async () => {
    const server = client();
    vi.mocked(server.api.executeProject).mockResolvedValue({} as never);
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "code", activeProjectId: codeId, client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.setNewThreadWorkspace(codeId, "managed-worktree");
    });
    expect(server.api.executeProject).toHaveBeenCalledWith({
      kind: "change-code-project-new-thread-workspace",
      projectId: codeId,
      expectedVersion: 1,
      newThreadWorkspace: "managed-worktree",
    });

    vi.mocked(server.api.executeProject).mockClear();
    let refused: boolean | undefined;
    await act(async () => {
      refused = await result.current.setNewThreadWorkspace(folderlessThreadId, "managed-worktree");
    });
    expect(refused).toBe(false);
    expect(server.api.executeProject).not.toHaveBeenCalled();
  });

  it("opts a checkout Project into background pull-request refresh as a versioned command", async () => {
    const server = client();
    vi.mocked(server.api.executeProject).mockResolvedValue({} as never);
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "code", activeProjectId: codeId, client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.setCodePullRequestBackgroundRefresh(codeId, "enabled");
    });
    expect(server.api.executeProject).toHaveBeenCalledWith({
      kind: "change-code-project-pull-request-background-refresh",
      projectId: codeId,
      expectedVersion: 1,
      pullRequestBackgroundRefresh: "enabled",
    });

    vi.mocked(server.api.executeProject).mockClear();
    let refused: boolean | undefined;
    await act(async () => {
      refused = await result.current.setCodePullRequestBackgroundRefresh(
        folderlessThreadId,
        "enabled",
      );
    });
    expect(refused).toBe(false);
    let alreadyDisabled: boolean | undefined;
    await act(async () => {
      // Absence of the setting reads as disabled: no command for a no-op.
      alreadyDisabled = await result.current.setCodePullRequestBackgroundRefresh(
        codeId,
        "disabled",
      );
    });
    expect(alreadyDisabled).toBe(true);
    expect(server.api.executeProject).not.toHaveBeenCalled();
  });

  it("turns on a checkout Project's own toolchain as a versioned command, and sends nothing for a no-op", async () => {
    const server = client();
    vi.mocked(server.api.executeProject).mockResolvedValue({} as never);
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "code", activeProjectId: codeId, client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.setCodeOwnToolchain(codeId, "enabled");
    });
    expect(server.api.executeProject).toHaveBeenCalledWith({
      kind: "change-code-project-own-toolchain",
      projectId: codeId,
      expectedVersion: 1,
      ownToolchain: "enabled",
    });

    vi.mocked(server.api.executeProject).mockClear();
    let refused: boolean | undefined;
    let alreadyDisabled: boolean | undefined;
    await act(async () => {
      refused = await result.current.setCodeOwnToolchain(folderlessThreadId, "enabled");
      alreadyDisabled = await result.current.setCodeOwnToolchain(codeId, "disabled");
    });
    expect(refused).toBe(false);
    expect(alreadyDisabled).toBe(true);
    expect(server.api.executeProject).not.toHaveBeenCalled();
  });

  it("lets a checkout Project turn agents' comments off and their default-branch and own-branch pushes on as versioned commands, and sends nothing for a no-op", async () => {
    const server = client();
    vi.mocked(server.api.executeProject).mockResolvedValue({} as never);
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "code", activeProjectId: codeId, client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    await act(async () => {
      await result.current.setCodeAgentPullRequestComments(codeId, "disabled");
      await result.current.setCodeAgentDefaultBranchPush(codeId, "enabled");
      await result.current.setCodeAgentOwnBranchReplace(codeId, "enabled");
    });
    expect(server.api.executeProject).toHaveBeenCalledWith({
      kind: "change-code-project-agent-pull-request-comments",
      projectId: codeId,
      expectedVersion: 1,
      agentPullRequestComments: "disabled",
    });
    expect(server.api.executeProject).toHaveBeenCalledWith({
      kind: "change-code-project-agent-default-branch-push",
      projectId: codeId,
      expectedVersion: 1,
      agentDefaultBranchPush: "enabled",
    });
    expect(server.api.executeProject).toHaveBeenCalledWith({
      kind: "change-code-project-agent-own-branch-replace",
      projectId: codeId,
      expectedVersion: 1,
      agentOwnBranchReplace: "enabled",
    });

    vi.mocked(server.api.executeProject).mockClear();
    let refused: boolean | undefined;
    let alreadyDisabled: boolean | undefined;
    let alreadyCommenting: boolean | undefined;
    await act(async () => {
      refused = await result.current.setCodeAgentPullRequestComments(folderlessThreadId, "enabled");
      alreadyDisabled =
        (await result.current.setCodeAgentDefaultBranchPush(codeId, "disabled")) &&
        (await result.current.setCodeAgentOwnBranchReplace(codeId, "disabled"));
      // A Project that never set the switch already lets agents comment.
      alreadyCommenting = await result.current.setCodeAgentPullRequestComments(codeId, "enabled");
    });
    expect(refused).toBe(false);
    expect(alreadyDisabled).toBe(true);
    expect(alreadyCommenting).toBe(true);
    expect(server.api.executeProject).not.toHaveBeenCalled();
  });

  it("lets a checkout Project turn agents' merging off as a versioned command, and sends nothing for a no-op", async () => {
    const server = client();
    vi.mocked(server.api.executeProject).mockResolvedValue({} as never);
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "code", activeProjectId: codeId, client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    // A Project that never set the switch already lets agents merge.
    let refused: boolean | undefined;
    let alreadyEnabled: boolean | undefined;
    await act(async () => {
      refused = await result.current.setCodeAgentMerge(folderlessThreadId, "disabled");
      alreadyEnabled = await result.current.setCodeAgentMerge(codeId, "enabled");
    });
    expect(refused).toBe(false);
    expect(alreadyEnabled).toBe(true);
    expect(server.api.executeProject).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.setCodeAgentMerge(codeId, "disabled");
    });
    expect(server.api.executeProject).toHaveBeenCalledWith({
      kind: "change-code-project-agent-merge",
      projectId: codeId,
      expectedVersion: 1,
      agentMerge: "disabled",
    });
  });

  it("creates virtual and receipt-bound Projects without accepting renderer paths", async () => {
    const server = client();
    vi.mocked(server.api.executeProject).mockResolvedValue({} as never);
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "code", client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const receiptId = `${"R".repeat(42)}A`;

    await act(async () => result.current.create("chat", "Ideas"));
    await act(async () => result.current.create("work", "Writing", receiptId));
    await act(async () => result.current.create("code", "Octant", receiptId));

    expect(server.api.executeProject).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ kind: "create-chat-project", name: "Ideas", expectedVersion: 0 }),
    );
    expect(server.api.executeProject).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ kind: "create-work-project", receiptId }),
    );
    expect(server.api.executeProject).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ kind: "create-code-project", receiptId }),
    );
    expect(JSON.stringify(vi.mocked(server.api.executeProject).mock.calls)).not.toContain(
      "canonicalRoot",
    );
  });

  it("requests a fresh Code scratch Project for each thread without reusing the active Project", async () => {
    const { api } = client();
    vi.mocked(api.executeProject).mockImplementation(async (command) => {
      if (command.kind !== "create-scratch-project") throw new Error("Unexpected command.");
      return {
        kind: "scratch-project-created",
        project: { ...boundProject(command.projectId, "code"), origin: "scratch" },
      };
    });
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "code", activeProjectId: codeId, client: api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    const ids = new Set<ProjectId>();
    for (const title of ["  Prototype  ", " "]) {
      const outcome = await act(async () => result.current.createCodeScratch(title, LOCAL_HOST_ID));
      if (outcome.status !== "created") throw new Error(outcome.message);
      expect(outcome.project.codeAccessPersistence).toBe("current-session");
      expect(outcome.project.id).not.toBe(codeId);
      ids.add(outcome.project.id);
      expect(api.executeProject).toHaveBeenLastCalledWith({
        kind: "create-scratch-project",
        expectedVersion: 0,
        projectId: outcome.project.id,
        projectType: "code",
        hostId: LOCAL_HOST_ID,
        title: title.trim() || "Untitled thread",
      });
    }
    expect(ids.size).toBe(2);
    expect(api.executeProject).toHaveBeenCalledTimes(2);
    expect(api.bootstrap).toHaveBeenCalledTimes(3);
  });

  it.each(["id", "type", "origin"])(
    "withholds a Code scratch result and warning when the supplied client returns the wrong %s",
    async (mismatch) => {
      const { api } = client();
      api.createScratchProject = vi.fn(async ({ projectId }: CreateScratchProjectInput) => ({
        project: {
          ...boundProject(
            mismatch === "id" ? codeId : projectId,
            mismatch === "type" ? "work" : "code",
          ),
          ...(mismatch === "origin" ? {} : { origin: "scratch" as const }),
        },
        warning: "Another Project's folder",
      }));
      const { result } = renderHook(() =>
        useProjectController({ activeMode: "code", client: api }),
      );
      await waitFor(() => expect(result.current.status).toBe("ready"));
      const outcome = await act(async () => result.current.createCodeScratch("Prototype"));
      expect(outcome).toEqual({
        status: "refused",
        message: "Octant Project service is unavailable.",
      });
      expect(api.createScratchProject).toHaveBeenCalledExactlyOnceWith({
        projectId: expect.any(String),
        projectType: "code",
        hostId: LOCAL_HOST_ID,
        title: "Prototype",
      });
      expect(api.executeProject).not.toHaveBeenCalled();
      expect(api.bootstrap).toHaveBeenCalledOnce();
    },
  );

  it("promotes a Code scratch Project at its current version without enabling Work Developer tools", async () => {
    const scratch = project(codeId, "code", { origin: "scratch", bindingRevisionId: revisionId });
    const { api } = client({ ...bootstrap(), active: [scratch] });
    const promoted = {
      ...boundProject(codeId, "code"),
      name: "Prototype",
      version: 2 as AggregateVersion,
    };
    vi.mocked(api.executeProject).mockResolvedValue({
      kind: "scratch-project-promoted",
      project: promoted,
    });
    const { result } = renderHook(() => useProjectController({ activeMode: "code", client: api }));
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const outcome = await act(async () =>
      result.current.promoteScratch(codeId, " Prototype ", true),
    );
    expect(outcome).toEqual({ status: "promoted", project: promoted });
    expect(api.executeProject).toHaveBeenCalledExactlyOnceWith({
      kind: "promote-scratch-project",
      projectId: codeId,
      expectedVersion: scratch.version,
      name: "Prototype",
      initializeGit: true,
    });
    expect(api.bootstrap).toHaveBeenCalledTimes(2);
    expect(result.current.announcement).toBe("Prototype is now a Project.");
  });

  it.each(["type", "binding"])(
    "refuses a changed %s on promotion before a follow-up command or announcement",
    async (mismatch) => {
      const scratch = project(codeId, "code", {
        origin: "scratch",
        bindingRevisionId:
          mismatch === "binding"
            ? decodeBindingRevisionId("00000000-0000-4000-8000-000000000823")
            : revisionId,
      });
      const { api } = client({ ...bootstrap(), active: [scratch] });
      api.promoteScratchProject = vi.fn(async () =>
        boundProject(codeId, mismatch === "type" ? "work" : "code"),
      );
      const { result } = renderHook(() =>
        useProjectController({ activeMode: "code", client: api }),
      );
      await waitFor(() => expect(result.current.status).toBe("ready"));
      const outcome = await act(async () =>
        result.current.promoteScratch(codeId, "Prototype", true),
      );
      expect(outcome.status).toBe("refused");
      expect(api.promoteScratchProject).toHaveBeenCalledExactlyOnceWith({
        projectId: codeId,
        projectType: "code",
        expectedVersion: scratch.version,
        name: "Prototype",
        initializeGit: true,
      });
      expect(api.executeProject).not.toHaveBeenCalled();
      expect(api.bootstrap).toHaveBeenCalledOnce();
      expect(result.current.announcement).toBe("");
    },
  );

  it("adds each chosen folder as a checkout Project, asks the host to skip ones already added, and reports every folder", async () => {
    const server = client();
    const existing = project(codeId, "code", { name: "Octant" });
    vi.mocked(server.api.executeProject).mockImplementation(async (command) => {
      if (command.kind !== "create-code-project") throw new Error("unexpected command");
      if (command.name === "octant") {
        return { kind: "code-project-already-added", project: existing } as never;
      }
      if (command.name === "broken") throw new Error("The folder is gone.");
      return {
        kind: "code-project-created",
        project: project(command.projectId, "code", { name: command.name }),
      } as never;
    });
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "code", client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let outcomes: Awaited<ReturnType<typeof result.current.addCodeFolders>> = [];
    await act(async () => {
      outcomes = await result.current.addCodeFolders(
        [
          { receiptId: `${"R".repeat(42)}A`, displayName: "api" },
          { receiptId: `${"R".repeat(42)}E`, displayName: "octant" },
          { receiptId: `${"R".repeat(42)}I`, displayName: "broken" },
        ],
        undefined,
        true,
      );
    });

    expect(outcomes.map((outcome) => [outcome.displayName, outcome.status])).toEqual([
      ["api", "added"],
      ["octant", "already-added"],
      ["broken", "failed"],
    ]);
    expect(outcomes[1]).toMatchObject({ projectId: codeId, projectName: "Octant" });
    expect(outcomes[2]).toMatchObject({ message: "The folder is gone." });
    for (const [command] of vi.mocked(server.api.executeProject).mock.calls) {
      expect(command).toMatchObject({
        kind: "create-code-project",
        skipIfAlreadyAProject: true,
        initializeGit: true,
      });
    }
  });

  it("uses current aggregate versions for pin, archive, restore, and relink commands", async () => {
    const server = client();
    vi.mocked(server.api.executeProject).mockResolvedValue({} as never);
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "code", activeProjectId: codeId, client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const receiptId = `${"R".repeat(42)}A`;

    await act(async () => result.current.move(codeId, false));
    await act(async () => result.current.setArchived(codeId, true));
    await act(async () => result.current.setArchived(codeId, false));
    await act(async () => result.current.relink(codeId, receiptId));

    expect(server.api.executeProject).toHaveBeenNthCalledWith(1, {
      kind: "move-project",
      projectId: codeId,
      expectedVersion: 1,
      pinned: false,
    });
    expect(server.api.executeProject).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ kind: "change-project-lifecycle", lifecycle: "archived" }),
    );
    expect(server.api.executeProject).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ kind: "change-project-lifecycle", lifecycle: "active" }),
    );
    expect(server.api.executeProject).toHaveBeenNthCalledWith(4, {
      kind: "relink-project",
      projectId: codeId,
      expectedVersion: 1,
      receiptId,
    });
  });
  it("sends the add and remove extra folder commands under the current version and reports a refusal as a value", async () => {
    const server = client();
    vi.mocked(server.api.executeProject)
      .mockResolvedValueOnce({} as never)
      .mockResolvedValueOnce({} as never)
      .mockRejectedValueOnce({
        category: "invalid",
        message: "Your home folder cannot be added to a Project.",
      });
    const { result } = renderHook(() =>
      useProjectController({ activeMode: "code", activeProjectId: codeId, client: server.api }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));
    const receiptId = `${"R".repeat(42)}A`;

    let added: unknown;
    let removed: unknown;
    let refused: unknown;
    await act(async () => {
      added = await result.current.addExtraFolder(codeId, receiptId);
    });
    await act(async () => {
      removed = await result.current.removeExtraFolder(codeId, "/Users/example/Dev/Research");
    });
    await act(async () => {
      refused = await result.current.addExtraFolder(codeId, receiptId);
    });

    expect(server.api.executeProject).toHaveBeenNthCalledWith(1, {
      kind: "add-project-extra-folder",
      projectId: codeId,
      expectedVersion: 1,
      receiptId,
    });
    expect(server.api.executeProject).toHaveBeenNthCalledWith(2, {
      kind: "remove-project-extra-folder",
      projectId: codeId,
      expectedVersion: 1,
      canonicalRoot: "/Users/example/Dev/Research",
    });
    expect(added).toEqual({ status: "changed" });
    expect(removed).toEqual({ status: "changed" });
    expect(refused).toEqual({
      status: "refused",
      message: "Your home folder cannot be added to a Project.",
    });
  });

  it("refuses to add an extra folder to a memory Project without sending a command", async () => {
    const server = client();
    const { result } = renderHook(() =>
      useProjectController({
        activeMode: "chat",
        activeProjectId: folderlessThreadId,
        client: server.api,
      }),
    );
    await waitFor(() => expect(result.current.status).toBe("ready"));

    let outcome: unknown;
    await act(async () => {
      outcome = await result.current.addExtraFolder(folderlessThreadId, `${"R".repeat(42)}A`);
    });

    expect(outcome).toMatchObject({ status: "refused" });
    expect(server.api.executeProject).not.toHaveBeenCalled();
  });
});
