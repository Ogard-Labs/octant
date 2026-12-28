import type { ThreadRoute } from "@octant/contracts/thread-route";
import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { describe, expect, it } from "vitest";
import type { ThreadFollowUpSuggestions } from "@octant/contracts";
import {
  createFollowUp,
  previewFollowUpCreation,
  type FollowUpCreationDependencies,
} from "./followUpSuggestionCreation";

const windowId = "00000000-0000-4000-8000-0000000000f0";
const parentThreadId = "00000000-0000-4000-8000-000000000010";
const projectId = "00000000-0000-4000-8000-0000000000bb";
const lead = {
  providerInstanceId: "00000000-0000-4000-8000-000000000001",
  modelId: "frontier-large",
};
const now = "2026-09-05T12:00:00.000Z";

function view(mode: ThreadRoute): ThreadFollowUpSuggestions {
  return { threadId: parentThreadId, mode, projectId, suggestedBy: lead } as never;
}

function dependencies(
  overrides: Partial<FollowUpCreationDependencies> & {
    readonly calls?: unknown[];
  },
): FollowUpCreationDependencies {
  const calls = overrides.calls ?? [];
  return {
    chat: {
      execute: async (command: unknown) => {
        calls.push(command);
        const { kind, threadId } = command as { kind: string; threadId: string };
        return kind === THREAD_COMMAND.text.create
          ? ({ kind: "thread-created", thread: { id: threadId, version: 1 } } as never)
          : ({ kind: "thread-updated", thread: { id: threadId, version: 2 } } as never);
      },
    },
    work: {
      execute: async (_windowId, command) => {
        calls.push(command);
        return {
          kind: "thread-created",
          thread: { id: (command as { threadId: string }).threadId },
        } as never;
      },
    },
    code: undefined,
    readThreadWithCheckout: () => undefined,
    readProject: () => undefined,
    isMarkedWithOutsideContent: () => false,
    hostId: "local" as never,
    uuid: () => "00000000-0000-4000-8000-000000000099",
    clock: () => now,
    ...overrides,
  };
}

