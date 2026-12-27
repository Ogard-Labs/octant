import type { IntegrationExecutionResult } from "@octant/contracts/integration";
import {
  decodeCreatedIssue,
  decodeLinearIssueActionFacts,
  type IssueActionContext,
  type IssueActionOutcome,
  type IssueActionRefusal,
  type LinearIssueActionCommand,
  type LinearIssueActionFacts,
} from "@octant/contracts/issue-actions";
import {
  LINEAR_ISSUE_ACTION_FACTS_OPERATION,
  LINEAR_ISSUE_ASSIGN_OPERATION,
  LINEAR_ISSUE_COMMENT_OPERATION,
  LINEAR_ISSUE_CREATE_OPERATION,
  LINEAR_ISSUE_LABELS_OPERATION,
  LINEAR_ISSUE_SET_STATE_OPERATION,
  LINEAR_MISSING_WRITE_SCOPE,
} from "@octant/contracts/linear-issues";
import { LINEAR_ISSUE_NOT_FOUND } from "../plugins/linear/linearGraphql";
import type { LinearOperationRunner } from "../trackerIssues/trackerIssuePorts";
import type { PersonIssueAttempt } from "./issueActionService";

const DONE = { status: "done" } as const;

/**
 * The person's own answers to a Linear issue, through the plugin operations
 * only the host may run. Every id the person chose is checked against what the
 * issue's own team offers before anything is sent.
 */
export class LinearPersonIssuePort {
  readonly #run: LinearOperationRunner;

  constructor(run: LinearOperationRunner) {
    this.#run = run;
  }

  async readContext(
    target: { readonly issueId: string; readonly accountRef?: string | undefined },
    signal: AbortSignal,
  ): Promise<IssueActionContext> {
    const facts = await this.#facts(target, signal);
    return "status" in facts ? facts : { status: "read", forge: "linear", ...facts };
  }

  async act(
    command: LinearIssueActionCommand,
    { signal, stillAllowed }: PersonIssueAttempt,
  ): Promise<IssueActionOutcome> {
    const write = async (operation: string, input: unknown): Promise<IssueActionOutcome> => {
      if (!stillAllowed()) return refused("not-authorized");
      const result = await this.#run(operation, input, signal, command.accountRef);
      return result.kind === "ok" ? DONE : writeFailure(result);
    };
    if (command.kind === "create") {
      if (!stillAllowed()) return refused("not-authorized");
      const result = await this.#run(
        LINEAR_ISSUE_CREATE_OPERATION,
        {
          teamId: command.teamId,
          title: command.title,
          ...(command.body === undefined ? {} : { description: command.body }),
        },
        signal,
        command.accountRef,
      );
      if (result.kind !== "ok") return writeFailure(result);
      try {
        const made = result.value as Readonly<Record<string, unknown>>;
        return {
          status: "done",
          created: decodeCreatedIssue({
            forge: "linear",
            issueId: made.id,
            identifier: made.identifier,
            url: made.url,
          }),
        };
      } catch {
        return { status: "unconfirmed" };
      }
    }
    const facts = await this.#facts(command, signal);
    if ("status" in facts) return facts;
    if (!facts.canWrite) return refused("missing-scope");
    const id = command.issueId;
    switch (command.kind) {
      case "comment":
        return write(LINEAR_ISSUE_COMMENT_OPERATION, { id, body: command.body.trim() });
      case "set-state":
        if (facts.state.id === command.stateId) return DONE;
        return facts.states.some((state) => state.id === command.stateId)
          ? write(LINEAR_ISSUE_SET_STATE_OPERATION, { id, stateId: command.stateId })
          : refused("state-not-found");
      case "labels": {
        const carries = (labelId: string) => facts.labels.some((label) => label.id === labelId);
        const add = command.add.filter((labelId) => !carries(labelId));
        const remove = command.remove.filter(carries);
        if (!add.every((labelId) => facts.teamLabels.some((label) => label.id === labelId))) {
          return refused("label-not-found");
        }
        return add.length + remove.length === 0
          ? DONE
          : write(LINEAR_ISSUE_LABELS_OPERATION, { id, add, remove });
      }
      case "assign": {
        const { assigneeId } = command;
        if (facts.assignee?.id === assigneeId) return DONE;
        return assigneeId === undefined || facts.members.some((member) => member.id === assigneeId)
          ? write(LINEAR_ISSUE_ASSIGN_OPERATION, {
              id,
              ...(assigneeId === undefined ? {} : { assigneeId }),
            })
          : refused("assignee-not-found");
      }
    }
  }

  async #facts(
    target: { readonly issueId: string; readonly accountRef?: string | undefined },
    signal: AbortSignal,
  ): Promise<LinearIssueActionFacts | Exclude<IssueActionContext, { readonly status: "read" }>> {
    const result = await this.#run(
      LINEAR_ISSUE_ACTION_FACTS_OPERATION,
      { id: target.issueId },
      signal,
      target.accountRef,
    );
    if (result.kind === "refused") return refusal(result.reason);
    if (result.kind !== "ok") {
      return {
        status: "unavailable",
        reason: isRateLimited(result.reason) ? "rate-limited" : "unavailable",
      };
    }
    try {
      return decodeLinearIssueActionFacts(result.value);
    } catch {
      return { status: "unavailable", reason: "unavailable" };
    }
  }
}

/**
 * A refusal or a rate limit changed nothing. Any other failure came after the
 * change was sent, so it may have applied.
 */
function writeFailure(
  result: Exclude<IntegrationExecutionResult, { readonly kind: "ok" }>,
): IssueActionOutcome {
  if (result.kind === "refused") return refusal(result.reason);
  return isRateLimited(result.reason)
    ? { status: "unavailable", reason: "rate-limited" }
    : { status: "unconfirmed" };
}

function refusal(reason: string): Exclude<IssueActionContext, { readonly status: "read" }> {
  if (reason === LINEAR_MISSING_WRITE_SCOPE) return refused("missing-scope");
  if (reason === LINEAR_ISSUE_NOT_FOUND) return refused("not-found");
  // The plugin and the host say "connect" or "authorize" in every refusal a
  // sign-in fixes, and nothing else names one.
  return /connect|authori/i.test(reason)
    ? refused("not-connected")
    : { status: "unavailable", reason: "unavailable" };
}

function refused(reason: IssueActionRefusal) {
  return { status: "refused", reason } as const;
}

function isRateLimited(reason: string): boolean {
  return /rate limited/i.test(reason);
}
