import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  MobileAutomationCatalog,
  MobileAutomationModel,
} from "@octant/client-runtime/mobile-automations-client";
import type {
  AutomationMissedRunPolicy,
  AutomationMode,
  AutomationThreadDefinition,
  AutomationThreadDefinitionDraft,
  AutomationThreadTargetPolicy,
} from "@octant/contracts";
import {
  buildAutomationDraft,
  type AutomationAuthorityProfileOption,
  type AutomationExecutionProfileOption,
  type AutomationProjectOption,
  type AutomationRunLevelChoice,
  type AutomationThreadOption,
} from "@octant/domain/automation-center-model";
import {
  automationAuthorityProfileChoices,
  automationExecutionProfileChoices,
  automationProjectChoices,
  automationRunLevelChoices,
  automationStoredRunLevel,
} from "@octant/domain/automation-editor-form";
import { localInputFromUtcInstant } from "@octant/domain/local-date-time";
import type { RoutineRequestDraft } from "@octant/domain/routine-request-draft";
import {
  initialRoutineScheduleState,
  routineTriggerToSave,
  type RoutineScheduleFormState,
} from "@octant/domain/routine-schedule-form";
import {
  webhookConditionIssues,
  withoutUnfinishedWebhookConditions,
} from "@octant/domain/webhook-condition-form";
import { spokenLabels } from "../language/translate";
import { AUTOMATIONS_COPY } from "./automationsCopy";

/**
 * What a person has entered so far. An absent profile, access profile or model
 * is one they have not picked, which the form fills with the first that fits
 * and shows, so a phone's form does not open on five empty menus.
 */
export interface AutomationEditorState {
  readonly displayName: string;
  readonly taskPrompt: string;
  readonly mode: AutomationMode;
  readonly projectId: string;
  readonly executionProfileId: string | undefined;
  readonly authorityProfileId: string | undefined;
  readonly model: { readonly providerInstanceId: string; readonly modelId: string } | undefined;
  readonly trigger: RoutineScheduleFormState;
  readonly missedRunPolicy: AutomationMissedRunPolicy;
  readonly targetPolicy: AutomationThreadTargetPolicy;
  readonly targetThreadId: string;
  readonly freshSessionEachRun: boolean;
  readonly runLevel: AutomationRunLevelChoice | undefined;
  readonly quietWhenNothingToDo: boolean;
  readonly mergesItsPullRequests: boolean;
  /** Never carried over: every save is confirmed again. */
  readonly runConfirmed: boolean;
}

/** The next whole hour, so a new schedule opens on a time still to come. */
function nextHour(now: Date): string {
  const next = new Date(now.getTime());
  next.setHours(next.getHours() + 1, 0, 0, 0);
  return localInputFromUtcInstant(next.toISOString());
}

function scheduleDefaults(now: Date, timeZone: string): Partial<RoutineScheduleFormState> {
  return { onceLocal: nextHour(now), anchorLocal: nextHour(now), timeZone };
}

export function newAutomationEditorState(input: {
  readonly now: Date;
  readonly timeZone: string;
}): AutomationEditorState {
  return {
    displayName: "",
    taskPrompt: "",
    mode: THREAD_ROUTE.folder,
    projectId: "",
    executionProfileId: undefined,
    authorityProfileId: undefined,
    model: undefined,
    trigger: initialRoutineScheduleState(undefined, scheduleDefaults(input.now, input.timeZone)),
    missedRunPolicy: "skip",
    targetPolicy: "new-thread",
    targetThreadId: "",
    freshSessionEachRun: false,
    runLevel: undefined,
    quietWhenNothingToDo: false,
    mergesItsPullRequests: false,
    runConfirmed: false,
  };
}

function originThread(definition: AutomationThreadDefinition): string {
  return definition.targetPolicy === "same-thread" && definition.originThreadId !== undefined
    ? String(definition.originThreadId)
    : "";
}

