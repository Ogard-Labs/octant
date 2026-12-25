import type { ProviderSessionId } from "@octant/contracts";
import type { ProviderConnection } from "@octant/provider-sdk/driver";
import { Deferred, Effect, type Scope } from "effect";
import {
  subscribeThenSend,
  type SubscribeThenSendInput,
  waitForTurnStop,
} from "./providerEventDelivery";

type TurnInterruption = "cancelled" | "timeout";
type TurnResult<A> =
  | { readonly kind: "outcome"; readonly outcome: A }
  | { readonly kind: "cancelled" }
  | { readonly kind: "timeout" };

interface TurnExecution<A, E> {
  readonly execution: Effect.Effect<A, E, Scope.Scope>;
  readonly expired: Effect.Effect<void>;
  readonly stallAction: "notice" | "stop";
  readonly onStall: () => Effect.Effect<void>;
  readonly interrupt: (reason: TurnInterruption) => Effect.Effect<void>;
}

/** Share the provider call between Stop, host limits and scope cleanup. */
export function makeTurnInterrupt(
  connection: Pick<ProviderConnection, "interrupt">,
  sessionId: ProviderSessionId,
) {
  return Effect.cached(
    Effect.suspend(() => connection.interrupt(sessionId)).pipe(Effect.catch(() => Effect.void)),
  );
}

/**
 * One instance per provider turn. Stop and strict inactivity share one request
 * to interrupt. While that request is pending the runtime may still report
 * how it ended. Once a runner accepts a terminal event, its journal write and
 * cleanup belong to that outcome, even if Stop arrives before they finish.
 */
export class TurnBoundary {
  readonly #signal: AbortSignal | undefined;
  #stoppedAtSettlement: boolean | undefined;
  readonly #sent = Deferred.makeUnsafe<void>();
  readonly #earlyTerminal = Deferred.makeUnsafe<void>();

  constructor(signal?: AbortSignal) {
    this.#signal = signal;
  }

  subscribeThenSend<A, E, R, SendError, SendR>(
    input: SubscribeThenSendInput<A, E, R, SendError, SendR>,
  ) {
    return subscribeThenSend(input).pipe(Effect.tap(() => Deferred.succeed(this.#sent, undefined)));
  }

  // Providers may publish before send returns. Keep those events, but a
  // terminal event cannot commit a prompt the provider has yet to accept.
  // Stop and inactivity must still be able to end a blocked send.
  readonly acceptTerminal = Effect.suspend(() =>
    Deferred.isDoneUnsafe(this.#sent)
      ? Effect.void
      : Deferred.succeed(this.#earlyTerminal, undefined).pipe(
          Effect.andThen(Deferred.await(this.#sent)),
        ),
  ).pipe(Effect.tap(() => Effect.sync(() => this.beginSettlement())));

  beginSettlement(): void {
    this.#stoppedAtSettlement ??= this.#signal?.aborted === true;
  }

  get settling(): boolean {
    return this.#stoppedAtSettlement !== undefined;
  }

  /** A late Stop during cleanup cannot reclassify an earlier provider interruption. */
  get stopRequested(): boolean {
    return this.#stoppedAtSettlement ?? this.#signal?.aborted === true;
  }

  run<A, E>(input: TurnExecution<A, E>): Effect.Effect<TurnResult<A>, E> {
    const execution = input.execution.pipe(
      Effect.onExit(() => Effect.sync(() => this.beginSettlement())),
      // Closing the subscription and waiting for the consumer here keeps the
      // losing execution from writing after the caller records an interruption.
      Effect.scoped,
      Effect.map((outcome) => ({ kind: "outcome" as const, outcome })),
    );
    // Keep the inactivity deadline alive while Stop awaits confirmation.
    // Work can close an ambiguous turn via bounded cleanup even if its
    // owned process never replies. Code still waits for runtime evidence.
    const interrupt = (kind: TurnInterruption) => {
      if (this.settling) return Effect.never;
      // A final event before send returns confirms the provider has stopped,
      // even if neither send nor interrupt answers. It cannot confirm success.
      const request = input.interrupt(kind);
      const confirmed = Deferred.isDoneUnsafe(this.#sent)
        ? request
        : Effect.raceFirst(request, Deferred.await(this.#earlyTerminal));
      return confirmed.pipe(
        Effect.flatMap(() => (this.settling ? Effect.never : Effect.succeed({ kind }))),
      );
    };
    const stop =
      this.#signal === undefined
        ? Effect.never
        : waitForTurnStop(this.#signal).pipe(Effect.flatMap(() => interrupt("cancelled")));
    const stalled = input.expired.pipe(
      Effect.flatMap(() => {
        if (this.settling) return Effect.never;
        if (input.stallAction === "notice") {
          // A failed advisory notification cannot end an otherwise live turn.
          return Effect.suspend(input.onStall).pipe(
            Effect.catchDefect(() => Effect.void),
            Effect.andThen(Effect.never),
          );
        }
        return interrupt("timeout");
      }),
    );
    return Effect.raceAllFirst([stop, stalled, execution]);
  }
}
