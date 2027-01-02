import type { ThreadId } from "@octant/contracts/thread-id";
import {
  decodeFolderlessAttempt,
  decodeThreadWithoutFolder,
  decodeFolderlessTurn,
  type FolderlessAttempt,
  type FolderlessAttemptAnsweredQuestion,
  type FolderlessAttemptFailure,
  type FolderlessAttemptOutcome,
  type FolderlessAttachmentId,
  type FolderlessContentReference,
  type FolderlessResearchRouting,
  type ThreadWithoutFolder,
  type ConversationBranchOrigin,
  type FolderlessTurn,
  type FolderlessTurnId,
} from "@octant/contracts/folderless-threads";
import type { ContextManifestId } from "@octant/contracts/context";
import type { AggregateVersion, UtcTimestamp } from "@octant/contracts/events";
import type { ExtensionSelection } from "@octant/contracts/extensions";
import type { ProjectId } from "@octant/contracts/projects";
import type {
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderModelId,
  ProviderModelOption,
  ProviderModelOptionValues,
  ProviderSessionId,
  ProviderUsageLimit,
} from "@octant/contracts/providers";
import { createThread, editThread } from "./threadLifecycle";

export type FolderlessThreadPolicyRejectionCode =
  | "tools-off"
  | "stale-version"
  | "thread-not-active"
  | "thread-not-archived"
  | "invalid-lifecycle"
  | "invalid-title"
  | "invalid-instructions"
  | "model-unavailable"
  | "invalid-model-option"
  | "retry-not-allowed"
  | "invalid-attempt-transition";

export class FolderlessThreadPolicyRejected extends Error {
  override readonly name = "FolderlessThreadPolicyRejected";

  constructor(
    readonly code: FolderlessThreadPolicyRejectionCode,
    message: string,
  ) {
    super(message);
  }
}

function reject(code: FolderlessThreadPolicyRejectionCode, message: string): never {
  throw new FolderlessThreadPolicyRejected(code, message);
}

function nextVersion(version: AggregateVersion): AggregateVersion {
  return (version + 1) as AggregateVersion;
}

function assertActive(thread: ThreadWithoutFolder): void {
  if (thread.lifecycle !== "active") {
    reject("thread-not-active", `Thread is ${thread.lifecycle}`);
  }
}

function assertOrdinaryFolderless(thread: ThreadWithoutFolder): void {
  if (thread.toolsOff === true) {
    reject("tools-off", "This action is unavailable with Tools off.");
  }
}

function assertExpectedVersion(
  thread: ThreadWithoutFolder,
  expectedVersion: AggregateVersion,
): void {
  if (thread.version !== expectedVersion) {
    reject("stale-version", `Expected thread version ${expectedVersion}, got ${thread.version}`);
  }
}

function normalizeTitle(title: string): string {
  const normalized = title.trim();
  if (normalized.length === 0) {
    reject("invalid-title", "Thread title cannot be empty");
  }
  return normalized;
}

/**
 * What a text thread and the saved defaults carry in their instructions field.
 * No turn is sent it: what the person wants agents told is their own
 * instructions for Octant, which reach every thread. Clients and journals from
 * before that change require the field, so it stays filled.
 */
export const UNSENT_TEXT_INSTRUCTIONS = "Be calm, direct, and useful.";

function normalizeInstructions(instructions: string): string {
  const normalized = instructions.trim();
  if (normalized.length === 0) {
    reject("invalid-instructions", "Personality instructions cannot be empty");
  }
  return normalized;
}

export interface CreateFolderlessThreadInput {
  readonly id: ThreadId;
  readonly title: string;
  readonly projectId?: ProjectId;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly researchEnabled: boolean;
  readonly researchRouting: FolderlessResearchRouting;
  readonly personalityInstructions: string;
  /** Option values already validated against the selected model's options. */
  readonly modelOptionValues?: ProviderModelOptionValues;
  readonly branchedFrom?: ConversationBranchOrigin;
  /** The connectors marked for every new thread when this one is created. */
  readonly offeredExtensionIds?: ThreadWithoutFolder["offeredExtensionIds"];
  /** The person's choice for the thread's helpers, already checked by the host. */
  readonly helperModel?: ThreadWithoutFolder["helperModel"];
  readonly createdAt: UtcTimestamp;
}

export function createFolderlessThread(input: CreateFolderlessThreadInput): ThreadWithoutFolder {
  const title = normalizeTitle(input.title);
  const instructions = normalizeInstructions(input.personalityInstructions);

  return decodeThreadWithoutFolder(
    createThread({
      id: input.id,
      ...(input.projectId !== undefined ? { projectId: input.projectId } : {}),
      title,
      providerInstanceId: input.providerInstanceId,
      modelId: input.modelId,
      researchEnabled: input.researchEnabled,
      researchRouting: input.researchRouting,
      personalityInstructions: instructions,
      modelOptionValues:
        input.modelOptionValues !== undefined && Object.keys(input.modelOptionValues).length > 0
          ? input.modelOptionValues
          : undefined,
      ...(input.branchedFrom === undefined ? {} : { branchedFrom: input.branchedFrom }),
      ...(input.offeredExtensionIds === undefined || input.offeredExtensionIds.length === 0
        ? {}
        : { offeredExtensionIds: input.offeredExtensionIds }),
      helperModel: input.helperModel,
      createdAt: input.createdAt,
    }),
  );
}

