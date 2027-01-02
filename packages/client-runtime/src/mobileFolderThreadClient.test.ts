import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import { describe, expect, it, vi } from "vitest";
import {
  decodeSideChatDraftReturnReference,
  decodeWorkRequest,
  decodeThreadWithFolderGrant,
  HELD_STREAM_MEDIA_TYPE,
} from "@octant/contracts";
import {
  answerMobileWorkQuestion,
  approveMobileWorkCoordinatorProposal,
  createMobileScratchProject,
  createMobileFolderThreadWithFirstTurn,
  createMobileFolderThread,
  declineMobileWorkCoordinatorProposal,
  designateMobileWorkCoordinator,
  dismissMobileWorkQuestion,
  fetchMobileProjectSummary,
  fetchMobileFolderProjects,
  followMobileFolderTurns,
  listMobileFolderProjects,
  listMobileWorkRequests,
  loadMobileWorkCoordinatorProposals,
  loadMobileFolderThread,
  loadMobileFolderTranscript,
  loadMobileFolderTurns,
  promoteMobileScratchProject,
  resolveMobileWorkApproval,
  sendMobileFolderTurn,
} from "./mobileFolderThreadClient";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const hostId = "11111111-1111-4111-8111-111111111111";
const projectId = "20000000-0000-4000-8000-000000000001";
const providerInstanceId = "10000000-0000-4000-8000-000000000001";
const now = "2026-08-05T20:00:00.000Z";
const threadId = "00000000-0000-4000-8000-000000000201";

/** The landscape the desktop draws for the only Project in a list. */
const mark = { hue: 345, scene: "sun-right" };
const workSummary = {
  id: projectId,
  name: "Atlas Work",
  lifecycle: "active",
  pinned: false,
  rank: "0/1",
  version: 1,
  createdAt: now,
  updatedAt: now,
  type: "work",
  binding: { canonicalRoot: "/tmp/atlas" },
  bindingRevisionId: "30000000-0000-4000-8000-000000000001",
} as const;

const chatSummary = {
  id: "20000000-0000-4000-8000-000000000002",
  name: "Chat only",
  lifecycle: "active",
  pinned: false,
  rank: "1/1",
  version: 1,
  createdAt: now,
  updatedAt: now,
  type: "chat",
} as const;

