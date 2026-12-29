import type {
  ProviderFailure,
  ProviderQuestionOption,
  ProviderRuntimeEvent,
  ProviderSessionId,
  Questionnaire,
} from "@octant/contracts";
import {
  MAX_PROVIDER_CHILD_FINAL_SUMMARY,
  MAX_PROVIDER_PLAN_CHARACTERS,
  MAX_PROVIDER_TOOL_RESULT_BYTES,
  MAX_QUESTION_HEADER_LENGTH,
  OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS,
  ThreadForgeReference,
} from "@octant/contracts";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { Effect, Schema, Stream } from "effect";
import {
  activeHostRedactionSecrets,
  longestWithheldPrefix,
  redactHostSecrets,
  redactHostSecretsInJson,
  redactHostSecretsInValue,
} from "../process/secretRedaction";

/**
 * Redacts known key formats, and every value the credential broker handed
 * out or a person gave a thread, from a driver's normalized runtime events
 * and tool answers at the shared driver boundary, at every level. Tool output,
 * assistant text, reasoning, approvals, questions, citations, and tool
 * arguments pass here before any service shows, journals, or exports them, so
 * the transcript, the journal, exports, and diagnostics built from them never
 * carry the secret. Streamed `text-delta` and `reasoning-delta` chunks hold
 * back only a tail that matches a prefix of an active host secret until the
 * next chunk diverges, the kind changes, a terminal event arrives, or the
 * stream ends; an unrelated event passes through immediately as the same
 * object.
 *
 * What it does not cover: anything a runtime shows the model directly. The
 * model still sees what a runtime's own tool returned; the guard that keeps
 * files out of reach is the OS rule.
 */
/**
 * The kinds that pass through whole-value redaction. A `tool-request` is left
 * as it is: Octant runs an app tool's input exactly as asked, and redacting it
 * would change what the agent does rather than what is recorded.
 */
const REDACTED_KINDS: ReadonlySet<ProviderRuntimeEvent["kind"]> = new Set([
  "text-delta",
  "reasoning-delta",
  "tool-start",
  "tool-call-content",
  "tool-progress",
  "tool-success",
  "tool-failure",
  "file-change",
  "diff",
  "task-progress",
  "failed",
]);

/** What says which event this is and what state it reports, in Octant's own words. */
const STRUCTURE = [
  "instanceId",
  "sessionId",
  "correlationId",
  "occurredAt",
  "kind",
  "part",
  "change",
  "status",
] as const;

const isForgeReference = Schema.is(ThreadForgeReference);
const REDACTED_FALLBACK = "[redacted secret]";
const QUESTION_OPTION_LABEL_MAX_LENGTH = 512;

type StreamedDeltaEvent = Extract<
  ProviderRuntimeEvent,
  { readonly kind: "text-delta" | "reasoning-delta" }
>;

/**
 * Housekeeping and telemetry events can arrive between two streamed deltas of
 * the same text/reasoning block (for example, `liveness` on provider pings or
 * `usage` updates). Flushing the held prefix on them would emit the first half
 * of a split secret unredacted.
 */
const NON_FLUSHING_STREAM_EVENT_KINDS: ReadonlySet<ProviderRuntimeEvent["kind"]> = new Set([
  "liveness",
  "usage",
  "rate-limit-window",
  "rate-limit-bucket",
  "retrying",
  "context-compacted",
  "runtime-turn-started",
  "task-progress",
  "task-list",
  "child-agent-activity",
  "citation",
  "review-verdict",
]);

interface HeldDelta {
  readonly text: string;
  readonly template: StreamedDeltaEvent;
  readonly untouchedOriginal: boolean;
}

function flushHeldDelta(
  held: Map<string, HeldDelta>,
  sessionKey: string,
): ReadonlyArray<ProviderRuntimeEvent> {
  const pending = held.get(sessionKey);
  if (pending === undefined) return [];
  held.delete(sessionKey);
  const redacted = redactHostSecrets(pending.text);
  if (redacted.length === 0) return [];
  if (pending.untouchedOriginal && redacted === pending.template.text) {
    return [pending.template];
  }
  return [{ ...pending.template, text: redacted }];
}

