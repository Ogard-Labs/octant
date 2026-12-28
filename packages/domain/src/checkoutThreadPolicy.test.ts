import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { decodeCodeCheckoutId, decodeCodeRepositoryId } from "@octant/contracts/checkout-threads";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import { describe, expect, it } from "vitest";
import {
  accessPosturesAbove,
  accessPosturesAtOrBelow,
  authorizeCodeOperation,
  clampTurnAccessPosture,
  codeOperationReachScope,
  harnessAsksUnderSessionFullAccess,
  harnessAutoReviewEffective,
  inPlaceRestoreRefusalText,
  resolveWorktreeSetExtraFolders,
  threadReachesCheckout,
  turnBlocksInPlaceRestore,
  type InPlaceRestoreTurn,
  type CodeActor,
  type CodeOperation,
  type CheckoutThreadPolicyDecision,
} from "./checkoutThreadPolicy";

const actors: ReadonlyArray<CodeActor> = ["local-user", "agent"];
const postures: ReadonlyArray<ProviderExecutionPolicy> = ["plan", "approval-gated", "full-access"];

function decision(
  actor: CodeActor,
  posture: ProviderExecutionPolicy,
  operation: CodeOperation,
): CheckoutThreadPolicyDecision["decision"] {
  return authorizeCodeOperation({ actor, posture, operation }).decision;
}

// Every operation that is not a read, named exhaustively: the type refuses an
// entry it does not know and demands one for an operation added later, so a
// new mutation cannot reach Plan by being left off this list. Restoring a
// checkpoint is on it because the host copies the checkout's index itself,
// outside the Git sandbox, before the confined commands run.
const MUTATIONS = {
  edit: true,
  terminal: true,
  test: true,
  stage: true,
  unstage: true,
  discard: true,
  "restore-checkpoint": true,
  commit: true,
  push: true,
  "create-pr": true,
  "update-pr": true,
  "merge-run": true,
  "managed-root": true,
  "pr-mutation": true,
} as const satisfies Record<Exclude<CodeOperation, "read">, true>;

