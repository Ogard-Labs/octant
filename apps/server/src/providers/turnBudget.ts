import {
  DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MINUTES,
  DEFAULT_STALLED_TURN_LIMIT_MINUTES,
  type ProviderRuntimeEvent,
  type ShellSettings,
} from "@octant/contracts";
import { Clock, Effect } from "effect";
import { redactHostSecrets } from "../process/secretRedaction";

const MAX_LOOP_NOTICE_TOOL_NAME_LENGTH = 256;

/**
 * Redacts host secrets and applies any mode-specific sanitizer (such as Code's
 * checkout-path and thread-secret scrubber) to a provider tool name before a
 * loop notice is journaled or rendered.
 */
export function sanitizeLoopNoticeToolName(
  toolName: string,
  sanitize?: (text: string) => string,
): string {
  const scrubbed = redactHostSecrets(sanitize === undefined ? toolName : sanitize(toolName)).trim();
  if (scrubbed.length === 0) return "tool";
  const chars = Array.from(scrubbed);
  return chars.length <= MAX_LOOP_NOTICE_TOOL_NAME_LENGTH
    ? scrubbed
    : chars.slice(0, MAX_LOOP_NOTICE_TOOL_NAME_LENGTH).join("").trim() || "tool";
}

/**
 * Streaming deltas and progress ticks are unbounded by nature (one per token
 * or per tool heartbeat) and must not consume a turn's discrete event budget.
 * Only structural events — tool calls, approvals, file changes, terminal
 * events — count. A tool call's content rides beside its start and its
 * result, which already count, so it does not spend the budget twice.
 */
export function countsTowardTurnEventBudget(event: Pick<ProviderRuntimeEvent, "kind">): boolean {
  return (
    event.kind !== "text-delta" &&
    event.kind !== "reasoning-delta" &&
    event.kind !== "tool-progress" &&
    event.kind !== "tool-call-content" &&
    event.kind !== "liveness"
  );
}

/**
 * The most answered request ids a turn remembers to refuse a repeat. A turn
 * with no event budget (a tool-step limit that is off) has no end to its
 * requests, so the oldest answered ids are forgotten past this: an answered
 * request is settled, and a repeat of one that old is answered again rather
 * than letting the set grow for as long as the turn runs.
 */
export const MAX_REMEMBERED_ANSWERED_REQUESTS = 4_096;

/** The requests a turn has answered, remembered within a bound, and how many there were. */
export class AnsweredRequests {
  readonly #ids = new Set<string>();
  #count = 0;