function processStreamedDelta(
  held: Map<string, HeldDelta>,
  lastEmittedSequence: Map<string, number>,
  event: StreamedDeltaEvent,
): ReadonlyArray<ProviderRuntimeEvent> {
  const sessionKey = String(event.sessionId);
  let previous = held.get(sessionKey);
  const flushed: ProviderRuntimeEvent[] = [];
  let carried = "";
  if (previous !== undefined) {
    if (previous.template.kind !== event.kind) {
      flushed.push(...flushHeldDelta(held, sessionKey));
      previous = undefined;
    } else {
      carried = previous.text;
      held.delete(sessionKey);
    }
  }
  const combined = carried.length === 0 ? event.text : `${carried}${event.text}`;
  const redacted = redactHostSecrets(combined);
  const secrets = activeHostRedactionSecrets();
  let withheld = 0;
  if (secrets.length > 0 && redacted.length > 0) {
    const markerIndex = redacted.lastIndexOf(REDACTED_FALLBACK);
    const tailStart = markerIndex === -1 ? 0 : markerIndex + REDACTED_FALLBACK.length;
    // Size the lookback to the longest active secret form (URL, base64, and
    // JSON encodings of a valid 4,096-character secret exceed 4,096 chars).
    const maxHold = secrets.reduce((widest, secret) => Math.max(widest, secret.length - 1), 0);
    if (maxHold > 0) {
      const candidateTail = redacted.slice(Math.max(tailStart, redacted.length - maxHold));
      withheld = longestWithheldPrefix(candidateTail, secrets, 1, 0);
    }
  }
  if (withheld === 0) {
    const emitted =
      carried.length === 0 && redacted === event.text ? event : { ...event, text: redacted };
    return flushed.length === 0 ? [emitted] : [...flushed, emitted];
  }
  const safeLength = redacted.length - withheld;
  const tailText = redacted.slice(safeLength);
  // Never emit two output events with the same `sequence`, and never emit an
  // earlier held template out of order after a higher-sequence housekeeping
  // event has already passed through.
  const latestEmitted = lastEmittedSequence.get(sessionKey) ?? -Infinity;
  if (
    safeLength > 0 &&
    previous !== undefined &&
    previous.template.sequence !== event.sequence &&
    previous.template.sequence > latestEmitted
  ) {
    held.set(sessionKey, {
      text: tailText,
      template: event,
      untouchedOriginal: false,
    });
    return [...flushed, { ...previous.template, text: redacted.slice(0, safeLength) }];
  }
  held.set(sessionKey, {
    text: redacted,
    template: event,
    untouchedOriginal: carried.length === 0 && redacted === event.text,
  });
  return flushed;
}

function sliceToCodeUnits(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const sliced = text.slice(0, maxLength);
  const last = sliced.charCodeAt(sliced.length - 1);
  return last >= 0xd800 && last <= 0xdbff ? sliced.slice(0, -1) : sliced;
}

function redactBounded(text: string, maxLength?: number): string {
  const redacted = redactHostSecrets(text);
  if (redacted === text) return text;
  const trimmed = redacted.trim();
  const sliced =
    maxLength !== undefined && trimmed.length > maxLength
      ? sliceToCodeUnits(trimmed, maxLength)
      : trimmed;
  // Slicing an expanded "[redacted secret]" near a field's limit can land on
  // its internal space, so trim again after slicing to keep Schema.Trimmed valid.
  const bounded = sliced.trim();
  if (bounded.length > 0) return bounded;
  if (maxLength === undefined || maxLength >= REDACTED_FALLBACK.length) {
    return REDACTED_FALLBACK;
  }
  return "[redacted]".slice(0, maxLength);
}

function redactCitationUrl(url: string): string {
  const redacted = redactHostSecrets(url);
  if (redacted === url) return url;
  const candidate = redacted.replaceAll(REDACTED_FALLBACK, "redacted").trim();
  try {
    const parsed = new URL(candidate);
    if (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      parsed.username === "" &&
      parsed.password === "" &&
      candidate.length <= 2_048 &&
      redactHostSecrets(candidate) === candidate
    ) {
      return candidate;
    }
  } catch {
    // Fall through to safe redacted URL.
  }
  return "https://redacted.invalid";
}

interface RedactedQuestionOptions {
  readonly options: ReadonlyArray<ProviderQuestionOption>;
  readonly changed: boolean;
  readonly displayedToOriginal: ReadonlyMap<string, string>;
}

