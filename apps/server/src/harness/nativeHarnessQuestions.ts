import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { Schema } from "effect";
import { validateQuestionnaireAnswer } from "@octant/domain";
import {
  QuestionnaireAnswerText,
  type EventActor,
  type HarnessQuestionFile,
  decodeNativeHarnessQuestion,
  decodeNativeHarnessQuestionId,
  decodeUtcTimestamp,
  type NativeHarnessQuestion,
  type Questionnaire,
  type NativeHarnessQuestionId,
  type ThreadRoute,
  type ProjectId,
  type NativeHarnessSlotCandidate,
  type NativeHarnessInteractionSource,
} from "@octant/contracts";
import { whileAwaitingToolApproval } from "../toolEffects/toolEffectLedger";
import { prepareQuestionFiles, type PreparedQuestionFiles } from "./questionFiles";
import type { NativeHarnessSessionStore } from "./nativeHarnessSessionStore";

const isAnswerText = Schema.is(QuestionnaireAnswerText);

/**
 * Under Strict, at most this many harness questions wait for a person at once
 * across the whole host; past it a Strict thread's question is refused at
 * once and nothing is journaled. Outside Strict there is no cap: a question
 * waits until it is answered or its turn stops, and stopping the turn is how
 * a lead or child that keeps asking is ended. The cap protects no hard line,
 * so it is one of Octant's own limits (maintainer decision, 2026-11-26).
 */
export const MAX_WAITING_NATIVE_HARNESS_QUESTIONS = 32;

/** How an asked, journaled question settles. */
type SettledQuestionOutcome =
  | { readonly status: "answered"; readonly answer: string; readonly files?: PreparedQuestionFiles }
  | { readonly status: "cancelled" };

/** A question refused before it was asked; nothing was journaled for it. */
type RefusedQuestionOutcome = { readonly status: "too-many-waiting" };

export type NativeHarnessQuestionOutcome = SettledQuestionOutcome | RefusedQuestionOutcome;

interface Waiter {
  readonly threadId: string;
  readonly questionnaire?: Questionnaire;
  readonly imageMediaTypes?: readonly string[];
  readonly filesCurrent?: () => boolean;
  readonly readsImages?: () => boolean;
  /** The question asks for a secret; only a secret answer settles it. */
  readonly secret?: true;
  readonly resolve: (outcome: SettledQuestionOutcome, actor?: EventActor) => void;
  /**
   * Settles the question as cancelled whatever the journal does: for an asker
   * nothing else will release, because its call was aborted or its thread
   * withdrawn.
   */
  readonly release: () => void;
  readonly onAbort: () => void;
  readonly signal: AbortSignal | undefined;
}

export interface NativeHarnessQuestionStoreOptions {
  readonly sessions: Pick<
    NativeHarnessSessionStore,
    "ensure" | "askQuestion" | "settleQuestion" | "read"
  >;
  readonly uuid: () => string;
  readonly clock: () => string;
  /**
   * Whether the thread runs under Strict, which alone caps how many
   * questions wait. Absent, every thread is held to the cap.
   */
  readonly strict?: (threadId: string) => boolean;
  /**
   * Told when a question is asked on a thread, so a mode with its own inline
   * question surface (Code) can show it there as well.
   */
  readonly onAsked?: (input: {
    readonly threadId: string;
    readonly mode: ThreadRoute;
    readonly question: NativeHarnessQuestion;
  }) => void;
  /**
   * Told when an asked question settles however it settled, so a surface
   * that showed it (Code's inline question) stops listing it.
   */
  readonly onSettled?: (input: { readonly threadId: string; readonly questionId: string }) => void;
}

/**
 * The questions a lead has asked and not yet had answered. Asking journals
 * the question on the session and blocks the tool call; an answer from any
 * surface settles it and unblocks the model. An unanswered question waits:
 * a lapse would hand the model a refusal the person never gave. One that
 * outlives its turn (the ask's abort signal) is settled as cancelled.
 */
export class NativeHarnessQuestionStore {
  readonly #options: NativeHarnessQuestionStoreOptions;
  readonly #waiters = new Map<string, Waiter>();

  constructor(options: NativeHarnessQuestionStoreOptions) {
    this.#options = options;
  }