export function automationEditorStateOf(
  definition: AutomationThreadDefinition,
  input: { readonly now: Date; readonly timeZone: string },
): AutomationEditorState {
  return {
    displayName: definition.displayName,
    taskPrompt: definition.taskPrompt,
    mode: definition.mode,
    projectId: String(definition.projectId),
    executionProfileId: String(definition.executionProfile.profileId),
    authorityProfileId: String(definition.authorityProfile.profileId),
    model: {
      providerInstanceId: String(definition.executionProfile.providerInstanceId),
      modelId: String(definition.executionProfile.modelId),
    },
    trigger: initialRoutineScheduleState(
      definition.trigger,
      scheduleDefaults(input.now, input.timeZone),
    ),
    missedRunPolicy: definition.missedRunPolicy,
    targetPolicy: definition.targetPolicy,
    targetThreadId: originThread(definition),
    freshSessionEachRun: definition.sessionPolicy === "fresh-each-run",
    runLevel: automationStoredRunLevel(definition),
    quietWhenNothingToDo: definition.quietWhenNothingToDo === true,
    mergesItsPullRequests: definition.agentMerge === "allowed",
    runConfirmed: false,
  };
}

/** A mode has its own Projects, profiles, models and threads, so none of the last one's stay. */
export function withAutomationMode(
  state: AutomationEditorState,
  mode: AutomationMode,
  initial: AutomationThreadDefinition | undefined,
): AutomationEditorState {
  if (mode === state.mode) return state;
  const watches =
    state.trigger.kind === "file-arrival" || state.trigger.kind === "integration-event";
  return {
    ...state,
    mode,
    projectId: "",
    executionProfileId: undefined,
    authorityProfileId: undefined,
    model: undefined,
    targetThreadId: "",
    ...(mode === THREAD_ROUTE.text
      ? { targetPolicy: initial?.mode === THREAD_ROUTE.text ? initial.targetPolicy : "new-thread" }
      : {}),
    ...(mode === THREAD_ROUTE.text && watches
      ? { trigger: { ...state.trigger, kind: "once" } }
      : {}),
  };
}

export function withAutomationProject(
  state: AutomationEditorState,
  project: AutomationProjectOption,
): AutomationEditorState {
  return {
    ...state,
    projectId: String(project.projectId),
    executionProfileId: undefined,
    model: undefined,
    targetThreadId: "",
    ...(project.serverLocation !== undefined && state.trigger.kind === "file-arrival"
      ? { trigger: { ...state.trigger, kind: "once" } }
      : {}),
  };
}

/** The same automation on another computer: its words and schedule stay, what that computer offered goes. */
export function withAutomationComputer(state: AutomationEditorState): AutomationEditorState {
  return {
    ...state,
    projectId: "",
    executionProfileId: undefined,
    authorityProfileId: undefined,
    model: undefined,
    targetThreadId: "",
    runConfirmed: false,
    ...(state.trigger.kind === "integration-event"
      ? { trigger: { ...state.trigger, kind: "once" } }
      : {}),
  };
}

/** A sentence read into the form: its name, task and schedule; everything else stays as it was. */
export function withDescribedAutomation(
  state: AutomationEditorState,
  draft: RoutineRequestDraft,
  input: { readonly now: Date; readonly timeZone: string },
): AutomationEditorState {
  return {
    ...state,
    displayName: draft.name,
    taskPrompt: draft.prompt,
    ...(draft.trigger === undefined
      ? {}
      : {
          trigger: initialRoutineScheduleState(
            draft.trigger,
            scheduleDefaults(input.now, input.timeZone),
          ),
        }),
  };
}

export interface AutomationEditorOffer {
  readonly projects: ReadonlyArray<AutomationProjectOption>;
  readonly project: AutomationProjectOption | undefined;
  /** The Project lives on one of the person's servers. */
  readonly onServer: boolean;
  readonly profiles: ReadonlyArray<AutomationExecutionProfileOption>;
  readonly profile: AutomationExecutionProfileOption | undefined;
  readonly authorities: ReadonlyArray<AutomationAuthorityProfileOption>;
  readonly authority: AutomationAuthorityProfileOption | undefined;
  readonly models: ReadonlyArray<MobileAutomationModel>;
  readonly model: { readonly providerInstanceId: string; readonly modelId: string } | undefined;
  readonly threads: ReadonlyArray<AutomationThreadOption>;
  /** The automation's own thread, while its mode and Project are still the ones it had. */
  readonly currentThreadId: string;
  readonly runLevels: ReturnType<typeof automationRunLevelChoices>;
}