/**
 * Redacts question option labels while keeping every distinct choice
 * addressable back to its original provider identity. Unchanged options keep
 * their exact labels; redacted options that collide with an unchanged label or
 * with another redacted option receive a bounded numeric suffix.
 */
function redactQuestionOptions(
  options: ReadonlyArray<ProviderQuestionOption>,
): RedactedQuestionOptions {
  const base = options.map((option) => ({
    option,
    label: redactBounded(option.label, QUESTION_OPTION_LABEL_MAX_LENGTH),
    description:
      option.description === undefined ? undefined : redactBounded(option.description, 2_000),
  }));
  const reserved = new Map<string, string>();
  for (const entry of base) {
    if (entry.label === entry.option.label) {
      reserved.set(entry.label, entry.option.label);
    }
  }
  let changed = false;
  const displayedToOriginal = new Map<string, string>();
  const redactedOptions = base.map(({ option, label: baseLabel, description }) => {
    let label = baseLabel;
    if (baseLabel !== option.label) {
      const existing = reserved.get(label);
      if (existing !== undefined && existing !== option.label) {
        for (let count = 2; ; count += 1) {
          const suffix = ` (${String(count)})`;
          const prefix = sliceToCodeUnits(
            baseLabel,
            QUESTION_OPTION_LABEL_MAX_LENGTH - suffix.length,
          ).trimEnd();
          const candidate = prefix.length > 0 ? `${prefix}${suffix}` : `[redacted]${suffix}`;
          const takenBy = reserved.get(candidate);
          if (takenBy === undefined || takenBy === option.label) {
            label = candidate;
            break;
          }
        }
      }
      reserved.set(label, option.label);
      displayedToOriginal.set(label, option.label);
    }
    if (label === option.label && description === option.description) return option;
    changed = true;
    return {
      label,
      ...(description === undefined ? {} : { description }),
    };
  });
  return { options: redactedOptions, changed, displayedToOriginal };
}

type UserInputRequestEvent = Extract<ProviderRuntimeEvent, { readonly kind: "user-input-request" }>;

function redactUserInputRequestEvent(event: UserInputRequestEvent): {
  readonly event: UserInputRequestEvent;
  readonly displayedToOriginal: ReadonlyMap<string, string>;
} {
  const prompt = redactBounded(event.prompt);
  const {
    options,
    changed: optionsChanged,
    displayedToOriginal,
  } = redactQuestionOptions(event.options);
  const questionnaire =
    event.questionnaire === undefined ? undefined : redactQuestionnaire(event.questionnaire);
  if (prompt === event.prompt && !optionsChanged && questionnaire === event.questionnaire) {
    return { event, displayedToOriginal };
  }
  return {
    event: {
      ...event,
      prompt,
      options,
      ...(questionnaire === undefined ? {} : { questionnaire }),
    },
    displayedToOriginal,
  };
}

function isTerminalRuntimeEvent(event: ProviderRuntimeEvent): boolean {
  return (
    event.kind === "completed" ||
    event.kind === "failed" ||
    event.kind === "interrupted" ||
    event.kind === "waiting"
  );
}

function redactAnswerFailure(
  failure: ProviderFailure,
  translated: string | undefined,
): ProviderFailure {
  const withoutOriginal =
    translated !== undefined && translated.length > 0 && failure.message.includes(translated)
      ? failure.message.replaceAll(translated, REDACTED_FALLBACK)
      : failure.message;
  const message = redactBounded(withoutOriginal);
  return message === failure.message ? failure : { ...failure, message };
}

function redactQuestionnaire(questionnaire: Questionnaire): Questionnaire {
  let changed = false;
  const questions = questionnaire.questions.map((question) => {
    const header =
      question.header === undefined
        ? undefined
        : redactBounded(question.header, MAX_QUESTION_HEADER_LENGTH);
    const prompt = redactBounded(question.prompt, 1_024);
    let optionsChanged = false;
    const options = question.options.map((option) => {
      const label = redactBounded(option.label, 256);
      const description =
        option.description === undefined ? undefined : redactBounded(option.description, 512);
      if (label === option.label && description === option.description) return option;
      optionsChanged = true;
      return {
        ...option,
        label,
        ...(description === undefined ? {} : { description }),
      };
    });
    if (header === question.header && prompt === question.prompt && !optionsChanged) {
      return question;
    }
    changed = true;
    return {
      ...question,
      ...(header === undefined ? {} : { header }),
      prompt,
      options,
    };
  });
  return changed ? { ...questionnaire, questions } : questionnaire;
}

