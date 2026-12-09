// The receiving spoke's delegation host for Code: a managed Code thread in a
// Code Project, on a branch of its own named from the request, at the level the
// sender's grant here allows, and marked as having read outside content from
// its first turn, because its task is another member's text. A Project its
// person marked keeps the delivery target confirmed with the mark; any other
// Code Project delivers the branch itself, started from its default remote
// and base branch. Nothing in the request can change either.

import { randomUUID } from "node:crypto";
import {
  UtcTimestamp,
  type CodeProjectDelegatedCode,
  type DelegatedAuthority,
  type DelegationModelChoice,
  type DelegationRequestId,
  type EventActor,
  type Project,
  type ProjectId,
} from "@octant/contracts";
import { delegationPostureWithin, type DelegationProjectAuthority } from "@octant/domain";
import { Schema } from "effect";
import { providerForHelper, type ChosenProvider } from "./workDelegationHost";
import type {
  ChildReading,
  ContinuedThread,
  PeerDelegationHost,
  StartedThread,
} from "./peerDelegationService";

const MAX_TITLE = 80;
const MAX_SLUG = 40;
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

/** What the host reads of a Project; a full `Project` has it. */
export interface CodeDelegationProjectFacts {
  readonly type: Project["type"];
  readonly lifecycle: Project["lifecycle"];
  readonly delegatedCode?: CodeProjectDelegatedCode | undefined;
  readonly bindingHistory?: ReadonlyArray<{ readonly revisionId: string }>;
}

export interface CodeDelegationServices {
  readonly readProject: (projectId: ProjectId) => CodeDelegationProjectFacts | undefined;
  /**
   * The provider and model a new Code thread in the Project would start on:
   * the first provider in the person's order the Project allows, at its own
   * default model. Undefined when none can run Code there.
   */
  readonly defaultProvider: (
    projectId: ProjectId,
  ) => { readonly providerInstanceId: string; readonly modelId: string } | undefined;
  /**
   * Why a provider runs no helper, as its profile declares for its personal
   * sign-in. A peer's task is a helper run another agent started, so the
   * provider it would run on is checked before any thread or worktree exists.
   */
  readonly helperRunRefusal: (providerInstanceId: string) => string | undefined;
  /**
   * This host's provider of the kind the sender named, at the model it named
   * or the first the Project's provider policy allows; only `instanceId`
   * when given. Undefined when none here may run it in the Project.
   */
  readonly chooseProvider?: (
    projectId: ProjectId,
    choice: DelegationModelChoice,
    instanceId?: string,
  ) => ChosenProvider | undefined;
  /** Whether Strict is on for the Project; there a peer's work asks first at most. */
  readonly strict?: (projectId: ProjectId) => boolean;
  /**
   * The remote and base branch an unmarked Code Project's new branches start
   * from: its `origin` (else its only remote) and that remote's default
   * branch. Undefined when the checkout names neither.
   */
  readonly defaultDelivery?: (
    projectId: ProjectId,
  ) => Promise<{ readonly remoteName: string; readonly baseBranch: string } | undefined>;
  readonly now?: () => Date;
  /**
   * The `owner/repository` the named remote of the Project's checkout points
   * at, as a pull request names its base. Undefined when the remote is missing
   * or is not a GitHub repository.
   */
  readonly deliveryRepository: (
    projectId: ProjectId,
    remoteName: string,
  ) => Promise<string | undefined>;
  /** Creates the managed thread with the outside-content mark it starts with. */
  readonly createThread: (
    command: unknown,
    mark: { readonly sourceLabel: string; readonly contentReference: string },
  ) => Promise<{
    readonly kind: string;
    readonly thread?: { readonly id: string; readonly checkoutId?: string | undefined };
  }>;
  readonly startTurn: (input: {
    readonly threadId: string;
    readonly checkoutId: string;
    readonly operationId: string;
    readonly sessionId: string;
    readonly prompt: string;
    /**
     * The live admission check, asked again immediately before the provider
     * turn starts, after any awaited preparation.
     */
    readonly admissionCurrent: () => boolean;
  }) => Promise<"accepted" | "refused">;
  /** The delegated turn, not whatever turn the thread has run since. */
  readonly readTurn: (threadId: string, operationId: string) => Promise<ChildReading | undefined>;
  /** Stops the delegated turn only; a later turn on the thread is never touched. */
  readonly cancelTurn: (
    threadId: string,
    operationId: string,
  ) => Promise<"interrupted" | "already-finished" | "unavailable">;
  /**
   * The thread's newest turn and what a new turn on it needs: its checkout,
   * and the level it runs at now, which a peer's turn never runs above.
   */
  readonly readThread?: (threadId: string) => Promise<
    | {
        readonly checkoutId: string;
        readonly level: DelegatedAuthority["posture"];
        readonly latestOperationId?: string | undefined;
        readonly latestActive: boolean;
        /** The provider the thread's latest turn ran on, which a new turn continues. */
        readonly providerInstanceId?: string | undefined;
        /** Archived, marked Done or put away by the person here. */
        readonly closed?: boolean;
      }
    | undefined
  >;
  /** Steers the sender's follow-up into the thread's running turn. */
  readonly steer?: (
    threadId: string,
    /** The delegated turn; a turn a person started since takes nothing. */
    turnId: string,
    message: string,
    sender: EventActor,
  ) => Promise<"steered" | "not-steered">;
  readonly uuid?: () => string;
}

