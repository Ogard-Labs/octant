import {
  NATIVE_HARNESS_BUILT_IN_SLOTS,
  type NativeHarnessRoutingConfiguration,
  type NativeHarnessSlotId,
} from "@octant/contracts";
import {
  DEFAULT_REVIEW_FLOWS_BOUNDS,
  DEFAULT_REVIEW_FLOWS_USE_IN,
  REVIEW_FLOW_BUILD_MODEL_ROLES,
  type ReviewFlow,
  type ReviewFlowOtherCheck,
  type ReviewFlowStage,
  type ReviewFlowsBoundName,
  type ReviewFlowsDocument,
  type ReviewFlowsUseIn,
} from "@octant/contracts/review-flows";
import { builtInModelRoleName, modelRolesForHelpers } from "@octant/domain/model-role-names";
import { reviewFlowsBounds } from "@octant/domain/review-flows-policy";

/**
 * The edits Settings makes to the review flows, each a pure change to the
 * whole document: Settings saves the document it returns through the one
 * versioned command, and the host decides whether it may be stored.
 */

const { quick, default: builder, deep, slow: reviewer } = NATIVE_HARNESS_BUILT_IN_SLOTS;

/** Where a stage is: in a flow's step, or among the checks outside the flows. */
export type StagePlace =
  | { readonly kind: "stage"; readonly flow: number; readonly step: number; readonly stage: number }
  | { readonly kind: "other-check"; readonly otherCheck: number };

export function stagePlaceKey(place: StagePlace): string {
  return place.kind === "stage"
    ? `flow-${String(place.flow)}-${String(place.step)}-${String(place.stage)}`
    : `other-${String(place.otherCheck)}`;
}

export function sameStagePlace(a: StagePlace | undefined, b: StagePlace | undefined): boolean {
  return a !== undefined && b !== undefined && stagePlaceKey(a) === stagePlaceKey(b);
}

/**
 * The flows a new host can start from. They name built-in roles only, so they
 * mean the same on every host.
 */
export const EXAMPLE_REVIEW_FLOWS: ReadonlyArray<ReviewFlow> = [
  {
    name: "Trivial",
    when: "The builder checks its own change.",
    steps: [[{ kind: "build", modelRole: quick }]],
  },
  {
    name: "Normal",
    when: "Most changes.",
    default: true,
    steps: [
      [{ kind: "build", modelRole: builder }],
      [{ kind: "role-check", name: "Diff review", modelRole: reviewer }],
    ],
  },
  {
    name: "Security",
    when: "Rights, money or data.",
    steps: [
      [{ kind: "role-check", name: "Design review", modelRole: deep }],
      [{ kind: "build", modelRole: builder }],
      [
        { kind: "role-check", name: "Diff review", modelRole: reviewer },
        { kind: "role-check", name: "Second review", modelRole: deep },
      ],
      [{ kind: "lead-check", name: "Fact check" }],
    ],
  },
  {
    name: "UI",
    when: "Visible behavior, checked in a browser.",
    steps: [
      [{ kind: "build", modelRole: builder }],
      [{ kind: "role-check", name: "Diff review", modelRole: reviewer }],
      [{ kind: "role-check", name: "Live QA", modelRole: reviewer }],
    ],
  },
];

export function withExampleFlows(document: ReviewFlowsDocument): ReviewFlowsDocument {
  return { ...document, flows: EXAMPLE_REVIEW_FLOWS };
}

/** A role a stage may name, as its select lists it. */
export interface StageRoleOption {
  readonly id: NativeHarnessSlotId;
  readonly label: string;
}

/** The roles a check may name: the built-in ones a helper may run on, then the person's own. */
export function checkRoleOptions(
  configuration: Pick<NativeHarnessRoutingConfiguration, "slots">,
): ReadonlyArray<StageRoleOption> {
  return modelRolesForHelpers(configuration).map((role) => ({ id: role.id, label: role.name }));
}

/** The roles Build may name: Quick edit, Builder and Hard problems. */
export const BUILD_ROLE_OPTIONS: ReadonlyArray<StageRoleOption> = REVIEW_FLOW_BUILD_MODEL_ROLES.map(
  (id) => ({ id, label: builtInModelRoleName(id) ?? String(id) }),
);