function redactTargetedRuntimeEvent(event: ProviderRuntimeEvent): ProviderRuntimeEvent {
  switch (event.kind) {
    case "outside-content-read": {
      if (event.target === undefined) return event;
      const target = redactBounded(event.target, 1_024);
      return target === event.target ? event : { ...event, target };
    }
    case "outside-content-result": {
      const text = redactHostSecrets(event.text);
      if (text === event.text) return event;
      const bounded =
        text.length > OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS
          ? text.slice(0, OUTSIDE_CONTENT_RESULT_MAX_CHARACTERS)
          : text;
      return { ...event, text: bounded.length === 0 ? "[redacted secret]" : bounded };
    }
    case "child-agent-activity": {
      const task = event.task === undefined ? undefined : redactBounded(event.task, 1_024);
      const summary = redactBounded(event.summary);
      const finalSummary =
        event.finalSummary === undefined
          ? undefined
          : redactBounded(event.finalSummary, MAX_PROVIDER_CHILD_FINAL_SUMMARY);
      if (task === event.task && summary === event.summary && finalSummary === event.finalSummary) {
        return event;
      }
      return {
        ...event,
        ...(task === undefined ? {} : { task }),
        summary,
        ...(finalSummary === undefined ? {} : { finalSummary }),
      };
    }
    case "approval-request": {
      const action = redactBounded(event.action);
      const description = redactBounded(event.description);
      const sessionDescription =
        event.sessionDescription === undefined
          ? undefined
          : redactBounded(event.sessionDescription);
      const plan =
        event.levelChange?.plan === undefined
          ? undefined
          : redactHostSecrets(event.levelChange.plan).slice(0, MAX_PROVIDER_PLAN_CHARACTERS);
      const levelChanged = event.levelChange !== undefined && plan !== event.levelChange.plan;
      if (
        action === event.action &&
        description === event.description &&
        sessionDescription === event.sessionDescription &&
        !levelChanged
      ) {
        return event;
      }
      return {
        ...event,
        action,
        description,
        ...(sessionDescription === undefined ? {} : { sessionDescription }),
        ...(event.levelChange === undefined
          ? {}
          : {
              levelChange: {
                kind: event.levelChange.kind,
                ...(plan === undefined ? {} : { plan }),
              },
            }),
      };
    }
    case "review-verdict": {
      const argument =
        event.argument === undefined ? undefined : redactBounded(event.argument, 1_024);
      const reason = event.reason === undefined ? undefined : redactBounded(event.reason, 280);
      if (argument === event.argument && reason === event.reason) return event;
      return {
        ...event,
        ...(argument === undefined ? {} : { argument }),
        ...(reason === undefined ? {} : { reason }),
      };
    }
    case "user-input-offer":
      // A suggested reply is sent exactly as shown. Never translate a
      // redacted choice back to an original that the person did not see.
      return {
        ...event,
        questions: event.questions.map(({ prompt, options }) => ({
          prompt: redactBounded(prompt, 1024),
          options: [...new Set(options.map((label) => redactBounded(label, 256)))],
        })),
      };
    case "user-input-request":
      return redactUserInputRequestEvent(event).event;
    case "citation": {
      const sourceTitle = redactBounded(event.sourceTitle, 512);
      const sourceUrl = redactCitationUrl(event.sourceUrl);
      const snippet =
        event.snippet === undefined ? undefined : redactHostSecrets(event.snippet).slice(0, 4_096);
      if (
        sourceTitle === event.sourceTitle &&
        sourceUrl === event.sourceUrl &&
        snippet === event.snippet
      ) {
        return event;
      }
      return {
        ...event,
        sourceTitle,
        sourceUrl,
        ...(snippet === undefined ? {} : { snippet }),
      };
    }
    case "research-started": {
      const query = redactBounded(event.query, 2_048);
      return query === event.query ? event : { ...event, query };
    }
    case "interrupted":
    case "waiting": {
      const message = redactBounded(event.message);
      return message === event.message ? event : { ...event, message };
    }
    default:
      return event;
  }
}