export interface ChangeFolderlessProviderInput {
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly expectedVersion: AggregateVersion;
  readonly updatedAt: UtcTimestamp;
  readonly availableModels?: ReadonlyArray<ProviderModelId>;
  /** Options the selected model declares; absent means it declares none. */
  readonly modelOptions?: ReadonlyArray<ProviderModelOption>;
  /** Driver kind for provider-specific option compatibility rules. */
  readonly driverKind?: ProviderDriverKind;
  /**
   * Explicit replacement values. Every entry must name a declared selection
   * option and one of its values. Absent keeps the thread's current values
   * that the selected model still declares and drops the rest.
   */
  readonly modelOptionValues?: ProviderModelOptionValues;
}

const GROK_REASONING_OPTION_ALIASES: Readonly<Record<string, string>> = {
  thinking: "reasoning_effort",
  reasoning_effort: "thinking",
};

function declaresModelOptionValue(
  options: ReadonlyArray<ProviderModelOption>,
  optionId: string,
  value: string,
  driverKind?: ProviderDriverKind,
): boolean {
  const direct = options.find((candidate) => candidate.id === optionId);
  if (direct !== undefined) {
    return direct.kind === "selection" && direct.values.includes(value);
  }
  // Grok Build 1.x persisted reasoning effort under `thinking`, while 2.0+
  // advertises `reasoning_effort`. Scope this compatibility alias strictly to
  // Grok so other providers keep exact option-ID matching.
  if (driverKind !== "grok") return false;
  const aliasId = GROK_REASONING_OPTION_ALIASES[optionId];
  if (aliasId === undefined) return false;
  const alias = options.find((candidate) => candidate.id === aliasId);
  return alias?.kind === "selection" && alias.values.includes(value);
}

/**
 * Reads the effective value for `optionId`, falling back to Grok's legacy
 * reasoning alias (`thinking` <-> `reasoning_effort`) only for Grok so upgraded
 * threads display their saved effort instead of "Default".
 */
export function selectedModelOptionValue(
  values: ProviderModelOptionValues | undefined,
  optionId: string,
  driverKind?: ProviderDriverKind,
): string | undefined {
  const direct = values?.[optionId];
  if (direct !== undefined) return direct;
  if (driverKind !== "grok") return undefined;
  const aliasId = GROK_REASONING_OPTION_ALIASES[optionId];
  return aliasId === undefined ? undefined : values?.[aliasId];
}

/**
 * Updates or clears one model option value, removing any obsolete Grok legacy
 * reasoning alias (`thinking` <-> `reasoning_effort`) so changing or clearing
 * effort on an upgraded thread leaves a single canonical key.
 */
export function withModelOptionValue(
  current: ProviderModelOptionValues | undefined,
  optionId: string,
  value: string | undefined,
  driverKind?: ProviderDriverKind,
): ProviderModelOptionValues {
  const aliasId = driverKind === "grok" ? GROK_REASONING_OPTION_ALIASES[optionId] : undefined;
  const next: Record<string, string> = {};
  for (const [key, entry] of Object.entries(current ?? {})) {
    if (key === optionId || (aliasId !== undefined && key === aliasId)) continue;
    next[key] = entry;
  }
  if (value !== undefined) next[optionId] = value;
  return next;
}

/**
 * Collapses any legacy Grok reasoning alias (`thinking` <-> `reasoning_effort`)
 * onto the option ID declared by the active model, preferring an explicit value
 * for the active option whenever both keys appear.
 */
export function canonicalizeModelOptionValues(
  values: ProviderModelOptionValues | undefined,
  options: ReadonlyArray<ProviderModelOption>,
  driverKind?: ProviderDriverKind,
): ProviderModelOptionValues | undefined {
  if (values === undefined) return undefined;
  const entries = Object.entries(values);
  if (entries.length === 0) return undefined;
  if (driverKind !== "grok") return values;
  const declaredIds = new Set(options.map((option) => option.id));
  const canonical: Record<string, string> = {};
  for (const [optionId, value] of entries) {
    if (declaredIds.has(optionId)) {
      canonical[optionId] = value;
      continue;
    }
    const aliasId = GROK_REASONING_OPTION_ALIASES[optionId];
    if (aliasId !== undefined && declaredIds.has(aliasId)) {
      if (!(aliasId in values)) canonical[aliasId] = value;
      continue;
    }
    canonical[optionId] = value;
  }
  return Object.keys(canonical).length === 0 ? undefined : canonical;
}

/** One persisted option value the model in hand no longer declares. */
export interface UnsupportedModelOptionValue {
  readonly optionId: string;
  readonly value: string;
}

