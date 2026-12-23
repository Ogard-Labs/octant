import type { OctantMode } from "@octant/contracts/modes";
import type { BindingRevisionId, ProjectId } from "@octant/contracts/projects";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { findPickerModel, isDraftSelectionSelectable } from "@octant/domain";
import type { FirstRunReadinessOverall } from "./firstRunReadinessModel";

/**
 * The three facts the end of first run has to report, and the one next action
 * they produce.
 *
 * This model is the handoff after the setup steps: whether a real task can
 * start in the selected mode, and if not, which exact surface still has to be
 * opened. Skipping is not modelled here — skip records skip and does not
 * invent any of these facts.
 */

/**
 * The modes a first task can start in. First run asks for a folder, and a
 * Chat Project has none, so Chat is reached from the shell rather than here.
 */
export type FirstRunTaskMode = Extract<OctantMode, "work" | "code">;

export type FirstRunHandoffSetupTarget = "providers" | "project";

export interface FirstRunHandoffProject {
  readonly id: ProjectId;
  readonly name: string;
  readonly type: OctantMode;
  readonly lifecycle: "active" | "archived";
  readonly gitRemoteObserved?: boolean;
  readonly bindingRevisionId?: BindingRevisionId;
}

export interface FirstRunHandoffModelChoice {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly label: string;
}

export interface FirstRunHandoffFact {
  readonly id: "provider" | "project" | "model";
  readonly label: string;
  readonly ready: boolean;
  readonly detail: string;
}

export type FirstRunHandoffPrimary =
  | {
      readonly kind: "start-thread";
      readonly label: string;
      /** Absent when the first thread starts with No project. */
      readonly projectId: ProjectId | undefined;
    }
  | {
      readonly kind: "setup";
      readonly target: FirstRunHandoffSetupTarget;
      readonly label: string;
    };

export interface FirstRunHandoff {
  readonly mode: FirstRunTaskMode;
  readonly facts: readonly [FirstRunHandoffFact, FirstRunHandoffFact, FirstRunHandoffFact];
  readonly ready: boolean;
  readonly primary: FirstRunHandoffPrimary;
  readonly project: FirstRunHandoffProject | undefined;
  readonly model: FirstRunHandoffModelChoice | undefined;
}

export interface FirstRunHandoffInput {
  readonly mode: FirstRunTaskMode;
  readonly providerOverall: FirstRunReadinessOverall;
  readonly providerHeadline: string;
  readonly projects: ReadonlyArray<FirstRunHandoffProject>;
  /** The Project picked on the Project step, when there was more than one. */
  readonly preferredProjectId?: ProjectId | undefined;
  /**
   * Whether New thread offers No project here. Then a missing folder is no
   * missing fact: the thread gets a private one when it is sent.
   */
  readonly offersNoProject?: boolean | undefined;
  readonly groups: ReadonlyArray<PickerGroup>;
  readonly preferredDefault?: {
    readonly providerInstanceId: ProviderInstanceId;
    readonly modelId: ProviderModelId;
  };
}

/**
 * The first model this mode can actually start a thread with.
 *
 * Groups still list models the picker itself marks unusable, so presence in a
 * section is not enough: a Code group that only offered chat-only models would
 * otherwise look ready and fail after the thread existed.
 */
export function firstSelectableModel(
  groups: ReadonlyArray<PickerGroup>,
): FirstRunHandoffModelChoice | undefined {
  for (const group of groups) {
    for (const section of group.sections) {
      for (const picker of section.models) {
        if (picker.unavailableReason !== undefined) continue;
        return {
          providerInstanceId: group.instance.id,
          modelId: picker.model.id,
          label: `${picker.model.displayName} on ${group.instance.displayName}`,
        };
      }
    }
  }
  return undefined;
}

function resolveModeModel(
  groups: ReadonlyArray<PickerGroup>,
  preferred: FirstRunHandoffInput["preferredDefault"],
): FirstRunHandoffModelChoice | undefined {
  if (preferred !== undefined && isDraftSelectionSelectable(groups, preferred)) {
    const picker = findPickerModel(groups, preferred);
    if (picker !== undefined) {
      const group = groups.find(
        (candidate) => String(candidate.instance.id) === String(preferred.providerInstanceId),
      );
      return {
        providerInstanceId: preferred.providerInstanceId,
        modelId: preferred.modelId,
        label: `${picker.model.displayName} on ${group?.instance.displayName ?? "this provider"}`,
      };
    }
  }
  return firstSelectableModel(groups);
}