function replaceAt<Item>(items: ReadonlyArray<Item>, at: number, item: Item): ReadonlyArray<Item> {
  return items.map((existing, index) => (index === at ? item : existing));
}

function moved<Item>(items: ReadonlyArray<Item>, at: number, by: -1 | 1): ReadonlyArray<Item> {
  const to = at + by;
  const item = items[at];
  if (item === undefined || to < 0 || to >= items.length) return items;
  const next = items.filter((_, index) => index !== at);
  next.splice(to, 0, item);
  return next;
}

function withFlow(
  document: ReviewFlowsDocument,
  at: number,
  change: (flow: ReviewFlow) => ReviewFlow,
): ReviewFlowsDocument {
  const flow = document.flows[at];
  if (flow === undefined) return document;
  return { ...document, flows: replaceAt(document.flows, at, change(flow)) };
}

/** A name no flow or check has yet: the name, then the name with the first free number. */
function freeName(name: string, taken: ReadonlyArray<string>): string {
  const used = new Set(taken.map((entry) => entry.trim().toLowerCase()));
  if (!used.has(name.toLowerCase())) return name;
  for (let count = 2; ; count += 1) {
    const numbered = `${name} ${String(count)}`;
    if (!used.has(numbered.toLowerCase())) return numbered;
  }
}

const NEW_CHECK: ReviewFlowStage = { kind: "role-check", name: "New check", modelRole: reviewer };

/** A new flow holds the work alone; its checks are added as stages. */
export function addFlow(
  document: ReviewFlowsDocument,
  text: { readonly name: string; readonly when: string },
): ReviewFlowsDocument {
  return {
    ...document,
    flows: [
      ...document.flows,
      { name: text.name, when: text.when, steps: [[{ kind: "build", modelRole: builder }]] },
    ],
  };
}

export function renameFlow(
  document: ReviewFlowsDocument,
  at: number,
  text: { readonly name: string; readonly when: string },
): ReviewFlowsDocument {
  return withFlow(document, at, (flow) => ({ ...flow, name: text.name, when: text.when }));
}

export function makeDefaultFlow(document: ReviewFlowsDocument, at: number): ReviewFlowsDocument {
  if (document.flows[at] === undefined) return document;
  return {
    ...document,
    flows: document.flows.map((flow, index): ReviewFlow => {
      const { default: _marked, ...rest } = flow;
      return index === at ? { ...rest, default: true } : rest;
    }),
  };
}

export function moveFlow(
  document: ReviewFlowsDocument,
  at: number,
  by: -1 | 1,
): ReviewFlowsDocument {
  return { ...document, flows: moved(document.flows, at, by) };
}

/** Deleting the default flow hands the default to the first that remains. */
export function deleteFlow(document: ReviewFlowsDocument, at: number): ReviewFlowsDocument {
  return { ...document, flows: document.flows.filter((_, index) => index !== at) };
}

/**
 * Adds a step holding one new check after the step named, or after the flow's
 * last step, and says where it is.
 */
export function addStep(
  document: ReviewFlowsDocument,
  flow: number,
  after?: number,
): { readonly document: ReviewFlowsDocument; readonly place: StagePlace } {
  const count = document.flows[flow]?.steps.length ?? 0;
  const step = after === undefined ? count : Math.min(after + 1, count);
  return {
    document: withFlow(document, flow, (entry) => ({
      ...entry,
      steps: [...entry.steps.slice(0, step), [NEW_CHECK], ...entry.steps.slice(step)],
    })),
    place: { kind: "stage", flow, step, stage: 0 },
  };
}

/** Adds one new check to the step a stage is in, and says where it is. */
export function addStageBeside(
  document: ReviewFlowsDocument,
  place: Extract<StagePlace, { kind: "stage" }>,
): { readonly document: ReviewFlowsDocument; readonly place: StagePlace } {
  const stage = document.flows[place.flow]?.steps[place.step]?.length ?? 0;
  return {
    document: withFlow(document, place.flow, (entry) => ({
      ...entry,
      steps: entry.steps.map((step, index) => (index === place.step ? [...step, NEW_CHECK] : step)),
    })),
    place: { ...place, stage },
  };
}