/** What the computer offers for the choices made so far, and what stands for those not made. */
export function automationEditorOffer(
  state: AutomationEditorState,
  catalog: MobileAutomationCatalog,
  threads: ReadonlyArray<AutomationThreadOption>,
  initial: AutomationThreadDefinition | undefined,
): AutomationEditorOffer {
  const { editor } = catalog;
  const hostId = String(editor.hosts[0]?.hostId ?? "");
  const { mode, projectId } = state;
  const projects = automationProjectChoices(editor, initial, mode);
  const project = projects.find((option) => String(option.projectId) === projectId);
  const onServer = project?.serverLocation !== undefined;
  const profiles =
    project === undefined
      ? []
      : automationExecutionProfileChoices(editor, initial, { hostId, mode, projectId });
  const profile =
    state.executionProfileId === undefined
      ? profiles[0]
      : profiles.find((option) => String(option.receipt.profileId) === state.executionProfileId);
  const authorities = automationAuthorityProfileChoices(editor, initial, mode);
  const authority =
    state.authorityProfileId === undefined
      ? // The execution profile's own access first, so what stands is one agent's setup.
        (authorities.find(
          (option) => String(option.receipt.profileId) === String(profile?.receipt.profileId),
        ) ?? authorities[0])
      : authorities.find((option) => String(option.receipt.profileId) === state.authorityProfileId);
  const held =
    profile === undefined
      ? undefined
      : catalog.modelsByProfile.get(String(profile.receipt.profileId));
  const models = catalog.models.filter(
    (model) =>
      model.mode === mode &&
      (!onServer || model.onHarness) &&
      (held === undefined || held.includes(model.modelId)),
  );
  return {
    projects,
    project,
    onServer,
    profiles,
    profile,
    authorities,
    authority,
    models,
    model:
      state.model ??
      (profile === undefined
        ? undefined
        : {
            providerInstanceId: String(profile.receipt.providerInstanceId),
            modelId: String(profile.receipt.modelId),
          }),
    threads: threads.filter((thread) => thread.mode === mode && thread.projectId === projectId),
    currentThreadId:
      initial !== undefined && mode === initial.mode && projectId === String(initial.projectId)
        ? originThread(initial)
        : "",
    runLevels: automationRunLevelChoices(state.targetPolicy, state.runLevel),
  };
}

export type AutomationEditorResult =
  | { readonly kind: "invalid"; readonly issues: ReadonlyArray<string> }
  | {
      readonly kind: "valid";
      readonly draft: AutomationThreadDefinitionDraft;
      /** Set only when the automation is moved into a thread, which the computer then checks. */
      readonly targetThreadId: string | undefined;
    };

/** The definition the form stands for, built and checked as the computer's own editor does. */
export function automationEditorResult(
  state: AutomationEditorState,
  offer: AutomationEditorOffer,
  catalog: MobileAutomationCatalog,
  initial: AutomationThreadDefinition | undefined,
  person: { readonly now: string; readonly generateId: () => string },
): AutomationEditorResult {
  const inThread = state.targetPolicy === "same-thread";
  if (inThread && state.targetThreadId === "") {
    return { kind: "invalid", issues: [AUTOMATIONS_COPY.pickThread] };
  }
  const execution =
    offer.profile === undefined || offer.model === undefined
      ? offer.profile?.receipt
      : ({ ...offer.profile.receipt, ...offer.model } as typeof offer.profile.receipt);
  const built = buildAutomationDraft({
    displayName: state.displayName,
    taskPrompt: state.taskPrompt,
    hostId: String(catalog.editor.hosts[0]?.hostId ?? ""),
    mode: state.mode,
    project: offer.project,
    executionProfile: execution,
    authorityProfile: offer.authority?.receipt,
    trigger: routineTriggerToSave(
      initial?.trigger,
      withoutUnfinishedWebhookConditions(state.trigger),
    ),
    missedRunPolicy: state.missedRunPolicy,
    runConfirmed: state.runConfirmed,
    runLevel: offer.runLevels.shown,
    targetPolicy: state.targetPolicy,
    freshSessionEachRun: state.freshSessionEachRun,
    quietWhenNothingToDo: state.quietWhenNothingToDo,
    mergesItsPullRequests: state.mergesItsPullRequests,
    ...(initial?.playbookName === undefined ? {} : { playbookName: initial.playbookName }),
    ...(initial === undefined
      ? {}
      : { previousConfirmationRevision: initial.deliveryTarget.revision }),
    actorId: catalog.editor.actorId,
    now: person.now,
    generateId: person.generateId,
  });
  // The conditions it stopped at stand with the rest, each named by its place in the list.
  const unfinished = webhookConditionIssues(state.trigger, spokenLabels().say);
  if (built.kind === "invalid" || unfinished.length > 0) {
    return {
      kind: "invalid",
      issues: [...(built.kind === "invalid" ? built.issues : []), ...unfinished],
    };
  }
  const moved =
    inThread &&
    (initial?.targetPolicy !== "same-thread" || state.targetThreadId !== offer.currentThreadId);
  return {
    kind: "valid",
    draft: built.draft,
    targetThreadId: moved ? state.targetThreadId : undefined,
  };
}