export function projectsForMode(
  projects: ReadonlyArray<FirstRunHandoffProject>,
  mode: FirstRunTaskMode,
): ReadonlyArray<FirstRunHandoffProject> {
  return projects.filter((project) => project.type === mode && project.lifecycle === "active");
}

/**
 * The Project a first task starts in: the one the user picked, while it is
 * still an active Project of this mode, otherwise the first one that is.
 */
export function projectForMode(
  projects: ReadonlyArray<FirstRunHandoffProject>,
  mode: FirstRunTaskMode,
  preferredProjectId?: ProjectId,
): FirstRunHandoffProject | undefined {
  const candidates = projectsForMode(projects, mode);
  return (
    candidates.find((project) => String(project.id) === String(preferredProjectId)) ?? candidates[0]
  );
}

function providerFact(input: FirstRunHandoffInput): FirstRunHandoffFact {
  if (input.providerOverall === "checking") {
    return {
      id: "provider",
      label: "Provider",
      ready: false,
      detail: "Octant is still checking this computer, so it cannot say a provider is ready.",
    };
  }
  if (input.providerOverall === "authority-unavailable") {
    return {
      id: "provider",
      label: "Provider",
      ready: false,
      detail:
        "Octant cannot reach its own provider registry, so it cannot say a provider is ready.",
    };
  }
  if (input.providerOverall === "ready") {
    return {
      id: "provider",
      label: "Provider",
      ready: true,
      detail: input.providerHeadline,
    };
  }
  return {
    id: "provider",
    label: "Provider",
    ready: false,
    detail: input.providerHeadline,
  };
}

function projectFact(
  project: FirstRunHandoffProject | undefined,
  offersNoProject: boolean,
): FirstRunHandoffFact {
  if (project !== undefined) {
    return {
      id: "project",
      label: "Project",
      ready: true,
      detail: project.name,
    };
  }
  if (offersNoProject) {
    return {
      id: "project",
      label: "Project",
      ready: true,
      detail: "No project, in a private folder of its own",
    };
  }
  return {
    id: "project",
    label: "Project",
    ready: false,
    // One line, as its neighbours are: two sentences wrapped the row to two.
    detail: "No folder selected yet.",
  };
}

function modelFact(model: FirstRunHandoffModelChoice | undefined): FirstRunHandoffFact {
  if (model !== undefined) {
    return {
      id: "model",
      label: "Model",
      ready: true,
      detail: `${model.label}, for your first thread`,
    };
  }
  return {
    id: "model",
    label: "Model",
    ready: false,
    detail: "No model available for this thread yet.",
  };
}

function primaryAction(
  providerReady: boolean,
  project: FirstRunHandoffProject | undefined,
  offersNoProject: boolean,
  model: FirstRunHandoffModelChoice | undefined,
): FirstRunHandoffPrimary {
  if (!providerReady) {
    return { kind: "setup", target: "providers", label: "Set up a provider" };
  }
  if (project === undefined && !offersNoProject) {
    // The same words, and the same create surface, as the empty Work and Code
    // pages, so the folder chosen here is chosen the way it is chosen later.
    return { kind: "setup", target: "project", label: "Choose a folder…" };
  }
  if (model === undefined) {
    // Any usable model would already have been taken as the fallback, so none
    // being there is a provider-setup problem the model step cannot answer.
    return { kind: "setup", target: "providers", label: "Set up a provider" };
  }
  return { kind: "start-thread", label: "Start a thread", projectId: project?.id };
}

export function resolveFirstRunHandoff(input: FirstRunHandoffInput): FirstRunHandoff {
  const project = projectForMode(input.projects, input.mode, input.preferredProjectId);
  const offersNoProject = input.offersNoProject === true;
  const provider = providerFact(input);
  const model = provider.ready ? resolveModeModel(input.groups, input.preferredDefault) : undefined;
  const facts = [provider, projectFact(project, offersNoProject), modelFact(model)] as const;
  const ready = facts.every((fact) => fact.ready);
  return {
    mode: input.mode,
    facts,
    ready,
    primary: primaryAction(provider.ready, project, offersNoProject, model),
    project,
    model,
  };
}
