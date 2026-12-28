import { THREAD_PROTOCOL } from "@octant/contracts/thread-protocol";
import type { NativeHarnessSlotId } from "@octant/contracts";
import {
  DEFAULT_REVIEW_FLOWS_BOUNDS,
  DEFAULT_REVIEW_FLOWS_USE_IN,
  MAX_REVIEW_FLOW_NAME_LENGTH,
  MAX_REVIEW_FLOW_NOTE_LENGTH,
  MAX_REVIEW_FLOW_WHEN_LENGTH,
  REVIEW_FLOW_BUILD_MODEL_ROLES,
  type ReviewFlow,
  type ReviewFlowStage,
  type ReviewFlowsBoundName,
  type ReviewFlowsDocument,
  type ReviewFlowsPlace,
  type ReviewFlowsRefusalReason,
  type ReviewFlowsUseIn,
} from "@octant/contracts/review-flows";
import {
  BUILT_IN_MODEL_ROLE_NAMES,
  MODEL_ROLES_NOT_FOR_HELPERS,
  builtInModelRoleName,
  type ModelRoleNames,
} from "./modelRoleNames";
import { unnamedHelperModel, type HelperModelFacts } from "./threadHelperModelPolicy";

/**
 * Review flows as pure rules: what a document reads as, what a save must
 * satisfy, and the text a thread is told. The server checks who may save and
 * journals the result; nothing here grants or blocks anything.
 */

/** The six bounds as they apply: an absent one reads as its default. */
export function reviewFlowsBounds(
  document: ReviewFlowsDocument,
): Readonly<Record<ReviewFlowsBoundName, number>> {
  const set = document.bounds;
  return {
    flows: set?.flows ?? DEFAULT_REVIEW_FLOWS_BOUNDS.flows,
    stepsPerFlow: set?.stepsPerFlow ?? DEFAULT_REVIEW_FLOWS_BOUNDS.stepsPerFlow,
    stagesPerStep: set?.stagesPerStep ?? DEFAULT_REVIEW_FLOWS_BOUNDS.stagesPerStep,
    otherChecks: set?.otherChecks ?? DEFAULT_REVIEW_FLOWS_BOUNDS.otherChecks,
    blockCharacters: set?.blockCharacters ?? DEFAULT_REVIEW_FLOWS_BOUNDS.blockCharacters,
    fixesAfterFailedCheck:
      set?.fixesAfterFailedCheck ?? DEFAULT_REVIEW_FLOWS_BOUNDS.fixesAfterFailedCheck,
  };
}

/** Which threads read flows: coordinator threads until the person chooses every checkout thread. */
export function reviewFlowsUseIn(document: ReviewFlowsDocument): ReviewFlowsUseIn {
  return document.useFlowsIn ?? DEFAULT_REVIEW_FLOWS_USE_IN;
}

/** Names are compared without regard to case: a person and an agent both name a flow in words. */
function nameKey(name: string): string {
  return name.trim().toLowerCase();
}

/** The flow of that name, as a `start` or a worker's record names it. */
export function findReviewFlow(
  document: ReviewFlowsDocument,
  name: string,
): ReviewFlow | undefined {
  const key = nameKey(name);
  return document.flows.find((flow) => nameKey(flow.name) === key);
}

/**
 * A flow's Build role as a worker role: the role its Build stage names. A
 * stored flow has exactly one Build stage, on Quick edit, Builder or Hard
 * problems.
 */
export function reviewFlowBuildRole(flow: ReviewFlow): "quick" | "default" | "deep" | undefined {
  for (const step of flow.steps) {
    for (const stage of step) {
      if (stage.kind !== "build") continue;
      const role = String(stage.modelRole);
      return role === "quick" || role === "default" || role === "deep" ? role : undefined;
    }
  }
  return undefined;
}

/** Whether a checkout Project's own Review flows choice is Off. A Project not listed uses Settings. */
export function reviewFlowsOffForProject(
  byProject: Readonly<Record<string, "off">> | undefined,
  projectId: string,
): boolean {
  return byProject !== undefined && Object.hasOwn(byProject, projectId);
}

/**
 * The default flow: the one marked, or the first where none is. A document
 * therefore never names a default that is missing. The first flow made is the
 * default, and deleting the default hands it to the first that remains.
 */