export function stageAt(
  document: ReviewFlowsDocument,
  place: Extract<StagePlace, { kind: "stage" }>,
): ReviewFlowStage | undefined {
  return document.flows[place.flow]?.steps[place.step]?.[place.stage];
}

export function replaceStage(
  document: ReviewFlowsDocument,
  place: Extract<StagePlace, { kind: "stage" }>,
  stage: ReviewFlowStage,
): ReviewFlowsDocument {
  return withFlow(document, place.flow, (entry) => ({
    ...entry,
    steps: entry.steps.map((step, index) =>
      index === place.step ? replaceAt(step, place.stage, stage) : step,
    ),
  }));
}

/** Removes a stage, and its step with it when it was the last one there. */
export function removeStage(
  document: ReviewFlowsDocument,
  place: Extract<StagePlace, { kind: "stage" }>,
): ReviewFlowsDocument {
  return withFlow(document, place.flow, (entry) => ({
    ...entry,
    steps: entry.steps
      .map((step, index) =>
        index === place.step ? step.filter((_, at) => at !== place.stage) : step,
      )
      .filter((step) => step.length > 0),
  }));
}

/**
 * Moves a stage one place among its flow's steps. A stage alone in its step
 * changes places with the step beside it. A stage that shares its step leaves
 * it for a step of its own, before or after the one it was in. Build is
 * always alone, so it moves among the steps like any stage.
 */
export function moveStage(
  document: ReviewFlowsDocument,
  place: Extract<StagePlace, { kind: "stage" }>,
  by: -1 | 1,
): { readonly document: ReviewFlowsDocument; readonly place: StagePlace } {
  const flow = document.flows[place.flow];
  const step = flow?.steps[place.step];
  const stage = step?.[place.stage];
  if (flow === undefined || step === undefined || stage === undefined) return { document, place };
  if (step.length === 1) {
    const to = place.step + by;
    if (to < 0 || to >= flow.steps.length) return { document, place };
    return {
      document: withFlow(document, place.flow, (entry) => ({
        ...entry,
        steps: moved(entry.steps, place.step, by),
      })),
      place: { ...place, step: to, stage: 0 },
    };
  }
  const rest = step.filter((_, index) => index !== place.stage);
  const steps = flow.steps.flatMap((entry, index) =>
    index !== place.step ? [entry] : by === -1 ? [[stage], rest] : [rest, [stage]],
  );
  return {
    document: withFlow(document, place.flow, (entry) => ({ ...entry, steps })),
    place: { ...place, step: by === -1 ? place.step : place.step + 1, stage: 0 },
  };
}

/** Whether a stage has a place to move to in that direction. */
export function canMoveStage(
  document: ReviewFlowsDocument,
  place: Extract<StagePlace, { kind: "stage" }>,
  by: -1 | 1,
): boolean {
  const flow = document.flows[place.flow];
  const step = flow?.steps[place.step];
  if (flow === undefined || step === undefined) return false;
  if (step.length > 1) return true;
  const to = place.step + by;
  return to >= 0 && to < flow.steps.length;
}

/** What does a stage: a role by its id, or the lead thread. */
export type StageDoneBy =
  | { readonly kind: "role"; readonly modelRole: NativeHarnessSlotId }
  | { readonly kind: "lead" };

/** The stage as done by another role or by the lead thread, keeping its name and note. */
export function stageDoneBy(stage: ReviewFlowStage, doneBy: StageDoneBy): ReviewFlowStage {
  if (stage.kind === "build") {
    return doneBy.kind === "role" ? { kind: "build", modelRole: doneBy.modelRole } : stage;
  }
  const text = {
    name: stage.name,
    ...(stage.note === undefined ? {} : { note: stage.note }),
  };
  return doneBy.kind === "lead"
    ? { kind: "lead-check", ...text }
    : { kind: "role-check", ...text, modelRole: doneBy.modelRole };
}