describe("Code authority policy", () => {
  it("keeps reads available while Plan denies every mutation", () => {
    for (const actor of actors) {
      expect(decision(actor, "plan", "read")).toBe("allow");
      for (const operation of Object.keys(MUTATIONS) as ReadonlyArray<
        Exclude<CodeOperation, "read">
      >) {
        expect(decision(actor, "plan", operation)).toBe("deny");
      }
    }
  });

  it("clamps a per-message posture so it can only narrow the thread", () => {
    expect(clampTurnAccessPosture({ thread: "approval-gated" })).toBe("approval-gated");
    expect(clampTurnAccessPosture({ requested: "plan", thread: "full-access" })).toBe("plan");
    expect(
      clampTurnAccessPosture({ requested: "approval-gated", thread: "auto-accept-edits" }),
    ).toBe("approval-gated");
    expect(
      clampTurnAccessPosture({ requested: "auto-accept-edits", thread: "auto-accept-edits" }),
    ).toBe("auto-accept-edits");
    // A composer that asks for more than the thread grants still runs, under
    // the thread: the intent is not a widening path.
    expect(clampTurnAccessPosture({ requested: "full-access", thread: "approval-gated" })).toBe(
      "approval-gated",
    );
    expect(
      clampTurnAccessPosture({ requested: "auto-accept-edits", thread: "approval-gated" }),
    ).toBe("approval-gated");
    // Plan is read-only from every entry point, including a turn intent.
    expect(clampTurnAccessPosture({ requested: "full-access", thread: "plan" })).toBe("plan");
    expect(clampTurnAccessPosture({ requested: "approval-gated", thread: "plan" })).toBe("plan");
    expect(accessPosturesAtOrBelow("plan")).toEqual(["plan"]);
    expect(accessPosturesAtOrBelow("approval-gated")).toEqual(["plan", "approval-gated"]);
    expect(accessPosturesAtOrBelow("auto-accept-edits")).toEqual([
      "plan",
      "approval-gated",
      "auto-accept-edits",
    ]);
    expect(accessPosturesAtOrBelow("full-access")).toEqual([
      "plan",
      "approval-gated",
      "auto-accept-edits",
      "full-access",
    ]);
    expect(accessPosturesAbove("plan")).toEqual([
      "approval-gated",
      "auto-accept-edits",
      "full-access",
    ]);
    expect(accessPosturesAbove("approval-gated")).toEqual(["auto-accept-edits", "full-access"]);
    expect(accessPosturesAbove("auto-accept-edits")).toEqual(["full-access"]);
    expect(accessPosturesAbove("full-access")).toEqual([]);
  });

  it("auto-accepts only edits and still prompts for every other mutation", () => {
    for (const actor of actors) {
      expect(decision(actor, "auto-accept-edits", "read")).toBe("allow");
      expect(decision(actor, "auto-accept-edits", "edit")).toBe("allow");
      for (const operation of [
        "terminal",
        "test",
        "stage",
        "discard",
        "commit",
        "push",
        "create-pr",
        "update-pr",
      ] as const) {
        expect(decision(actor, "auto-accept-edits", operation)).toBe("prompt");
      }
    }
  });

  it("prompts for ordinary approval-gated mutations and allows them in Full access", () => {
    for (const actor of actors) {
      for (const operation of [
        "edit",
        "terminal",
        "test",
        "stage",
        "commit",
        "push",
        "create-pr",
      ] as const) {
        expect(decision(actor, "approval-gated", operation)).toBe("prompt");
        expect(decision(actor, "full-access", operation)).toBe("allow");
      }
    }
  });

  it("lets the local user save their own edits under approval-gated without a prompt, but never in Plan", () => {
    const userEdit = (posture: "plan" | "approval-gated" | "full-access") =>
      authorizeCodeOperation({
        actor: "local-user",
        posture,
        operation: "edit",
        initiator: "user",
      }).decision;
    expect(userEdit("approval-gated")).toBe("allow");
    expect(userEdit("full-access")).toBe("allow");
    expect(userEdit("plan")).toBe("deny");
    // Opening their own confined repository terminal is likewise the user's
    // own act; the agent's terminal use stays gated.
    const terminal = (initiator: "user" | "agent") =>
      authorizeCodeOperation({
        actor: "local-user",
        posture: "approval-gated",
        operation: "terminal",
        initiator,
      }).decision;
    expect(terminal("user")).toBe("allow");
    expect(terminal("agent")).toBe("prompt");
    expect(
      authorizeCodeOperation({
        actor: "local-user",
        posture: "plan",
        operation: "terminal",
        initiator: "user",
      }).decision,
    ).toBe("deny");
    // A user-initiated edit is still not authority for other operations…
    expect(
      authorizeCodeOperation({
        actor: "local-user",
        posture: "approval-gated",
        operation: "commit",
        initiator: "user",
      }).decision,
    ).toBe("prompt");
    // …and remote clients stay host-clamped regardless of initiator.
    expect(
      authorizeCodeOperation({
        actor: "remote-client",
        posture: "approval-gated",
        operation: "edit",
        initiator: "user",
      }).decision,
    ).toBe("host-thread-clamped");
  });

  it("prompts before discarding uncommitted work even when the user asked for it", () => {
    // A plain editor save is the user's own action and needs no prompt. Throwing
    // away uncommitted work is the user's action too, but nothing can undo it,
    // so it is asked about in every posture that asks about anything.
    for (const posture of ["approval-gated", "auto-accept-edits"] as const) {
      expect(
        authorizeCodeOperation({
          actor: "local-user",
          posture,
          operation: "edit",
          initiator: "user",
        }).decision,
      ).toBe("allow");
      expect(
        authorizeCodeOperation({
          actor: "local-user",
          posture,
          operation: "discard",
          initiator: "user",
        }).decision,
      ).toBe("prompt");
    }
    expect(decision("local-user", "plan", "discard")).toBe("deny");
    expect(decision("remote-client", "full-access", "discard")).toBe("host-thread-clamped");
  });

  it("requires local confirmation for managed roots and denies every PR mutation", () => {
    for (const actor of actors) {
      for (const posture of postures.filter((value) => value !== "plan")) {
        expect(decision(actor, posture, "managed-root")).toBe("request-local-confirmation");
      }
      for (const posture of postures) {
        expect(decision(actor, posture, "pr-mutation")).toBe("deny");
      }
    }
  });

  it("clamps remote reads and mutations without allowing remote root confirmation", () => {
    expect(decision("remote-client", "full-access", "read")).toBe("host-clamped");
    for (const operation of ["edit", "terminal", "test", "stage", "commit"] as const) {
      expect(decision("remote-client", "full-access", operation)).toBe("host-thread-clamped");
    }
    for (const operation of ["push", "create-pr"] as const) {
      expect(decision("remote-client", "full-access", operation)).toBe(
        "host-thread-credential-clamped",
      );
    }
    expect(decision("remote-client", "full-access", "managed-root")).toBe(
      "request-local-confirmation",
    );
    expect(decision("remote-client", "full-access", "pr-mutation")).toBe("deny");
  });
});