export function defaultReviewFlow(document: ReviewFlowsDocument): ReviewFlow | undefined {
  return document.flows.find((flow) => flow.default === true) ?? document.flows[0];
}

/**
 * The default flow for a coordinator that keeps its own, by name: the flow of
 * that name, and Settings' default where the coordinator keeps none or no flow
 * has that name any more. A coordinator's choice therefore never leaves it
 * without a default while a flow exists.
 */
export function coordinatorDefaultReviewFlow(
  document: ReviewFlowsDocument,
  name: string | undefined,
): ReviewFlow | undefined {
  return (
    (name === undefined ? undefined : findReviewFlow(document, name)) ?? defaultReviewFlow(document)
  );
}

/**
 * Roles a check is never offered. A check by a role is a helper started on
 * that role, so these are the roles no helper may name.
 */
export const REVIEW_FLOW_CHECK_MODEL_ROLES_NEVER_OFFERED: ReadonlyArray<NativeHarnessSlotId> =
  MODEL_ROLES_NOT_FOR_HELPERS;

/** Why a save is refused, and where, so Settings can say it under that field. */
export interface ReviewFlowsSaveRefusal {
  readonly reason: Exclude<ReviewFlowsRefusalReason, "stale-version" | "not-the-person">;
  readonly message: string;
  readonly at?: ReviewFlowsPlace;
  /** The bound a save grew past. */
  readonly bound?: ReviewFlowsBoundName;
}

export type ReviewFlowsSaveVerdict =
  /** The document to store: what was sent, with its default flow marked. */
  | { readonly kind: "accepted"; readonly document: ReviewFlowsDocument }
  | ({ readonly kind: "refused" } & ReviewFlowsSaveRefusal);

type TextField = "name" | "when" | "note";

const TEXT_LIMITS: Readonly<Record<TextField, number>> = {
  name: MAX_REVIEW_FLOW_NAME_LENGTH,
  when: MAX_REVIEW_FLOW_WHEN_LENGTH,
  note: MAX_REVIEW_FLOW_NOTE_LENGTH,
};

const TEXT_TOO_LONG: Readonly<Record<TextField, string>> = {
  name: `A name is at most ${MAX_REVIEW_FLOW_NAME_LENGTH} characters.`,
  when: `A "when" line is at most ${MAX_REVIEW_FLOW_WHEN_LENGTH} characters.`,
  note: `A note is at most ${MAX_REVIEW_FLOW_NOTE_LENGTH} characters.`,
};

function textProblem(
  field: TextField,
  text: string,
  at: ReviewFlowsPlace,
): ReviewFlowsSaveRefusal | undefined {
  if (field === "name" && text.trim().length === 0) {
    return { reason: "name-empty", message: "Give it a name.", at };
  }
  if (text.length > TEXT_LIMITS[field]) {
    return { reason: "text-too-long", message: TEXT_TOO_LONG[field], at };
  }
  // Each of these is one line in the block, and a name is stored as it is
  // shown. A window's fields cannot send either, so there is no wording for it.
  if (/[\n\r]/.test(text) || (field === "name" && text !== text.trim())) {
    return { reason: "malformed", message: "That change is not valid.", at };
  }
  return undefined;
}

function checkRoleProblem(
  modelRole: NativeHarnessSlotId,
  at: ReviewFlowsPlace,
): ReviewFlowsSaveRefusal | undefined {
  // The role need not exist: model roles are another record, and a role can
  // be removed while a stage names it.
  return REVIEW_FLOW_CHECK_MODEL_ROLES_NEVER_OFFERED.includes(modelRole)
    ? { reason: "role-not-offered", message: "That role does another job. Choose another.", at }
    : undefined;
}

function stageProblem(
  stage: ReviewFlowStage,
  place: (field: "name" | "note" | "modelRole") => ReviewFlowsPlace,
): ReviewFlowsSaveRefusal | undefined {
  if (stage.kind === "build") {
    return REVIEW_FLOW_BUILD_MODEL_ROLES.includes(stage.modelRole)
      ? undefined
      : {
          reason: "build-role-not-allowed",
          message: `Build names ${BUILT_IN_MODEL_ROLE_NAMES.quick}, ${BUILT_IN_MODEL_ROLE_NAMES.default} or ${BUILT_IN_MODEL_ROLE_NAMES.deep}.`,
          at: place("modelRole"),
        };
  }
  return (
    textProblem("name", stage.name, place("name")) ??
    (stage.note === undefined ? undefined : textProblem("note", stage.note, place("note"))) ??
    (stage.kind === "role-check"
      ? checkRoleProblem(stage.modelRole, place("modelRole"))
      : undefined)
  );
}