export function stageWithName(stage: ReviewFlowStage, name: string): ReviewFlowStage {
  return stage.kind === "build" ? stage : { ...stage, name };
}

/** An empty note is no note. */
export function stageWithNote(stage: ReviewFlowStage, note: string): ReviewFlowStage {
  if (stage.kind === "build") return stage;
  const { note: _previous, ...rest } = stage;
  return note.length === 0 ? rest : { ...rest, note };
}

export function addOtherCheck(document: ReviewFlowsDocument): {
  readonly document: ReviewFlowsDocument;
  readonly place: StagePlace;
} {
  const check: ReviewFlowOtherCheck = {
    name: freeName(
      "New check",
      document.otherChecks.map((entry) => entry.name),
    ),
    when: "",
    modelRole: reviewer,
  };
  return {
    document: { ...document, otherChecks: [...document.otherChecks, check] },
    place: { kind: "other-check", otherCheck: document.otherChecks.length },
  };
}

export function replaceOtherCheck(
  document: ReviewFlowsDocument,
  at: number,
  check: ReviewFlowOtherCheck,
): ReviewFlowsDocument {
  if (document.otherChecks[at] === undefined) return document;
  return { ...document, otherChecks: replaceAt(document.otherChecks, at, check) };
}

export function removeOtherCheck(document: ReviewFlowsDocument, at: number): ReviewFlowsDocument {
  return { ...document, otherChecks: document.otherChecks.filter((_, index) => index !== at) };
}

export function moveOtherCheck(
  document: ReviewFlowsDocument,
  at: number,
  by: -1 | 1,
): ReviewFlowsDocument {
  return { ...document, otherChecks: moved(document.otherChecks, at, by) };
}

export const REVIEW_FLOWS_BOUND_NAMES: ReadonlyArray<ReviewFlowsBoundName> = [
  "flows",
  "stepsPerFlow",
  "stagesPerStep",
  "otherChecks",
  "blockCharacters",
  "fixesAfterFailedCheck",
];

/** A bound at its default is not stored, so the record says only what the person changed. */
export function withBound(
  document: ReviewFlowsDocument,
  bound: ReviewFlowsBoundName,
  value: number,
): ReviewFlowsDocument {
  const next = { ...reviewFlowsBounds(document), [bound]: value };
  const changed = REVIEW_FLOWS_BOUND_NAMES.filter(
    (name) => next[name] !== DEFAULT_REVIEW_FLOWS_BOUNDS[name],
  );
  const { bounds: _stored, ...rest } = document;
  if (changed.length === 0) return rest;
  const bounds: { [Name in ReviewFlowsBoundName]?: number } = {};
  for (const name of changed) bounds[name] = next[name];
  return { ...rest, bounds };
}

/** The bounds the person changed from their defaults. */
export function changedBounds(document: ReviewFlowsDocument): ReadonlyArray<ReviewFlowsBoundName> {
  const bounds = reviewFlowsBounds(document);
  return REVIEW_FLOWS_BOUND_NAMES.filter(
    (bound) => bounds[bound] !== DEFAULT_REVIEW_FLOWS_BOUNDS[bound],
  );
}

export function withUseFlowsIn(
  document: ReviewFlowsDocument,
  useFlowsIn: ReviewFlowsUseIn,
): ReviewFlowsDocument {
  const { useFlowsIn: _previous, ...rest } = document;
  return useFlowsIn === DEFAULT_REVIEW_FLOWS_USE_IN ? rest : { ...rest, useFlowsIn };
}

/** Where a role is named: the flows, in order, and whether a check outside them names it too. */
export interface RoleUse {
  readonly flows: ReadonlyArray<string>;
  readonly otherChecks: boolean;
}

export function roleUse(document: ReviewFlowsDocument, modelRole: string): RoleUse {
  return {
    flows: document.flows
      .filter((flow) =>
        flow.steps.some((step) =>
          step.some(
            (stage) => stage.kind !== "lead-check" && String(stage.modelRole) === modelRole,
          ),
        ),
      )
      .map((flow) => flow.name),
    otherChecks: document.otherChecks.some((check) => String(check.modelRole) === modelRole),
  };
}