/**
 * The persisted option values a model no longer declares.
 *
 * `changeFolderlessProvider` validates a selection once, against the catalog
 * observed at the moment of the change. A provider can retire a reasoning
 * tier or an effort level after that, so a turn has to re-check the values it
 * is about to run on: drivers drop what a model does not declare, and an
 * unchecked stale value would run at the provider default while the picker
 * still shows the retired one.
 */
export function unsupportedModelOptionValues(
  values: ProviderModelOptionValues | undefined,
  options: ReadonlyArray<ProviderModelOption>,
  driverKind?: ProviderDriverKind,
): ReadonlyArray<UnsupportedModelOptionValue> {
  const canonical = canonicalizeModelOptionValues(values, options, driverKind);
  return Object.entries(canonical ?? {})
    .filter(([optionId, value]) => !declaresModelOptionValue(options, optionId, value, driverKind))
    .map(([optionId, value]) => ({ optionId, value }));
}

function resolveModelOptionValues(
  thread: ThreadWithoutFolder,
  input: ChangeFolderlessProviderInput,
): ProviderModelOptionValues | undefined {
  const declared = input.modelOptions ?? [];
  if (input.modelOptionValues !== undefined) {
    const canonical = canonicalizeModelOptionValues(
      input.modelOptionValues,
      declared,
      input.driverKind,
    );
    for (const [optionId, value] of Object.entries(canonical ?? {})) {
      if (!declaresModelOptionValue(declared, optionId, value, input.driverKind)) {
        reject("invalid-model-option", `Selected model does not offer ${optionId}=${value}`);
      }
    }
    return canonical;
  }
  const carried = canonicalizeModelOptionValues(
    thread.modelOptionValues,
    declared,
    input.driverKind,
  );
  const kept = Object.entries(carried ?? {}).filter(([optionId, value]) =>
    declaresModelOptionValue(declared, optionId, value, input.driverKind),
  );
  return kept.length === 0 ? undefined : Object.fromEntries(kept);
}

export function changeFolderlessProvider(
  thread: ThreadWithoutFolder,
  input: ChangeFolderlessProviderInput,
): ThreadWithoutFolder {
  assertOrdinaryFolderless(thread);
  assertActive(thread);
  assertExpectedVersion(thread, input.expectedVersion);

  if (input.availableModels !== undefined && !input.availableModels.includes(input.modelId)) {
    reject("model-unavailable", "Selected model is not available");
  }
  const modelOptionValues = resolveModelOptionValues(thread, input);
  const { modelOptionValues: _previousValues, ...withoutValues } = thread;

  return decodeThreadWithoutFolder({
    ...withoutValues,
    providerInstanceId: input.providerInstanceId,
    modelId: input.modelId,
    ...(modelOptionValues === undefined ? {} : { modelOptionValues }),
    version: nextVersion(thread.version),
    updatedAt: input.updatedAt,
  });
}

export interface ChangeFolderlessResearchInput {
  readonly researchEnabled: boolean;
  readonly researchRouting: FolderlessResearchRouting;
  readonly expectedVersion: AggregateVersion;
  readonly updatedAt: UtcTimestamp;
}

export function changeFolderlessResearch(
  thread: ThreadWithoutFolder,
  input: ChangeFolderlessResearchInput,
): ThreadWithoutFolder {
  assertOrdinaryFolderless(thread);
  assertActive(thread);
  assertExpectedVersion(thread, input.expectedVersion);

  return decodeThreadWithoutFolder({
    ...thread,
    researchEnabled: input.researchEnabled,
    researchRouting: input.researchRouting,
    version: nextVersion(thread.version),
    updatedAt: input.updatedAt,
  });
}

export interface BeginFolderlessTurnInput {
  readonly toolCatalogHandoff?: boolean;
  readonly freshContext?: boolean;
  readonly turnId: FolderlessTurnId;
  readonly submissionId?: FolderlessTurn["submissionId"];
  readonly attemptId: FolderlessAttempt["id"];
  readonly providerSessionId: ProviderSessionId;
  readonly resumeCursor?: FolderlessAttempt["resumeCursor"];
  /** Set when this turn's new provider session starts with the conversation handed over. */
  readonly handoff?: FolderlessAttempt["handoff"];
  readonly inputReceipt?: FolderlessAttempt["inputReceipt"];
  readonly describedImages?: FolderlessAttempt["describedImages"];
  readonly contextManifestId: ContextManifestId;
  readonly sideChatSourceReceipt?: FolderlessAttempt["sideChatSourceReceipt"];
  readonly sideChatReturns?: FolderlessTurn["sideChatReturns"];
  readonly threadMentionIds?: FolderlessTurn["threadMentionIds"];
  readonly trackerMentions?: FolderlessTurn["trackerMentions"];
  readonly userMessageRef: FolderlessContentReference;
  readonly attachmentIds?: ReadonlyArray<FolderlessAttachmentId>;
  readonly extensionSelections?: ReadonlyArray<ExtensionSelection>;
  /**
   * The earlier turn this turn revises. Set only by an edit; the superseded
   * turn is never mutated or removed, so the journal stays append-only.
   */
  readonly supersedes?: FolderlessTurnId;
  /**
   * Set only when the host itself begins this turn to carry a finished
   * subagent run's result into the thread; the mark is journaled with the
   * turn so a delivery replayed after a crash cannot mint a second one.
   */
  readonly delivery?: FolderlessTurn["delivery"];
  /** Who wrote the message when it was not the person here; read by no decision. */
  readonly sender?: FolderlessTurn["sender"];
  readonly sequence: FolderlessTurn["sequence"];
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
}