function flowProblem(flow: ReviewFlow, at: number): ReviewFlowsSaveRefusal | undefined {
  const text =
    textProblem("name", flow.name, { kind: "flow", flow: at, field: "name" }) ??
    textProblem("when", flow.when, { kind: "flow", flow: at, field: "when" });
  if (text !== undefined) return text;
  const builds: Array<{ readonly step: number; readonly stage: number }> = [];
  for (const [stepAt, step] of flow.steps.entries()) {
    if (step.length === 0) {
      return {
        reason: "step-empty",
        message: "A step needs a stage.",
        at: { kind: "step", flow: at, step: stepAt },
      };
    }
    for (const [stageAt, stage] of step.entries()) {
      const problem = stageProblem(stage, (field) => ({
        kind: "stage",
        flow: at,
        step: stepAt,
        stage: stageAt,
        field,
      }));
      if (problem !== undefined) return problem;
      if (stage.kind === "build") builds.push({ step: stepAt, stage: stageAt });
    }
  }
  const [build, second] = builds;
  if (build === undefined) {
    return {
      reason: "build-missing",
      message: "A flow needs a Build stage.",
      at: { kind: "flow", flow: at },
    };
  }
  if (second !== undefined) {
    return {
      reason: "build-repeated",
      message: "A flow has one Build stage.",
      at: { kind: "stage", flow: at, step: second.step, stage: second.stage },
    };
  }
  if ((flow.steps[build.step]?.length ?? 0) > 1) {
    return {
      reason: "build-shares-step",
      message: "Build is alone in its step.",
      at: { kind: "step", flow: at, step: build.step },
    };
  }
  return undefined;
}

/** The position of the first item whose name an earlier one already has. */
function takenNameAt(items: ReadonlyArray<{ readonly name: string }>): number | undefined {
  const seen = new Set<string>();
  for (const [at, item] of items.entries()) {
    const key = nameKey(item.name);
    if (seen.has(key)) return at;
    seen.add(key);
  }
  return undefined;
}

function fieldProblem(document: ReviewFlowsDocument): ReviewFlowsSaveRefusal | undefined {
  for (const [at, flow] of document.flows.entries()) {
    const problem = flowProblem(flow, at);
    if (problem !== undefined) return problem;
  }
  const takenFlow = takenNameAt(document.flows);
  if (takenFlow !== undefined) {
    return {
      reason: "name-taken",
      message: `Another flow is named "${document.flows[takenFlow]?.name ?? ""}".`,
      at: { kind: "flow", flow: takenFlow, field: "name" },
    };
  }
  for (const [at, check] of document.otherChecks.entries()) {
    const problem =
      textProblem("name", check.name, { kind: "other-check", otherCheck: at, field: "name" }) ??
      textProblem("when", check.when, { kind: "other-check", otherCheck: at, field: "when" }) ??
      checkRoleProblem(check.modelRole, {
        kind: "other-check",
        otherCheck: at,
        field: "modelRole",
      });
    if (problem !== undefined) return problem;
  }
  const takenCheck = takenNameAt(document.otherChecks);
  if (takenCheck !== undefined) {
    return {
      reason: "name-taken",
      message: `Another check is named "${document.otherChecks[takenCheck]?.name ?? ""}".`,
      at: { kind: "other-check", otherCheck: takenCheck, field: "name" },
    };
  }
  return undefined;
}

/**
 * The first of `next` that is over the limit with nothing stored at least as
 * large to account for it. Sizes are matched largest first, never by name or
 * position, so renaming or moving what was already over a lowered bound is
 * not growth, and a second thing growing to that size is.
 */
