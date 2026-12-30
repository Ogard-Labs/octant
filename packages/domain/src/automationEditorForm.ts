import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  AutomationAuthorityProfileReceipt,
  AutomationExecutionProfileReceipt,
  AutomationMode,
  AutomationThreadDefinition,
  AutomationThreadDefinitionDraft,
  AutomationThreadTargetPolicy,
} from "@octant/contracts";
import {
  AUTOMATION_FOLLOW_THREAD_OPTION,
  AUTOMATION_RUN_LEVEL_OPTIONS,
  type AutomationAuthorityProfileOption,
  type AutomationEditorCatalog,
  type AutomationExecutionProfileOption,
  type AutomationModelOption,
  type AutomationProjectOption,
  type AutomationRunLevelChoice,
} from "./automationCenterModel";
import { isHostAutomationProfile } from "./automationProfile";

/**
 * What an automation editor offers for the choices made so far. The computer's
 * editor and the phone's share it, so neither offers a combination the other
 * leaves out. The host validates the saved definition whatever a form offered.
 */

export function automationExecutionProfileEligible(
  option: AutomationExecutionProfileOption,
  hostId: string,
  mode: AutomationMode,
  projectId: string,
): boolean {
  return (
    String(option.receipt.hostId) === hostId &&
    option.receipt.mode === mode &&
    (projectId === "" || String(option.receipt.projectId) === projectId)
  );
}

export function automationAuthorityProfileEligible(
  option: AutomationAuthorityProfileOption,
  mode: AutomationMode,
): boolean {
  const { effective } = option.receipt;
  // Every folder turn holds the shell and Git, so a Work routine runs only under
  // a profile that grants them; one without them would never run. A Chat
  // routine keeps Chat's authority, so a profile that grants a folder, a
  // shell, or Git is not one it can take, and a Code routine needs the folder.
  if (mode === THREAD_ROUTE.text) {
    return !(effective.filesystem || effective.shell || effective.git || effective.subagents);
  }
  return (
    effective.filesystem && (mode !== THREAD_ROUTE.folder || (effective.shell && effective.git))
  );
}

/** The Projects of one mode, led by an edited automation's own when the catalog no longer lists it. */
export function automationProjectChoices(
  catalog: Pick<AutomationEditorCatalog, "projects">,
  initial: AutomationThreadDefinition | undefined,
  mode: AutomationMode,
): ReadonlyArray<AutomationProjectOption> {
  const matching = catalog.projects.filter((project) => project.mode === mode);
  if (
    initial === undefined ||
    initial.mode !== mode ||
    matching.some((project) => String(project.projectId) === String(initial.projectId))
  ) {
    return matching;
  }
  return [
    {
      projectId: initial.projectId,
      name: "Current Project",
      mode: initial.mode,
      projectVersion: initial.projectVersion,
      binding: initial.binding,
    },
    ...matching,
  ];
}

/** The execution profiles that fit, led by an edited automation's own when the catalog no longer lists it. */
export function automationExecutionProfileChoices(
  catalog: Pick<AutomationEditorCatalog, "executionProfiles">,
  initial: AutomationThreadDefinition | undefined,
  chosen: { readonly hostId: string; readonly mode: AutomationMode; readonly projectId: string },
): ReadonlyArray<AutomationExecutionProfileOption> {
  const eligible = (option: AutomationExecutionProfileOption) =>
    automationExecutionProfileEligible(option, chosen.hostId, chosen.mode, chosen.projectId);
  const options = catalog.executionProfiles.filter(eligible);
  if (initial === undefined) return options;
  const current = { label: "Current execution profile", receipt: initial.executionProfile };
  return !eligible(current) ||
    options.some((option) => String(option.receipt.profileId) === String(current.receipt.profileId))
    ? options
    : [current, ...options];
}

/** The authority profiles that fit, led by an edited automation's own when the catalog no longer lists it. */
export function automationAuthorityProfileChoices(
  catalog: Pick<AutomationEditorCatalog, "authorityProfiles">,
  initial: AutomationThreadDefinition | undefined,
  mode: AutomationMode,
): ReadonlyArray<AutomationAuthorityProfileOption> {
  const options = catalog.authorityProfiles.filter((option) =>
    automationAuthorityProfileEligible(option, mode),
  );
  if (initial === undefined) return options;
  const current = { label: "Current authority profile", receipt: initial.authorityProfile };
  return !automationAuthorityProfileEligible(current, mode) ||
    options.some((option) => String(option.receipt.profileId) === String(current.receipt.profileId))
    ? options
    : [current, ...options];
}