/**
 * The delegated thread's branch: readable from the task, unique from the
 * request, under a prefix no person's branch uses.
 */
export function delegatedCodeBranch(requestId: DelegationRequestId, task: string): string {
  const slug =
    (task.split("\n", 1)[0] ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, MAX_SLUG)
      .replace(/-+$/g, "") || "task";
  return `octant/delegated/${slug}-${String(requestId).replaceAll("-", "").slice(0, 12)}`;
}

/** The Code level a delegated authority's level stands for: Auto is asking first, reviewed. */
function codeLevelOf(posture: DelegatedAuthority["posture"]): {
  readonly executionPolicy: "plan" | "approval-gated" | "auto-accept-edits" | "full-access";
  readonly autoApprove?: true;
} {
  return posture === "auto"
    ? { executionPolicy: "approval-gated", autoApprove: true }
    : { executionPolicy: posture };
}

export function createCodeDelegationHost(services: CodeDelegationServices): PeerDelegationHost {
  const uuid = services.uuid ?? randomUUID;
  return {
    projectAuthority: (projectId): DelegationProjectAuthority | undefined => {
      const project = services.readProject(projectId);
      if (project?.type !== "code" || project.lifecycle !== "active") return undefined;
      // The sender's grant sets the level; Strict here keeps it at asking first.
      return {
        projectId,
        modes: ["code"],
        ceiling: services.strict?.(projectId) === true ? "approval-gated" : "full-access",
      };
    },

    startThread: async (input): Promise<StartedThread> => {
      const project = services.readProject(input.projectId);
      if (project?.type !== "code" || project.lifecycle !== "active") {
        return { status: "refused", kind: "project-unavailable" };
      }
      if (input.authority.mode !== "code") return { status: "refused", kind: "mode-unavailable" };
      // A named provider profile is not resolved here; the thread runs on this
      // host's own providers.
      if (input.authority.profileId !== undefined) {
        return { status: "refused", kind: "provider-unavailable" };
      }
      const binding = project.bindingHistory?.at(-1);
      const chosen = providerForHelper({
        fallback: services.defaultProvider(input.projectId),
        model: input.model,
        profilesRestricted: input.profilesRestricted,
        choose: (choice, instanceId) =>
          services.chooseProvider?.(input.projectId, choice, instanceId),
      });
      if (chosen.status === "refused") return chosen;
      const provider = chosen.provider;
      if (
        binding === undefined ||
        provider === undefined ||
        services.helperRunRefusal(provider.providerInstanceId) !== undefined
      ) {
        return { status: "refused", kind: "provider-unavailable" };
      }
      // An unmarked Project delivers the branch itself, from the remote and
      // base branch its checkout names as its default.
      const mark: CodeProjectDelegatedCode | undefined =
        project.delegatedCode ?? (await unmarkedDelivery(services, input.projectId));
      if (mark === undefined) return { status: "refused", kind: "project-unavailable" };
      // A pull request names its base as `owner/repository`, so a pull-request
      // outcome needs the repository the confirmed remote points at; without
      // one the outcome could never be reached. Other outcomes keep the
      // Project's own identity, as other managed threads here do.
      const wantsPullRequest = mark.outcomeKind === "opened-pr" || mark.outcomeKind === "merged-pr";
      // Pull-request operations use this repository whatever the outcome, so
      // only a pull-request outcome is given one.
      const repository = wantsPullRequest
        ? await services.deliveryRepository(input.projectId, mark.remoteName)
        : undefined;
      if (wantsPullRequest && repository === undefined) {
        return { status: "refused", kind: "start-failed" };
      }
      if (!input.admissionCurrent()) return { status: "refused", kind: "delegation-not-granted" };
      const threadId = uuid();
      try {
        const created = await services.createThread(
          {
            kind: "create-managed-code-thread",
            threadId,
            projectId: input.projectId,
            bindingRevisionId: binding.revisionId,
            title: titleFor(input.senderName, input.task),
            providerInstanceId: provider.providerInstanceId,
            modelId: provider.modelId,
            ...(provider.modelOptionValues === undefined
              ? {}
              : { modelOptionValues: provider.modelOptionValues }),
            ...codeLevelOf(input.authority.posture),
            permissionPersistence: "current-session",
            deliveryTarget: {
              branchIntent: delegatedCodeBranch(input.requestId, input.task),
              remoteName: mark.remoteName,
              proposedBaseRepository: repository ?? String(input.projectId),
              proposedBaseBranch: mark.baseBranch,
              outcomeKind: mark.outcomeKind,
              confirmedAt: mark.confirmedAt,
            },
            sourceBranch: mark.baseBranch,
            startFromOrigin: true,
            remoteName: mark.remoteName,
          },
          {
            sourceLabel: `Task delegated by ${input.senderName}`,
            contentReference: `delegation:${String(input.requestId)}`,
          },
        );
        const checkoutId = created.thread?.checkoutId;
        if (created.kind !== "managed-thread-created" || checkoutId === undefined) {
          return { status: "refused", kind: "start-failed" };
        }
        // The sender's grant may have ended while the worktree was made.
        if (!input.admissionCurrent()) {
          return { status: "refused", kind: "delegation-not-granted" };
        }
        const operationId = uuid();
        const started = await services.startTurn({
          threadId: created.thread?.id ?? threadId,
          checkoutId,
          operationId,
          sessionId: uuid(),
          prompt: input.task,
          admissionCurrent: input.admissionCurrent,
        });
        if (started === "refused" && !input.admissionCurrent()) {
          return { status: "refused", kind: "delegation-not-granted" };
        }
        return started === "accepted"
          ? { status: "started", threadId: created.thread?.id ?? threadId, turnId: operationId }
          : { status: "refused", kind: "start-failed" };
      } catch {
        return {
          status: "refused",
          kind: input.admissionCurrent() ? "start-failed" : "delegation-not-granted",
        };
      }
    },

    readThread: (threadId, turnId) => services.readTurn(threadId, turnId),
    interrupt: (threadId, turnId) => services.cancelTurn(threadId, turnId),

    continueThread: async (input): Promise<ContinuedThread> => {
      const thread = await services.readThread?.(input.threadId);
      if (thread === undefined) return { status: "refused", kind: "thread-unavailable" };
      if (thread.latestActive) {
        // A turn a person here started is theirs; the follow-up does not join it.
        if (thread.latestOperationId !== input.turnId)
          return { status: "refused", kind: "thread-busy" };
        const steered =
          (await services.steer?.(input.threadId, input.turnId, input.message, input.sender)) ??
          "not-steered";
        return steered === "steered"
          ? { status: "steered" }
          : { status: "refused", kind: "thread-busy" };
      }
      // A thread the person here closed stays closed: a peer's follow-up does
      // not reopen it.
      if (thread.closed === true) return { status: "refused", kind: "thread-closed" };
      // A person here may have raised the thread's level; a peer's turn never
      // runs above the level the delegation was accepted at.
      if (!delegationPostureWithin(thread.level, input.authority.posture))
        return { status: "refused", kind: "posture-unavailable" };
      // As at the start: a person's own sign-in here never runs a peer's turn.
      if (
        thread.providerInstanceId === undefined ||
        services.helperRunRefusal(thread.providerInstanceId) !== undefined
      )
        return { status: "refused", kind: "provider-unavailable" };
      if (!(await input.roomForTurn()))
        return { status: "refused", kind: "too-many-open-delegations" };
      if (!input.admissionCurrent()) return { status: "refused", kind: "delegation-not-granted" };
      const operationId = uuid();
      try {
        const started = await services.startTurn({
          threadId: input.threadId,
          checkoutId: thread.checkoutId,
          operationId,
          sessionId: uuid(),
          prompt: input.message,
          admissionCurrent: input.admissionCurrent,
        });
        if (started === "refused" && !input.admissionCurrent())
          return { status: "refused", kind: "delegation-not-granted" };
        return started === "accepted"
          ? { status: "started", turnId: operationId }
          : { status: "refused", kind: "start-failed" };
      } catch {
        return {
          status: "refused",
          kind: input.admissionCurrent() ? "start-failed" : "delegation-not-granted",
        };
      }
    },
  };
}