export function redactProviderRuntimeEvent(event: ProviderRuntimeEvent): ProviderRuntimeEvent {
  if (!REDACTED_KINDS.has(event.kind)) return redactTargetedRuntimeEvent(event);
  const redacted = redactHostSecretsInValue(event);
  if (redacted === event) return event;
  // A password can be a word Octant uses ("completed"). Those stay; anything
  // else that carries it is replaced.
  const structure = STRUCTURE.filter((key) => key in event).map((key) => [
    key,
    Reflect.get(event, key),
  ]);
  const shown = { ...redacted, ...Object.fromEntries(structure) } as ProviderRuntimeEvent;
  if (event.kind === "failed" && shown.kind === "failed") {
    const { category, reason, diagnostic, usageLimit } = event.failure;
    return {
      ...shown,
      failure: {
        ...shown.failure,
        category,
        ...(reason === undefined ? {} : { reason }),
        ...(diagnostic === undefined ? {} : { diagnostic }),
        ...(usageLimit === undefined ? {} : { usageLimit }),
      },
    };
  }
  if (
    (event.kind !== "tool-success" && event.kind !== "tool-failure") ||
    (shown.kind !== "tool-success" && shown.kind !== "tool-failure")
  ) {
    return shown;
  }
  const { forgeReferences, ...rest } = shown;
  // A name that carried the secret names nothing once it is replaced.
  const readable = (forgeReferences ?? []).flatMap((reference, index) => {
    const { forge, kind, action } = event.forgeReferences?.[index] ?? reference;
    const kept: unknown = { ...reference, forge, kind, action };
    if (isForgeReference(kept)) return [kept];
    // Its address only helps to find it; the rest still names it.
    if (!("url" in reference)) return [];
    const { url: _url, ...rest } = reference;
    const named: unknown = { ...rest, forge, kind, action };
    return isForgeReference(named) ? [named] : [];
  });
  return readable.length === 0 ? rest : { ...rest, forgeReferences: readable };
}

