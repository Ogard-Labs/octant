import { Schema } from "effect";

/**
 * The part of the workflow contract a pending-request list reads. It stands
 * alone so a client that decodes a workflow question does not load every
 * schema of `scriptedWorkflows.ts` with it.
 */

export const brandedUuid = <B extends string>(brand: Parameters<typeof Schema.brand<B>>[0]) =>
  Schema.String.pipe(Schema.check(Schema.isGUID()), Schema.brand<B>(brand));
export const PositiveInt = Schema.Int.check(Schema.isGreaterThanOrEqualTo(1));

/** UTF-8 bytes of a value's JSON encoding, the unit of every limit in this module. */
export function scriptedWorkflowJsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value) ?? "").byteLength;
}

export const withinJsonBytes = (max: number, what: string) =>
  Schema.makeFilter((value: unknown) => scriptedWorkflowJsonBytes(value) <= max, {
    message: `${what} is at most ${max} bytes of JSON.`,
  });

export const boundedText = (max: number, what: string) =>
  Schema.String.check(withinJsonBytes(max, what));
export const boundedNonEmptyText = (max: number, what: string) =>
  Schema.String.check(Schema.isNonEmpty(), withinJsonBytes(max, what));

export const KIB = 1_024;

export const MAX_SCRIPTED_WORKFLOW_TITLE_BYTES = 512;
export const MAX_SCRIPTED_WORKFLOW_URL_BYTES = 2 * KIB;
/** A question's choice value, as `w.ask` accepts it. */
export const MAX_SCRIPTED_WORKFLOW_CHOICE_BYTES = 256;
/** `signalId`, an agent's start `key` and a person's command id each land in a receipt. */
export const MAX_SCRIPTED_WORKFLOW_KEY_BYTES = 128;
/** A hundred years: a deadline stays a valid four-digit-year timestamp. */
export const MAX_SCRIPTED_WORKFLOW_DURATION_MS = 100 * 365 * 24 * 60 * 60 * 1_000;

export const ScriptedWorkflowDefinitionId = brandedUuid("ScriptedWorkflowDefinitionId");
export type ScriptedWorkflowDefinitionId = typeof ScriptedWorkflowDefinitionId.Type;
/** Minted at random by each Enable. Runs keep the revision they started with. */
export const ScriptedWorkflowRevisionId = brandedUuid("ScriptedWorkflowRevisionId");
export type ScriptedWorkflowRevisionId = typeof ScriptedWorkflowRevisionId.Type;
export const ScriptedWorkflowRunId = brandedUuid("ScriptedWorkflowRunId");
export type ScriptedWorkflowRunId = typeof ScriptedWorkflowRunId.Type;

/** A workflow's name is its file name in `.octant/workflows/`. */
export const ScriptedWorkflowName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9-]{0,62}$/),
);
export type ScriptedWorkflowName = typeof ScriptedWorkflowName.Type;

/** Step names are unique within a run; loops use `check-${i}`. */
export const ScriptedWorkflowStepName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/),
);
export type ScriptedWorkflowStepName = typeof ScriptedWorkflowStepName.Type;

/**
 * An id another part of the host makes (a wait or request id, a receipt's
 * scope and kind, an event's aggregate), bounded like a key so every receipt
 * and event stays within its limit whatever the caller passed.
 */
export const ScriptedWorkflowIdText = Schema.String.check(
  Schema.isNonEmpty(),
  Schema.makeFilter(
    (value: string) =>
      new TextEncoder().encode(value).byteLength <= MAX_SCRIPTED_WORKFLOW_KEY_BYTES,
    { message: `An id is at most ${MAX_SCRIPTED_WORKFLOW_KEY_BYTES} bytes.` },
  ),
);

export const ScriptedWorkflowTimeoutMs = PositiveInt.check(
  Schema.isLessThanOrEqualTo(MAX_SCRIPTED_WORKFLOW_DURATION_MS),
);

/** One choice of a question, after the script's plain-string form is expanded. */
export const ScriptedWorkflowAskChoice = Schema.Struct({
  value: boundedNonEmptyText(MAX_SCRIPTED_WORKFLOW_CHOICE_BYTES, "A choice value"),
  label: Schema.optional(boundedText(MAX_SCRIPTED_WORKFLOW_CHOICE_BYTES, "A choice label")),
  description: Schema.optional(boundedText(KIB, "A choice description")),
  requireReason: Schema.optional(Schema.Boolean),
});
export type ScriptedWorkflowAskChoice = typeof ScriptedWorkflowAskChoice.Type;

/** A question step's journaled request. Choice values are unique; the host checks that. */
export const ScriptedWorkflowPendingDetail = Schema.optional(
  boundedText(48 * KIB, "A workflow prompt"),
);

export const ScriptedWorkflowAskRequest = Schema.Struct({
  title: boundedNonEmptyText(MAX_SCRIPTED_WORKFLOW_TITLE_BYTES, "A question title"),
  detail: Schema.optional(boundedText(8 * KIB, "A question detail")),
  choices: Schema.Array(ScriptedWorkflowAskChoice).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(8),
  ),
  links: Schema.optional(
    Schema.Array(
      Schema.Struct({
        label: boundedText(MAX_SCRIPTED_WORKFLOW_CHOICE_BYTES, "A link label"),
        url: boundedText(MAX_SCRIPTED_WORKFLOW_URL_BYTES, "A link"),
      }),
    ).check(Schema.isMaxLength(5)),
  ),
  timeoutMs: Schema.optional(ScriptedWorkflowTimeoutMs),
});
export type ScriptedWorkflowAskRequest = typeof ScriptedWorkflowAskRequest.Type;
