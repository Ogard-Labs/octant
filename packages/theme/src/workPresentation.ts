import {
  ASK_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
  type StatusPresentation,
} from "./statusPresentation";

/**
 * The rest of the state table: the groups a list of work is cut into, and the
 * states of a run (a subagent, a coordinator's worker, a workflow or a routine
 * run). It takes every shared state from the thread table, so a run cannot be
 * Working in one colour and a thread in another.
 */

/** What a list calls a group of threads, keyed as the domain's board policy names it. */
export const WORK_GROUP_PRESENTATION = {
  // A row in the group says Input or Permission; the group says who has to act.
  "needs-you": { ...ASK_PRESENTATION["user-input"], label: "Needs you" },
  working: THREAD_STATUS_PRESENTATION.working,
  finished: THREAD_STATUS_PRESENTATION.unread,
  waiting: THREAD_STATUS_PRESENTATION.waiting,
  paused: { tone: "neutral", glyph: "pause", label: "Paused" },
  done: THREAD_STATUS_PRESENTATION.done,
} as const satisfies Readonly<Record<string, StatusPresentation>>;

/**
 * Where a run stands. A run ends Finished, Failed, Cancelled, Interrupted,
 * Stopped or Skipped; it is never Settled, which is said of a thread.
 */
export const RUN_STATUS_PRESENTATION = {
  // Nothing runs yet: it waits for its turn, not for the person.
  queued: { tone: "neutral", glyph: "clock", label: "Queued" },
  starting: { ...THREAD_STATUS_PRESENTATION.working, label: "Starting" },
  running: THREAD_STATUS_PRESENTATION.working,
  waiting: THREAD_STATUS_PRESENTATION.waiting,
  paused: WORK_GROUP_PRESENTATION.paused,
  // The host paused it and only the person's answer lets it go on.
  held: { tone: "held", glyph: "pause", label: "Paused" },
  completed: THREAD_STATUS_PRESENTATION.unread,
  failed: THREAD_STATUS_PRESENTATION.failed,
  interrupted: { ...THREAD_STATUS_PRESENTATION.failed, label: "Interrupted" },
  // The person's own choice, so nothing went wrong.
  cancelled: { tone: "neutral", glyph: "x-circle", label: "Cancelled" },
  stopped: { tone: "neutral", glyph: "x-circle", label: "Stopped" },
  skipped: { tone: "neutral", glyph: "minus", label: "Skipped" },
} as const satisfies Readonly<Record<string, StatusPresentation>>;
export type RunPresentationState = keyof typeof RUN_STATUS_PRESENTATION;

/**
 * Where a coordinator's worker stands. It is a thread, so it says what a thread
 * says, and beside it that its pull request is open, that it was settled, or
 * that nothing runs and nothing is new. A worker whose latest turn failed says
 * so in every list, as its report does.
 */
export const WORKER_STATE_PRESENTATION = {
  "needs-you": WORK_GROUP_PRESENTATION["needs-you"],
  working: WORK_GROUP_PRESENTATION.working,
  finished: WORK_GROUP_PRESENTATION.finished,
  failed: THREAD_STATUS_PRESENTATION.failed,
  idle: { tone: "neutral", glyph: "dot", label: "Idle" },
  "in-review": { tone: "neutral", glyph: "pull-request", label: "In review" },
  settled: { tone: "neutral", glyph: "check", label: "Settled" },
} as const satisfies Readonly<Record<string, StatusPresentation>>;
export type WorkerPresentationState = keyof typeof WORKER_STATE_PRESENTATION;