export function redactProviderRuntimeSecrets(driver: ProviderDriver): ProviderDriver {
  return {
    ...driver,
    acquire: (input) =>
      Effect.gen(function* () {
        const connection = yield* driver.acquire(input);
        // Private displayed-label -> original-label translation for pending
        // user-input requests whose option labels changed under redaction.
        // Cleared as soon as answered, when the turn ends, when the session
        // stops, or when the connection scope closes.
        const pendingQuestionAnswers = new Map<string, Map<string, ReadonlyMap<string, string>>>();
        const answeredQuestionIds = new Map<string, Set<string>>();
        const clearSession = (sessionId: ProviderSessionId): void => {
          const key = String(sessionId);
          pendingQuestionAnswers.delete(key);
          answeredQuestionIds.delete(key);
        };
        const clearQuestion = (sessionId: ProviderSessionId, requestId: string): void => {
          const key = String(sessionId);
          const sessionQuestions = pendingQuestionAnswers.get(key);
          if (sessionQuestions === undefined || !sessionQuestions.delete(requestId)) return;
          if (sessionQuestions.size === 0) pendingQuestionAnswers.delete(key);
          let answered = answeredQuestionIds.get(key);
          if (answered === undefined) {
            answered = new Set();
            answeredQuestionIds.set(key, answered);
          }
          answered.add(requestId);
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            pendingQuestionAnswers.clear();
            answeredQuestionIds.clear();
          }),
        );

        const observeEvent = (event: ProviderRuntimeEvent): ProviderRuntimeEvent => {
          if (isTerminalRuntimeEvent(event)) {
            clearSession(event.sessionId);
          }
          if (event.kind === "user-input-request") {
            const { event: redacted, displayedToOriginal } = redactUserInputRequestEvent(event);
            if (displayedToOriginal.size > 0) {
              const sessionKey = String(event.sessionId);
              if (!answeredQuestionIds.get(sessionKey)?.has(event.requestId)) {
                let sessionQuestions = pendingQuestionAnswers.get(sessionKey);
                if (sessionQuestions === undefined) {
                  sessionQuestions = new Map();
                  pendingQuestionAnswers.set(sessionKey, sessionQuestions);
                }
                if (!sessionQuestions.has(event.requestId)) {
                  sessionQuestions.set(event.requestId, displayedToOriginal);
                }
              }
            }
            return redacted;
          }
          return redactProviderRuntimeEvent(event);
        };

        const forceStop = connection.forceStop;
        return {
          ...connection,
          subscribe: connection.subscribe.pipe(
            Effect.map((events) =>
              Stream.suspend(() => {
                const held = new Map<string, HeldDelta>();
                const lastEmittedSequence = new Map<string, number>();
                const emitOrdered = (
                  emitted: ReadonlyArray<ProviderRuntimeEvent>,
                ): ReadonlyArray<ProviderRuntimeEvent> => {
                  let changed = false;
                  const ordered = emitted.map((item) => {
                    const key = String(item.sessionId);
                    const previous = lastEmittedSequence.get(key) ?? 0;
                    if (item.sequence > previous) {
                      lastEmittedSequence.set(key, item.sequence);
                      return item;
                    }
                    const nextSequence = previous + 1;
                    lastEmittedSequence.set(key, nextSequence);
                    changed = true;
                    return { ...item, sequence: nextSequence };
                  });
                  return changed ? ordered : emitted;
                };
                const flushAll = (): ReadonlyArray<ProviderRuntimeEvent> => {
                  const pending: ProviderRuntimeEvent[] = [];
                  for (const key of held.keys()) pending.push(...flushHeldDelta(held, key));
                  return emitOrdered(pending);
                };
                return events.pipe(
                  Stream.map((event): ReadonlyArray<ProviderRuntimeEvent> => {
                    if (event.kind === "text-delta" || event.kind === "reasoning-delta") {
                      return emitOrdered(processStreamedDelta(held, lastEmittedSequence, event));
                    }
                    if (NON_FLUSHING_STREAM_EVENT_KINDS.has(event.kind)) {
                      return emitOrdered([observeEvent(event)]);
                    }
                    const flushed = flushHeldDelta(held, String(event.sessionId));
                    const observed = observeEvent(event);
                    return emitOrdered(flushed.length === 0 ? [observed] : [...flushed, observed]);
                  }),
                  Stream.flattenIterable,
                  Stream.concat(Stream.suspend(() => Stream.fromIterable(flushAll()))),
                );
              }),
            ),
          ),
          start: (startInput) =>
            Effect.sync(() => clearSession(startInput.sessionId)).pipe(
              Effect.andThen(() => connection.start(startInput)),
            ),
          resume: (resumeInput) =>
            Effect.sync(() => clearSession(resumeInput.sessionId)).pipe(
              Effect.andThen(() => connection.resume(resumeInput)),
            ),
          interrupt: (sessionId) =>
            connection
              .interrupt(sessionId)
              .pipe(Effect.tap(() => Effect.sync(() => clearSession(sessionId)))),
          stop: (sessionId) =>
            connection
              .stop(sessionId)
              .pipe(Effect.ensuring(Effect.sync(() => clearSession(sessionId)))),
          ...(forceStop === undefined
            ? {}
            : {
                forceStop: (sessionId) =>
                  forceStop(sessionId).pipe(
                    Effect.ensuring(Effect.sync(() => clearSession(sessionId))),
                  ),
              }),
          answerUserInput: (answer) =>
            Effect.suspend(() => {
              const sessionKey = String(answer.sessionId);
              const translated = pendingQuestionAnswers
                .get(sessionKey)
                ?.get(answer.requestId)
                ?.get(answer.answer);
              const forwarded =
                translated === undefined ? answer : { ...answer, answer: translated };
              return connection.answerUserInput(forwarded).pipe(
                Effect.tap(() =>
                  Effect.sync(() => clearQuestion(answer.sessionId, answer.requestId)),
                ),
                Effect.tapError((failure) =>
                  Effect.sync(() => {
                    if (failure.category !== "invalid-configuration") {
                      clearQuestion(answer.sessionId, answer.requestId);
                    }
                  }),
                ),
                Effect.mapError((failure) => redactAnswerFailure(failure, translated)),
              );
            }),
          answerTool: (answer) => {
            const resultJson = redactHostSecretsInJson(
              answer.resultJson,
              MAX_PROVIDER_TOOL_RESULT_BYTES,
            );
            return connection.answerTool(
              resultJson === answer.resultJson ? answer : { ...answer, resultJson },
            );
          },
        };
      }),
  };
}