export function beginFolderlessTurn(
  thread: ThreadWithoutFolder,
  input: BeginFolderlessTurnInput,
): FolderlessTurn {
  assertOrdinaryFolderless(thread);
  return buildFolderlessTurn(thread, input);
}

/** Copy only text and fresh journal identities into a restricted turn. */
export function beginToolsOffThreadTurn(
  thread: ThreadWithoutFolder,
  input: Pick<
    BeginFolderlessTurnInput,
    | "turnId"
    | "attemptId"
    | "providerSessionId"
    | "contextManifestId"
    | "userMessageRef"
    | "sequence"
    | "expectedVersion"
    | "createdAt"
  > & { readonly submissionId: NonNullable<FolderlessTurn["submissionId"]> },
): FolderlessTurn {
  if (thread.toolsOff !== true) reject("tools-off", "Tools off must be chosen at creation.");
  return buildFolderlessTurn(thread, {
    turnId: input.turnId,
    attemptId: input.attemptId,
    providerSessionId: input.providerSessionId,
    contextManifestId: input.contextManifestId,
    userMessageRef: input.userMessageRef,
    submissionId: input.submissionId,
    sequence: input.sequence,
    expectedVersion: input.expectedVersion,
    createdAt: input.createdAt,
  });
}

function buildFolderlessTurn(
  thread: ThreadWithoutFolder,
  input: BeginFolderlessTurnInput,
): FolderlessTurn {
  assertActive(thread);
  assertExpectedVersion(thread, input.expectedVersion);

  const attempt: FolderlessAttempt = decodeFolderlessAttempt({
    id: input.attemptId,
    turnId: input.turnId,
    threadId: thread.id,
    providerInstanceId: thread.providerInstanceId,
    providerSessionId: input.providerSessionId,
    ...(input.resumeCursor === undefined ? {} : { resumeCursor: input.resumeCursor }),
    ...(input.handoff === undefined ? {} : { handoff: input.handoff }),
    ...(input.inputReceipt === undefined ? {} : { inputReceipt: input.inputReceipt }),
    ...(input.describedImages === undefined ? {} : { describedImages: input.describedImages }),
    modelId: thread.modelId,
    contextManifestId: input.contextManifestId,
    ...(input.sideChatSourceReceipt === undefined
      ? {}
      : { sideChatSourceReceipt: input.sideChatSourceReceipt }),
    outcome: "queued",
    responseRefs: [],
    citationIds: [],
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  });

  return decodeFolderlessTurn({
    id: input.turnId,
    threadId: thread.id,
    ...(input.submissionId === undefined ? {} : { submissionId: input.submissionId }),
    ...(input.toolCatalogHandoff === undefined
      ? {}
      : { toolCatalogHandoff: input.toolCatalogHandoff }),
    ...(input.freshContext === true ? { freshContext: true } : {}),
    sequence: input.sequence,
    userMessageRef: input.userMessageRef,
    attachmentIds: input.attachmentIds ?? [],
    ...(input.extensionSelections === undefined || input.extensionSelections.length === 0
      ? {}
      : { extensionSelections: input.extensionSelections }),
    ...(input.supersedes === undefined ? {} : { supersedes: input.supersedes }),
    ...(input.delivery === undefined ? {} : { delivery: input.delivery }),
    ...(input.sender === undefined ? {} : { sender: input.sender }),
    attempts: [attempt],
    ...(input.sideChatReturns === undefined ? {} : { sideChatReturns: input.sideChatReturns }),
    ...(input.threadMentionIds === undefined || input.threadMentionIds.length === 0
      ? {}
      : { threadMentionIds: input.threadMentionIds }),
    ...(input.trackerMentions === undefined || input.trackerMentions.length === 0
      ? {}
      : { trackerMentions: input.trackerMentions }),
    createdAt: input.createdAt,
  });
}

/**
 * Selects the turns that make up the active conversation.
 *
 * The Chat journal is append-only: revising a message appends a new turn that
 * names the revised one in `supersedes` rather than rewriting history. Reading
 * `turns` in sequence order and applying each `supersedes` marker in turn
 * yields the conversation as it now stands, while every superseded turn stays
 * journaled and recoverable. A `supersedes` marker naming a turn that is
 * already inactive changes nothing, so replaying an old event stream is
 * idempotent.
 *
 * A rewind marks the turns it removed `rewound` instead. Such a turn is never
 * part of the conversation, but its `supersedes` marker still applies: a
 * rewound edit must not bring the turn it replaced back.
 */