describe("mobile work create", () => {
  it("lists only active work projects", () => {
    expect(
      listMobileFolderProjects([
        workSummary,
        chatSummary,
        { ...workSummary, id: "20000000-0000-4000-8000-000000000003", lifecycle: "archived" },
      ] as never),
    ).toEqual([
      {
        projectId,
        name: "Atlas Work",
        bindingRevisionId: "30000000-0000-4000-8000-000000000001",
        version: 1,
        mark,
      },
    ]);
  });

  it("marks a Project as the desktop does once an older one is archived", async () => {
    const older = {
      ...workSummary,
      id: "20000000-0000-4000-8000-000000000017",
      name: "Older",
      lifecycle: "archived",
      createdAt: "2026-08-01T09:30:00.000Z",
    } as const;
    const listed = await fetchMobileFolderProjects({
      hostId,
      authenticatedFetch: async ({ path }) =>
        path === "/api/projects/bootstrap"
          ? Response.json({
              active: [workSummary],
              archived: [older],
              availability: [],
              memory: [],
            })
          : new Response("missing", { status: 404 }),
    });
    expect(listed.map((project) => project.name)).toEqual(["Atlas Work"]);
    // The archived Project keeps the colour both would have had.
    expect(listed[0]?.mark).toEqual({ ...mark, hue: 25 });
  });

  it("carries scratch origin, saved actions, and developer tools flag on active Work projects", () => {
    const action = {
      id: "40000000-0000-4000-8000-000000000011",
      name: "Build report",
      command: "bun run report",
      directory: ".",
    };
    expect(
      listMobileFolderProjects([
        {
          ...workSummary,
          origin: "scratch",
          actions: [action],
          developerTools: { enabled: true },
        },
      ] as never),
    ).toEqual([
      {
        projectId,
        name: "Atlas Work",
        bindingRevisionId: "30000000-0000-4000-8000-000000000001",
        version: 1,
        origin: "scratch",
        actions: [action],
        developerToolsEnabled: true,
      },
    ]);
  });

  it("creates and promotes a scratch folder Work project and maps host refusals", async () => {
    const sent: Array<Record<string, unknown>> = [];
    const bindingHistory = [
      {
        revisionId: "30000000-0000-4000-8000-000000000001",
        revision: 1,
        currentBinding: { canonicalRoot: "/tmp/atlas" },
        actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
        changedAt: now,
      },
    ];
    const scratchSummary = { ...workSummary, origin: "scratch" as const, version: 1 };
    const { bindingRevisionId: _ignored1, ...workProjectBase } = workSummary;
    const scratchProject = {
      ...workProjectBase,
      origin: "scratch" as const,
      version: 1,
      bindingHistory,
    };
    const promotedProject = {
      ...workProjectBase,
      name: "Trip plan",
      version: 2,
      bindingHistory,
    };
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: vi.fn(async ({ method, path, body }) => {
        if (method === "GET" && path === "/api/projects/bootstrap") {
          return Response.json({
            active: [scratchSummary],
            archived: [],
            availability: [],
            memory: [],
          });
        }
        const parsed = JSON.parse(String(body ?? "{}")) as Record<string, unknown>;
        sent.push(parsed);
        if (parsed.kind === "create-scratch-project") {
          return Response.json({
            kind: "scratch-project-created",
            project: scratchProject,
            warning: "This thread's folder is inside a Git repository.",
          });
        }
        return Response.json({ kind: "scratch-project-promoted", project: promotedProject });
      }),
    };

    const created = await createMobileScratchProject(transport, {
      title: "Plan trip",
      projectId,
    });
    expect(created).toEqual({
      status: "created",
      project: {
        projectId,
        name: "Atlas Work",
        bindingRevisionId: "30000000-0000-4000-8000-000000000001",
        version: 1,
        origin: "scratch",
      },
      warning: "This thread's folder is inside a Git repository.",
    });

    const summary = await fetchMobileProjectSummary(transport, projectId);
    expect(summary?.version).toBe(1);

    const promoted = await promoteMobileScratchProject(transport, {
      projectId,
      expectedVersion: 1,
      name: "Trip plan",
      initializeGit: true,
    });
    expect(promoted).toEqual({
      status: "promoted",
      project: {
        projectId,
        name: "Trip plan",
        bindingRevisionId: "30000000-0000-4000-8000-000000000001",
        version: 2,
      },
    });
    expect(sent[1]).toMatchObject({
      kind: "promote-scratch-project",
      projectId,
      expectedVersion: 1,
      name: "Trip plan",
      initializeGit: true,
    });

    const refusedTransport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: vi.fn(
        async () =>
          new Response(JSON.stringify({ category: "unauthorized", message: "Not allowed" }), {
            status: 403,
          }),
      ),
    };
    expect(
      await createMobileScratchProject(refusedTransport, { title: "Plan trip", projectId }),
    ).toEqual({
      status: "refused",
      reason: "unauthorized",
      message: "Not allowed",
    });
  });

  it("requests and promotes a private Code folder by ID and refuses a mismatched binding", async () => {
    const { bindingRevisionId, ...fields } = workSummary;
    const project = {
      ...fields,
      type: "code",
      codeAccessPersistence: "current-session",
      bindingHistory: [
        {
          revisionId: bindingRevisionId,
          revision: 1,
          currentBinding: fields.binding,
          actor: { kind: "local-user", actorId: "00000000-0000-4000-8000-000000000002" },
          changedAt: now,
        },
      ],
    };
    const commands: Array<Record<string, unknown>> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ body }) => {
        const command = JSON.parse(String(body)) as Record<string, unknown>;
        commands.push(command);
        return command.kind === "promote-scratch-project"
          ? Response.json({ kind: "scratch-project-promoted", project })
          : Response.json({
              kind: "scratch-project-created",
              project: { ...project, origin: "scratch" },
            });
      },
    };
    const created = await createMobileScratchProject(transport, {
      title: "Trip",
      projectId,
      projectType: "code",
    });
    expect(commands[0]).toMatchObject({
      kind: "create-scratch-project",
      projectType: "code",
      projectId,
      expectedVersion: 0,
    });
    expect(created).toMatchObject({
      status: "created",
      project: { projectId, root: "/tmp/atlas", origin: "scratch" },
    });
    const promoted = await promoteMobileScratchProject(transport, {
      projectId,
      expectedVersion: 1,
      name: "Travel",
    });
    expect(promoted).toMatchObject({
      status: "promoted",
      project: { projectId, root: "/tmp/atlas" },
    });
    await expect(
      createMobileScratchProject(transport, {
        title: "Trip",
        projectId: chatSummary.id,
        projectType: "code",
      }),
    ).resolves.toMatchObject({ status: "refused" });
    await expect(
      createMobileScratchProject(transport, { title: "Trip", projectId }),
    ).resolves.toMatchObject({ status: "refused" });
  });

  it("uses the older private folder request only after a strict command decode refusal", async () => {
    const commands: Array<Record<string, unknown>> = [];
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: async ({ body }) => {
        commands.push(JSON.parse(String(body)) as Record<string, unknown>);
        return commands.length === 1
          ? Response.json(
              { category: "invalid", message: "Project command is invalid." },
              { status: 400 },
            )
          : Response.json({ category: "unauthorized", message: "Not allowed" }, { status: 403 });
      },
    };
    const input = { title: "Trip", projectId, projectType: "code" as const };
    expect(await createMobileScratchProject(transport, input)).toMatchObject({
      status: "refused",
      reason: "unauthorized",
    });
    expect(commands).toHaveLength(2);
    expect(commands[1]).toMatchObject({ projectId, title: "Trip", kind: "create-scratch-project" });
    expect(commands[1]).not.toHaveProperty("projectType");
    expect(await createMobileScratchProject(transport, input)).toMatchObject({
      status: "refused",
      reason: "unauthorized",
    });
    expect(commands).toHaveLength(3);
  });

  it.each([
    [400, { category: "invalid", message: "Unexpected field." }],
    [400, { category: "invalid", error: "Project command is invalid." }],
    [400, { category: "invalid", message: "Project command is invalid.", projectId }],
    [403, { category: "invalid", message: "Project command is invalid." }],
    [400, { category: "unsupported", message: "Repository required." }],
    [503, { category: "unavailable", message: "Try again." }],
  ] as const)(
    "does not switch private folder requests after a denied or ambiguous response (%i, %j)",
    async (status, body) => {
      const authenticatedFetch = vi.fn(async () => Response.json(body, { status }));
      await expect(
        createMobileScratchProject(
          { hostId, authenticatedFetch },
          { title: "Trip", projectId, projectType: "code" },
        ),
      ).resolves.toMatchObject({ status: "refused" });
      expect(authenticatedFetch).toHaveBeenCalledTimes(1);
    },
  );

  it("fetches projects, creates a folder thread on the host, and sends the prompt as its first turn", async () => {
    const startedTurns: Array<{ prompt?: string; threadId?: string; authority?: unknown }> = [];
    const thread = {
      id: threadId,
      projectId,
      title: "Ship work",
      lifecycle: "active",
      providerInstanceId,
      modelId: "model-a",
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    const fetch = vi.fn(
      async ({ method, path, body }: { method: string; path: string; body?: string }) => {
        if (method === "GET" && path === "/api/projects/bootstrap") {
          return Response.json({
            active: [workSummary, chatSummary],
            archived: [],
            availability: [],
            memory: [],
          });
        }
        if (method === "POST" && path === "/api/work/threads/commands") {
          const payload = JSON.parse(body ?? "{}") as {
            kind?: string;
            hostId?: string;
            title?: string;
            modelOptionValues?: Record<string, string>;
          };
          expect(payload.kind).toBe(WIRE_THREAD_COMMAND.folder.create);
          expect(payload.modelOptionValues).toEqual({ effort: "high" });
          expect(payload.hostId).toBe("local");
          expect(payload.title).toBe("Ship work");
          return Response.json({ kind: "thread-created", thread });
        }
        if (method === "POST" && path === "/api/work/turns") {
          const payload = JSON.parse(body ?? "{}") as {
            kind?: string;
            prompt?: string;
            threadId?: string;
            authority?: { bindingRevisionId?: string; modelId?: string };
          };
          startedTurns.push(payload);
          return Response.json({ kind: "accepted", turn: acceptedTurn(payload) });
        }
        return new Response("missing", { status: 404 });
      },
    );
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };

    expect(await fetchMobileFolderProjects(transport)).toEqual([
      {
        projectId,
        name: "Atlas Work",
        bindingRevisionId: "30000000-0000-4000-8000-000000000001",
        version: 1,
        mark,
      },
    ]);
    const row = await createMobileFolderThreadWithFirstTurn({
      transport,
      prompt: "Ship work",
      projectId,
      providerInstanceId,
      modelId: "model-a",
      modelOptionValues: { effort: "high" },
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
    });
    expect(row).toMatchObject({
      hostId,
      mode: "work",
      threadId,
      title: "Ship work",
    });
    expect(startedTurns).toEqual([
      expect.objectContaining({
        kind: WIRE_THREAD_COMMAND.folder.startTurn,
        threadId,
        prompt: "Ship work",
        authority: expect.objectContaining({
          bindingRevisionId: "30000000-0000-4000-8000-000000000001",
          modelId: "model-a",
          confinementPosture: "project-root-confined",
        }),
      }),
    ]);

    await expect(
      createMobileFolderThread({
        transport,
        projectId,
        title: "   ",
        providerInstanceId,
        modelId: "model-a",
        bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      }),
    ).rejects.toMatchObject({ category: "unavailable" });
  });

  it("names the thread it made even when that thread's first turn then fails to start", async () => {
    const fetch = vi.fn(async ({ method, path }: { method: string; path: string }) => {
      if (method === "POST" && path === "/api/work/threads/commands") {
        return Response.json({
          kind: "thread-created",
          thread: {
            id: threadId,
            projectId,
            title: "Ship work",
            lifecycle: "active",
            providerInstanceId,
            modelId: "model-a",
            version: 1,
            createdAt: now,
            updatedAt: now,
          },
        });
      }
      return new Response("unavailable", { status: 503 });
    });
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    const created: Array<{ readonly hostId: string; readonly threadId: string }> = [];

    await expect(
      createMobileFolderThreadWithFirstTurn({
        transport,
        prompt: "Ship work",
        projectId,
        providerInstanceId,
        modelId: "model-a",
        bindingRevisionId: "30000000-0000-4000-8000-000000000001",
        onCreated: (row) => created.push({ hostId: row.hostId, threadId: row.threadId }),
      }),
    ).rejects.toMatchObject({ category: "unavailable" });
    expect(created).toEqual([{ hostId, threadId }]);
  });
});