type AutomationModelRef = Pick<AutomationModelOption, "providerInstanceId" | "modelId">;

/** One model of one provider, as a form's menu tells its rows apart. */
export function automationModelKey(model: AutomationModelRef): string {
  return `${model.providerInstanceId}\n${model.modelId}`;
}

interface AutomationRunPlace {
  readonly hostId: string;
  readonly mode: AutomationMode;
  readonly projectId: string;
}

function placeOf(definition: AutomationThreadDefinition): AutomationRunPlace {
  return {
    hostId: String(definition.hostId),
    mode: definition.mode,
    projectId: String(definition.projectId),
  };
}

function samePlace(left: AutomationRunPlace, right: AutomationRunPlace): boolean {
  return (
    left.hostId === right.hostId && left.mode === right.mode && left.projectId === right.projectId
  );
}

/**
 * The profiles a run on this model is saved under. A person chooses a model
 * and an access level; the profile is picked here and the host checks it. An
 * edited automation keeps its own while that still fits, and a new one takes
 * the host's own, which asks first and widens nothing.
 */
export function automationProfilesForModel(
  catalog: Pick<AutomationEditorCatalog, "executionProfiles" | "authorityProfiles">,
  initial: AutomationThreadDefinition | undefined,
  chosen: AutomationRunPlace & { readonly model: AutomationModelRef },
):
  | {
      readonly executionProfile: AutomationExecutionProfileReceipt;
      readonly authorityProfile: AutomationAuthorityProfileReceipt;
    }
  | undefined {
  const { hostId, mode, projectId, model } = chosen;
  const authorities = catalog.authorityProfiles.filter((option) =>
    automationAuthorityProfileEligible(option, mode),
  );
  const authorityOf = (profileId: string) =>
    authorities.find((option) => String(option.receipt.profileId) === profileId)?.receipt;
  const fitting = catalog.executionProfiles.filter(
    (option) =>
      automationExecutionProfileEligible(option, hostId, mode, projectId) &&
      (option.modelConstraints === undefined || option.modelConstraints.includes(model.modelId)) &&
      authorityOf(String(option.receipt.profileId)) !== undefined,
  );
  const own = fitting.find(
    (option) => String(option.receipt.profileId) === String(initial?.executionProfile.profileId),
  );
  const picked =
    own ??
    fitting.find((option) => isHostAutomationProfile(String(option.receipt.profileId))) ??
    fitting[0];
  if (picked !== undefined) {
    const authority =
      (own === undefined || initial === undefined
        ? undefined
        : authorityOf(String(initial.authorityProfile.profileId))) ??
      authorityOf(String(picked.receipt.profileId));
    if (authority !== undefined) {
      return {
        executionProfile: {
          ...picked.receipt,
          providerInstanceId:
            model.providerInstanceId as AutomationExecutionProfileReceipt["providerInstanceId"],
          modelId: model.modelId as AutomationExecutionProfileReceipt["modelId"],
        },
        authorityProfile: authority,
      };
    }
  }
  // The computer lists no profile now. An automation that keeps its model
  // keeps what it was saved under, and the host decides whether it still runs.
  return initial !== undefined &&
    samePlace(placeOf(initial), chosen) &&
    automationModelKey(modelOf(initial)) === automationModelKey(model)
    ? { executionProfile: initial.executionProfile, authorityProfile: initial.authorityProfile }
    : undefined;
}

function modelOf(definition: AutomationThreadDefinition): AutomationModelRef {
  return {
    providerInstanceId: String(definition.executionProfile.providerInstanceId),
    modelId: String(definition.executionProfile.modelId),
  };
}

/**
 * The models a run may take, and the one shown for what the person picked. An
 * edited automation keeps showing the model it has when the computer cannot
 * offer it now. A new one starts on the model a new thread starts on.
 */
