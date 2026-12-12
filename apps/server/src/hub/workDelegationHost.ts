// The receiving spoke's delegation host for Work: an ordinary Work thread in
// the named Project, created and started the way an automation's thread is,
// under this host's own scope. It shows in this host's sidebar and board like
// any Work thread, runs at the level the sender's grant here allows in the
// Project folder with this host's provider sign-ins, and is marked Done only
// by a person.
//
// Code is not carried here: it goes to the Code delegation host.

import { randomUUID } from "node:crypto";
import {
  WorkThreadId,
  decodeWorkTurnId,
  decodeWorkTurnRequestId,
  type BindingRevisionId,
  type DelegatedAuthority,
  type DelegationModelChoice,
  type EventActor,
  type Project,
  type ProjectId,
  type WindowId,
  type WorkAccess,
  type WorkTurnState,
} from "@octant/contracts";
import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { DelegationProjectAuthority } from "@octant/domain";
import { Schema } from "effect";
import type {
  ChildReading,
  ContinuedThread,
  PeerDelegationHost,
  StartedThread,
} from "./peerDelegationService";

const MAX_TITLE = 80;
const decodeWorkThreadId = Schema.decodeUnknownSync(WorkThreadId);

/** What the host reads of a Project; a full `Project` has it. */
export interface DelegationProjectFacts {
  readonly type: Project["type"];
  readonly lifecycle: Project["lifecycle"];
  readonly bindingHistory?: ReadonlyArray<{ readonly revisionId: BindingRevisionId }>;
}

/** What the host reads of a Work turn; a `WorkTurnState` has it. */
export type DelegationTurnFacts = Pick<
  WorkTurnState,
  "requestId" | "threadId" | "turnId" | "status" | "updatedAt"
> & { readonly response?: string | undefined };