function firstGrownPast<Item extends { readonly size: number }>(
  limit: number,
  next: ReadonlyArray<Item>,
  storedSizes: ReadonlyArray<number>,
): Item | undefined {
  const over = next.filter((item) => item.size > limit).toSorted((a, b) => b.size - a.size);
  const stored = storedSizes.toSorted((a, b) => b - a);
  return over.find((item, rank) => item.size > (stored[rank] ?? 0));
}

function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function stepSizes(document: ReviewFlowsDocument) {
  return document.flows.flatMap((flow, flowAt) =>
    flow.steps.map((step, stepAt) => ({ size: step.length, flow: flowAt, step: stepAt })),
  );
}

/**
 * A save is checked against the bounds in the document being saved. One that
 * grows a count or the block past its bound is refused. One that only lowers a
 * bound below what is stored is accepted and removes nothing: what is over the
 * bound may stay or shrink, and cannot grow.
 */
function boundProblem(
  stored: ReviewFlowsDocument,
  next: ReviewFlowsDocument,
  roleNames: ModelRoleNames,
): ReviewFlowsSaveRefusal | undefined {
  const bounds = reviewFlowsBounds(next);
  const exceeded = (
    bound: ReviewFlowsBoundName,
    message: string,
    at?: ReviewFlowsPlace,
  ): ReviewFlowsSaveRefusal => ({
    reason: "bound-exceeded",
    message,
    bound,
    ...(at === undefined ? {} : { at }),
  });
  if (next.flows.length > bounds.flows && next.flows.length > stored.flows.length) {
    return exceeded("flows", `The limit is ${counted(bounds.flows, "flow", "flows")}.`);
  }
  const longFlow = firstGrownPast(
    bounds.stepsPerFlow,
    next.flows.map((flow, flowAt) => ({ size: flow.steps.length, flow: flowAt })),
    stored.flows.map((flow) => flow.steps.length),
  );
  if (longFlow !== undefined) {
    return exceeded(
      "stepsPerFlow",
      `The limit is ${counted(bounds.stepsPerFlow, "step", "steps")} in a flow.`,
      { kind: "flow", flow: longFlow.flow },
    );
  }
  const wideStep = firstGrownPast(
    bounds.stagesPerStep,
    stepSizes(next),
    stepSizes(stored).map((step) => step.size),
  );
  if (wideStep !== undefined) {
    return exceeded(
      "stagesPerStep",
      `The limit is ${counted(bounds.stagesPerStep, "stage", "stages")} in a step.`,
      { kind: "step", flow: wideStep.flow, step: wideStep.step },
    );
  }
  if (
    next.otherChecks.length > bounds.otherChecks &&
    next.otherChecks.length > stored.otherChecks.length
  ) {
    return exceeded(
      "otherChecks",
      `The limit is ${counted(bounds.otherChecks, "other check", "other checks")}.`,
    );
  }
  const length = reviewFlowsBlockLength(next, roleNames);
  if (length > bounds.blockCharacters && length > reviewFlowsBlockLength(stored, roleNames)) {
    return exceeded(
      "blockCharacters",
      `The flows are ${length} characters as a thread receives them. The limit is ${bounds.blockCharacters}.`,
    );
  }
  return undefined;
}

/** Marks the default flow and no other, so it stays the default when flows are renamed or moved. */
function withDefaultMarked(document: ReviewFlowsDocument): ReviewFlowsDocument {
  const chosen = defaultReviewFlow(document);
  return {
    ...document,
    flows: document.flows.map((flow): ReviewFlow => {
      const { default: _marked, ...rest } = flow;
      return flow === chosen ? { ...rest, default: true } : rest;
    }),
  };
}

/**
 * Whether a save may replace the stored document. `next` is the document as
 * sent: its text and its Build roles are checked here, not by its decoder, so
 * a refusal can name the field. The role names are those in force now, since
 * the block is measured with them.
 */
export function checkReviewFlowsSave(input: {
  readonly stored: ReviewFlowsDocument;
  readonly next: ReviewFlowsDocument;
  readonly roleNames: ModelRoleNames;
}): ReviewFlowsSaveVerdict {
  const problem =
    fieldProblem(input.next) ?? boundProblem(input.stored, input.next, input.roleNames);
  return problem === undefined
    ? { kind: "accepted", document: withDefaultMarked(input.next) }
    : { kind: "refused", ...problem };
}