describe("harnessAsksUnderSessionFullAccess", () => {
  const sessionFullAccess = {
    executionPolicy: "full-access",
    permissionPersistence: "current-session",
  } as const;

  it("says Octant's own agent still asks under a session-only grant of Full access", () => {
    for (const driverKind of [
      "openai-compatible",
      "anthropic-compatible",
      "azure-foundry",
    ] as const) {
      expect(harnessAsksUnderSessionFullAccess({ ...sessionFullAccess, driverKind })).toBe(true);
    }
  });

  it("says nothing when a provider runtime honours the grant, the grant is remembered, or there is no Full access", () => {
    expect(harnessAsksUnderSessionFullAccess({ ...sessionFullAccess, driverKind: "codex" })).toBe(
      false,
    );
    expect(harnessAsksUnderSessionFullAccess({ ...sessionFullAccess, driverKind: "claude" })).toBe(
      false,
    );
    expect(
      harnessAsksUnderSessionFullAccess({
        executionPolicy: "full-access",
        permissionPersistence: "project-default",
        driverKind: "openai-compatible",
      }),
    ).toBe(false);
    expect(
      harnessAsksUnderSessionFullAccess({
        executionPolicy: "approval-gated",
        permissionPersistence: "current-session",
        driverKind: "openai-compatible",
      }),
    ).toBe(false);
  });
});

describe("harnessAutoReviewEffective", () => {
  it("enables delegation only when the flag, capability, and an approval-gated posture all agree", () => {
    expect(
      harnessAutoReviewEffective({
        autoApprove: true,
        posture: "approval-gated",
        externalContentIngested: false,
        strict: true,
        capabilitySupported: true,
      }),
    ).toBe(true);
    expect(
      harnessAutoReviewEffective({
        autoApprove: true,
        posture: "auto-accept-edits",
        externalContentIngested: false,
        strict: true,
        capabilitySupported: true,
      }),
    ).toBe(true);
  });

  it("refuses delegation when the flag is off, the capability is missing, or the posture produces no prompts", () => {
    expect(
      harnessAutoReviewEffective({
        autoApprove: false,
        posture: "approval-gated",
        externalContentIngested: false,
        strict: true,
        capabilitySupported: true,
      }),
    ).toBe(false);
    expect(
      harnessAutoReviewEffective({
        autoApprove: true,
        posture: "approval-gated",
        externalContentIngested: false,
        strict: true,
        capabilitySupported: false,
      }),
    ).toBe(false);
    expect(
      harnessAutoReviewEffective({
        autoApprove: true,
        posture: "plan",
        externalContentIngested: false,
        strict: true,
        capabilitySupported: true,
      }),
    ).toBe(false);
    expect(
      harnessAutoReviewEffective({
        autoApprove: true,
        posture: "full-access",
        externalContentIngested: false,
        strict: true,
        capabilitySupported: true,
      }),
    ).toBe(false);
  });

  it("under Strict clamps delegation back to user-answered prompts once the thread has read outside content", () => {
    expect(
      harnessAutoReviewEffective({
        autoApprove: true,
        posture: "approval-gated",
        externalContentIngested: true,
        strict: true,
        capabilitySupported: true,
      }),
    ).toBe(false);
  });

  it("outside Strict keeps the provider's own reviewer answering after the thread read outside content", () => {
    expect(
      harnessAutoReviewEffective({
        autoApprove: true,
        posture: "approval-gated",
        externalContentIngested: true,
        strict: false,
        capabilitySupported: true,
      }),
    ).toBe(true);
  });
});

describe("in-place restore", () => {
  const requester = { threadId: "thread-a", checkoutRoot: "/work/app" };
  const writing: InPlaceRestoreTurn = {
    threadId: "thread-b",
    checkoutRoot: "/work/app",
    state: "running",
    posture: "approval-gated",
  };

  it("is blocked by another thread's running turn on the same checkout", () => {
    expect(turnBlocksInPlaceRestore(writing, requester)).toBe(true);
  });

  it("is blocked by a turn parked on an approval", () => {
    expect(turnBlocksInPlaceRestore({ ...writing, state: "waiting" }, requester)).toBe(true);
  });

  it("is not blocked by a settled turn", () => {
    for (const state of ["completed", "interrupted", "failed"] as const) {
      expect(turnBlocksInPlaceRestore({ ...writing, state }, requester)).toBe(false);
    }
  });

  it("is not blocked by a Plan turn", () => {
    expect(turnBlocksInPlaceRestore({ ...writing, posture: "plan" }, requester)).toBe(false);
  });

  it("is blocked by every posture that may write", () => {
    for (const posture of ["approval-gated", "auto-accept-edits", "full-access"] as const) {
      expect(turnBlocksInPlaceRestore({ ...writing, posture }, requester)).toBe(true);
    }
  });

  it("is not blocked by a turn on a different checkout path", () => {
    expect(
      turnBlocksInPlaceRestore({ ...writing, checkoutRoot: "/work/app-worktree" }, requester),
    ).toBe(false);
  });

  it("is not blocked by the requesting thread's own turn", () => {
    expect(turnBlocksInPlaceRestore({ ...writing, threadId: "thread-a" }, requester)).toBe(false);
  });

  it("names the writing thread when the refusal carries its title", () => {
    expect(inPlaceRestoreRefusalText("Fix the parser")).toBe(
      'Another thread is writing in this checkout: "Fix the parser". Wait for its turn to finish or stop it, then restore.',
    );
  });

  it("cuts a long title to 100 characters", () => {
    const text = inPlaceRestoreRefusalText("x".repeat(300));
    expect(text).toContain(`"${"x".repeat(100)}"`);
    expect(text).not.toContain("x".repeat(101));
  });

  it("never cuts a title through the middle of an emoji", () => {
    const text = inPlaceRestoreRefusalText(`${"x".repeat(99)}😀tail`);
    expect(text).toContain(`"${"x".repeat(99)}😀"`);
  });

  it("does not name a thread from another Project", () => {
    expect(inPlaceRestoreRefusalText()).toBe(
      "A thread in another Project is writing in this checkout. Wait for its turn to finish or stop it, then restore.",
    );
  });
});