export function activeFolderlessTurns<T extends FolderlessTranscriptTurn>(
  turns: ReadonlyArray<T>,
): ReadonlyArray<T> {
  const active: T[] = [];
  for (const turn of turns) {
    if (turn.supersedes !== undefined) {
      const superseded = active.findIndex(
        (candidate) => String(candidate.id) === String(turn.supersedes),
      );
      if (superseded >= 0) active.length = superseded;
    }
    if (turn.rewound === undefined) active.push(turn);
  }
  return active;
}

/**
 * The turns a rewind to just before `turnId` removes: that turn and every later
 * one of the active conversation, oldest first. `undefined` when the turn is
 * not part of the active conversation, so a stale or foreign turn never
 * rewinds anything.
 */
export function folderlessTurnsRemovedByRewind<T extends FolderlessTranscriptTurn>(
  turns: ReadonlyArray<T>,
  turnId: FolderlessTurnId,
): ReadonlyArray<T> | undefined {
  const active = activeFolderlessTurns(turns);
  const index = active.findIndex((turn) => String(turn.id) === String(turnId));
  return index < 0 ? undefined : active.slice(index);
}

/**
 * Whether this attempt produced the answer the conversation kept.
 *
 * The companion question to `activeFolderlessTurns`. That fold asks which turns the
 * user replaced; this asks which of a turn's attempts actually finished. An
 * attempt that is still queued, streaming, or waiting has not written an answer
 * yet, and one that failed, was interrupted, or was cancelled abandoned the one
 * it had started — its text stays journaled and visible to the reader, who is
 * told plainly that it was cut short, but it is not what the thread answered.
 *
 * Everything that hands a folderless conversation to a model reads it through here.
 * None of those surfaces can mark text as partial, so an unanswered attempt
 * contributes nothing rather than an unlabelled fragment beside a real answer;
 * the turn's prompt is admitted either way, because the user did ask it.
 *
 * The parameter is structural so the contract's `FolderlessAttempt` and the narrower
 * shapes a projection view exposes both satisfy it.
 */
export function folderlessAttemptAnswered(attempt: { readonly outcome: string }): boolean {
  return attempt.outcome === "completed";
}

/**
 * What the person said in a turn: its message, then each message they sent
 * while it ran, every one a paragraph of its own and in the order said. Every
 * reader that rebuilds the person's words (Retry, rebuilt history, compaction,
 * handoff) joins them here so none drops what the runtime had already heard.
 */
export function folderlessTurnMessageWithSteered(
  message: string,
  steered: FolderlessTurn["steeredMessages"],
): string {
  if (steered === undefined || steered.length === 0) return message;
  return [message, ...steered.map((entry) => entry.body)].join("\n\n");
}

/**
 * The turn of the conversation that holds the attempt now running. Regenerate
 * can run an older turn again while newer ones stay active, so a message the
 * runtime takes mid-turn belongs to that turn and not to the newest one. With
 * no attempt running, the newest active turn.
 */
export function folderlessTurnRunning<
  T extends FolderlessTranscriptTurn & {
    readonly attempts: ReadonlyArray<{ readonly outcome: string }>;
  },
>(turns: ReadonlyArray<T>): T | undefined {
  const active = activeFolderlessTurns(turns);
  return (
    active.findLast((turn) =>
      turn.attempts.some(
        (attempt) =>
          attempt.outcome === "queued" ||
          attempt.outcome === "streaming" ||
          attempt.outcome === "waiting",
      ),
    ) ?? active.at(-1)
  );
}

/**
 * The attempt whose answer a turn carries onward to every reader after the
 * transcript — the context planner, mentions, subagents, exports of the
 * conversation as it now stands: the latest completed attempt.
 *
 * Regenerating an answer appends a sibling attempt and the journal keeps every
 * answer, but only the newest one is the answer the conversation keeps; an
 * earlier completed attempt is the branch the person replaced, exactly as a
 * superseded turn is.
 */
export function folderlessTurnAnsweredAttempt<
  T extends { readonly attempts: ReadonlyArray<{ readonly outcome: string }> },
>(turn: T): T["attempts"][number] | undefined {
  return turn.attempts.filter((attempt) => folderlessAttemptAnswered(attempt)).at(-1);
}

/**
 * The active conversation up to and including `turnId`, or `undefined` when
 * that turn is not part of the active conversation (it was superseded, or it
 * belongs to another thread).
 */
export function folderlessTurnsThrough<T extends FolderlessTranscriptTurn>(
  turns: ReadonlyArray<T>,
  turnId: FolderlessTurnId,
): ReadonlyArray<T> | undefined {
  const active = activeFolderlessTurns(turns);
  const index = active.findIndex((turn) => String(turn.id) === String(turnId));
  return index < 0 ? undefined : active.slice(0, index + 1);
}

