import { describe, expect, it } from "vitest";
import { Effect, Exit, Scope, Stream } from "effect";
import {
  decodeThreadWithCheckout,
  decodeProviderModelId,
  decodeProviderSessionId,
  type ThreadWithCheckout,
  type Project,
} from "@octant/contracts";
import type { ProviderConnection } from "@octant/provider-sdk/driver";
import { OutlivingSessions } from "../providers/outlivingSessions";
import { stopKeptSessionsOfChangedCheckoutThreads } from "./checkoutKeptSessions";
import { checkoutSessionKey, checkoutSessionTerms } from "./codeOperationRuntime";

const sessionId = decodeProviderSessionId("98000000-0000-4000-8000-000000000001");
const now = "2026-11-15T12:00:00.000Z";
const projectId = "98000000-0000-4000-8000-000000000003";
const bindingRevisionId = "98000000-0000-4000-8000-000000000005";
const actor = { kind: "local-user", actorId: "98000000-0000-4000-8000-000000000006" };
const idle: ThreadWithCheckout = decodeThreadWithCheckout({
  id: "98000000-0000-4000-8000-000000000002",
  projectId,
  bindingRevisionId,
  repositoryId: `repo_${"a".repeat(64)}`,
  checkoutId: "98000000-0000-4000-8000-000000000008",
  title: "Run the dev server",
  lifecycle: "active",
  providerInstanceId: "98000000-0000-4000-8000-000000000004",
  modelId: "model-a",
  executionPolicy: "full-access",
  permissionPersistence: "current-session",
  deliveryTarget: {
    branchIntent: "feature/dev",
    remoteName: "origin",
    proposedBaseRepository: "owner/repository",
    proposedBaseBranch: "main",
    outcomeKind: "opened-pr",
    confirmedAt: now,
  },
  version: 1,
  createdAt: now,
  updatedAt: now,
});
const key = checkoutSessionKey(idle.id);

function codeProject(overrides: Record<string, unknown> = {}): Project {
  return {
    id: projectId,
    type: "code",
    name: "App",
    lifecycle: "active",
    pinned: false,
    rank: "0/1",
    version: 1,
    createdAt: now,
    updatedAt: now,
    binding: { canonicalRoot: "/private/tmp/app" },
    bindingHistory: [
      {
        revisionId: bindingRevisionId,
        revision: 1,
        currentBinding: { canonicalRoot: "/private/tmp/app" },
        actor,
        changedAt: now,
      },
    ],
    extraFolders: [{ canonicalRoot: "/private/tmp/shared", addedBy: actor, addedAt: now }],
    ...overrides,
  } as never;
}

/** Keeps one session with a running background task for the idle checkout thread. */
async function keptSession() {
  const stopped: Array<string> = [];
  const work = {
    tasks: [{ taskId: "dev", description: "bun run dev" }],
    turnRunning: false,
    runtimeTurnWaiting: false,
    ended: false,
  };
  const connection: ProviderConnection = {
    subscribe: Effect.succeed(Stream.empty),
    start: (input) => Effect.succeed({ sessionId: input.sessionId }),
    resume: (input) => Effect.succeed({ sessionId: input.sessionId }),
    send: () => Effect.void,
    interrupt: () => Effect.void,
    stop: (id) => Effect.sync(() => void stopped.push(String(id))),
    answerApproval: () => Effect.void,
    answerUserInput: () => Effect.void,
    answerTool: () => Effect.void,
    backgroundWork: () => ({ current: () => work, watch: () => () => undefined }),
  };
  const terms = checkoutSessionTerms(idle, codeProject());
  expect(terms).toBeDefined();
  const keeper = new OutlivingSessions({
    idleLimitMs: () => null,
    startRuntimeTurn: async () => ({ status: "busy" }),
  });
  const scope = Effect.runSync(Scope.make());
  const held = await Effect.runPromise(
    Scope.provide(keeper.acquire(key, "same-folder", Effect.succeed(connection), terms), scope),
  );
  await Effect.runPromise(
    held.start({
      sessionId,
      modelId: decodeProviderModelId("model-a"),
      executionPolicy: "full-access",
      tools: [],
    }),
  );
  await Effect.runPromise(held.stop(sessionId));
  await Effect.runPromise(Scope.close(scope, Exit.void));
  expect(keeper.liveTasks(key)?.tasks).toHaveLength(1);
  return { keeper, stopped };
}

/** The listener's reads: checkout threads and Projects are both applied inside the append. */
const reads = (
  keeper: OutlivingSessions,
  project: Project = codeProject(),
  thread: ThreadWithCheckout = idle,
) => ({ keeper, readThread: () => thread, readProject: () => project });

const projectChanged = (eventName: string, aggregateId = projectId) => ({
  events: [{ aggregateType: "project", aggregateId, eventName, payload: {} }],
});

it("finds provider sessions kept under the published checkout key", () => {
  expect(key).toBe(`code:${idle.id}`);
});