/** The delivery an unmarked Code Project gives a peer's work: the branch, from its default base. */
async function unmarkedDelivery(
  services: CodeDelegationServices,
  projectId: ProjectId,
): Promise<CodeProjectDelegatedCode | undefined> {
  const delivery = await services.defaultDelivery?.(projectId);
  if (delivery === undefined) return undefined;
  return {
    remoteName: delivery.remoteName,
    baseBranch: delivery.baseBranch,
    outcomeKind: "local-implementation",
    confirmedAt: decodeTimestamp((services.now?.() ?? new Date()).toISOString()),
  };
}

/**
 * One host for every mode a peer may delegate: each Project is judged by the
 * host for its type, so a Work Project never reaches the Code host or the
 * reverse.
 */
export function delegationHostByProjectType(input: {
  readonly readType: (projectId: ProjectId) => Project["type"] | undefined;
  readonly work: PeerDelegationHost;
  readonly code: PeerDelegationHost;
  /** Which host started a thread, kept so reads and stops go back to it. */
  readonly codeThreads: { readonly has: (threadId: string) => boolean };
}): PeerDelegationHost {
  const hostFor = (projectId: ProjectId) =>
    input.readType(projectId) === "code" ? input.code : input.work;
  const hostForThread = (threadId: string) =>
    input.codeThreads.has(threadId) ? input.code : input.work;
  return {
    projectAuthority: (projectId) => hostFor(projectId).projectAuthority(projectId),
    startThread: (start) => hostFor(start.projectId).startThread(start),
    readThread: (threadId, turnId) => hostForThread(threadId).readThread(threadId, turnId),
    interrupt: (threadId, turnId) => hostForThread(threadId).interrupt(threadId, turnId),
    continueThread: async (continued) => {
      const host = hostForThread(continued.threadId);
      return host.continueThread === undefined
        ? { status: "refused", kind: "thread-unavailable" }
        : host.continueThread(continued);
    },
  };
}

function titleFor(senderName: string, task: string): string {
  const firstLine = task.split("\n", 1)[0]?.trim() ?? "";
  const title = `${senderName}: ${firstLine}`;
  return title.length <= MAX_TITLE ? title : `${title.slice(0, MAX_TITLE - 1).trimEnd()}…`;
}
