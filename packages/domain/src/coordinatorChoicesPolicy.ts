import {
  nativeHarnessSlotCandidateKey,
  type CoordinatorChoices,
  type CoordinatorModelRoleChoice,
  type NativeHarnessRoutingConfiguration,
  type NativeHarnessSlot,
  type NativeHarnessSlotCandidate,
  type NativeHarnessSlotId,
} from "@octant/contracts";
import type { ReviewFlowsDocument } from "@octant/contracts/review-flows";
import { WORKER_ROLE_ORDER } from "./coordinatorWorkerChoicePolicy";
import { modelRoleNamesFor, type ModelRoleNames } from "./modelRoleNames";

/**
 * A coordinator's own choices (docs/design/coordinator-threads.md, A
 * coordinator's own choices): which thread keeps them, whose are in force for
 * a thread, and which models a coordinator may keep.
 */

/** What a thread's record says about the coordinator role and its lineage. */
export interface CoordinatorChoicesRecord {
  /** The thread holds the coordinator role on its own record. */
  readonly coordinator?: true | undefined;
  /** The coordinator that started this worker, as the host recorded it. */
  readonly coordinatorThreadId?: string | undefined;
  readonly coordinatorChoices?: CoordinatorChoices | undefined;
}

/** Why a thread keeps no choices of its own. */
export type CoordinatorChoicesUnavailable =
  | "not-a-coordinator"
  | "project-conversation"
  | "designated-planner";

/** What a refused change says, by case. */
export const COORDINATOR_CHOICES_UNAVAILABLE_MESSAGES: Readonly<
  Record<CoordinatorChoicesUnavailable, string>
> = {
  "not-a-coordinator": "Only a coordinator thread keeps its own model routing.",
  "project-conversation":
    "The Project conversation keeps no model routing of its own. It uses the Project's.",
  "designated-planner":
    "The thread that surveys the board keeps no model routing of its own. It uses the Project's.",
};

/**
 * Whether a thread keeps choices of its own, and why not. A coordinator a
 * person made does. The Project conversation and a designated planner keep
 * none: the Project's choice per role is already the Project conversation's
 * own, and a planner holds no bounds of its own either. This is the one place
 * that decides it, for a change and for what is in force.
 */
export function coordinatorChoicesUnavailable(input: {
  readonly coordinator: boolean;
  readonly projectConversation: boolean;
  readonly designatedPlanner: boolean;
}): CoordinatorChoicesUnavailable | undefined {
  if (input.projectConversation) return "project-conversation";
  if (input.designatedPlanner) return "designated-planner";
  if (!input.coordinator) return "not-a-coordinator";
  return undefined;
}

/**
 * The coordinator's own choices in force for a thread: a coordinator's own,
 * and for a worker those of the coordinator that started it, found by the
 * lineage the host recorded. Every other thread has none, and so has a worker
 * whose coordinator stopped coordinating, since the choices went with the
 * role.
 */
export function coordinatorChoicesInForce<Thread extends CoordinatorChoicesRecord>(input: {
  readonly thread: Thread;
  /** Another thread of this host by id, for a worker's coordinator. */
  readonly readThread: (threadId: string) => Thread | undefined;
  /** The thread is the Project conversation or a designated planner. */
  readonly keepsNone: (thread: Thread) => boolean;
}): CoordinatorChoices | undefined {
  const holder =
    input.thread.coordinatorThreadId === undefined
      ? input.thread
      : input.readThread(input.thread.coordinatorThreadId);
  if (holder === undefined || holder.coordinator !== true || input.keepsNone(holder)) {
    return undefined;
  }
  return holder.coordinatorChoices;
}

/**
 * The choices as the record stores them: a part that says nothing is left
 * out, and choices with no part left are absent, so a coordinator that
 * returned everything to the Project reads as one that never chose.
 */
export function storedCoordinatorChoices(
  choices: CoordinatorChoices,
): CoordinatorChoices | undefined {
  const stored: CoordinatorChoices = {
    ...(choices.modelRoles === undefined || choices.modelRoles.length === 0
      ? {}
      : { modelRoles: choices.modelRoles }),
    ...(choices.reviewFlows === undefined ? {} : { reviewFlows: choices.reviewFlows }),
    ...(choices.defaultFlow === undefined ? {} : { defaultFlow: choices.defaultFlow }),
  };
  return Object.keys(stored).length === 0 ? undefined : stored;
}