  ask(input: {
    readonly threadId: string;
    readonly mode: ThreadRoute;
    readonly projectId?: ProjectId | undefined;
    readonly lead: NativeHarnessSlotCandidate;
    readonly source?: NativeHarnessInteractionSource;
    readonly prompt: string;
    readonly questionnaire?: Questionnaire;
    readonly options: ReadonlyArray<string>;
    /** File delivery is available only to a live managed question from a lead. */
    readonly imageMediaTypes?: readonly string[];
    readonly filesCurrent?: () => boolean;
    readonly readsImages?: () => boolean;
    /**
     * A subagent's provider asks for a secret: the answer comes back to the
     * asker in memory and the journal records only that it was given.
     */
    readonly secret?: true;
    readonly signal?: AbortSignal | undefined;
  }): Promise<
    | (SettledQuestionOutcome & { readonly questionId: NativeHarnessQuestionId })
    | RefusedQuestionOutcome
  > {
    if (
      this.#options.strict?.(input.threadId) !== false &&
      this.#waiters.size >= MAX_WAITING_NATIVE_HARNESS_QUESTIONS
    ) {
      return Promise.resolve({ status: "too-many-waiting" });
    }
    this.#options.sessions.ensure({
      threadId: input.threadId,
      mode: input.mode,
      projectId: input.projectId,
      leadSlotId: "default" as never,
      lead: input.lead,
    });
    const questionId = decodeNativeHarnessQuestionId(this.#options.uuid());
    const askedAt = decodeUtcTimestamp(this.#options.clock());
    const readsImages =
      input.mode !== THREAD_ROUTE.text &&
      input.source === undefined &&
      input.secret !== true &&
      input.questionnaire?.questions.some((question) => question.allowCustom !== false)
        ? input.readsImages
        : undefined;
    const acceptsImages = readsImages?.() === true;
    const question = decodeNativeHarnessQuestion({
      ...(readsImages === undefined
        ? {}
        : { attachmentKinds: acceptsImages ? ["text", "image"] : ["text"] }),
      ...(acceptsImages && input.imageMediaTypes !== undefined
        ? { imageMediaTypes: input.imageMediaTypes }
        : {}),
      id: questionId,
      ...(input.source === undefined ? {} : { source: input.source }),
      prompt: input.prompt,
      ...(input.questionnaire === undefined ? {} : { questionnaire: input.questionnaire }),
      options: input.options,
      ...(input.secret === true ? { secret: true } : {}),
      status: "pending",
      askedAt,
    });
    this.#options.sessions.askQuestion(input.threadId, question);
    try {
      this.#options.onAsked?.({ threadId: input.threadId, mode: input.mode, question });
    } catch {
      // A surface that cannot show the question does not stop it being asked.
    }
    // A question is the call's own ask and changes nothing, so while it waits
    // the call's record says nothing ran and a restart asks it again.
    return whileAwaitingToolApproval(() =>
      this.#wait(
        input,
        questionId,
        readsImages === undefined ? undefined : () => acceptsImages && readsImages(),
      ),
    );
  }

  #wait(
    input: {
      readonly threadId: string;
      readonly questionnaire?: Questionnaire;
      readonly secret?: true;
      readonly imageMediaTypes?: readonly string[];
      readonly filesCurrent?: () => boolean;
      readonly signal?: AbortSignal | undefined;
    },
    questionId: NativeHarnessQuestionId,
    readsImages: (() => boolean) | undefined,
  ): Promise<SettledQuestionOutcome & { readonly questionId: NativeHarnessQuestionId }> {
    return new Promise((resolve) => {
      let settling = false;
      const settle = (outcome: SettledQuestionOutcome, actor?: EventActor, aborted = false) => {
        const waiter = this.#waiters.get(String(questionId));
        if (waiter === undefined || settling) return;
        settling = true;
        // Journaled while the waiter still stands: a settlement that throws
        // leaves the question waiting and answerable, never an asker that
        // nothing can release. A secret answer goes back to the asker alone;
        // the journal keeps only that the question was answered.
        try {
          this.#options.sessions.settleQuestion(
            input.threadId,
            questionId,
            outcome.status !== "answered"
              ? outcome
              : input.secret === true
                ? { status: "answered" }
                : {
                    status: "answered",
                    answer: outcome.answer,
                    answerAttachments: outcome.files?.receipts,
                  },
            actor,
          );
        } catch (error) {
          // The call that asked is gone, and its abort fires once: kept
          // waiting, the asker would never be released. The journal still
          // shows the question pending, as after a restart, and an answer
          // can settle it there.
          if (!aborted) throw error;
        } finally {
          settling = false;
        }
        this.#waiters.delete(String(questionId));
        waiter.signal?.removeEventListener("abort", waiter.onAbort);
        try {
          this.#options.onSettled?.({ threadId: input.threadId, questionId: String(questionId) });
        } catch {
          // A surface that cannot withdraw its copy does not stop the settlement.
        }
        resolve({ ...outcome, questionId });
      };
      const waiter: Waiter = {
        threadId: input.threadId,
        ...(input.questionnaire === undefined ? {} : { questionnaire: input.questionnaire }),
        ...(input.secret === true ? { secret: true } : {}),
        ...(readsImages === undefined ? {} : { readsImages }),
        ...(input.filesCurrent === undefined ? {} : { filesCurrent: input.filesCurrent }),
        ...(input.imageMediaTypes === undefined ? {} : { imageMediaTypes: input.imageMediaTypes }),
        resolve: settle,
        release: () => settle({ status: "cancelled" }, undefined, true),
        onAbort: () => settle({ status: "cancelled" }, undefined, true),
        signal: input.signal,
      };
      this.#waiters.set(String(questionId), waiter);
      if (input.signal?.aborted) {
        waiter.onAbort();
        return;
      }
      input.signal?.addEventListener("abort", waiter.onAbort, { once: true });
    });
  }

  /**
   * The questions a tool call is blocked on right now. A cancelled question,
   * or one lost to a restart, has no waiter and is not here.
   */
  waiting(): ReadonlyArray<{ readonly threadId: string; readonly questionId: string }> {
    return [...this.#waiters].map(([questionId, waiter]) => ({
      threadId: waiter.threadId,
      questionId,
    }));
  }

  /** Whether a pending question with this id belongs to the thread. */
  owns(threadId: string, questionId: string): boolean {
    return this.#waiters.get(questionId)?.threadId === threadId;
  }

  answer(
    threadId: string,
    questionId: string,
    answer: string,
    /** Who answered, as the route resolved it; absent means the person at this host. */
    actor?: EventActor,
    /**
     * The answer is a secret question's, held in memory only. A secret answer
     * settles only a question that asked for one, and such a question takes
     * no other answer (`invalid-answer` either way).
     */
    secret?: true,
    attachments?: readonly HarnessQuestionFile[],
  ): "answered" | "question-not-found" | "already-settled" | "invalid-answer" {
    // Decoded as the journal will decode it, before anything settles; a
    // secret is a plain string the asker checks.
    if (secret !== true && !isAnswerText(answer)) return "invalid-answer";
    const waiter = this.#waiters.get(questionId);
    if (waiter === undefined || waiter.threadId !== threadId) {
      const stored = this.#options.sessions
        .read(threadId)
        ?.questions.find((question) => String(question.id) === questionId);
      if (
        stored !== undefined &&
        stored.status === "pending" &&
        (stored.secret === true) !== (secret === true)
      )
        return "invalid-answer";
      // No asker waits to take a secret in memory, and the journal would
      // never hold it, so there is nothing to answer.
      if (
        stored?.status === "pending" &&
        (stored.questionnaire !== undefined || stored.secret === true)
      )
        return "question-not-found";
      if (attachments !== undefined && stored?.status === "pending") return "invalid-answer";
      // No turn is waiting (a restart, say); the journaled question can still
      // take the answer, and that is an answer, not a refusal.
      const settled = this.#options.sessions.settleQuestion(
        threadId,
        questionId as never,
        { status: "answered", answer },
        actor,
      );
      return typeof settled === "string" ? settled : "answered";
    }
    if ((waiter.secret === true) !== (secret === true)) return "invalid-answer";
    const validated =
      waiter.questionnaire === undefined
        ? undefined
        : validateQuestionnaireAnswer(waiter.questionnaire, answer);
    if (validated?.status === "invalid") return "invalid-answer";
    if (attachments !== undefined) {
      if (
        validated === undefined ||
        waiter.readsImages === undefined ||
        waiter.filesCurrent?.() === false
      )
        return "invalid-answer";
      const files = prepareQuestionFiles(attachments, {
        threadId,
        requestId: questionId,
        response: validated.response,
        readsImages: waiter.readsImages,
        imageMediaTypes: waiter.imageMediaTypes,
        uuid: this.#options.uuid,
      });
      if (files === undefined) return "invalid-answer";
      waiter.resolve({ status: "answered", answer, files }, actor);
    } else {
      waiter.resolve({ status: "answered", answer }, actor);
    }
    return "answered";
  }

  /**
   * Settles as cancelled what a thread still waits on, when it is archived or
   * deleted. Its turn may still be running, parked on this very wait, and
   * nothing else would ever release the slot.
   */
  withdrawThread(threadId: string): void {
    // Released as an abort is: a journal that refuses one cancellation neither
    // leaves that asker waiting nor skips the thread's other waiters.
    for (const waiter of Array.from(this.#waiters.values())) {
      if (waiter.threadId === threadId) waiter.release();
    }
  }
}