function acceptedTurn(payload: {
  prompt?: string;
  threadId?: string;
  authority?: unknown;
}): Record<string, unknown> {
  return {
    requestId: "40000000-0000-4000-8000-000000000001",
    threadId: payload.threadId,
    turnId: "40000000-0000-4000-8000-000000000002",
    projectId,
    authority: payload.authority,
    status: "accepted",
    prompt: payload.prompt,
    transcript: [{ role: "user", text: payload.prompt }],
    capabilities: {
      workspace: "project-backed",
      confinement: "project-root-confined",
      shell: "denied",
      git: "denied",
      worktree: "denied",
      pullRequest: "denied",
      code: "denied",
    },
    version: 1,
    acceptedAt: now,
    updatedAt: now,
  };
}

describe("mobile work follow-through", () => {
  const thread = {
    id: threadId,
    projectId,
    title: "Ship work",
    lifecycle: "active",
    providerInstanceId,
    modelId: "model-a",
    bindingRevisionId: "30000000-0000-4000-8000-000000000001",
    version: 3,
    createdAt: now,
    updatedAt: now,
    authority: {
      hostId: "local",
      projectId,
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      workingDirectory: ".",
      confinementPosture: "project-root-confined",
      providerInstanceId,
      modelId: "model-a",
    },
  };

  function transport(
    turns: Array<Record<string, unknown>>,
    started: Array<Record<string, unknown>>,
  ): MobileRemoteTransport {
    const fetch = async ({
      method,
      path,
      body,
    }: {
      method: string;
      path: string;
      body?: string;
    }) => {
      if (method === "GET" && path === "/api/work/threads/bootstrap") {
        const { authority: _authority, ...listed } = thread;
        return Response.json({ threads: [listed] });
      }
      if (method === "GET" && path === `/api/work/turns/transcript/${threadId}`) {
        return Response.json({ threadId, turns, liveCursor: turns.length });
      }
      if (method === "POST" && path === "/api/work/turns") {
        const payload = JSON.parse(body ?? "{}") as Record<string, unknown>;
        started.push(payload);
        return Response.json({ kind: "accepted", turn: acceptedTurn(payload) });
      }
      return new Response("missing", { status: 404 });
    };
    return { hostId, authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"] };
  }

  it("reads an existing folder thread and its transcript from the host", async () => {
    const port = transport(
      [acceptedTurn({ prompt: "Earlier ask", threadId, authority: thread.authority })],
      [],
    );
    await expect(loadMobileFolderThread(port, threadId)).resolves.toMatchObject({
      id: threadId,
      title: "Ship work",
    });
    const transcript = await loadMobileFolderTranscript(port, threadId);
    expect(transcript.turns.map((turn) => turn.prompt)).toEqual(["Earlier ask"]);
    await expect(
      loadMobileFolderThread(port, "00000000-0000-4000-8000-000000000999"),
    ).rejects.toMatchObject({ category: "unavailable" });
  });

  it("reads an archived folder thread through the per-thread route, and says so when the host has none", async () => {
    const { authority: _authority, ...listed } = thread;
    const paths: string[] = [];
    const port: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async ({ method, path }: { method: string; path: string }) => {
        paths.push(`${method} ${path}`);
        if (path === `/api/work/threads/${threadId}`) return Response.json({ thread: listed });
        return new Response("not found", { status: 400 });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };

    await expect(loadMobileFolderThread(port, threadId)).resolves.toMatchObject({ id: threadId });
    await expect(
      loadMobileFolderThread(port, "00000000-0000-4000-8000-000000000999"),
    ).rejects.toMatchObject({ category: "unavailable" });
    expect(paths.some((entry) => entry.includes("bootstrap"))).toBe(false);
  });

  it("opens a folder thread on its newest window and never reads the whole transcript", async () => {
    const paths: string[] = [];
    const turn = acceptedTurn({ prompt: "Newest ask", threadId, authority: thread.authority });
    const port: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async ({ path, query }: { path: string; query?: string }) => {
        paths.push(`${path}${query ?? ""}`);
        if (path === `/api/work/turns/window/${threadId}`) {
          return Response.json({
            version: 1,
            threadId,
            turns: [turn],
            liveCursor: 4,
            hasEarlier: true,
            hasLater: false,
          });
        }
        return new Response("missing", { status: 404 });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };

    const newest = await loadMobileFolderTurns(port, threadId);

    expect(newest.turns.map((entry) => entry.prompt)).toEqual(["Newest ask"]);
    expect(newest.hasEarlier).toBe(true);
    // Where the live stream goes on from these turns.
    expect(newest.liveCursor).toBe(4);
    expect(paths).toEqual([`/api/work/turns/window/${threadId}?limit=30`]);
  });

  it("reads the page before an earlier turn and falls back to the transcript on a host without windows", async () => {
    const requestId = "40000000-0000-4000-8000-000000000001";
    const queries: string[] = [];
    const windowless: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async ({ path }: { path: string }) =>
        path.startsWith("/api/work/turns/window/")
          ? new Response("missing", { status: 404 })
          : Response.json({
              threadId,
              turns: [acceptedTurn({ prompt: "Only ask", threadId, authority: thread.authority })],
              liveCursor: 1,
            })) as MobileRemoteTransport["authenticatedFetch"],
    };
    const whole = await loadMobileFolderTurns(windowless, threadId);
    expect(whole.hasEarlier).toBe(false);
    expect(whole).not.toHaveProperty("liveCursor");
    const paged: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async ({ query }: { query?: string }) => {
        queries.push(query ?? "");
        return Response.json({
          version: 1,
          threadId,
          turns: [],
          liveCursor: 1,
          hasEarlier: false,
          hasLater: true,
        });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    // An earlier page says nothing about what the newest turns are current to.
    expect(await loadMobileFolderTurns(paged, threadId, { before: requestId })).not.toHaveProperty(
      "liveCursor",
    );
    // The last few alone still say it.
    expect(await loadMobileFolderTurns(paged, threadId, { limit: 3 })).toMatchObject({
      liveCursor: 1,
    });
    expect(queries).toEqual([`?limit=30&before=${requestId}`, "?limit=3"]);
  });

  describe("following a running turn", () => {
    const requestId = "40000000-0000-4000-8000-000000000001";
    const encoder = new TextEncoder();
    const delta = (sequence: number, text: string, of = threadId) =>
      `${JSON.stringify({ kind: "response-delta", sequence, threadId: of, requestId, text })}\n`;
    const answering = (response: () => Response) => {
      const requests: unknown[] = [];
      const port: MobileRemoteTransport = {
        hostId,
        authenticatedFetch: (async (input: { signal?: AbortSignal }) => {
          const { signal: _signal, ...request } = input;
          requests.push(request);
          return response();
        }) as MobileRemoteTransport["authenticatedFetch"],
      };
      return { port, requests };
    };
    const stream = (body: ConstructorParameters<typeof Response>[0]) =>
      new Response(body, { headers: { "content-type": "application/x-ndjson" } });
    const follow = (
      transport: MobileRemoteTransport,
      afterSequence: number,
      onHeard?: () => void,
      signal = new AbortController().signal,
    ) => {
      const batches: number[][] = [];
      const ended = followMobileFolderTurns({
        transport,
        threadId,
        afterSequence,
        signal,
        onFrames: (frames) => batches.push(frames.map((frame) => frame.sequence)),
        ...(onHeard === undefined ? {} : { onHeard }),
      });
      return { ended, batches };
    };

    it("hands frames over while the answer is open, and hears a quiet host's blank lines", async () => {
      let host: ReadableStreamDefaultController<Uint8Array> | undefined;
      const { port, requests } = answering(() =>
        stream(
          new ReadableStream<Uint8Array>({
            start: (controller) => {
              host = controller;
            },
          }),
        ),
      );
      const onHeard = vi.fn();
      const { ended, batches } = follow(port, 4, onHeard);
      await vi.waitFor(() => expect(host).toBeDefined());
      expect(requests).toEqual([
        {
          method: "GET",
          path: `/api/work/turns/stream/${threadId}`,
          query: "?afterSequence=4",
          headers: { accept: `application/x-ndjson, ${HELD_STREAM_MEDIA_TYPE}` },
        },
      ]);

      host?.enqueue(encoder.encode("\n"));
      await vi.waitFor(() => expect(onHeard).toHaveBeenCalledTimes(2));
      expect(batches).toEqual([]);

      // A backlog in one piece is one batch; a frame cut in two waits for its end.
      const cut = delta(7, "three");
      host?.enqueue(encoder.encode(delta(5, "one") + delta(6, "two") + cut.slice(0, 20)));
      await vi.waitFor(() => expect(batches).toEqual([[5, 6]]));
      host?.enqueue(encoder.encode(cut.slice(20)));
      await vi.waitFor(() => expect(batches).toEqual([[5, 6], [7]]));

      host?.close();
      await expect(ended).resolves.toEqual({ status: "closed" });
    });

    it("refuses a sequence that does not grow and another thread's frame, after what was whole", async () => {
      for (const bad of [delta(5, "again"), delta(6, "b", projectId), "not a frame\n"]) {
        const { ended, batches } = follow(answering(() => stream(delta(5, "a") + bad)).port, 4);
        await expect(ended).rejects.toMatchObject({ category: "unavailable" });
        expect(batches).toEqual([[5]]);
      }
    });

    it("hands over the host's word that the turns must be read again, whatever its sequence", async () => {
      const line = JSON.stringify({ kind: "snapshot-required", sequence: 0, threadId });
      const { ended, batches } = follow(answering(() => stream(`${line}\n`)).port, 42);
      await expect(ended).resolves.toEqual({ status: "closed" });
      expect(batches).toEqual([[0]]);
    });

    it("says a host without the stream cannot be followed, and fails on any other refusal", async () => {
      const refused = (status: number) =>
        follow(answering(() => new Response("no", { status })).port, 0).ended;
      await expect(refused(404)).resolves.toEqual({ status: "unsupported" });
      // A host that starts or is busy says so, and is asked again.
      await expect(refused(503)).rejects.toMatchObject({ category: "unavailable" });
      await expect(refused(403)).rejects.toMatchObject({ category: "rejected" });
      await expect(refused(401)).rejects.toMatchObject({ category: "unavailable" });
      await expect(
        follow(answering(() => Response.json({ turns: [] })).port, 0).ended,
      ).rejects.toMatchObject({ category: "unavailable" });
    });
  });

  it("reads a folder transcript whose answer carries fields this build does not know", async () => {
    const port = transport(
      [
        {
          ...acceptedTurn({ prompt: "Earlier ask", threadId, authority: thread.authority }),
          futureActivity: [{ id: "step-1", name: "read", state: "succeeded" }],
        },
      ],
      [],
    );
    const transcript = await loadMobileFolderTranscript(port, threadId);
    expect(transcript.turns.map((turn) => turn.prompt)).toEqual(["Earlier ask"]);
    expect(transcript.turns[0]).not.toHaveProperty("futureActivity");
  });

  it("refuses a folder transcript whose threadId does not match the request", async () => {
    const otherThreadId = "00000000-0000-4000-8000-000000000202";
    const fetch = async ({ method, path }: { method: string; path: string }) => {
      if (method === "GET" && path === `/api/work/turns/transcript/${threadId}`) {
        return Response.json({ threadId: otherThreadId, turns: [], liveCursor: 0 });
      }
      return new Response("missing", { status: 404 });
    };
    const port: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: fetch as MobileRemoteTransport["authenticatedFetch"],
    };
    await expect(loadMobileFolderTranscript(port, threadId)).rejects.toMatchObject({
      category: "unavailable",
      message: "The host returned the transcript for a different thread.",
    });
  });

  it("sends a follow-up under the thread's own authority and returns the accepted turn", async () => {
    const started: Array<Record<string, unknown>> = [];
    const port = transport([], started);
    const loaded = await loadMobileFolderThread(port, threadId);
    const turn = await sendMobileFolderTurn({
      transport: port,
      thread: loaded,
      prompt: "  Now ship it  ",
    });
    expect(turn.prompt).toBe("Now ship it");
    expect(started).toEqual([
      expect.objectContaining({
        kind: WIRE_THREAD_COMMAND.folder.startTurn,
        threadId,
        prompt: "Now ship it",
        authority: {
          hostId: "local",
          projectId,
          bindingRevisionId: "30000000-0000-4000-8000-000000000001",
          workingDirectory: ".",
          confinementPosture: "project-root-confined",
          providerInstanceId,
          modelId: "model-a",
        },
      }),
    ]);
    await expect(
      sendMobileFolderTurn({ transport: port, thread: loaded, prompt: "   " }),
    ).rejects.toMatchObject({ category: "unavailable" });
  });

  it("sends the photos staged for the thread with its follow-up", async () => {
    const started: Array<Record<string, unknown>> = [];
    const port = transport([], started);
    const loaded = await loadMobileFolderThread(port, threadId);
    const photoId = "00000000-0000-4000-8000-000000000401";
    await sendMobileFolderTurn({
      transport: port,
      thread: loaded,
      prompt: "What is on this whiteboard?",
      attachmentIds: [photoId],
    });
    expect(started[0]).toMatchObject({ attachmentIds: [photoId] });
  });

  it("sends picked @file mention paths with the Work follow-up and omits empty lists", async () => {
    const started: Array<Record<string, unknown>> = [];
    const port = transport([], started);
    const loaded = await loadMobileFolderThread(port, threadId);
    await sendMobileFolderTurn({
      transport: port,
      thread: loaded,
      prompt: "Check @notes.md and @docs/plan.md",
      fileMentionPaths: ["notes.md", "docs/plan.md"],
    });
    await sendMobileFolderTurn({
      transport: port,
      thread: loaded,
      prompt: "No file mentions here",
      fileMentionPaths: [],
    });
    expect(started[0]).toMatchObject({ fileMentionPaths: ["notes.md", "docs/plan.md"] });
    expect(started[1]).not.toHaveProperty("fileMentionPaths");
  });

  it("sends where a Side Chat reply in the draft came from", async () => {
    const started: Array<Record<string, unknown>> = [];
    const port = transport([], started);
    const loaded = await loadMobileFolderThread(port, threadId);
    const reference = {
      sidecarThreadId: "00000000-0000-4000-8000-0000000000a1",
      sourceThreadId: "00000000-0000-4000-8000-0000000000a2",
      sourceMode: "work" as const,
      turnId: "00000000-0000-4000-8000-0000000000a3",
      attemptId: "00000000-0000-4000-8000-0000000000a4",
      answerDigest: "a".repeat(64),
    };
    await sendMobileFolderTurn({
      transport: port,
      thread: loaded,
      prompt: "Use this",
      sideChatReturns: [decodeSideChatDraftReturnReference(reference)],
    });
    expect(started[0]).toMatchObject({ sideChatReturns: [reference] });
  });
});