export function automationModelChoices(
  catalog: Pick<
    AutomationEditorCatalog,
    "models" | "defaultModels" | "executionProfiles" | "authorityProfiles"
  >,
  initial: AutomationThreadDefinition | undefined,
  chosen: AutomationRunPlace & {
    readonly onServer: boolean;
    readonly picked: AutomationModelRef | undefined;
  },
): {
  readonly options: ReadonlyArray<AutomationModelRef & { readonly label: string }>;
  readonly shown: AutomationModelRef | undefined;
} {
  const listed = (catalog.models ?? []).filter(
    (model) =>
      model.mode === chosen.mode &&
      model.onServer === chosen.onServer &&
      (chosen.projectId === "" ||
        automationProfilesForModel(catalog, initial, { ...chosen, model }) !== undefined),
  );
  const lists = (model: AutomationModelRef | undefined) =>
    model !== undefined &&
    listed.some((option) => automationModelKey(option) === automationModelKey(model));
  const own =
    initial !== undefined && samePlace(placeOf(initial), chosen) ? modelOf(initial) : undefined;
  const options =
    own === undefined || lists(own)
      ? listed
      : [{ ...own, label: `${own.modelId} · not available now` }, ...listed];
  const usual = catalog.defaultModels?.[chosen.mode];
  const candidates = [chosen.picked, own, usual, options[0]];
  return {
    options,
    shown: candidates.find(
      (model) =>
        model !== undefined &&
        options.some((option) => automationModelKey(option) === automationModelKey(model)),
    ),
  };
}

/**
 * The access levels a run may take, and the one shown for what the person
 * picked. A run in a thread takes either a mode of its own or its thread's;
 * its Project's mode never reaches it, so a stored one reads as the thread's.
 */
export function automationRunLevelChoices(
  targetPolicy: AutomationThreadTargetPolicy,
  picked: AutomationRunLevelChoice | undefined,
): {
  readonly options: typeof AUTOMATION_RUN_LEVEL_OPTIONS;
  readonly shown: AutomationRunLevelChoice;
} {
  const inThread = targetPolicy === "same-thread";
  const options = inThread
    ? [
        AUTOMATION_FOLLOW_THREAD_OPTION,
        ...AUTOMATION_RUN_LEVEL_OPTIONS.filter((option) => option.id !== "project"),
      ]
    : AUTOMATION_RUN_LEVEL_OPTIONS;
  const fallback: AutomationRunLevelChoice = inThread ? "thread" : "ask-first";
  return {
    options,
    shown:
      picked !== undefined && options.some((option) => option.id === picked) ? picked : fallback,
  };
}

/** The level an existing automation holds, in the editor's terms; absent when it stored none. */
export function automationStoredRunLevel(
  definition: AutomationThreadDefinition,
): AutomationRunLevelChoice | undefined {
  return definition.projectLevel === "opted-in" ? "project" : definition.runLevel;
}

/** An existing definition as the draft an update sends back unchanged, confirmation included. */
export function automationDraftOfDefinition(
  definition: AutomationThreadDefinition,
): AutomationThreadDefinitionDraft {
  return {
    displayName: definition.displayName,
    taskPrompt: definition.taskPrompt,
    hostId: definition.hostId,
    mode: definition.mode,
    projectId: definition.projectId,
    projectVersion: definition.projectVersion,
    binding: definition.binding,
    executionProfile: definition.executionProfile,
    authorityProfile: definition.authorityProfile,
    deliveryTarget: definition.deliveryTarget,
    trigger: definition.trigger,
    missedRunPolicy: definition.missedRunPolicy,
    targetPolicy: definition.targetPolicy,
    ...(definition.projectLevel === undefined ? {} : { projectLevel: definition.projectLevel }),
    ...(definition.runLevel === undefined ? {} : { runLevel: definition.runLevel }),
    ...(definition.quietWhenNothingToDo === true ? { quietWhenNothingToDo: true as const } : {}),
    ...(definition.agentMerge === undefined ? {} : { agentMerge: definition.agentMerge }),
    ...(definition.sessionPolicy === undefined ? {} : { sessionPolicy: definition.sessionPolicy }),
    ...(definition.playbookName === undefined ? {} : { playbookName: definition.playbookName }),
  };
}
