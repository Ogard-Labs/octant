import type { ProviderRuntimeEvent, Questionnaire } from "@octant/contracts";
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
  redactHostSecrets,
  redactHostSecretsInJson,
  redactHostSecretsInValue,
} from "../process/secretRedaction";

/**
 * Redacts known key formats, and every value the credential broker handed
 * out, from a driver's normalized runtime events and tool answers at the
 * shared driver boundary, at every level. Tool output, assistant text,
 * approvals, questions, citations, and tool arguments pass here before any
 * service shows, journals, or exports them, so the transcript, the journal,
 * exports, and diagnostics built from them never carry the secret. An event
 * with nothing to redact passes through as the same object.
 *
 * What it does not cover: a secret split across two streamed text chunks,
 * and anything a runtime shows the model directly. The model still sees what
 * a runtime's own tool returned; the guard that keeps files out of reach is
 * the OS rule.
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

function redactBounded(text: string, maxLength?: number): string {
  const redacted = redactHostSecrets(text);
  if (redacted === text) return text;
  const trimmed = redacted.trim();
  const safe = trimmed.length === 0 ? "[redacted secret]" : trimmed;
  return maxLength !== undefined && safe.length > maxLength ? safe.slice(0, maxLength) : safe;
}

function redactCitationUrl(url: string): string {
  const redacted = redactHostSecrets(url);
  if (redacted === url) return url;
  const candidate = redacted.replaceAll("[redacted secret]", "redacted");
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
      const plan =
        event.levelChange?.plan === undefined
          ? undefined
          : redactHostSecrets(event.levelChange.plan).slice(0, MAX_PROVIDER_PLAN_CHARACTERS);
      const levelChanged = event.levelChange !== undefined && plan !== event.levelChange.plan;
      if (action === event.action && description === event.description && !levelChanged) {
        return event;
      }
      return {
        ...event,
        action,
        description,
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
    case "user-input-request": {
      const prompt = redactBounded(event.prompt);
      let optionsChanged = false;
      const options = event.options.map((option) => {
        const label = redactBounded(option.label, 512);
        const description =
          option.description === undefined ? undefined : redactBounded(option.description, 2_000);
        if (label === option.label && description === option.description) return option;
        optionsChanged = true;
        return {
          label,
          ...(description === undefined ? {} : { description }),
        };
      });
      const questionnaire =
        event.questionnaire === undefined ? undefined : redactQuestionnaire(event.questionnaire);
      if (prompt === event.prompt && !optionsChanged && questionnaire === event.questionnaire) {
        return event;
      }
      return {
        ...event,
        prompt,
        options,
        ...(questionnaire === undefined ? {} : { questionnaire }),
      };
    }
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
      driver.acquire(input).pipe(
        Effect.map((connection) => ({
          ...connection,
          subscribe: connection.subscribe.pipe(
            Effect.map((events) => events.pipe(Stream.map(redactProviderRuntimeEvent))),
          ),
          answerTool: (answer) => {
            const resultJson = redactHostSecretsInJson(
              answer.resultJson,
              MAX_PROVIDER_TOOL_RESULT_BYTES,
            );
            return connection.answerTool(
              resultJson === answer.resultJson ? answer : { ...answer, resultJson },
            );
          },
        })),
      ),
  };
}
