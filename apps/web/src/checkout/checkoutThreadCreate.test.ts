import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { decodeProjectWorkingFolderId, decodeThreadWorkingDirectory } from "@octant/contracts";
import {
  decodeCheckoutThreadCommandResult,
  decodeCodeRepositoryId,
  type CheckoutThreadCommandResult,
} from "@octant/contracts/checkout-threads";
import { describe, expect, it } from "vitest";
import type { CheckoutComposerSubmitInput } from "./composer/CheckoutComposerAdapter";
import { planCheckoutThreadCreate } from "./checkoutThreadCreate";

/**
 * The reachable Code create path turns the Project's remembered
 * workspace habit into exactly one journaled command. These assertions
 * previously lived on the never-mounted `CheckoutThreadCreateDialog`.
 */

const now = "2026-08-15T17:00:00.000Z";
const ids = {
  project: "20000000-0000-4000-8000-000000000001",
  binding: "30000000-0000-4000-8000-000000000001",
  checkout: "40000000-0000-4000-8000-000000000001",
  provider: "50000000-0000-4000-8000-000000000001",
  thread: "10000000-0000-4000-8000-000000000001",
} as const;

function prepared(head?: {
  readonly kind: "detached";
  readonly oid: string;
}): CheckoutThreadCommandResult {
  return {
    kind: "checkout-prepared",
    bindingRevisionId: ids.binding as never,
    checkout: {
      id: ids.checkout as never,
      repositoryId: `repo_${"a".repeat(64)}` as never,
      kind: "existing-worktree",
      availability: "available",
      head: head ?? ({ kind: "branch", name: "development", oid: "b".repeat(40) } as never),
      observedAt: now as never,
    },
  } as CheckoutThreadCommandResult;
}

function composer(
  workspace: CheckoutComposerSubmitInput["workspace"],
  overrides: Partial<CheckoutComposerSubmitInput> = {},
): CheckoutComposerSubmitInput {
  return {
    prompt: "Fix search",
    executionPolicy: "approval-gated",
    permissionPersistence: "current-session",
    workspace,
    deliveryTarget: {
      branchIntent: "octant/abcd1234",
      remoteName: "origin",
      proposedBaseRepository: "octocat/octant",
      proposedBaseBranch: "development",
      outcomeKind: "local-implementation",
    },
    worktreeSource: { startFromOrigin: true, remoteName: "origin" },
    ...overrides,
  };
}

function plan(workspace: CheckoutComposerSubmitInput["workspace"], head?: never) {
  return planCheckoutThreadCreate({
    composer: composer(workspace),
    modelId: "qwen-3.6" as never,
    prepared: (head ?? prepared()) as never,
    projectId: ids.project as never,
    providerInstanceId: ids.provider as never,
    threadId: ids.thread,
    timestamp: now,
    title: "Fix search",
  });
}

