import type { CodeClient } from "@octant/client-runtime/code-client";
import type { CodeApprovalId, CodeCheckoutId, CodeThreadId } from "@octant/contracts";
import type { ProviderExecutionPolicy } from "@octant/contracts/providers";
import { decidesCodeEffectsByApproval } from "@octant/domain";

export type PullCodeBranchOutcome =
  | { readonly status: "ok" }
  | { readonly status: "refused"; readonly message: string };

/**
 * Environment's Pull: read the checkout's state token and head, then ask the
 * host to fast-forward the branch to its remote. The host fetches the branch
 * first and refuses one that has diverged, so nothing here merges. Only under
 * Strict below Full access does the person approve it first; outside Strict
 * the host takes the click as the request (maintainer decision, 2026-12-07).
 */
export async function pullCodeBranch(
  client: Pick<CodeClient, "executeOperation">,
  nextUuid: () => string,
  scope: { readonly threadId: CodeThreadId; readonly checkoutId: CodeCheckoutId },
  authority: {
    readonly executionPolicy: ProviderExecutionPolicy;
    readonly strict: boolean;
    readonly requestApproval?: (
      command: Parameters<CodeClient["executeOperation"]>[0],
    ) => Promise<CodeApprovalId | undefined>;
  },
): Promise<PullCodeBranchOutcome> {
  if (authority.executionPolicy === "plan")
    return { status: "refused", message: "Plan mode is read-only; pulling is unavailable." };
  try {
    const observed = await client.executeOperation({
      kind: "observe-git",
      operationId: nextUuid() as never,
      gitOperationId: nextUuid() as never,
      maxDiffBytes: 1,
      ...scope,
    });
    if (observed?.kind !== "git-observed" || observed.head.kind !== "branch") {
      return {
        status: "refused",
        message:
          observed?.kind === "operation-failed"
            ? observed.failure.message
            : "The checkout is not on a branch that can be pulled.",
      };
    }
    const command: Parameters<CodeClient["executeOperation"]>[0] = {
      kind: "pull-git",
      operationId: nextUuid() as never,
      gitOperationId: nextUuid() as never,
      ...scope,
      expectedStateToken: observed.stateToken,
      expectedHeadOid: observed.head.oid,
    };
    if (authority.strict && decidesCodeEffectsByApproval(authority.executionPolicy)) {
      let approvalId: CodeApprovalId | undefined;
      try {
        approvalId = await authority.requestApproval?.(command);
      } catch {
        approvalId = undefined;
      }
      if (approvalId === undefined)
        return { status: "refused", message: "The pull was not approved." };
    }
    const result = await client.executeOperation(command);
    if (result?.kind === "operation-failed")
      return { status: "refused", message: result.failure.message };
    if (result?.kind !== "git-mutation-state" || result.mutation !== "pull")
      return { status: "refused", message: "This computer did not answer the pull." };
    if (result.state === "completed") return { status: "ok" };
    return {
      status: "refused",
      message:
        result.reason === "not-fast-forward"
          ? "This branch and its remote have both moved on. Merge or rebase it yourself; nothing was changed."
          : result.reason === "no-remote-branch"
            ? "The remote has no branch with this name."
            : result.reason === "stale-state"
              ? "The checkout changed while pulling. Try again."
              : (result.detail ?? "The branch could not be pulled."),
    };
  } catch {
    return { status: "refused", message: "The branch could not be pulled. Reconnect and retry." };
  }
}