describe("threadReachesCheckout and codeOperationReachScope", () => {
  const primaryCheckout = decodeCodeCheckoutId("10000000-0000-4000-8000-000000000001");
  const linkedCheckout = decodeCodeCheckoutId("10000000-0000-4000-8000-000000000002");
  const foreignCheckout = decodeCodeCheckoutId("10000000-0000-4000-8000-000000000099");
  const primaryRepo = decodeCodeRepositoryId(`repo_${"a".repeat(64)}`);
  const linkedRepo = decodeCodeRepositoryId(`repo_${"b".repeat(64)}`);

  const thread = {
    checkoutId: primaryCheckout,
    repositoryId: primaryRepo,
    linkedCheckouts: [{ checkoutId: linkedCheckout, repositoryId: linkedRepo, label: "repo-b" }],
  };

  it("reaches primary in every scope, linked only in git-and-review, and refuses unreachable checkouts", () => {
    expect(threadReachesCheckout(thread, primaryCheckout, "primary-only")).toEqual({
      reachable: true,
      role: "primary",
      checkoutId: primaryCheckout,
      repositoryId: primaryRepo,
    });
    expect(threadReachesCheckout(thread, linkedCheckout, "git-and-review")).toEqual({
      reachable: true,
      role: "linked",
      checkoutId: linkedCheckout,
      repositoryId: linkedRepo,
      label: "repo-b",
    });
    expect(threadReachesCheckout(thread, linkedCheckout, "primary-only")).toEqual({
      reachable: false,
    });
    expect(threadReachesCheckout(thread, foreignCheckout, "git-and-review")).toEqual({
      reachable: false,
    });
  });

  it("classifies diff, git, and pull-request commands as git-and-review and keeps everything else primary-only", () => {
    for (const kind of [
      "observe-git",
      "stage-git",
      "unstage-git",
      "commit-git",
      "switch-git-branch",
      "create-git-branch",
      "push-git",
      "create-pull-request",
      "observe-pull-request",
    ]) {
      expect(codeOperationReachScope(kind)).toBe("git-and-review");
    }
    for (const kind of [
      "start-provider-turn",
      "start-terminal",
      "run-repository-test",
      THREAD_COMMAND.checkout.rewind,
      "run-scaffold",
    ]) {
      expect(codeOperationReachScope(kind)).toBe("primary-only");
    }
  });
});

describe("resolveWorktreeSetExtraFolders", () => {
  it("replaces chosen repository roots with linked worktrees while keeping unlinked extra folders", () => {
    const extraFolders = resolveWorktreeSetExtraFolders({
      primaryWorktreePath: "/work/.octant-worktrees/sets/p1/t1/app",
      linkedWorktreePaths: ["/work/.octant-worktrees/sets/p1/t1/lib"],
      chosenOriginalRepositoryPaths: ["/work/monorepo/app", "/work/lib"],
      projectExtraFolders: ["/work/lib", "/work/docs", "/work/monorepo"],
    });

    expect(extraFolders).toEqual(["/work/.octant-worktrees/sets/p1/t1/lib", "/work/docs"]);
    expect(extraFolders).not.toContain("/work/lib");
    expect(extraFolders).not.toContain("/work/monorepo");
    expect(extraFolders).not.toContain("/work/.octant-worktrees/sets/p1/t1");
    expect(extraFolders).not.toContain("/work/.octant-worktrees/sets/p1/t1/app");
  });
});