/** Which thread the block is written for. */
export type ReviewFlowsFraming =
  /** A coordinator: it chooses a flow for each task and its worker runs it. */
  | { readonly kind: "coordinator" }
  /** A worker, by the name of the flow recorded on it at its start. */
  | { readonly kind: "worker"; readonly flow: string }
  /** A thread a person starts: it chooses the flow and runs it itself. */
  | { readonly kind: "ordinary-thread" };

/** The facts that decide whether a thread reads flows, and as what. */
export interface ReviewFlowsReader {
  /** The thread's Project has Review flows set to Off. */
  readonly projectOff: boolean;
  /**
   * The thread reads as a coordinator now: its own role, or its Project's
   * designated planner. Decided again on every turn.
   */
  readonly coordinates: boolean;
  /** The flow recorded on a worker at its start, by name. */
  readonly workerFlow: string | undefined;
  /**
   * A coordinator started this thread, with a flow or with none. A worker
   * reads the flow it was started with or nothing, never an ordinary
   * thread's block.
   */
  readonly worker?: boolean | undefined;
  /** **Use flows in**, as Settings has it. Absent reads as coordinators only. */
  readonly useFlowsIn?: ReviewFlowsUseIn | undefined;
  /**
   * What decides the model of the agents of a thread a person started: the
   * person's two choices in Settings and the thread's own. Absent, the thread
   * is not known to use model roles for them, so it reads no flows.
   */
  readonly helperModels?:
    | Pick<HelperModelFacts, "helpersOfStartedThreads" | "helperModelsPerThread" | "threadChoice">
    | undefined;
  /**
   * The coordinator this thread is, or the coordinator that started it, keeps
   * its own Review flows choice of Off.
   */
  readonly coordinatorOff?: boolean | undefined;
}

/**
 * Who reads flows, and as what. This is the one place that decides it: the
 * Project's Off takes the block from every thread of the Project, a
 * coordinator reads every flow, and a worker reads the one it was started
 * with. A checkout thread a person started reads them as an ordinary thread only
 * where **Use flows in** is Every checkout thread and its agents use model roles,
 * by its own choice or by Settings, since flows are part of the same logic.
 * Every other thread reads none: a worker started without a flow, a helper, a
 * provider's own subagent and a text or folder thread, none of which reaches
 * this with those facts.
 */
export function reviewFlowsFramingFor(reader: ReviewFlowsReader): ReviewFlowsFraming | undefined {
  if (reader.projectOff) return undefined;
  // A coordinator's own Off takes the block from it and from the workers it started.
  if (reader.coordinatorOff === true) return undefined;
  if (reader.coordinates) return { kind: "coordinator" };
  if (reader.workerFlow !== undefined) return { kind: "worker", flow: reader.workerFlow };
  if (reader.worker === true) return undefined;
  if (
    reader.useFlowsIn !== THREAD_PROTOCOL.everyCheckoutThread ||
    reader.helperModels === undefined
  )
    return undefined;
  const agents = unnamedHelperModel({ ...reader.helperModels, coordinatorSide: false });
  return agents.kind === "model-roles" ? { kind: "ordinary-thread" } : undefined;
}

/** Why a `start` that names a flow cannot take one. */
export type ReviewFlowStartUnavailable =
  | "project-off"
  | "coordinator-off"
  | "review"
  | "linked-worker";

/** What the `flow-unavailable` answer says, by case. */
export const REVIEW_FLOW_START_UNAVAILABLE_MESSAGES: Readonly<
  Record<ReviewFlowStartUnavailable, string>
> = {
  "project-off": "Review flows are off for this Project. Start the worker without flow.",
  "coordinator-off": "Review flows are off for this coordinator. Start the worker without flow.",
  review:
    "A review is itself a check and builds nothing, so it takes no flow. Start it without flow.",
  "linked-worker":
    "A worker on a linked computer takes no flow, because flows are kept on this host. Start it without flow.",
};

/**
 * Whether a `start` that names a flow may take one, checked before the name
 * is looked up. This is the one place that decides it.
 */
