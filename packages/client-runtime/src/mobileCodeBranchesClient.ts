import { THREAD_COMMAND_PATH } from "@octant/contracts/thread-protocol";
import {
  CheckoutThreadCommandResult,
  decodeCodeOperationCommand,
  decodeHostAnswer,
  type CodeOperationCommand,
  type ThreadWithCheckout,
} from "@octant/contracts";
import { decidesCodeEffectsByApproval } from "@octant/domain";
import { executeMobileCodeOperation } from "./mobileCodeOperationsClient";
import { MobileInboxFailure, type MobileRemoteTransport } from "./mobileInboxClient";
import type { MobilePaneRead } from "./mobileThreadPanesClient";

export interface MobileCodeBranch {
  readonly name: string;
  readonly current: boolean;
  /** Another worktree has this branch out, and Git lets only one hold it. */
  readonly heldElsewhere: boolean;
}

/** The checkout as the person is shown it before they switch: its branch and what is uncommitted. */
export interface MobileBranchChoices {
  readonly branches: ReadonlyArray<MobileCodeBranch>;
  readonly current: string | undefined;
  readonly headOid?: string;
  readonly stateToken: string;
  readonly changedPaths: ReadonlyArray<string>;
}

type SwitchScope = Pick<ThreadWithCheckout, "id" | "checkoutId" | "projectId">;

async function readCheckout(transport: MobileRemoteTransport, thread: SwitchScope) {
  const observed = await executeMobileCodeOperation(
    transport,
    decodeCodeOperationCommand({
      kind: "observe-git",
      operationId: crypto.randomUUID(),
      gitOperationId: crypto.randomUUID(),
      threadId: thread.id,
      checkoutId: thread.checkoutId,
      maxDiffBytes: 1,
      // A switch stashes by this token: a file added inside an untracked folder
      // after the person was asked must change it, which only a full listing gives.
      untrackedFiles: "all",
    }),
  );
  if (observed.kind === "operation-failed")
    return { status: "refused", message: observed.failure.message } as const;
  if (observed.kind !== "git-observed") return { status: "unavailable", message: "" } as const;
  return { status: "ready", value: observed } as const;
}

/** The local branches the checkout can move to, with its own marked, and its uncommitted files. */
export async function loadMobileBranchChoices(
  transport: MobileRemoteTransport,
  thread: SwitchScope,
): Promise<MobilePaneRead<MobileBranchChoices>> {
  const failure = "The branches could not be read.";
  try {
    const [checkout, response] = await Promise.all([
      readCheckout(transport, thread),
      transport.authenticatedFetch({
        method: "POST",
        path: THREAD_COMMAND_PATH.checkout,
        body: JSON.stringify({ kind: "list-code-worktree-refs", projectId: thread.projectId }),
      }),
    ]);
    if (checkout.status !== "ready")
      return { status: checkout.status, message: checkout.message || failure };
    if (!response.ok)
      return { status: response.status === 403 ? "refused" : "unavailable", message: failure };
    const listed = decodeHostAnswer(CheckoutThreadCommandResult)(await response.json());
    if (listed.kind !== "worktree-refs-listed" || listed.projectId !== thread.projectId)
      return { status: "unavailable", message: failure };
    const { head } = checkout.value;
    const current = head.kind === "branch" ? head.name : undefined;
    return {
      status: "ready",
      value: {
        branches: listed.refs
          .filter((ref) => ref.kind === "local")
          .map((ref) => ({
            name: ref.name,
            // The list is the Project's: its own mark is for another checkout.
            current: ref.name === current,
            heldElsewhere:
              ref.name !== current && (ref.hasWorktree === true || ref.isCurrent === true),
          })),
        current,
        ...(head.kind === "unborn" ? {} : { headOid: head.oid }),
        stateToken: checkout.value.stateToken,
        changedPaths: checkout.value.status.map((entry) => entry.path),
      },
    };
  } catch {
    return { status: "unavailable", message: failure };
  }
}

export type MobileSwitchOutcome =
  | { readonly status: "switched"; readonly branch: string }
  /** Uncommitted changes stand in the way; `Stash and switch` moves them aside. */
  | { readonly status: "dirty" }
  /** The checkout is not as it was shown; read it again before asking again. */
  | { readonly status: "changed" }
  | {
      readonly status: "refused";
      readonly reason:
        | "read-only"
        | "approval-unavailable"
        | "cancelled"
        | "held-elsewhere"
        | "no-branch"
        | "unconfirmed"
        | "failed";
      readonly detail?: string;
    };

/**
 * Moves the thread's checkout onto another local branch. `stash` sets every
 * uncommitted change aside first, and is only ever what the person chose
 * against the files `stateToken` was read with.
 */
export async function switchMobileCodeBranch(input: {
  readonly transport: MobileRemoteTransport;
  readonly thread: ThreadWithCheckout;
  readonly branch: string;
  readonly stateToken: string;
  readonly dirty: "refuse" | "stash";
  readonly confirmOperation?: (command: CodeOperationCommand) => Promise<string | undefined>;
}): Promise<MobileSwitchOutcome> {
  if (input.thread.executionPolicy === "plan") return { status: "refused", reason: "read-only" };
  const asks = decidesCodeEffectsByApproval(input.thread.executionPolicy);
  if (asks && input.confirmOperation === undefined)
    return { status: "refused", reason: "approval-unavailable" };
  let sent = false;
  try {
    const command = decodeCodeOperationCommand({
      kind: "switch-git-branch",
      operationId: crypto.randomUUID(),
      gitOperationId: crypto.randomUUID(),
      threadId: input.thread.id,
      checkoutId: input.thread.checkoutId,
      branch: input.branch,
      expectedStateToken: input.stateToken,
      dirty: input.dirty,
    });
    if (asks && (await input.confirmOperation?.(command)) === undefined)
      return { status: "refused", reason: "cancelled" };
    sent = true;
    const result = await executeMobileCodeOperation(input.transport, command);
    if (result.kind === "operation-failed")
      return { status: "refused", reason: "failed", detail: result.failure.message };
    if (result.kind !== "git-mutation-state" || result.mutation !== "switch-branch")
      return { status: "refused", reason: "failed" };
    if (result.state === "completed")
      return { status: "switched", branch: result.headBranch ?? input.branch };
    if (result.reason === "stale-state") return { status: "changed" };
    if (result.reason === "dirty-checkout" && input.dirty === "refuse") return { status: "dirty" };
    return {
      status: "refused",
      reason:
        result.reason === "branch-in-use"
          ? "held-elsewhere"
          : result.reason === "invalid-branch"
            ? "no-branch"
            : "failed",
      ...(result.detail === undefined ? {} : { detail: result.detail }),
    };
  } catch (cause) {
    if (sent && !(cause instanceof MobileInboxFailure && cause.category === "rejected"))
      return { status: "refused", reason: "unconfirmed" };
    return {
      status: "refused",
      reason: "failed",
      ...(cause instanceof MobileInboxFailure ? { detail: cause.message } : {}),
    };
  }
}