export interface WorkDelegationServices {
  readonly readProject: (projectId: ProjectId) => DelegationProjectFacts | undefined;
  /** Whether Work is turned on in this host's settings right now; read live, never cached. */
  readonly isWorkEnabled: () => boolean;
  readonly threads: {
    readonly execute: (scope: WindowId, command: unknown) => Promise<unknown>;
    readonly bootstrap: (scope: WindowId) => Promise<{
      readonly settings?:
        | {
            readonly defaultProviderInstanceId?: string | undefined;
            readonly defaultModelId?: string | undefined;
          }
        | undefined;
    }>;
  };
  readonly turns: {
    readonly startFirstTurn: (
      scope: WindowId,
      command: unknown,
      options?: {
        readonly accessCeiling?: WorkAccess;
        readonly admissionCurrent?: () => boolean;
      },
    ) => Promise<{ readonly kind: string }>;
    readonly turns: (
      scope: WindowId,
      threadId: ReturnType<typeof decodeWorkThreadId>,
    ) => Promise<ReadonlyArray<DelegationTurnFacts>>;
    readonly cancelFirstTurn: (
      scope: WindowId,
      command: unknown,
    ) => Promise<{ readonly kind: string }>;
  };
  /** The host's own scope, which no window or device can claim. */
  readonly scope: WindowId;
  /**
   * Why a provider runs no helper, as its profile declares for its personal
   * sign-in. A peer's task is a helper run another agent started, so the Work
   * default it would run on is checked before any thread exists.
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
   * Called once a peer-delegated Work thread is created and before its first
   * turn starts, so host-wide person memory is withheld from the turn and any
   * child run it spawns.
   */
  readonly onDelegatedThreadCreated?: (threadId: string) => void;
  /** The thread a delegation runs as, as a new turn on it is started. */
  readonly readThread?: (threadId: string) =>
    | {
        readonly projectId: ProjectId;
        readonly bindingRevisionId?: BindingRevisionId | undefined;
        readonly workingDirectory?: string | undefined;
        readonly providerInstanceId: string;
        readonly modelId: string;
        /** Marked Done by the person here. */
        readonly done?: boolean;
        readonly archived?: boolean;
      }
    | undefined;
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

/** The provider, model and model options a delegated thread runs on here. */
export interface ChosenProvider {
  readonly providerInstanceId: string;
  readonly modelId: string;
  readonly modelOptionValues?: Readonly<Record<string, string>>;
}

/**
 * The provider a helper runs on. With no model named it is the Project's
 * default provider here. A named model runs on the first provider of the named
 * kind in this computer's person order whose catalog holds it and whose
 * Project provider policy allows it (maintainer decision, 2026-12-09). Only a
 * grant that names the provider profiles its work may use keeps the helper on
 * the default provider, and refuses a model only another provider here offers
 * as outside the grant (hard line: a remote client never exceeds what the
 * person allowed).
 */
export function providerForHelper(input: {
  readonly fallback: ChosenProvider | undefined;
  readonly model: DelegationModelChoice | undefined;
  readonly profilesRestricted: boolean;
  readonly choose: (
    choice: DelegationModelChoice,
    instanceId?: string,
  ) => ChosenProvider | undefined;
}):
  | { readonly status: "chosen"; readonly provider: ChosenProvider | undefined }
  | { readonly status: "refused"; readonly kind: "profile-not-granted" } {
  const { fallback, model, choose } = input;
  if (model === undefined) return { status: "chosen", provider: fallback };
  if (!input.profilesRestricted) return { status: "chosen", provider: choose(model) };
  if (fallback === undefined) return { status: "chosen", provider: undefined };
  const onDefault = choose(model, fallback.providerInstanceId);
  if (onDefault !== undefined) return { status: "chosen", provider: onDefault };
  return choose(model) === undefined
    ? { status: "chosen", provider: undefined }
    : { status: "refused", kind: "profile-not-granted" };
}

/** The Work level a delegated authority's level stands for. */
export function workAccessOfDelegation(posture: DelegatedAuthority["posture"]): WorkAccess {
  return posture === "approval-gated" ? "ask-first" : posture;
}

export function createWorkDelegationHost(services: WorkDelegationServices): PeerDelegationHost {
  const uuid = services.uuid ?? randomUUID;
  /** The default this host's Work settings name, as a person's new thread gets. */
  const defaultProvider = async (): Promise<ChosenProvider | undefined> => {
    const settings = (await services.threads.bootstrap(services.scope)).settings;
    return settings?.defaultProviderInstanceId === undefined ||
      settings.defaultModelId === undefined
      ? undefined
      : {
          providerInstanceId: settings.defaultProviderInstanceId,
          modelId: settings.defaultModelId,
        };
  };
  return {
    projectAuthority: (projectId): DelegationProjectAuthority | undefined => {
      const project = services.readProject(projectId);
      if (project === undefined || project.lifecycle !== "active" || project.type === "chat") {
        return undefined;
      }
      // Turning Work off keeps its Projects but hides them from peers.
      if (project.type === "work" && !services.isWorkEnabled()) return undefined;
      // The sender's grant sets the level; Strict here keeps it at asking first.
      return {
        projectId,
        modes: project.type === "work" ? ["work"] : [],
        ceiling: services.strict?.(projectId) === true ? "approval-gated" : "full-access",
      };
    },

    startThread: async (input): Promise<StartedThread> => {
      const project = services.readProject(input.projectId);
      if (project?.type !== "work" || project.lifecycle !== "active") {
        return { status: "refused", kind: "project-unavailable" };
      }
      if (input.authority.mode !== "work" || !services.isWorkEnabled()) {
        return { status: "refused", kind: "mode-unavailable" };
      }
      // A named provider profile is not resolved here: the work runs on this
      // host's own providers, with this host's sign-ins.
      if (input.authority.profileId !== undefined) {
        return { status: "refused", kind: "provider-unavailable" };
      }
      const level = workAccessOfDelegation(input.authority.posture);
      const binding = project.bindingHistory?.at(-1);
      const chosen = providerForHelper({
        fallback: await defaultProvider(),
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
      // The sender's grant may have ended while this start waited on settings.
      if (!input.admissionCurrent()) return { status: "refused", kind: "delegation-not-granted" };
      const threadId = uuid();
      try {
        const created = await services.threads.execute(services.scope, {
          kind: "create-work-thread",
          access: level,
          threadId,
          projectId: input.projectId,
          title: titleFor(input.senderName, input.task),
          providerInstanceId: provider.providerInstanceId,
          modelId: provider.modelId,
          ...(provider.modelOptionValues === undefined
            ? {}
            : { modelOptionValues: provider.modelOptionValues }),
          hostId: LOCAL_HOST_ID,
          bindingRevisionId: binding.revisionId,
          workingDirectory: ".",
        });
        if (!wasCreated(created)) return { status: "refused", kind: "start-failed" };
        // Work may have been turned off while the thread was being created.
        if (!services.isWorkEnabled()) return { status: "refused", kind: "mode-unavailable" };
        // Mark the thread before starting the turn so person memory is
        // withheld before the provider sees any context or tools.
        services.onDelegatedThreadCreated?.(threadId);
        const turnId = uuid();
        const started = await services.turns.startFirstTurn(
          services.scope,
          {
            kind: "start-work-thread-turn",
            requestId: decodeWorkTurnRequestId(uuid()),
            threadId,
            turnId: decodeWorkTurnId(turnId),
            prompt: input.task,
            authority: {
              hostId: LOCAL_HOST_ID,
              projectId: input.projectId,
              bindingRevisionId: binding.revisionId,
              workingDirectory: ".",
              confinementPosture: "project-root-confined",
              providerInstanceId: provider.providerInstanceId,
              modelId: provider.modelId,
            },
          },
          // Nobody here asked for this turn, so it runs at the level the
          // sender's grant allowed whatever the host's Work default is.
          // The turn service rechecks admission after it prepares and before
          // the provider runs, so a grant ended meanwhile starts no work.
          { accessCeiling: level, admissionCurrent: input.admissionCurrent },
        );
        return started.kind === "accepted"
          ? { status: "started", threadId, turnId }
          : { status: "refused", kind: "start-failed" };
      } catch {
        return {
          status: "refused",
          kind: input.admissionCurrent() ? "start-failed" : "delegation-not-granted",
        };
      }
    },

    readThread: async (threadId, turnId): Promise<ChildReading | undefined> => {
      const turn = await delegatedTurn(services, threadId, turnId);
      if (turn === undefined) return undefined;
      return {
        state: childStateOf(turn),
        ...(turn.response === undefined ? {} : { finalMessage: turn.response }),
        // A Work turn reports the paths it changed, not content digests, so no
        // artifact reference is made up for them.
        artifacts: [],
        completedAt: turn.updatedAt,
      };
    },

    continueThread: async (input): Promise<ContinuedThread> => {
      // A steer acts in the thread as a new turn does, so Work turned off here
      // refuses both.
      if (!services.isWorkEnabled()) return { status: "refused", kind: "thread-unavailable" };
      let turns: ReadonlyArray<DelegationTurnFacts>;
      try {
        turns = await services.turns.turns(services.scope, decodeWorkThreadId(input.threadId));
      } catch {
        return { status: "refused", kind: "thread-unavailable" };
      }
      if (!turns.some((turn) => String(turn.turnId) === input.turnId))
        return { status: "refused", kind: "thread-unavailable" };
      const active = turns.find((turn) => isActive(childStateOf(turn)));
      if (active !== undefined) {
        // A turn a person here started is theirs; the follow-up does not join it.
        if (String(active.turnId) !== input.turnId)
          return { status: "refused", kind: "thread-busy" };
        const steered =
          (await services.steer?.(input.threadId, input.turnId, input.message, input.sender)) ??
          "not-steered";
        return steered === "steered"
          ? { status: "steered" }
          : { status: "refused", kind: "thread-busy" };
      }
      const thread = services.readThread?.(input.threadId);
      if (thread?.bindingRevisionId === undefined)
        return { status: "refused", kind: "thread-unavailable" };
      // A thread the person here closed stays closed: a peer's follow-up does
      // not reopen it, as the sender's own words would not either.
      if (thread.done === true || thread.archived === true)
        return { status: "refused", kind: "thread-closed" };
      // As at the start: a person's own sign-in here never runs a peer's turn.
      if (services.helperRunRefusal(thread.providerInstanceId) !== undefined)
        return { status: "refused", kind: "provider-unavailable" };
      if (!(await input.roomForTurn()))
        return { status: "refused", kind: "too-many-open-delegations" };
      if (!input.admissionCurrent()) return { status: "refused", kind: "delegation-not-granted" };
      const turnId = uuid();
      try {
        const started = await services.turns.startFirstTurn(
          services.scope,
          {
            kind: "start-work-thread-turn",
            requestId: decodeWorkTurnRequestId(uuid()),
            threadId: input.threadId,
            turnId: decodeWorkTurnId(turnId),
            prompt: input.message,
            authority: {
              hostId: LOCAL_HOST_ID,
              projectId: thread.projectId,
              bindingRevisionId: thread.bindingRevisionId,
              workingDirectory: thread.workingDirectory ?? ".",
              confinementPosture: "project-root-confined",
              providerInstanceId: thread.providerInstanceId,
              modelId: thread.modelId,
            },
          },
          // As the delegated turn: nobody here asked for it, so it runs at
          // most at the level the delegation was accepted at, whatever the
          // thread's own level is now.
          {
            accessCeiling: workAccessOfDelegation(input.authority.posture),
            admissionCurrent: input.admissionCurrent,
          },
        );
        return started.kind === "accepted"
          ? { status: "started", turnId }
          : { status: "refused", kind: "start-failed" };
      } catch {
        return {
          status: "refused",
          kind: input.admissionCurrent() ? "start-failed" : "delegation-not-granted",
        };
      }
    },

    interrupt: async (threadId, turnId) => {
      const turn = await delegatedTurn(services, threadId, turnId);
      if (turn === undefined) return "unavailable";
      if (childStateOf(turn) !== "running" && childStateOf(turn) !== "waiting-for-approval") {
        return "already-finished";
      }
      try {
        const cancelled = await services.turns.cancelFirstTurn(services.scope, {
          kind: "cancel-work-turn",
          requestId: turn.requestId,
          threadId: turn.threadId,
          turnId: turn.turnId,
        });
        return cancelled.kind === "turn-cancelled" ? "interrupted" : "already-finished";
      } catch {
        return "unavailable";
      }
    },
  };
}

/**
 * The turn the delegation started, not the thread's latest: a person here may
 * continue the thread, and their follow-up is neither the peer's result nor
 * something the peer may cancel.
 */
async function delegatedTurn(
  services: WorkDelegationServices,
  threadId: string,
  turnId: string,
): Promise<DelegationTurnFacts | undefined> {
  try {
    return (await services.turns.turns(services.scope, decodeWorkThreadId(threadId))).find(
      (turn) => String(turn.turnId) === turnId,
    );
  } catch {
    return undefined;
  }
}

/** A create command's answer is the created thread, or a failure that has no `kind`. */
function wasCreated(answer: unknown): boolean {
  return (
    typeof answer === "object" &&
    answer !== null &&
    "kind" in answer &&
    answer.kind === "thread-created"
  );
}

function titleFor(senderName: string, task: string): string {
  const firstLine = task.split("\n", 1)[0]?.trim() ?? "";
  const title = `${senderName}: ${firstLine}`;
  return title.length <= MAX_TITLE ? title : `${title.slice(0, MAX_TITLE - 1).trimEnd()}…`;
}

const isActive = (state: ChildReading["state"]): boolean =>
  state === "running" || state === "waiting-for-approval";

/** Narrows a state a Work turn reports to the one a delegating spoke is told. */
function childStateOf(turn: DelegationTurnFacts): ChildReading["state"] {
  switch (turn.status) {
    case "accepted":
    case "running":
      return "running";
    case "waiting":
      return "waiting-for-approval";
    case "completed":
      return "completed";
    case "cancelled":
      return "cancelled";
    case "failed":
      return "failed";
  }
}