describe("follow-up creation", () => {
  it("offers a worktree only to a checkout thread and keeps a new thread in the same mode and Project", () => {
    const suggestion = (target: "new-thread" | "new-worktree") =>
      ({
        id: "00000000-0000-4000-8000-000000000041",
        title: "Tests",
        prompt: "Add tests.",
        target,
      }) as never;
    expect(previewFollowUpCreation(view("work"), suggestion("new-worktree"))).toBeUndefined();
    expect(previewFollowUpCreation(view("code"), suggestion("new-worktree"))).toEqual({
      kind: "new-worktree",
      mode: "code",
      projectId,
      title: "Tests",
    });
    expect(previewFollowUpCreation(view("chat"), suggestion("new-thread"))).toEqual({
      kind: "new-thread",
      mode: "chat",
      projectId,
      title: "Tests",
    });
  });

  it("creates a text thread in the parent's Project under the suggesting model and names it", async () => {
    const calls: unknown[] = [];
    const outcome = await createFollowUp(dependencies({ calls }), {
      windowId,
      view: view("chat"),
      creation: { kind: "new-thread", mode: "chat", projectId, title: "Add tests" } as never,
    });
    expect(outcome).toEqual({
      kind: "created",
      created: {
        kind: "new-thread",
        mode: "chat",
        projectId,
        title: "Add tests",
        threadId: "00000000-0000-4000-8000-000000000099",
      },
      onSuggestingModel: true,
    });
    expect(calls).toMatchObject([
      { kind: THREAD_COMMAND.text.create, title: "Add tests", projectId },
      { kind: THREAD_COMMAND.text.changeProvider, modelId: "frontier-large", expectedVersion: 1 },
    ]);
  });

  it("says when a new text thread could not take the suggesting model", async () => {
    const outcome = await createFollowUp(
      dependencies({
        chat: {
          execute: async (command: unknown) => {
            const { kind, threadId } = command as { kind: string; threadId: string };
            if (kind === THREAD_COMMAND.text.changeProvider)
              throw new Error("Provider is unavailable.");
            return { kind: "thread-created", thread: { id: threadId, version: 1 } } as never;
          },
        },
      }),
      {
        windowId,
        view: view("chat"),
        creation: { kind: "new-thread", mode: "chat", projectId, title: "Add tests" } as never,
      },
    );
    expect(outcome).toMatchObject({ kind: "created", onSuggestingModel: false });
  });

  it("creates a folder thread on the Project's current binding and refuses without a Project", async () => {
    const calls: unknown[] = [];
    const deps = dependencies({
      calls,
      readProject: () =>
        ({ bindingHistory: [{ revisionId: "00000000-0000-4000-8000-0000000000c1" }] }) as never,
    });
    const created = await createFollowUp(deps, {
      windowId,
      view: view("work"),
      creation: { kind: "new-thread", mode: "work", projectId, title: "Draft the memo" } as never,
    });
    expect(created.kind).toBe("created");
    expect(calls).toMatchObject([
      {
        kind: THREAD_COMMAND.folder.create,
        projectId,
        bindingRevisionId: "00000000-0000-4000-8000-0000000000c1",
        modelId: "frontier-large",
      },
    ]);
    const refused = await createFollowUp(deps, {
      windowId,
      view: view("work"),
      creation: { kind: "new-thread", mode: "work", title: "Draft the memo" } as never,
    });
    expect(refused).toMatchObject({ kind: "refused", message: expect.stringContaining("Project") });
  });

  it("refuses a Code follow-up in a detached checkout and creates one on a branch, approval-gated", async () => {
    const calls: unknown[] = [];
    let head: { kind: "branch"; name: string; oid: string } | { kind: "detached"; oid: string } = {
      kind: "detached",
      oid: "a".repeat(40),
    };
    const deps = dependencies({
      calls,
      readThreadWithCheckout: () =>
        ({
          id: parentThreadId,
          projectId,
          deliveryTarget: {
            branchIntent: "feature/parent",
            remoteName: "origin",
            proposedBaseRepository: "octant/octant",
            proposedBaseBranch: "main",
            outcomeKind: "local-implementation",
            confirmedAt: now,
          },
        }) as never,
      code: {
        execute: (_windowId, command) => {
          calls.push(command);
          if (command.kind === "prepare-code-project-checkout") {
            return {
              kind: "checkout-prepared",
              bindingRevisionId: "00000000-0000-4000-8000-0000000000c1",
              checkout: {
                id: "00000000-0000-4000-8000-0000000000d1",
                repositoryId: `repo_${"e".repeat(64)}`,
                kind: "existing-worktree",
                availability: "available",
                head,
                observedAt: now,
              },
            } as never;
          }
          return { kind: "thread-created", thread: { id: "created" } } as never;
        },
      },
    });
    const creation = {
      kind: "new-thread",
      mode: "code",
      projectId,
      title: "Fix the parser",
    } as never;
    const refused = await createFollowUp(deps, {
      windowId,
      view: view("code"),
      creation,
    });
    expect(refused).toMatchObject({ kind: "refused", message: expect.stringContaining("branch") });

    head = { kind: "branch", name: "feature/parent", oid: "b".repeat(40) };
    const created = await createFollowUp(deps, {
      windowId,
      view: view("code"),
      creation,
    });
    expect(created).toMatchObject({
      kind: "created",
      created: { threadId: "00000000-0000-4000-8000-000000000099" },
    });
    expect(calls.at(-1)).toMatchObject({
      kind: THREAD_COMMAND.checkout.create,
      thread: {
        executionPolicy: "approval-gated",
        modelId: "frontier-large",
        deliveryTarget: { branchIntent: "feature/parent", proposedBaseBranch: "main" },
      },
    });
  });

  it("starts a worktree follow-up from the base branch on a branch of its own and reports it created", async () => {
    const calls: Array<{ kind: string }> = [];
    const deps = dependencies({
      readThreadWithCheckout: () =>
        ({
          id: parentThreadId,
          projectId,
          deliveryTarget: {
            branchIntent: "feature/parent",
            remoteName: "origin",
            proposedBaseRepository: "octant/octant",
            proposedBaseBranch: "main",
            outcomeKind: "local-implementation",
            proposedOutcome: "pull-request",
            confirmedAt: now,
          },
        }) as never,
      code: {
        execute: (_windowId, command) => {
          calls.push(command);
          return command.kind === "prepare-code-project-checkout"
            ? ({
                kind: "checkout-prepared",
                bindingRevisionId: "00000000-0000-4000-8000-0000000000c1",
              } as never)
            : ({ kind: "managed-thread-created", thread: { id: "created" } } as never);
        },
      },
    });
    const outcome = await createFollowUp(deps, {
      windowId,
      view: view("code"),
      creation: { kind: "new-worktree", mode: "code", projectId, title: "Add tests" } as never,
    });
    expect(outcome).toMatchObject({ kind: "created" });
    const created = calls.at(-1) as unknown as {
      deliveryTarget: { branchIntent: string; proposedOutcome?: string };
      sourceBranch: string;
    };
    expect(created).toMatchObject({
      kind: THREAD_COMMAND.checkout.createManaged,
      sourceBranch: "main",
    });
    expect(created.deliveryTarget.branchIntent).not.toBe("feature/parent");
    expect(created.deliveryTarget.branchIntent).toMatch(/^octant\//);
    expect(created.deliveryTarget.proposedOutcome).toBeUndefined();
  });

  it("asks every mode to start a follow-up of a marked thread marked, naming that thread", async () => {
    const contexts: Array<{ readonly mode: string; readonly context: unknown }> = [];
    const parent = {
      id: parentThreadId,
      projectId,
      deliveryTarget: {
        branchIntent: "feature/parent",
        remoteName: "origin",
        proposedBaseRepository: "octant/octant",
        proposedBaseBranch: "main",
        outcomeKind: "local-implementation",
        confirmedAt: now,
      },
    };
    const deps = (marked: boolean) =>
      dependencies({
        isMarkedWithOutsideContent: (threadId) => marked && threadId === parentThreadId,
        readProject: () =>
          ({ bindingHistory: [{ revisionId: "00000000-0000-4000-8000-0000000000c1" }] }) as never,
        readThreadWithCheckout: () => parent as never,
        chat: {
          execute: async (command: unknown, context?: unknown) => {
            const { kind, threadId } = command as { kind: string; threadId: string };
            if (kind === THREAD_COMMAND.text.create) contexts.push({ mode: "chat", context });
            return { kind: "thread-created", thread: { id: threadId, version: 1 } } as never;
          },
        },
        work: {
          execute: async (_windowId, command, context) => {
            contexts.push({ mode: "work", context });
            return {
              kind: "thread-created",
              thread: { id: (command as { threadId: string }).threadId },
            } as never;
          },
        },
        code: {
          execute: (_windowId, command, _signal, context) => {
            if (command.kind === "prepare-code-project-checkout") {
              return {
                kind: "checkout-prepared",
                bindingRevisionId: "00000000-0000-4000-8000-0000000000c1",
                checkout: {
                  id: "00000000-0000-4000-8000-0000000000d1",
                  repositoryId: `repo_${"e".repeat(64)}`,
                  kind: "existing-worktree",
                  availability: "available",
                  head: { kind: "branch", name: "feature/parent", oid: "b".repeat(40) },
                  observedAt: now,
                },
              } as never;
            }
            contexts.push({ mode: command.kind, context });
            return (
              command.kind === THREAD_COMMAND.checkout.createManaged
                ? { kind: "managed-thread-created", thread: { id: "created" } }
                : { kind: "thread-created", thread: { id: "created" } }
            ) as never;
          },
        },
      });
    const creations = [
      ["chat", { kind: "new-thread", mode: "chat", projectId, title: "Next" }],
      ["work", { kind: "new-thread", mode: "work", projectId, title: "Next" }],
      ["code", { kind: "new-thread", mode: "code", projectId, title: "Next" }],
      ["code", { kind: "new-worktree", mode: "code", projectId, title: "Next" }],
    ] as const;
    for (const [mode, creation] of creations) {
      await expect(
        createFollowUp(deps(true), { windowId, view: view(mode), creation: creation as never }),
      ).resolves.toMatchObject({ kind: "created" });
    }
    const mark = {
      inheritedMark: {
        sourceLabel: "follow-up",
        contentReference: `follow-up-${parentThreadId}-00000000-0000-4000-8000-000000000099`,
      },
    };
    expect(contexts).toEqual([
      { mode: "chat", context: mark },
      { mode: "work", context: mark },
      { mode: THREAD_COMMAND.checkout.create, context: mark },
      { mode: THREAD_COMMAND.checkout.createManaged, context: mark },
    ]);

    contexts.length = 0;
    for (const [mode, creation] of creations) {
      await createFollowUp(deps(false), {
        windowId,
        view: view(mode),
        creation: creation as never,
      });
    }
    expect(contexts.map((entry) => entry.context)).toEqual([{}, {}, {}, {}]);
  });
});