/** A time of day as "09:00", as the date a time picker shows. */
export function dateOfLocalTime(localTime: string): Date {
  const [hours = "9", minutes = "0"] = localTime.split(":");
  return new Date(2000, 0, 1, Number(hours) || 0, Number(minutes) || 0);
}

export function localTimeOfDate(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** The zones that contain what was typed, then the typed one itself when the runtime can use it. */
export function matchingTimeZones(
  query: string,
  zones: ReadonlyArray<string>,
  isValid: (zone: string) => boolean,
): ReadonlyArray<string> {
  const text = query.trim();
  if (text === "") return zones;
  const needle = text.toLowerCase().replaceAll(" ", "_");
  const found = zones.filter((zone) => zone.toLowerCase().includes(needle));
  return found.length === 0 && text.includes("/") && isValid(text) ? [text] : found;
}

/** Where the phone's runtime cannot list its zones, enough of them to start from. */
export const COMMON_TIME_ZONES: ReadonlyArray<string> = [
  "UTC",
  "Africa/Cairo",
  "Africa/Johannesburg",
  "Africa/Lagos",
  "Africa/Nairobi",
  "America/Anchorage",
  "America/Argentina/Buenos_Aires",
  "America/Bogota",
  "America/Chicago",
  "America/Denver",
  "America/Halifax",
  "America/Los_Angeles",
  "America/Mexico_City",
  "America/New_York",
  "America/Phoenix",
  "America/Santiago",
  "America/Sao_Paulo",
  "America/Toronto",
  "America/Vancouver",
  "Asia/Bangkok",
  "Asia/Dhaka",
  "Asia/Dubai",
  "Asia/Hong_Kong",
  "Asia/Jakarta",
  "Asia/Jerusalem",
  "Asia/Karachi",
  "Asia/Kolkata",
  "Asia/Manila",
  "Asia/Riyadh",
  "Asia/Seoul",
  "Asia/Shanghai",
  "Asia/Singapore",
  "Asia/Taipei",
  "Asia/Tokyo",
  "Atlantic/Reykjavik",
  "Australia/Adelaide",
  "Australia/Brisbane",
  "Australia/Perth",
  "Australia/Sydney",
  "Europe/Amsterdam",
  "Europe/Athens",
  "Europe/Berlin",
  "Europe/Brussels",
  "Europe/Copenhagen",
  "Europe/Dublin",
  "Europe/Helsinki",
  "Europe/Istanbul",
  "Europe/Kyiv",
  "Europe/Lisbon",
  "Europe/London",
  "Europe/Madrid",
  "Europe/Oslo",
  "Europe/Paris",
  "Europe/Prague",
  "Europe/Rome",
  "Europe/Stockholm",
  "Europe/Vienna",
  "Europe/Warsaw",
  "Europe/Zurich",
  "Pacific/Auckland",
  "Pacific/Honolulu",
];