/** A model a coordinator may not keep for a role, and where. */
export interface CoordinatorChoicesRefusal {
  readonly reason: "model-not-in-settings";
  readonly roleId: NativeHarnessSlotId;
  readonly candidate: NativeHarnessSlotCandidate;
  readonly message: string;
}

/**
 * Whether a coordinator may keep these models: only models Settings lists for
 * the same role, as a Project may. The first model outside is the answer, with
 * the role it was chosen for so a dialog can say it under that row. Every
 * change is checked whole, as a Project's is, so a later change also answers
 * for a model Settings has dropped from the role since.
 */
export function checkCoordinatorChoices(input: {
  readonly choices: Pick<CoordinatorChoices, "modelRoles">;
  /** The host's model roles as Settings has them. */
  readonly settings: Pick<NativeHarnessRoutingConfiguration, "slots">;
}): CoordinatorChoicesRefusal | undefined {
  const roleNames = modelRoleNamesFor(input.settings);
  for (const role of input.choices.modelRoles ?? []) {
    const listed = new Set(
      (
        input.settings.slots.find((slot) => String(slot.id) === String(role.id))?.candidates ?? []
      ).map(nativeHarnessSlotCandidateKey),
    );
    const outside = role.candidates.find(
      (candidate) => !listed.has(nativeHarnessSlotCandidateKey(candidate)),
    );
    if (outside !== undefined) {
      return {
        reason: "model-not-in-settings",
        roleId: role.id,
        candidate: outside,
        message: coordinatorModelNotInSettingsMessage(
          String(outside.modelId),
          roleNames(String(role.id)) ?? String(role.id),
        ),
      };
    }
  }
  return undefined;
}

/** What a coordinator is told about a model Settings does not list for a role. */
export function coordinatorModelNotInSettingsMessage(model: string, roleName: string): string {
  return `${model} is not in Settings for ${roleName}. A coordinator can use only the models Settings lists.`;
}

/** One role of a coordinator's own choices with the rest kept, or removed where `next` is absent. */
export function coordinatorChoicesWithRole(
  choices: CoordinatorChoices | undefined,
  roleId: string,
  next: CoordinatorModelRoleChoice | undefined,
): CoordinatorChoices {
  const others = (choices?.modelRoles ?? []).filter((role) => String(role.id) !== roleId);
  const modelRoles = next === undefined ? others : [...others, next];
  const { modelRoles: _previous, ...rest } = choices ?? {};
  return modelRoles.length === 0 ? rest : { ...rest, modelRoles };
}

/**
 * A role's list as a coordinator keeps it: its models in order with their
 * reasoning levels and the role's two choices. The role's name and the larger
 * model a full context moves to stay in Settings.
 */
export function coordinatorModelRoleChoiceOf(slot: NativeHarnessSlot): CoordinatorModelRoleChoice {
  return {
    id: slot.id,
    candidates: slot.candidates,
    ...(slot.askBeforeUsing === undefined ? {} : { askBeforeUsing: slot.askBeforeUsing }),
    ...(slot.continueOnFallback === undefined
      ? {}
      : { continueOnFallback: slot.continueOnFallback }),
  };
}

/**
 * The roles a coordinator's Model routing shows, in order: the worker roles
 * (Builder, Quick edit, Hard problems, Reviewer), then every role a flow's
 * stage names. A role the host no longer holds is left out, since a stage
 * that names it runs without a role.
 */
export function coordinatorRoutingRoleIds(
  document: Pick<ReviewFlowsDocument, "flows"> | undefined,
  roleNames: ModelRoleNames,
): ReadonlyArray<string> {
  const ids = new Set<string>(WORKER_ROLE_ORDER);
  for (const flow of document?.flows ?? []) {
    for (const step of flow.steps) {
      for (const stage of step) {
        if (stage.kind === "lead-check") continue;
        const id = String(stage.modelRole);
        if (roleNames(id) !== undefined) ids.add(id);
      }
    }
  }
  return [...ids];
}