export function reviewFlowStartUnavailable(input: {
  readonly projectOff: boolean;
  /** The coordinator that calls `start` keeps its own Review flows choice of Off. */
  readonly coordinatorOff?: boolean | undefined;
  /** The start's `task`. A review is itself a check. */
  readonly task: string | undefined;
  /** The start names a linked computer. */
  readonly linked: boolean;
}): ReviewFlowStartUnavailable | undefined {
  if (input.linked) return "linked-worker";
  if (input.task === "review") return "review";
  if (input.projectOff) return "project-off";
  if (input.coordinatorOff === true) return "coordinator-off";
  return undefined;
}

export interface ReviewFlowsBlockInput {
  readonly document: ReviewFlowsDocument;
  readonly framing: ReviewFlowsFraming;
  readonly roleNames: ModelRoleNames;
  /** Whether helper agents are on for this host. Off, a check by a role cannot run. */
  readonly helperAgents: boolean;
  /**
   * The flow a coordinator keeps as its own default, by name. Read only in a
   * coordinator's framing; absent, or naming a flow that is gone, Settings'
   * default is marked.
   */
  readonly coordinatorDefaultFlow?: string | undefined;
}

const OPENING =
  "Review flows, written by Octant from the person's settings. They are guidance and grant nothing.";
const IN_ORDER = "Do its steps in order; stages on one line run side by side.";
const CHOOSING =
  "A flow is for work that changes files. A question or a conversation is answered without one. For a task that changes files, choose the flow that fits, or the one the person names, or the default. In Plan, name the flow in your plan.";
const STARTING =
  "Pass the flow's name to octant_threads start as flow, and say which flow you chose, since a proposal's card does not show it. The worker starts on the role shown after Build and runs the flow's stages.";
const INSTRUCTION_FILES =
  "Where the Project's or the person's instruction files say how to review, or which subagents or models to use, follow them. A stage such a check already covers counts as run: do it once, their way, and say so.";
const REPORT =
  "When you finish, say which stages ran and name any you skipped or could not run, with the reason.";
const BUILD_IS_YOURS = "Build is your own work in this thread.";
const OWN_CHANGE = `A change you make yourself takes its flow as a worker would. ${IN_ORDER} Build is then your own work in this thread.`;
const HELPER_STAGE =
  "A stage with a role is a helper: delegate it through octant_agents with role review and modelRole set to the id shown, and give it the stage's name and note as its task. A helper starts from committed work, so commit first.";
const NO_ROLE =
  'A stage marked "no role" names a role that is gone. It is still a helper: delegate it the same way without modelRole.';
const HELPERS_OFF =
  "Helper agents are off on this host, so no helper can run. Report each stage that is a helper as not run.";
const COORDINATOR_STAGE =
  'A stage marked "coordinator" is your coordinator\'s. Carry on with the later stages and name it in your report as waiting for your coordinator.';
const YOURS_AFTER_WORKER = 'A stage marked "you" is yours. Do it when the worker reports.';
const YOURS_IN_THREAD = 'A stage marked "you" is your own check. Do it yourself in this thread.';
const OTHER_CHECKS = "Other checks, to use when one applies:";

/** How many times a failed check returns to Build, as the block says it. */
function fixesSentence(fixes: number): string {
  if (fixes === 0) return "If a check finds a problem, report it without fixing it.";
  if (fixes === 1) {
    return "If a check finds a problem, fix it and run that check once more, then report what is still open.";
  }
  return `If a check finds a problem, fix it and run that check again, up to ${fixes} times, then report what is still open.`;
}

/**
 * The `review-flows` block's text, or undefined where the thread gets none: a
 * host with no flow, and a worker whose flow no longer exists under the name
 * it was started with. The text is the host's own sentences around the names,
 * lines and notes the person wrote. It names roles, never models, so a change
 * to a role's models changes nothing here.
 */
