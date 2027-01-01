import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";
import type { BindingRevisionId, ProjectId } from "@octant/contracts/projects";
import type { ProviderDriverKind, ProviderInstanceId, ProviderModelId } from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { findPickerModel, isDraftSelectionSelectable } from "@octant/domain";
import type { FirstRunReadinessOverall } from "./firstRunReadinessModel";

/** New drafts use Code unless a chosen folder already has a Work binding. */
export type FirstRunTaskMode = Extract<ThreadRoute, FolderBoundRoute>;

export type FirstRunHandoffSetupTarget = "providers" | "project";

export interface FirstRunHandoffProject {
  readonly id: ProjectId;
  readonly name: string;
  readonly type: ThreadRoute;
  readonly lifecycle: "active" | "archived";
  readonly gitRemoteObserved?: boolean;
  readonly bindingRevisionId?: BindingRevisionId;
}

export interface FirstRunHandoffModelChoice {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly name: string;
  readonly provider: { readonly name: string; readonly driverKind: ProviderDriverKind };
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
  /** The local host can create a private folder on the first send. */
  readonly allowNoProject?: boolean | undefined;
  readonly preferredProjectId?: ProjectId | undefined;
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
          name: picker.model.displayName,
          provider: {
            name: group.instance.displayName,
            driverKind: group.instance.driverKind,
          },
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
    const group = groups.find(
      (candidate) => String(candidate.instance.id) === String(preferred.providerInstanceId),
    );
    if (picker !== undefined && group !== undefined) {
      return {
        providerInstanceId: preferred.providerInstanceId,
        modelId: preferred.modelId,
        name: picker.model.displayName,
        provider: { name: group.instance.displayName, driverKind: group.instance.driverKind },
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

/** Do not silently bind a folder when a private draft is available. */
function projectForMode(input: FirstRunHandoffInput): FirstRunHandoffProject | undefined {
  const candidates = projectsForMode(input.projects, input.mode);
  return (
    candidates.find((project) => project.id === input.preferredProjectId) ??
    (input.allowNoProject ? undefined : candidates[0])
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
  allowNoProject: boolean,
): FirstRunHandoffFact {
  return {
    id: "project",
    label: "Project",
    ready: project !== undefined || allowNoProject,
    detail: project?.name ?? (allowNoProject ? "No Project" : "No folder selected yet."),
  };
}

function modelFact(model: FirstRunHandoffModelChoice | undefined): FirstRunHandoffFact {
  if (model !== undefined) {
    return {
      id: "model",
      label: "Model",
      ready: true,
      detail: `${model.name} on ${model.provider.name}`,
    };
  }
  return {
    id: "model",
    label: "Model",
    ready: false,
    detail: "No model available for this thread yet.",
  };
}

export function resolveFirstRunHandoff(input: FirstRunHandoffInput): FirstRunHandoff {
  const project = projectForMode(input);
  const provider = providerFact(input);
  const model = provider.ready ? resolveModeModel(input.groups, input.preferredDefault) : undefined;
  const destination = projectFact(project, input.allowNoProject === true);
  const primary: FirstRunHandoffPrimary =
    model === undefined
      ? { kind: "setup", target: "providers", label: "Set up a provider" }
      : !destination.ready
        ? { kind: "setup", target: "project", label: "Choose a folder…" }
        : { kind: "start-thread", label: "Start a thread", projectId: project?.id };
  return {
    mode: input.mode,
    facts: [provider, destination, modelFact(model)],
    ready: primary.kind === "start-thread",
    primary,
    project,
    model,
  };
}