  /** Records the answer; `false` when this request was already answered. */
  answer(requestId: string): boolean {
    if (this.#ids.has(requestId)) return false;
    this.#ids.add(requestId);
    this.#count += 1;
    for (const oldest of this.#ids) {
      if (this.#ids.size <= MAX_REMEMBERED_ANSWERED_REQUESTS) break;
      this.#ids.delete(oldest);
    }
    return true;
  }

  /** Every request answered, including those no longer remembered. */
  get count(): number {
    return this.#count;
  }
}

/**
 * The most streamed text and reasoning one turn may journal. The deltas are
 * exempt from the event budget above, and Chat and Code journal every one, so
 * without this a provider that never stops streaming grows the journal until
 * the disk fills. 32 MiB is far past any real answer (a 200,000-token context
 * is under 1 MiB of text, and Chat already keeps only the first 256 KiB of a
 * reply for the turn's own record), yet small enough that a runaway turn
 * costs a bounded, recoverable slice of the disk.
 */
export const MAX_TURN_STREAMED_OUTPUT_BYTES = 32 * 1024 * 1024;

/** The words a turn's output ends with when Octant stopped keeping it. */
export const STREAMED_OUTPUT_TRUNCATION_MARKER = "\n\n[Output truncated by Octant.]";

/** The bounded failure code a turn stopped by its streamed-output budget carries. */
export const STREAMED_OUTPUT_BUDGET_CODE = "output-budget-exceeded";

/**
 * Counts a turn's streamed text and reasoning bytes. It answers `exceeded`
 * for the first delta that would carry the turn past `limitBytes`; that delta
 * is not kept, and the runner ends the turn with the truncation marker.
 */
export function makeStreamedOutputBudget(
  limitBytes: number = MAX_TURN_STREAMED_OUTPUT_BYTES,
): (event: ProviderRuntimeEvent) => "within" | "exceeded" {
  let streamedBytes = 0;
  return (event) => {
    if (event.kind !== "text-delta" && event.kind !== "reasoning-delta") return "within";
    streamedBytes += Buffer.byteLength(event.text, "utf8");
    return streamedBytes > limitBytes ? "exceeded" : "within";
  };
}

/**
 * The provider answered the request a harness retry was waiting on: reply
 * text, reasoning, or a tool call. A retried response that only calls a tool
 * streams no text, so a tool event has to end the wait as well, or the retry
 * line would stay up through every tool the turn then runs.
 */
export function endsHarnessRetryWait(event: Pick<ProviderRuntimeEvent, "kind">): boolean {
  return (
    event.kind === "text-delta" ||
    event.kind === "reasoning-delta" ||
    event.kind === "tool-request" ||
    event.kind === "tool-start" ||
    event.kind === "tool-progress" ||
    event.kind === "tool-success" ||
    event.kind === "tool-failure"
  );
}

/**
 * Events that mark a step in the agent's work between two stretches of its
 * answer. Usage, rate limits, citations, and liveness arrive mid-sentence and
 * are not steps. Neither are reasoning and plan updates: a Responses-compatible
 * provider streams reasoning between two deltas of one message ("Hello ",
 * reasoning, "world"), and a break there split the sentence.
 */
function isAnswerStep(event: Pick<ProviderRuntimeEvent, "kind">): boolean {
  return (
    event.kind === "tool-request" ||
    event.kind === "tool-start" ||
    event.kind === "tool-progress" ||
    event.kind === "tool-success" ||
    event.kind === "tool-failure" ||
    event.kind === "file-change" ||
    event.kind === "diff" ||
    event.kind === "approval-request" ||
    event.kind === "user-input-request" ||
    event.kind === "research-started" ||
    event.kind === "research-completed" ||
    event.kind === "context-compacted"
  );
}

/**
 * Providers stream an answer as bare text deltas, and every runner joins a
 * turn's deltas into one message. Text the agent wrote after a tool step then
 * ran straight on from the text before it ("…the repository.Let me
 * understand…", seen on an ACP checkout thread in October 2026). A delta that
 * resumes the answer after a step starts a new paragraph. Codex sends its own
 * break between agent messages, and a delta that already starts on a new line
 * is left as it is.
 */
export function makeTurnTextParagraphs(): (event: ProviderRuntimeEvent) => ProviderRuntimeEvent {
  let wroteText = false;
  let stepSinceText = false;
  let endsOnNewLine = false;
  return (event) => {
    if (event.kind !== "text-delta") {
      if (wroteText && isAnswerStep(event)) stepSinceText = true;
      return event;
    }
    const resumes = stepSinceText && !endsOnNewLine && !event.text.startsWith("\n");
    const text = resumes ? `\n\n${event.text}` : event.text;
    wroteText = true;
    stepSinceText = false;
    endsOnNewLine = text.endsWith("\n");
    return resumes ? { ...event, text } : event;
  };
}

/** What decides which stalled-turn limit a turn runs under. */
export interface StalledTurnScope {
  readonly fullAccess: boolean;
  readonly strict: boolean;
}

/**
 * The stalled-turn limit the host settings ask for one turn, in milliseconds;
 * `null` when that setting is Off and no turn is cut off for silence. A turn
 * at Full access outside Strict takes the Full access limit, Off unless the
 * person set one; every other turn, and every turn under Strict, takes the
 * stalled-turn limit (Architecture: "Octant adds no restrictions of its own
 * unless Strict is on").
 */
export function stalledTurnLimitMs(
  settings: Pick<ShellSettings, "stalledTurnLimitMinutes" | "fullAccessStalledTurnLimitMinutes">,
  turn: StalledTurnScope,
): number | null {
  const minutes =
    turn.fullAccess && !turn.strict
      ? settings.fullAccessStalledTurnLimitMinutes
      : settings.stalledTurnLimitMinutes;
  return minutes === null ? null : minutes * 60_000;
}

/**
 * How long a session left running only background work is kept with no turn
 * in its thread, in milliseconds; `null` when the setting is Off.
 */
export function backgroundSessionIdleLimitMs(
  settings: Pick<ShellSettings, "backgroundSessionIdleLimitMinutes">,
): number | null {
  return settings.backgroundSessionIdleLimitMinutes === null
    ? null
    : settings.backgroundSessionIdleLimitMinutes * 60_000;
}

/** The limit a runner uses when nothing tells it the host's setting. */
export const DEFAULT_STALLED_TURN_LIMIT_MS = DEFAULT_STALLED_TURN_LIMIT_MINUTES * 60_000;

/**
 * The longest one provider tool call pauses the stalled-turn clock, in
 * milliseconds; `null` when the setting is Off and a call that never reports
 * a finish pauses the clock for as long as the turn runs.
 */
export function providerToolCallPauseLimitMs(
  settings: Pick<ShellSettings, "providerToolCallPauseLimitMinutes">,
): number | null {
  return settings.providerToolCallPauseLimitMinutes === null
    ? null
    : settings.providerToolCallPauseLimitMinutes * 60_000;
}

/** The pause bound a runner uses when nothing tells it the host's setting. */
export const DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MS =
  DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MINUTES * 60_000;

/**
 * How long a turn may process provider events before it hands the event loop
 * back. A provider that streams faster than the host journals keeps the
 * event stream non-empty, and each event resumes the turn from a promise, so
 * the work ran as one unbroken chain of microtasks: timers and incoming
 * requests, Stop among them, never ran until the provider paused (a Code
 * turn fed deltas as fast as they could be pulled starved a 50 ms timer for
 * a whole minute).
 */
export const PROVIDER_EVENT_SLICE_MS = 10;

/**
 * An effect a turn runs once per provider event. It is free until the turn
 * has held the event loop for `sliceMs`, then waits one `setImmediate` so
 * timers and pending I/O (a Stop, an approval answer) run before the next
 * event. Wall time, not the Effect clock: a test clock that never advances
 * would otherwise turn it off.
 */
export function makeEventLoopShare(
  sliceMs: number = PROVIDER_EVENT_SLICE_MS,
  now: () => number = () => performance.now(),
): Effect.Effect<void> {
  let sliceStartedAt = now();
  return Effect.suspend(() => {
    if (now() - sliceStartedAt < sliceMs) return Effect.void;
    return Effect.callback<void>((resume) => {
      const pending = setImmediate(() => {
        sliceStartedAt = now();
        resume(Effect.void);
      });
      return Effect.sync(() => clearImmediate(pending));
    });
  });
}

export interface IdleTimeout {
  /** Record activity; the idle clock restarts from now. */
  readonly touch: Effect.Effect<void>;
  /**
   * Record a provider event as activity. A tool call the runtime reports as
   * started pauses the clock until the runtime reports it finished: a long
   * build or test run inside the provider is work, and the provider says
   * nothing while it lasts. A driver that reports no start gets no pause, and
   * one call pauses the clock for no longer than the pause limit.
   */
  readonly observe: (event: ProviderRuntimeEvent) => Effect.Effect<void>;
  /** Resolves once no activity has been recorded for the configured window. */
  readonly expired: Effect.Effect<void>;
  /** App-owned work has its own deadline; it is not provider silence. */
  readonly during: <A, E, R>(activity: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>;
}

/**
 * An inactivity timeout: a turn is allowed to run for as long as the provider
 * keeps producing events, and is only cut off after `idleMs` of silence.
 * `null` is the setting turned off: it never expires. Uses the Effect clock so
 * tests can drive it deterministically.
 *
 * `providerToolCallPauseLimitMs` bounds how long one provider tool call pauses
 * the clock, counted from its start. A runtime that reports a start and never
 * the finish would otherwise hold its turn open until the person stops it.
 * Once the bound passes the clock runs again from that moment, so the turn is
 * cut off one full window of silence later, and the call's late finish still
 * counts as activity. `null` is that setting turned off: no bound.
 */
export function makeIdleTimeout(
  idleMs: number | null,
  providerToolCallPauseLimitMs: number | null = DEFAULT_PROVIDER_TOOL_CALL_PAUSE_LIMIT_MS,
): Effect.Effect<IdleTimeout> {
  return Effect.gen(function* () {
    let lastActivity = yield* Clock.currentTimeMillis;
    let activeActions = 0;
    /** Each running provider tool call's start time, by its id. */
    const runningProviderToolCalls = new Map<string, number>();
    const touch = Effect.flatMap(Clock.currentTimeMillis, (now) =>
      Effect.sync(() => {
        lastActivity = now;
      }),
    );
    const observe = (event: ProviderRuntimeEvent) =>
      touch.pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            // A repeated start keeps the first start time: the bound is on the
            // call, not on how often the runtime announces it.
            if (event.kind === "tool-start") {
              if (!runningProviderToolCalls.has(event.toolCallId))
                runningProviderToolCalls.set(event.toolCallId, lastActivity);
            } else if (event.kind === "tool-success" || event.kind === "tool-failure")
              runningProviderToolCalls.delete(event.toolCallId);
          }),
        ),
      );
    const expired =
      idleMs === null
        ? Effect.never
        : Effect.gen(function* () {
            for (;;) {
              const now = yield* Clock.currentTimeMillis;
              let paused = activeActions > 0;
              let nextCheck = idleMs;
              let quietSince = lastActivity;
              for (const startedAt of runningProviderToolCalls.values()) {
                const pauseEnds =
                  providerToolCallPauseLimitMs === null
                    ? Number.POSITIVE_INFINITY
                    : startedAt + providerToolCallPauseLimitMs;
                if (now < pauseEnds) {
                  paused = true;
                  nextCheck = Math.min(nextCheck, pauseEnds - now);
                } else quietSince = Math.max(quietSince, pauseEnds);
              }
              const remaining = idleMs - (now - quietSince);
              if (remaining <= 0 && !paused) return;
              yield* Effect.sleep(paused ? nextCheck : remaining);
            }
          });
    const during = <A, E, R>(activity: Effect.Effect<A, E, R>) =>
      Effect.acquireUseRelease(
        Effect.sync(() => {
          activeActions += 1;
        }),
        () => activity,
        () =>
          touch.pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                activeActions -= 1;
              }),
            ),
          ),
      );
    return { touch, observe, expired, during };
  });
}