describe("a kept checkout session when its Project's folders change", () => {
  it.each([
    [
      "an extra folder is removed",
      "project.extra-folder-removed@1",
      codeProject({ extraFolders: [], version: 2 }),
    ],
    [
      "the Project is relinked to another folder",
      "project.binding-relinked@1",
      codeProject({
        binding: { canonicalRoot: "/private/tmp/elsewhere" },
        bindingHistory: [
          ...(codeProject() as { readonly bindingHistory: ReadonlyArray<unknown> }).bindingHistory,
          {
            revisionId: "98000000-0000-4000-8000-000000000007",
            revision: 2,
            currentBinding: { canonicalRoot: "/private/tmp/elsewhere" },
            actor,
            changedAt: now,
          },
        ],
        version: 2,
      }),
    ],
    [
      "the Project is archived",
      "project.lifecycle-changed@1",
      codeProject({ lifecycle: "archived", version: 2 }),
    ],
  ] as const)("stops on an idle thread when %s", async (_name, eventName, committed) => {
    const { keeper, stopped } = await keptSession();
    await stopKeptSessionsOfChangedCheckoutThreads(
      projectChanged(eventName),
      reads(keeper, committed),
    );
    expect(stopped).toEqual([String(sessionId)]);
    expect(keeper.liveTasks(key)).toBeUndefined();
  });

  it("keeps the session through a Project change that leaves its folders as they were, and one to another Project", async () => {
    const renamed = await keptSession();
    await stopKeptSessionsOfChangedCheckoutThreads(
      projectChanged("project.renamed@1"),
      reads(renamed.keeper, codeProject({ name: "App, renamed", version: 2 })),
    );
    expect(renamed.stopped).toEqual([]);

    const elsewhere = await keptSession();
    await stopKeptSessionsOfChangedCheckoutThreads(
      projectChanged("project.lifecycle-changed@1", "98000000-0000-4000-8000-000000000099"),
      reads(elsewhere.keeper, codeProject({ lifecycle: "archived" })),
    );
    expect(elsewhere.stopped).toEqual([]);
  });

  it("still stops on an idle thread whose own level the person lowered", async () => {
    const { keeper, stopped } = await keptSession();
    await stopKeptSessionsOfChangedCheckoutThreads(
      {
        events: [
          {
            aggregateType: "thread.checkout",
            aggregateId: String(idle.id),
            eventName: "thread.updated@1",
            payload: {},
          },
        ],
      },
      reads(keeper, codeProject(), {
        ...idle,
        executionPolicy: "approval-gated",
        version: 2,
      } as never),
    );
    expect(stopped).toEqual([String(sessionId)]);
  });

  it("keeps a worktree-set session across turn completion and unrelated Project changes using resolved per-thread roots, and stops it when an extra folder is removed", async () => {
    const linkedWorktree = "/private/tmp/.octant-worktrees/sets/p/t/lib";
    let currentProject = codeProject({
      extraFolders: [{ canonicalRoot: "/private/tmp/lib", addedBy: actor, addedAt: now }],
    });
    const resolveExtraFolders = async (
      _thread: ThreadWithCheckout,
    ): Promise<ReadonlyArray<string>> =>
      currentProject.type === "code" &&
      (currentProject.extraFolders ?? []).some((f) => f.canonicalRoot === "/private/tmp/lib")
        ? [linkedWorktree]
        : [];
    const stopped: string[] = [];
    const work = {
      tasks: [{ taskId: "dev-server", description: "dev server" }],
      turnRunning: false,
      runtimeTurnWaiting: false,
      ended: false,
    };
    const connection: ProviderConnection = {
      subscribe: Effect.succeed(Stream.empty),
      start: (input) => Effect.succeed({ sessionId: input.sessionId }),
      resume: (input) => Effect.succeed({ sessionId: input.sessionId }),
      send: () => Effect.void,
      interrupt: () => Effect.void,
      stop: (id) => Effect.sync(() => void stopped.push(String(id))),
      answerApproval: () => Effect.void,
      answerUserInput: () => Effect.void,
      answerTool: () => Effect.void,
      backgroundWork: () => ({ current: () => work, watch: () => () => undefined }),
    };

    const initialTerms = checkoutSessionTerms(
      idle,
      currentProject,
      await resolveExtraFolders(idle),
    );
    expect(initialTerms).toBeDefined();
    // Sanity check: resolved worktree-set terms differ from raw Project extra folders.
    expect(initialTerms).not.toBe(checkoutSessionTerms(idle, currentProject));

    const keeper = new OutlivingSessions({
      idleLimitMs: () => null,
      startRuntimeTurn: async () => ({ status: "busy" }),
      currentTerms: async (sessionKey) =>
        sessionKey === key
          ? checkoutSessionTerms(idle, currentProject, await resolveExtraFolders(idle))
          : undefined,
    });
    const scope = Effect.runSync(Scope.make());
    const held = await Effect.runPromise(
      Scope.provide(
        keeper.acquire(key, "same-folder", Effect.succeed(connection), initialTerms),
        scope,
      ),
    );
    await Effect.runPromise(
      held.start({
        sessionId,
        modelId: decodeProviderModelId("model-a"),
        executionPolicy: "full-access",
        tools: [],
      }),
    );

    // Turn completion calls `held.stop`: async `currentTerms` matches `initialTerms`,
    // so the background dev-server session stays alive instead of being disposed.
    await Effect.runPromise(held.stop(sessionId));
    expect(stopped).toEqual([]);
    expect(keeper.liveTasks(key)?.tasks).toHaveLength(1);

    // Unrelated Project rename leaves resolved extra folders unchanged -> session stays kept.
    currentProject = codeProject({
      name: "App, renamed",
      extraFolders: [{ canonicalRoot: "/private/tmp/lib", addedBy: actor, addedAt: now }],
      version: 2,
    });
    await stopKeptSessionsOfChangedCheckoutThreads(projectChanged("project.renamed@1"), {
      ...reads(keeper, currentProject),
      resolveExtraFolders,
    });
    expect(stopped).toEqual([]);

    // Removing the extra folder drops the linked worktree from resolved roots -> session stops.
    currentProject = codeProject({ extraFolders: [], version: 3 });
    await stopKeptSessionsOfChangedCheckoutThreads(
      projectChanged("project.extra-folder-removed@1"),
      {
        ...reads(keeper, currentProject),
        resolveExtraFolders,
      },
    );
    expect(stopped).toEqual([String(sessionId)]);
    expect(keeper.liveTasks(key)).toBeUndefined();
  });
});