/** The minimum a turn must expose for transcript selection. */
export interface FolderlessTranscriptTurn {
  readonly id: string;
  readonly supersedes?: string | undefined;
  /** Present once a rewind removed the turn from the conversation. */
  readonly rewound?: unknown;
}

export interface RetryFolderlessTurnInput {
  readonly turnId: FolderlessTurnId;
  readonly attemptId: FolderlessAttempt["id"];
  readonly newAttemptId: FolderlessAttempt["id"];
  readonly newProviderSessionId: ProviderSessionId;
  readonly resumeCursor?: FolderlessAttempt["resumeCursor"];
  /** Set when the retried attempt's new provider session starts with the conversation handed over. */
  readonly handoff?: FolderlessAttempt["handoff"];
  readonly inputReceipt?: FolderlessAttempt["inputReceipt"];
  readonly describedImages?: FolderlessAttempt["describedImages"];
  readonly newContextManifestId: ContextManifestId;
  readonly sideChatSourceReceipt?: FolderlessAttempt["sideChatSourceReceipt"];
  /**
   * The account and model the new attempt runs on, when they are not the
   * retried attempt's: the host continues a stopped turn on the account the
   * thread was handed to, while the stopped attempt keeps the limited one.
   */
  readonly onAccount?: {
    readonly providerInstanceId: FolderlessAttempt["providerInstanceId"];
    readonly modelId: FolderlessAttempt["modelId"];
  };
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
}

/**
 * An attempt the person may run again on the same turn: one that failed or was
 * interrupted, and one that completed, where running again is a regeneration —
 * the person asking for a different answer to the same prompt. The previous
 * attempt and its answer stay journaled; the new attempt is appended beside
 * them and the conversation carries the newest answer onward.
 */
const retryEligibleOutcomes: ReadonlyArray<FolderlessAttemptOutcome> = [
  "failed",
  "interrupted",
  "completed",
];

/**
 * What an attempt's outcome amounts to for whoever acts on it. A reply waits
 * only for an open question's answer or for a usage limit to pass. One recorded
 * as waiting with neither (its program ended, its session could not be resumed)
 * has nothing left to come, and reads as the failure it is. Taken at its word,
 * it held the thread's queue for good with nothing to answer or try again.
 */
export function standingAttemptOutcome(
  attempt: Pick<FolderlessAttempt, "outcome" | "pendingQuestion" | "usageLimit">,
): FolderlessAttemptOutcome {
  return attempt.outcome === "waiting" &&
    attempt.pendingQuestion === undefined &&
    attempt.usageLimit === undefined
    ? "failed"
    : attempt.outcome;
}

export function retryFolderlessTurn(
  thread: ThreadWithoutFolder,
  attempt: FolderlessAttempt,
  input: RetryFolderlessTurnInput,
): FolderlessAttempt {
  assertOrdinaryFolderless(thread);
  assertActive(thread);
  assertExpectedVersion(thread, input.expectedVersion);

  if (attempt.threadId !== thread.id) {
    reject("retry-not-allowed", "Attempt does not belong to this thread");
  }
  if (attempt.turnId !== input.turnId || attempt.id !== input.attemptId) {
    reject("retry-not-allowed", "Attempt identity does not match retry input");
  }
  // A provider-reported limit parks the attempt as waiting with the retry the
  // notice offers as its only recovery — a fresh attempt on a new session.
  // A live provider question remains resumable only.
  const retryEligible =
    retryEligibleOutcomes.includes(standingAttemptOutcome(attempt)) ||
    (attempt.outcome === "waiting" && attempt.usageLimit !== undefined);
  if (!retryEligible) {
    reject("retry-not-allowed", `Cannot retry an attempt that is ${attempt.outcome}`);
  }

  return decodeFolderlessAttempt({
    id: input.newAttemptId,
    turnId: attempt.turnId,
    threadId: attempt.threadId,
    providerInstanceId: input.onAccount?.providerInstanceId ?? attempt.providerInstanceId,
    providerSessionId: input.newProviderSessionId,
    ...(input.resumeCursor === undefined ? {} : { resumeCursor: input.resumeCursor }),
    ...(input.handoff === undefined ? {} : { handoff: input.handoff }),
    ...(input.inputReceipt === undefined ? {} : { inputReceipt: input.inputReceipt }),
    ...(input.describedImages === undefined ? {} : { describedImages: input.describedImages }),
    modelId: input.onAccount?.modelId ?? attempt.modelId,
    contextManifestId: input.newContextManifestId,
    ...(input.sideChatSourceReceipt === undefined
      ? {}
      : { sideChatSourceReceipt: input.sideChatSourceReceipt }),
    outcome: "queued",
    responseRefs: [],
    citationIds: [],
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  });
}

export interface ResumeFolderlessTurnInput {
  readonly turnId: FolderlessTurnId;
  readonly attemptId: FolderlessAttempt["id"];
  readonly newAttemptId: FolderlessAttempt["id"];
  readonly newContextManifestId: ContextManifestId;
  readonly sideChatSourceReceipt?: FolderlessAttempt["sideChatSourceReceipt"];
  readonly describedImages?: FolderlessAttempt["describedImages"];
  readonly expectedVersion: AggregateVersion;
  readonly createdAt: UtcTimestamp;
}

