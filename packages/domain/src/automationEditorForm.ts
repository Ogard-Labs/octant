import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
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
  type AutomationProjectOption,
  type AutomationRunLevelChoice,
} from "./automationCenterModel";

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
