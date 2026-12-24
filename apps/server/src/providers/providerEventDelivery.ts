import type { ProviderFailure, ProviderRuntimeEvent } from "@octant/contracts";
import type { ProviderConnection } from "@octant/provider-sdk/driver";
import { Effect, Fiber, Scope, Stream } from "effect";
import type { TurnEndSummary } from "../metrics/turnEnd";
import { heldTurnContext } from "./heldTurnContext";

/**
 * A waiting result ends the current turn, even when the provider keeps the
 * session open. Any follow-up belongs to the next turn on that session.
 */
export function isTerminalTurnEvent(event: Pick<ProviderRuntimeEvent, "kind">): boolean {
  return (
    event.kind === "completed" ||
    event.kind === "interrupted" ||
    event.kind === "failed" ||
    event.kind === "waiting"
  );
}

/**
 * A Stop can arrive after a runner builds its race but before the watcher
 * runs. Check the signal at subscription time. Losing the race releases the
 * listener without interrupting a provider that already finished.
 */
export function waitForTurnStop(signal: AbortSignal): Effect.Effect<void> {
  return Effect.callback<void>((resume) => {
    if (signal.aborted) return resume(Effect.void);
    const onAbort = () => resume(Effect.void);
    signal.addEventListener("abort", onAbort, { once: true });
    return Effect.sync(() => signal.removeEventListener("abort", onAbort));
  });
}

interface CompletedReply {
  readonly text: string;
  readonly nativeNextMessages?: readonly string[] | undefined;
  readonly toolCalls: number;
  readonly turn: TurnEndSummary;
}

export type TurnCompletionObserver = (reply: CompletedReply) => Promise<void>;

/** Compute a snapshot only for a listener. Its rejected promise cannot undo a reply. */
export function observeCompletedTurn(
  observer: TurnCompletionObserver | undefined,
  snapshot: () => CompletedReply,
): Effect.Effect<void> {
  if (observer === undefined) return Effect.void;
  return Effect.promise(() => observer(snapshot()).catch(() => undefined));
}

export interface SubscribeThenSendInput<A, E, R, SendError, SendR> {
  readonly connection: Pick<ProviderConnection, "subscribe">;
  /** Builds the turn's consumer over the connection's runtime events. */
  readonly consume: (
    events: Stream.Stream<ProviderRuntimeEvent, ProviderFailure>,
  ) => Effect.Effect<A, E, R>;
  /** The send, plus whatever the caller must check once subscribed. */
  readonly send: Effect.Effect<void, SendError, SendR>;
}

/**
 * Subscribes to a connection's runtime events, sends the turn, and hands the
 * caller the consumer fiber to join, race, or interrupt.
 *
 * A provider that answers immediately publishes from inside `send`, so the
 * subscription has to exist before the send rather than merely be on its way:
 * forking a consumer and yielding lets the forked fiber start but never waits
 * for it to reach the stream, which left the order to the scheduler. Every turn
 * runner and one-shot completion needs this, so it lives here once.
 *
 * The same events also tell the held-context record how the turn ended, so a
 * session's standing context counts as held only after a turn that carried it
 * completed, and stops counting once the runtime compacts the session.
 */
export function subscribeThenSend<A, E, R, SendError, SendR>(
  input: SubscribeThenSendInput<A, E, R, SendError, SendR>,
): Effect.Effect<Fiber.Fiber<A, E>, SendError, R | SendR | Scope.Scope> {
  return Effect.gen(function* () {
    const events = yield* input.connection.subscribe;
    const consumer = yield* Effect.forkScoped(
      input.consume(
        events.pipe(Stream.tap((event) => Effect.sync(() => heldTurnContext.observe(event)))),
      ),
    );
    yield* input.send;
    return consumer;
  });
}