const resumeEligibleOutcomes: ReadonlyArray<FolderlessAttemptOutcome> = ["waiting", "interrupted"];

/**
 * Resume a provider session that ended in a resumable outcome (waiting or
 * interrupted) by creating a new attempt that preserves the exact provider
 * session id and provider-owned resume cursor. Unlike retry, resume never
 * allocates a fresh provider session; it reuses the persisted resume identity
 * so `ProviderConnection.resume` can continue the same session.
 */
export function resumeFolderlessTurn(
  thread: ThreadWithoutFolder,
  attempt: FolderlessAttempt,
  input: ResumeFolderlessTurnInput,
): FolderlessAttempt {
  assertOrdinaryFolderless(thread);
  assertActive(thread);
  assertExpectedVersion(thread, input.expectedVersion);

  if (attempt.threadId !== thread.id) {
    reject("retry-not-allowed", "Attempt does not belong to this thread");
  }
  if (attempt.turnId !== input.turnId || attempt.id !== input.attemptId) {
    reject("retry-not-allowed", "Attempt identity does not match resume input");
  }
  if (!resumeEligibleOutcomes.includes(attempt.outcome)) {
    reject("retry-not-allowed", `Cannot resume an attempt that is ${attempt.outcome}`);
  }
  if (attempt.resumeCursor === undefined) {
    reject("retry-not-allowed", "Attempt has no provider resume cursor");
  }

  return decodeFolderlessAttempt({
    id: input.newAttemptId,
    turnId: attempt.turnId,
    threadId: attempt.threadId,
    providerInstanceId: attempt.providerInstanceId,
    providerSessionId: attempt.providerSessionId,
    modelId: attempt.modelId,
    ...(attempt.inputReceipt === undefined ? {} : { inputReceipt: attempt.inputReceipt }),
    ...(input.describedImages === undefined ? {} : { describedImages: input.describedImages }),
    contextManifestId: input.newContextManifestId,
    ...(input.sideChatSourceReceipt === undefined
      ? {}
      : { sideChatSourceReceipt: input.sideChatSourceReceipt }),
    outcome: "queued",
    responseRefs: [],
    citationIds: [],
    resumeCursor: attempt.resumeCursor,
    createdAt: input.createdAt,
    updatedAt: input.createdAt,
  });
}

export interface AnswerFolderlessTurnQuestionInput {
  readonly turnId: FolderlessTurnId;
  readonly attemptId: FolderlessAttempt["id"];
  readonly requestId: string;
  /**
   * What the person answered, or `{ secret: true }` for a question that asked
   * for a secret: its value went to the provider and the attempt keeps only
   * that it was given.
   */
  readonly answer: string | { readonly secret: true };
  readonly answerAttachments?: FolderlessAttemptAnsweredQuestion["answerAttachments"];
  readonly answeredAt: UtcTimestamp;
}

/**
 * The attempt after the person answered a question it asked: the turn goes
 * back to work on the same provider session, the pending question is cleared,
 * and the answer is kept on the attempt so the transcript can still read the
 * exchange the continued reply grew from.
 */
export function answerFolderlessTurnQuestion(
  attempt: FolderlessAttempt,
  input: AnswerFolderlessTurnQuestionInput,
): FolderlessAttempt {
  if (attempt.outcome !== "waiting") {
    reject(
      "retry-not-allowed",
      `Cannot answer a question on an attempt that is ${attempt.outcome}`,
    );
  }
  const question = attempt.pendingQuestion;
  if (question === undefined) {
    reject("retry-not-allowed", "Attempt has no open question");
  }
  if (question.requestId !== input.requestId) {
    reject("retry-not-allowed", "Question identity does not match answer input");
  }
  if ((question.secret === true) !== (typeof input.answer !== "string")) {
    reject("retry-not-allowed", "A secret question takes a secret answer, and only it does");
  }
  const resumed = transitionFolderlessAttempt(attempt, {
    outcome: "streaming",
    updatedAt: input.answeredAt,
  });
  // Keep the newest answers when a turn somehow asks more than the record
  // holds; dropping the oldest is honest, overflowing the record is not.
  const answered = [
    ...(attempt.answeredQuestions ?? []),
    {
      requestId: question.requestId,
      ...(question.questionnaire === undefined ? {} : { questionnaire: question.questionnaire }),
      prompt: question.prompt,
      options: [...question.options],
      ...(question.questionIndex === undefined || question.questionCount === undefined
        ? {}
        : { questionIndex: question.questionIndex, questionCount: question.questionCount }),
      ...(typeof input.answer === "string" ? { answer: input.answer } : { secret: true }),
      ...(input.answerAttachments === undefined
        ? {}
        : { answerAttachments: input.answerAttachments }),
      answeredAt: input.answeredAt,
    },
  ].slice(-8);
  // The key is dropped, not stored as `undefined`: the journal stores payloads
  // as JSON, and a present-but-undefined key is not JSON.
  const { pendingQuestion: _answeredQuestion, ...kept } = resumed;
  return decodeFolderlessAttempt({ ...kept, answeredQuestions: answered });
}