describe("planCheckoutThreadCreate", () => {
  it.each(["current-checkout", "managed-worktree"] as const)(
    "carries reasoning through creation in %s",
    (workspace) => {
      const result = planCheckoutThreadCreate({
        composer: composer(workspace, { modelOptionValues: { effort: "high" } }),
        modelId: "qwen-3.6" as never,
        prepared: prepared() as never,
        projectId: ids.project as never,
        providerInstanceId: ids.provider as never,
        threadId: ids.thread,
        timestamp: now,
        title: "Fix search",
      });
      expect(result).toMatchObject({
        kind: "command",
        command:
          workspace === "managed-worktree"
            ? { modelOptionValues: { effort: "high" } }
            : { thread: { modelOptionValues: { effort: "high" } } },
      });
    },
  );

  it.each(["current-checkout", "managed-worktree"] as const)(
    "carries the server-issued working choice into %s without accepting a host path",
    (workspace) => {
      const workingFolder = {
        workingFolderId: decodeProjectWorkingFolderId(`folder_${"a".repeat(64)}`),
        workingDirectory: decodeThreadWorkingDirectory("資料 folder"),
      };
      const result = planCheckoutThreadCreate({
        composer: composer(workspace, { workingFolder }),
        modelId: "qwen-3.6" as never,
        prepared: prepared() as never,
        projectId: ids.project as never,
        providerInstanceId: ids.provider as never,
        threadId: ids.thread,
        timestamp: now,
        title: "Fix search",
      });
      expect(result).toMatchObject({
        kind: "command",
        command: workspace === "managed-worktree" ? workingFolder : { thread: workingFolder },
      });
    },
  );
  it("creates a managed worktree for the managed-worktree habit", () => {
    const result = plan("managed-worktree");
    expect(result).toMatchObject({
      kind: "command",
      command: {
        kind: THREAD_COMMAND.checkout.createManaged,
        threadId: ids.thread,
        projectId: ids.project,
        bindingRevisionId: ids.binding,
        title: "Fix search",
        sourceBranch: "development",
        startFromOrigin: true,
        remoteName: "origin",
        deliveryTarget: { branchIntent: "octant/abcd1234", confirmedAt: now },
      },
    });
    if (
      result.kind === "command" &&
      result.command.kind === THREAD_COMMAND.checkout.createManaged
    ) {
      expect(result.command.repositories).toBeUndefined();
    }
  });

  it("populates repositories for a multi-repository managed worktree thread from prepared checkouts", () => {
    const repoA = `repo_${"a".repeat(64)}`;
    const repoB = `repo_${"b".repeat(64)}`;
    const linkedCheckoutId = "40000000-0000-4000-8000-000000000002";

    const multiRepo = planCheckoutThreadCreate({
      composer: composer("managed-worktree"),
      modelId: "qwen-3.6" as never,
      prepared: {
        ...(prepared() as Extract<
          CheckoutThreadCommandResult,
          { readonly kind: "checkout-prepared" }
        >),
        linkedCheckouts: [
          {
            label: "lib",
            checkout: {
              id: linkedCheckoutId as never,
              repositoryId: repoB as never,
              kind: "existing-worktree",
              availability: "available",
              head: { kind: "branch", name: "main", oid: "c".repeat(40) } as never,
              observedAt: now as never,
            },
          },
        ],
      },
      projectId: ids.project as never,
      providerInstanceId: ids.provider as never,
      threadId: ids.thread,
      timestamp: now,
      title: "Fix search across repos",
    });
    expect(multiRepo).toMatchObject({
      kind: "command",
      command: {
        kind: THREAD_COMMAND.checkout.createManaged,
        repositories: [{ repositoryId: repoA }, { repositoryId: repoB }],
      },
    });

    // A plain-folder Project holding repositories omits the synthetic plain-folder ID.
    const plainFolderMulti = planCheckoutThreadCreate({
      composer: composer("managed-worktree"),
      modelId: "qwen-3.6" as never,
      prepared: {
        kind: "checkout-prepared",
        bindingRevisionId: ids.binding as never,
        checkout: {
          id: ids.checkout as never,
          repositoryId: `repo_${"f".repeat(64)}` as never,
          kind: "plain-folder",
          availability: "available",
          head: { kind: "none" },
          observedAt: now as never,
        },
        linkedCheckouts: [
          {
            label: "app",
            checkout: {
              id: "40000000-0000-4000-8000-000000000003" as never,
              repositoryId: repoA as never,
              kind: "existing-worktree",
              availability: "available",
              head: { kind: "branch", name: "main", oid: "b".repeat(40) } as never,
              observedAt: now as never,
            },
          },
          {
            label: "lib",
            checkout: {
              id: linkedCheckoutId as never,
              repositoryId: repoB as never,
              kind: "existing-worktree",
              availability: "available",
              head: { kind: "branch", name: "main", oid: "c".repeat(40) } as never,
              observedAt: now as never,
            },
          },
        ],
      } as never,
      projectId: ids.project as never,
      providerInstanceId: ids.provider as never,
      threadId: ids.thread,
      timestamp: now,
      title: "Fix search in plain folder",
    });
    expect(plainFolderMulti).toMatchObject({
      kind: "command",
      command: {
        kind: THREAD_COMMAND.checkout.createManaged,
        repositories: [{ repositoryId: repoA }, { repositoryId: repoB }],
      },
    });
  });

  it("binds the prepared checkout for the current-checkout habit", () => {
    const result = plan("current-checkout");
    expect(result).toMatchObject({
      kind: "command",
      command: {
        kind: THREAD_COMMAND.checkout.create,
        thread: {
          id: ids.thread,
          projectId: ids.project,
          bindingRevisionId: ids.binding,
          checkoutId: ids.checkout,
          title: "Fix search",
          providerInstanceId: ids.provider,
          modelId: "qwen-3.6",
          executionPolicy: "approval-gated",
          permissionPersistence: "current-session",
          deliveryTarget: {
            // The existing checkout delivers onto the branch it is already on.
            branchIntent: "development",
            remoteName: "origin",
            proposedBaseRepository: "octocat/octant",
            proposedBaseBranch: "development",
            outcomeKind: "local-implementation",
            confirmedAt: now,
          },
        },
      },
    });
  });

  it.each(["current-checkout", "managed-worktree"] as const)(
    "bases a thread sent before the host named the branch on the branch the checkout is on in %s",
    (workspace) => {
      const onMain = prepared();
      if (onMain.kind !== "checkout-prepared") throw new Error("Expected a prepared checkout.");
      const result = planCheckoutThreadCreate({
        composer: composer(workspace, { baseBranchAssumed: true }),
        modelId: "qwen-3.6" as never,
        prepared: {
          ...onMain,
          checkout: {
            ...onMain.checkout,
            head: { kind: "branch", name: "main", oid: "b".repeat(40) },
          },
        } as never,
        projectId: ids.project as never,
        providerInstanceId: ids.provider as never,
        threadId: ids.thread,
        timestamp: now,
        title: "Fix search",
      });
      expect(result).toMatchObject({
        kind: "command",
        command:
          workspace === "managed-worktree"
            ? { sourceBranch: "main", deliveryTarget: { proposedBaseBranch: "main" } }
            : { thread: { deliveryTarget: { proposedBaseBranch: "main" } } },
      });
    },
  );

  it("carries the selected profile into either creation command", () => {
    const profileId = "60000000-0000-4000-8000-000000000001";
    for (const workspace of ["managed-worktree", "current-checkout"] as const) {
      const result = planCheckoutThreadCreate({
        composer: composer(workspace),
        modelId: "qwen-3.6" as never,
        prepared: prepared() as never,
        projectId: ids.project as never,
        providerInstanceId: ids.provider as never,
        threadId: ids.thread,
        timestamp: now,
        title: "Fix search",
        profileId: profileId as never,
      });
      expect(result).toMatchObject(
        workspace === "managed-worktree"
          ? { kind: "command", command: { profileId } }
          : { kind: "command", command: { thread: { profileId } } },
      );
    }
  });

  it("carries the start screen's choice of the agents' model into either creation command, and none when none was made", () => {
    const helperModel = {
      kind: "model",
      providerInstanceId: ids.provider,
      modelId: "qwen-3.6",
      reasoning: "high",
    } as never;
    for (const workspace of ["managed-worktree", "current-checkout"] as const) {
      const input = {
        modelId: "qwen-3.6" as never,
        prepared: prepared() as never,
        projectId: ids.project as never,
        providerInstanceId: ids.provider as never,
        threadId: ids.thread,
        timestamp: now,
        title: "Fix search",
      };
      const chosen = planCheckoutThreadCreate({
        ...input,
        composer: composer(workspace, { helperModel }),
      });
      expect(chosen).toMatchObject(
        workspace === "managed-worktree"
          ? { kind: "command", command: { helperModel } }
          : { kind: "command", command: { thread: { helperModel } } },
      );
      const plain = planCheckoutThreadCreate({ ...input, composer: composer(workspace) });
      if (plain.kind !== "command") throw new Error("Expected a creation command.");
      const carrier =
        plain.command.kind === THREAD_COMMAND.checkout.create
          ? plain.command.thread
          : plain.command;
      expect("helperModel" in carrier).toBe(false);
    }
  });

  function planPlainFolder(input: CheckoutComposerSubmitInput) {
    return planCheckoutThreadCreate({
      composer: input,
      modelId: "qwen-3.6" as never,
      prepared: decodeCheckoutThreadCommandResult({
        kind: "checkout-prepared",
        bindingRevisionId: ids.binding,
        checkout: {
          id: ids.checkout,
          repositoryId: `repo_${"a".repeat(64)}`,
          kind: "plain-folder",
          availability: "available",
          head: { kind: "none" },
          observedAt: now,
        },
      }) as never,
      projectId: ids.project as never,
      providerInstanceId: ids.provider as never,
      threadId: ids.thread,
      timestamp: now,
      title: "Fix search",
    });
  }

  it("starts in a plain folder admitted by the server without inventing a checked-out branch", () => {
    expect(planPlainFolder(composer("current-checkout"))).toMatchObject({
      kind: "command",
      command: {
        kind: THREAD_COMMAND.checkout.create,
        thread: {
          checkoutId: ids.checkout,
          executionPolicy: "approval-gated",
          deliveryTarget: { branchIntent: "octant/abcd1234" },
        },
      },
    });
  });

  it("does not start on a shared checkout when a plain folder becomes a repository", () => {
    const draft = composer("current-checkout", { observedPlainFolder: true });
    expect(planPlainFolder(draft)).toMatchObject({ kind: "command" });
    expect(
      planCheckoutThreadCreate({
        composer: draft,
        modelId: "qwen-3.6" as never,
        prepared: prepared() as never,
        projectId: ids.project as never,
        providerInstanceId: ids.provider as never,
        threadId: ids.thread,
        timestamp: now,
        title: "Write notes",
      }),
    ).toMatchObject({ kind: "rejected", message: expect.stringContaining("Select the Project") });
  });

  it("overrides only an inherited worktree default when preparation finds a plain folder", () => {
    const inherited = composer("managed-worktree", { worktreeFromDefault: true });
    expect(planPlainFolder(inherited)).toMatchObject({
      kind: "command",
      command: { kind: THREAD_COMMAND.checkout.create, thread: { checkoutId: ids.checkout } },
    });
    expect(planPlainFolder(composer("managed-worktree"))).toMatchObject({
      kind: "rejected",
      message: expect.stringContaining("worktree"),
    });
    const repositories = [decodeCodeRepositoryId(`repo_${"b".repeat(64)}`)];
    expect(planPlainFolder({ ...inherited, repositories })).toMatchObject({ kind: "rejected" });
  });

  it("refuses the current checkout when the prepared head is detached", () => {
    const result = planCheckoutThreadCreate({
      composer: composer("current-checkout"),
      modelId: "qwen-3.6" as never,
      prepared: prepared({ kind: "detached", oid: "c".repeat(40) }) as never,
      projectId: ids.project as never,
      providerInstanceId: ids.provider as never,
      threadId: ids.thread,
      timestamp: now,
      title: "Fix search",
    });
    expect(result).toEqual({
      kind: "rejected",
      message: "Create or select a branch before starting a thread in the current checkout.",
    });
  });

  it("carries the access policy and fixed wire outcome unchanged", () => {
    const result = planCheckoutThreadCreate({
      composer: composer("current-checkout", {
        executionPolicy: "full-access",
        permissionPersistence: "project-default",
        deliveryTarget: {
          branchIntent: "octant/abcd1234",
          remoteName: "origin",
          proposedBaseRepository: "octocat/octant",
          proposedBaseBranch: "development",
          outcomeKind: "local-implementation",
        },
      }),
      modelId: "qwen-3.6" as never,
      prepared: prepared() as never,
      projectId: ids.project as never,
      providerInstanceId: ids.provider as never,
      threadId: ids.thread,
      timestamp: now,
      title: "Fix search",
    });
    expect(result).toMatchObject({
      kind: "command",
      command: {
        kind: THREAD_COMMAND.checkout.create,
        thread: {
          executionPolicy: "full-access",
          permissionPersistence: "project-default",
          deliveryTarget: { outcomeKind: "local-implementation" },
        },
      },
    });
  });

  it("binds a server Project's remote root without a branch, or asks for its worktree on the server", () => {
    const remote = {
      kind: "checkout-prepared",
      bindingRevisionId: ids.binding,
      checkout: {
        id: ids.checkout,
        repositoryId: `repo_${"a".repeat(64)}`,
        kind: "remote-root",
        availability: "available",
        head: { kind: "none" },
        observedAt: now,
      },
    } as never;
    expect(plan("current-checkout", remote)).toMatchObject({
      kind: "command",
      command: { kind: THREAD_COMMAND.checkout.create, thread: { checkoutId: ids.checkout } },
    });
    expect(plan("managed-worktree", remote)).toMatchObject({
      kind: "command",
      command: { kind: THREAD_COMMAND.checkout.createManaged, bindingRevisionId: ids.binding },
    });
  });
});