describe("mobile Work level-change asks", () => {
  const pendingLevelChange = {
    requestId: "11111111-1111-4111-8111-111111111111",
    projectId,
    threadId,
    providerInstanceId,
    providerSessionId: "55555555-5555-4555-8555-555555555555",
    providerRequestId: "provider-req-1",
    detail: {
      kind: "approval",
      action: "exit-plan",
      description: "The plan is ready.",
      levelChange: { to: "ask-first", plan: "1. Read.\n2. Change." },
    },
    status: "pending",
    requestedAt: now,
    version: 3,
  } as const;

  it("lists only the thread's pending requests, scoped by its Project", async () => {
    const calls: Array<{ path: string; query?: string }> = [];
    const settled = {
      ...pendingLevelChange,
      requestId: "66666666-6666-4666-8666-666666666666",
      status: "resolved",
      resolution: { kind: "approval", approved: true },
      settledAt: now,
    };
    const port: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async (input: { path: string; query?: string }) => {
        calls.push(input);
        return new Response(JSON.stringify({ requests: [pendingLevelChange, settled] }));
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    const requests = await listMobileWorkRequests(port, { threadId, projectId });
    expect(requests.map((request) => String(request.requestId))).toEqual([
      pendingLevelChange.requestId,
    ]);
    expect(calls[0]?.path).toBe("/api/work/requests");
    // The transport appends the query to the path as given, so it carries its own "?".
    expect(calls[0]?.query?.startsWith("?")).toBe(true);
    expect(Object.fromEntries(new URLSearchParams(calls[0]?.query))).toEqual({
      projectId,
      threadId,
      reads: "approval-answers",
    });
  });

  it("asks for what each approval can be answered with, and reads again plainly from a host that refuses the word", async () => {
    const queries: Array<string | undefined> = [];
    const port: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async (input: { query?: string }) => {
        queries.push(input.query);
        return input.query?.includes("reads=") === true
          ? new Response(JSON.stringify({ code: "invalid", message: "Unknown query." }), {
              status: 400,
            })
          : new Response(JSON.stringify({ requests: [pendingLevelChange] }));
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    const requests = await listMobileWorkRequests(port, { threadId, projectId });
    expect(requests).toHaveLength(1);
    expect(queries).toHaveLength(2);
    expect(Object.fromEntries(new URLSearchParams(queries[1]))).toEqual({ projectId, threadId });
  });

  it("keeps an allow for the session only when the phone asks for it", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const port: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async (input: { body?: string }) => {
        bodies.push(JSON.parse(input.body ?? "{}") as Record<string, unknown>);
        return new Response(JSON.stringify({ code: "stale", message: "Gone." }), { status: 409 });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    const request = { requestId: pendingLevelChange.requestId, version: 3 } as Parameters<
      typeof resolveMobileWorkApproval
    >[0]["request"];
    await resolveMobileWorkApproval({
      transport: port,
      request,
      approved: true,
      keepForSession: true,
    });
    await resolveMobileWorkApproval({
      transport: port,
      request,
      approved: false,
      keepForSession: true,
    });
    expect(bodies[0]).toMatchObject({ keepForSession: true });
    expect(bodies[1]).not.toHaveProperty("keepForSession");
  });

  it("gives a reason only with a denial", async () => {
    const bodies: Array<Record<string, unknown>> = [];
    const port: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async (input: { body?: string }) => {
        bodies.push(JSON.parse(input.body ?? "{}") as Record<string, unknown>);
        return new Response(JSON.stringify({ code: "stale", message: "Gone." }), { status: 409 });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    const request = { requestId: pendingLevelChange.requestId, version: 3 } as Parameters<
      typeof resolveMobileWorkApproval
    >[0]["request"];
    await resolveMobileWorkApproval({
      transport: port,
      request,
      approved: false,
      declineReason: "No.",
    });
    await resolveMobileWorkApproval({
      transport: port,
      request,
      approved: true,
      declineReason: "No.",
    });
    expect(bodies[0]).toMatchObject({ declineReason: "No." });
    expect(bodies[1]).not.toHaveProperty("declineReason");
  });

  it("answers with yes or no against the version the phone read, and nothing else", async () => {
    const bodies: Array<unknown> = [];
    const port: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async (input: { body?: string }) => {
        bodies.push(JSON.parse(input.body ?? "{}"));
        return new Response(
          JSON.stringify({
            kind: "work-request-resolved",
            request: {
              ...pendingLevelChange,
              status: "resolved",
              resolution: { kind: "approval", approved: false },
              settledAt: now,
              version: 4,
            },
          }),
        );
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    const [listed] = await listMobileWorkRequests(
      {
        hostId,
        authenticatedFetch: (async () =>
          new Response(
            JSON.stringify({ requests: [pendingLevelChange] }),
          )) as MobileRemoteTransport["authenticatedFetch"],
      },
      { threadId, projectId },
    );
    if (listed === undefined) throw new Error("The pending ask was not listed.");
    const result = await resolveMobileWorkApproval({
      transport: port,
      request: listed,
      approved: false,
    });
    expect(result).toMatchObject({
      status: "answered",
      result: { kind: "work-request-resolved" },
    });
    expect(bodies).toEqual([
      {
        kind: "resolve-work-request",
        requestId: pendingLevelChange.requestId,
        expectedVersion: 3,
        resolution: { kind: "approval", approved: false },
      },
    ]);
  });
});

describe("mobile Work questions and refusals", () => {
  const question = decodeWorkRequest({
    requestId: "77777777-7777-4777-8777-777777777777",
    projectId,
    threadId,
    providerInstanceId,
    providerSessionId: "55555555-5555-4555-8555-555555555555",
    providerRequestId: "provider-req-2",
    detail: {
      kind: "user-input",
      prompt: "Which venue?",
      options: ["Hall A", "Hall B"],
    },
    status: "pending",
    requestedAt: now,
    version: 5,
  });

  function recordingHost(answer: (body: { kind: string }) => Response) {
    const bodies: Array<unknown> = [];
    const port: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async (input: { path: string; body?: string }) => {
        const body = JSON.parse(input.body ?? "{}") as { kind: string };
        bodies.push({ path: input.path, body });
        return answer(body);
      }) as MobileRemoteTransport["authenticatedFetch"],
    };
    return { port, bodies };
  }

  const settled = (resolution: unknown) =>
    new Response(
      JSON.stringify({
        kind: "work-request-resolved",
        request: { ...question, status: "resolved", resolution, settledAt: now, version: 6 },
      }),
    );

  it("answers a question with the chosen words and the version the phone read", async () => {
    const { port, bodies } = recordingHost(() => settled({ kind: "user-input", answer: "Hall B" }));
    const result = await answerMobileWorkQuestion({
      transport: port,
      request: question,
      answer: "Hall B",
    });
    expect(result.status).toBe("answered");
    expect(bodies).toEqual([
      {
        path: "/api/work/requests/commands",
        body: {
          kind: "resolve-work-request",
          requestId: question.requestId,
          expectedVersion: 5,
          resolution: { kind: "user-input", answer: "Hall B" },
        },
      },
    ]);
  });

  it("sends a questionnaire's whole response, and dismisses one by cancelling it", async () => {
    const response = {
      version: 1 as const,
      answers: [{ questionId: "venue", selectedOptionIds: ["hall-b"] }],
      comment: "Either works",
    };
    const { port, bodies } = recordingHost((body) =>
      body.kind === "cancel-work-request"
        ? new Response(
            JSON.stringify({
              kind: "work-request-cancelled",
              request: { ...question, status: "cancelled", settledAt: now, version: 6 },
            }),
          )
        : settled({ kind: "user-input", answer: response }),
    );
    await answerMobileWorkQuestion({ transport: port, request: question, answer: response });
    const dismissed = await dismissMobileWorkQuestion({ transport: port, request: question });
    expect(dismissed).toMatchObject({
      status: "answered",
      result: { kind: "work-request-cancelled" },
    });
    expect(bodies.map((entry) => (entry as { body: unknown }).body)).toEqual([
      {
        kind: "resolve-work-request",
        requestId: question.requestId,
        expectedVersion: 5,
        resolution: { kind: "user-input", answer: response },
      },
      { kind: "cancel-work-request", requestId: question.requestId, expectedVersion: 5 },
    ]);
  });

  it("returns the host's refusal in its own words instead of throwing", async () => {
    const { port } = recordingHost(
      () =>
        new Response(
          JSON.stringify({
            code: "stale",
            message: "This request was already answered at a window on the computer.",
          }),
          { status: 409 },
        ),
    );
    const result = await resolveMobileWorkApproval({
      transport: port,
      request: question,
      approved: true,
    });
    expect(result).toEqual({
      status: "refused",
      message: "This request was already answered at a window on the computer.",
    });
  });

  it("refuses an answer holding a path before sending it, since Work text carries none", async () => {
    const { port, bodies } = recordingHost(() => settled({ kind: "user-input", answer: "x" }));
    const result = await answerMobileWorkQuestion({
      transport: port,
      request: question,
      answer: "Use /etc/hosts",
    });
    expect(result).toEqual({
      status: "refused",
      message: "The answer contains text that cannot be sent.",
    });
    expect(bodies).toEqual([]);
  });
});

describe("mobile Work coordinator designation and proposals", () => {
  const proposalId = "21000000-0000-4000-8000-000000000099";

  it("designates a new folder thread as coordinator before sending its first turn", async () => {
    const calls: string[] = [];
    const createdThread = {
      id: threadId,
      projectId,
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      workingDirectory: ".",
      title: "Coordinate docs",
      lifecycle: "active",
      providerInstanceId,
      modelId: "model-a",
      version: 1,
      createdAt: now,
      updatedAt: now,
    };
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async (input: { method: string; path: string; body?: string }) => {
        calls.push(`${input.method} ${input.path}`);
        if (input.method === "GET" && input.path === `/api/work/coordinator/${projectId}`) {
          return Response.json({
            designation: { kind: "none", projectId, updatedAt: now },
            designationVersion: 3,
            proposals: [],
          });
        }
        if (input.method === "POST" && input.path === "/api/work/threads/commands") {
          return Response.json({ kind: "thread-created", thread: createdThread });
        }
        if (input.method === "POST" && input.path === "/api/work/coordinator/commands") {
          const body = JSON.parse(String(input.body ?? "{}"));
          expect(body).toMatchObject({
            kind: "designate-work-coordinator-thread",
            projectId,
            threadId,
            expectedVersion: 3,
          });
          return Response.json({
            status: "designated",
            designation: {
              kind: "designated",
              projectId,
              coordinatorThreadId: threadId,
              designatedAt: now,
            },
            designationVersion: 4,
          });
        }
        if (input.method === "POST" && input.path === "/api/work/turns") {
          const body = JSON.parse(String(input.body ?? "{}"));
          return Response.json({ kind: "accepted", turn: acceptedTurn(body) });
        }
        return Response.json({}, { status: 404 });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };

    const row = await createMobileFolderThreadWithFirstTurn({
      transport,
      prompt: "Coordinate docs",
      projectId,
      providerInstanceId,
      modelId: "model-a",
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      coordinator: true,
    });
    expect(row.coordinator).toBe(true);
    expect(calls).toEqual([
      `GET /api/work/coordinator/${projectId}`,
      "POST /api/work/threads/commands",
      "POST /api/work/coordinator/commands",
      "POST /api/work/turns",
    ]);
  });

  it("says the coordinator could not be changed when the host fails the change", async () => {
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async () =>
        Response.json({}, { status: 500 })) as MobileRemoteTransport["authenticatedFetch"],
    };
    // The phone finds the translation by this sentence, so its catalogues change with it.
    await expect(
      designateMobileWorkCoordinator(transport, { projectId, threadId, expectedVersion: 3 }),
    ).rejects.toMatchObject({ message: "Could not update the coordinator on the computer." });
  });

  it("loads, declines, and approves Work coordinator proposals", async () => {
    const coordinatorThread = decodeThreadWithFolderGrant({
      id: threadId,
      projectId,
      bindingRevisionId: "30000000-0000-4000-8000-000000000001",
      workingDirectory: ".",
      title: "Coordinator",
      lifecycle: "active",
      providerInstanceId,
      modelId: "model-a",
      version: 1,
      createdAt: now,
      updatedAt: now,
    });
    const pendingEntry = {
      proposal: {
        id: proposalId,
        projectId,
        coordinatorThreadId: threadId,
        title: "Write guide",
        intent: "Write the onboarding guide.",
        status: "pending",
        proposedAt: now,
        workerOptions: { access: "ask-first" },
      },
      proposalVersion: 1,
    };
    const transport: MobileRemoteTransport = {
      hostId,
      authenticatedFetch: (async (input: { method: string; path: string; body?: string }) => {
        if (input.method === "GET" && input.path === `/api/work/coordinator/${projectId}`) {
          return Response.json({
            designation: {
              kind: "designated",
              projectId,
              coordinatorThreadId: threadId,
              designatedAt: now,
            },
            designationVersion: 1,
            proposals: [pendingEntry],
          });
        }
        if (input.method === "POST" && input.path === "/api/work/coordinator/proposals/commands") {
          const body = JSON.parse(String(input.body ?? "{}"));
          if (body.kind === "decline-work-coordinator-proposal") {
            return Response.json({
              status: "declined",
              proposal: { ...pendingEntry.proposal, status: "declined", resolvedAt: now },
            });
          }
          return Response.json({
            status: "confirmed",
            proposal: {
              ...pendingEntry.proposal,
              status: "confirmed",
              resolvedAt: now,
              createdThreadId: body.creation.threadId,
            },
            creation: {
              kind: "thread-created",
              thread: {
                ...coordinatorThread,
                id: body.creation.threadId,
                title: body.creation.title,
                coordinatorThreadId: threadId,
              },
            },
          });
        }
        if (input.method === "POST" && input.path === "/api/work/turns") {
          const body = JSON.parse(String(input.body ?? "{}"));
          return Response.json({ kind: "accepted", turn: acceptedTurn(body) });
        }
        return Response.json({}, { status: 404 });
      }) as MobileRemoteTransport["authenticatedFetch"],
    };

    const proposals = await loadMobileWorkCoordinatorProposals(transport, coordinatorThread);
    expect(proposals).toHaveLength(1);
    const first = proposals[0];
    if (first === undefined) throw new Error("Missing proposal");

    const declined = await declineMobileWorkCoordinatorProposal({ transport, entry: first });
    expect(declined).toEqual({ status: "declined" });

    const approved = await approveMobileWorkCoordinatorProposal({
      transport,
      entry: first,
      coordinator: coordinatorThread,
    });
    expect(approved.status).toBe("approved");
  });
});