export function reviewFlowsBlockText(input: ReviewFlowsBlockInput): string | undefined {
  const { document, framing, roleNames } = input;
  if (document.flows.length === 0) return undefined;
  const chosen = framing.kind === "worker" ? findReviewFlow(document, framing.flow) : undefined;
  if (framing.kind === "worker" && chosen === undefined) return undefined;
  // A worker reads only the flow it was started with; the other two choose among all of them.
  const listed = chosen === undefined ? document.flows : [chosen];
  const defaultFlow =
    chosen !== undefined
      ? undefined
      : framing.kind === "coordinator"
        ? coordinatorDefaultReviewFlow(document, input.coordinatorDefaultFlow)
        : defaultReviewFlow(document);
  const lead = framing.kind === "worker" ? "coordinator" : "you";

  const byRole = (modelRole: NativeHarnessSlotId): string => {
    const name = roleNames(modelRole);
    return name === undefined ? "[no role]" : `[${name}, modelRole ${modelRole}]`;
  };
  // A "when" line or a note is kept as the person wrote it; the block leaves
  // out the space around it, so no line of the block ends in whitespace.
  const noted = (text: string | undefined): string => {
    const written = text?.trim() ?? "";
    return written.length === 0 ? "" : `: ${written}`;
  };
  const stageText = (stage: ReviewFlowStage): string => {
    if (stage.kind === "build") {
      // Only a coordinator starts a worker, so only it is shown the role the worker starts on.
      return framing.kind === "coordinator"
        ? `Build [${roleNames(stage.modelRole) ?? builtInModelRoleName(stage.modelRole) ?? stage.modelRole}]`
        : "Build";
    }
    const doneBy = stage.kind === "role-check" ? byRole(stage.modelRole) : `[${lead}]`;
    return `${stage.name} ${doneBy}${noted(stage.note)}`;
  };
  const flowText = (flow: ReviewFlow): string =>
    [
      `${flow.name}${flow === defaultFlow ? " (default)" : ""}${noted(flow.when)}`,
      ...flow.steps.map((step, at) => `${at + 1}. ${step.map(stageText).join(" | ")}`),
    ].join("\n");

  const namesGoneRole =
    listed.some((flow) =>
      flow.steps.some((step) =>
        step.some(
          (stage) => stage.kind === "role-check" && roleNames(stage.modelRole) === undefined,
        ),
      ),
    ) || document.otherChecks.some((check) => roleNames(check.modelRole) === undefined);
  const afterFailure = `${fixesSentence(reviewFlowsBounds(document).fixesAfterFailedCheck)} ${REPORT}`;
  const helpers = [
    HELPER_STAGE,
    ...(namesGoneRole ? [NO_ROLE] : []),
    ...(input.helperAgents ? [] : [HELPERS_OFF]),
  ];
  const sentences =
    framing.kind === "worker"
      ? [
          OPENING,
          `Your coordinator chose the flow "${chosen?.name ?? framing.flow}" for this task. ${IN_ORDER}`,
          INSTRUCTION_FILES,
          afterFailure,
          BUILD_IS_YOURS,
          ...helpers,
          COORDINATOR_STAGE,
        ]
      : framing.kind === "coordinator"
        ? [
            OPENING,
            CHOOSING,
            STARTING,
            YOURS_AFTER_WORKER,
            INSTRUCTION_FILES,
            OWN_CHANGE,
            afterFailure,
            ...helpers,
          ]
        : [
            OPENING,
            CHOOSING,
            `Say which flow you chose. ${IN_ORDER}`,
            INSTRUCTION_FILES,
            afterFailure,
            BUILD_IS_YOURS,
            ...helpers,
            YOURS_IN_THREAD,
          ];

  const otherChecks =
    document.otherChecks.length === 0
      ? []
      : [
          [
            OTHER_CHECKS,
            ...document.otherChecks.map(
              (check) => `${check.name} ${byRole(check.modelRole)}${noted(check.when)}`,
            ),
          ].join("\n"),
        ];
  return [sentences.join("\n"), ...listed.map(flowText), ...otherChecks].join("\n\n");
}

/**
 * The block's length in its longest framing: the most characters any thread
 * could be sent for this document, counted with the line a host with helper
 * agents off adds. The block bound and the size Settings shows both use it.
 */
export function reviewFlowsBlockLength(
  document: ReviewFlowsDocument,
  roleNames: ModelRoleNames,
): number {
  const framings: ReadonlyArray<ReviewFlowsFraming> = [
    { kind: "coordinator" },
    { kind: "ordinary-thread" },
    ...document.flows.map((flow): ReviewFlowsFraming => ({ kind: "worker", flow: flow.name })),
  ];
  return framings.reduce((longest, framing) => {
    const text = reviewFlowsBlockText({ document, framing, roleNames, helperAgents: false });
    return Math.max(longest, text?.length ?? 0);
  }, 0);
}