export interface TransitionFolderlessAttemptInput {
  readonly outcome: FolderlessAttemptOutcome;
  readonly updatedAt: UtcTimestamp;
  /**
   * Why the attempt ended; only meaningful on a terminal outcome, which is
   * where the runner stamps it.
   */
  readonly failure?: FolderlessAttemptFailure;
  /**
   * The provider's usage-limit signal for this stop. A transition means the
   * previous stop is over — a resumed attempt, a replacement error, or a
   * retried turn — so the fact is cleared unless the new state carries one.
   */
  readonly usageLimit?: ProviderUsageLimit;
}
const terminalOutcomes: ReadonlyArray<FolderlessAttemptOutcome> = [
  "completed",
  "failed",
  "cancelled",
  "interrupted",
];
const failureOutcomes: ReadonlyArray<FolderlessAttemptOutcome> = ["failed", "interrupted"];

const transitions = new Map<FolderlessAttemptOutcome, ReadonlyArray<FolderlessAttemptOutcome>>([
  ["queued", ["streaming", "waiting", "interrupted", "failed", "cancelled"]],
  ["streaming", ["waiting", "interrupted", "failed", "cancelled", "completed"]],
  // An answered question puts the provider back to work: the person replied,
  // so the turn is producing again, not parked.
  ["waiting", ["streaming", "interrupted", "failed", "cancelled", "completed"]],
]);

function isValidTransition(from: FolderlessAttemptOutcome, to: FolderlessAttemptOutcome): boolean {
  if (from === to) return false;
  if (terminalOutcomes.includes(from)) return false;
  const valid = transitions.get(from);
  return valid !== undefined && valid.includes(to);
}

export function transitionFolderlessAttempt(
  attempt: FolderlessAttempt,
  input: TransitionFolderlessAttemptInput,
): FolderlessAttempt {
  if (!isValidTransition(attempt.outcome, input.outcome)) {
    reject(
      "invalid-attempt-transition",
      `Cannot transition attempt from ${attempt.outcome} to ${input.outcome}`,
    );
  }
  if (input.failure !== undefined && !failureOutcomes.includes(input.outcome)) {
    reject(
      "invalid-attempt-transition",
      "A failure reason belongs on a failed or interrupted outcome, not " + input.outcome,
    );
  }
  const { failure: previousFailure, usageLimit: _previousLimit, ...attemptRest } = attempt;
  const failure =
    input.failure ?? (failureOutcomes.includes(input.outcome) ? previousFailure : undefined);
  // A question dies with the attempt that parked it: a terminal attempt can
  // never deliver an answer, so the open card must not survive the outcome.
  // A retry wait ends the same way: an attempt that failed or was cancelled
  // after "retrying 5/5" is not still waiting to send again.
  const {
    pendingQuestion: _deadQuestion,
    harnessRetry: _endedRetry,
    ...withoutQuestion
  } = attemptRest;
  const kept = terminalOutcomes.includes(input.outcome) ? withoutQuestion : attemptRest;

  return decodeFolderlessAttempt({
    ...kept,
    outcome: input.outcome,
    updatedAt: input.updatedAt,
    ...(failure === undefined ? {} : { failure }),
    ...(input.usageLimit === undefined ? {} : { usageLimit: input.usageLimit }),
  });
}

export interface ArchiveFolderlessThreadInput {
  readonly expectedVersion: AggregateVersion;
  readonly updatedAt: UtcTimestamp;
}

export function archiveFolderlessThread(
  thread: ThreadWithoutFolder,
  input: ArchiveFolderlessThreadInput,
): ThreadWithoutFolder {
  if (thread.lifecycle !== "active") {
    reject("thread-not-active", `Cannot archive thread that is ${thread.lifecycle}`);
  }
  assertExpectedVersion(thread, input.expectedVersion);

  return decodeThreadWithoutFolder(editThread(thread, { kind: "archive" }, input.updatedAt));
}

export interface RequestFolderlessThreadDeletionInput {
  readonly expectedVersion: AggregateVersion;
  readonly updatedAt: UtcTimestamp;
}

export function requestFolderlessThreadDeletion(
  thread: ThreadWithoutFolder,
  input: RequestFolderlessThreadDeletionInput,
): ThreadWithoutFolder {
  if (thread.lifecycle === "deleting" || thread.lifecycle === "deleted") {
    reject("invalid-lifecycle", `Thread is already ${thread.lifecycle}`);
  }
  assertExpectedVersion(thread, input.expectedVersion);

  return decodeThreadWithoutFolder({
    ...thread,
    lifecycle: "deleting",
    version: nextVersion(thread.version),
    updatedAt: input.updatedAt,
  });
}
