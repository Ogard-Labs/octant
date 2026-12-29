import { getEventListeners } from "node:events";
import {
  decodeProviderRuntimeEvent,
  decodeProviderSessionId,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import { Deferred, Effect, Fiber, Queue, Stream } from "effect";
import { describe, expect, it, vi } from "vitest";
import { makeTurnInterrupt, TurnBoundary } from "./turnBoundary";

describe("provider turn settlement", () => {
  it.each(["cancelled", "timeout"] as const)(
    "lets a provider finish while its %s interruption is awaiting confirmation",
    async (first) => {
      const controller = new AbortController();
      const boundary = new TurnBoundary(controller.signal);
      const expired = Deferred.makeUnsafe<void>();
      const requested = Deferred.makeUnsafe<void>();
      const sessionId = decodeProviderSessionId("11111111-1111-4111-8111-111111111111");
      const interrupt = vi.fn(() =>
        Deferred.succeed(requested, undefined).pipe(Effect.andThen(Effect.never)),
      );
      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const shared = yield* makeTurnInterrupt({ interrupt }, sessionId);
          const running = yield* Effect.forkChild(
            boundary.run({
              expired: Deferred.await(expired),
              stallAction: "stop",
              onStall: () => Effect.die("unexpected notice"),
              interrupt: () => shared,
              execution: Effect.gen(function* () {
                yield* Deferred.await(requested);
                // The other contender arrives while interrupt is still pending.
                if (first === "timeout") controller.abort();
                else yield* Deferred.succeed(expired, undefined);
                yield* Effect.yieldNow;
                boundary.beginSettlement();
                return "completed";
              }),
            }),
          );
          if (first === "cancelled") controller.abort();
          else yield* Deferred.succeed(expired, undefined);
          return yield* Fiber.join(running);
        }),
      );
      expect(result).toEqual({ kind: "outcome", outcome: "completed" });
      expect(interrupt).toHaveBeenCalledExactlyOnceWith(sessionId);
      expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
    },
  );

  it("keeps an interruption from the provider distinct from Stop during final cleanup", async () => {
    const controller = new AbortController();
    const boundary = new TurnBoundary(controller.signal);
    const interrupt = vi.fn(() => Effect.void);
    const result = await Effect.runPromise(
      boundary.run({
        execution: Effect.gen(function* () {
          yield* Effect.addFinalizer(() => Effect.sync(() => controller.abort()));
          return "interrupted";
        }),
        expired: Effect.never,
        stallAction: "stop",
        onStall: () => Effect.void,
        interrupt,
      }),
    );
    expect(result).toEqual({ kind: "outcome", outcome: "interrupted" });
    expect(controller.signal.aborted).toBe(true);
    expect(boundary.stopRequested).toBe(false);
    expect(interrupt).not.toHaveBeenCalled();
  });

  it("leaves Stop active after a non-strict stall notice", async () => {
    const controller = new AbortController();
    const interrupt = vi.fn(() => Effect.void);
    const result = await Effect.runPromise(
      new TurnBoundary(controller.signal).run({
        execution: Effect.never,
        expired: Effect.void,
        stallAction: "notice",
        onStall: () => Effect.sync(() => controller.abort()),
        interrupt,
      }),
    );
    expect(result.kind).toBe("cancelled");
    expect(interrupt).toHaveBeenCalledExactlyOnceWith("cancelled");
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("honors a Stop accepted before the runner starts listening", async () => {
    const controller = new AbortController();
    controller.abort();
    const boundary = new TurnBoundary(controller.signal);
    const interrupt = vi.fn(() => Effect.void);
    const result = await Effect.runPromise(
      boundary.run({
        execution: Effect.never,
        expired: Effect.never,
        stallAction: "stop",
        onStall: () => Effect.void,
        interrupt,
      }),
    );
    expect(result).toEqual({ kind: "cancelled" });
    expect(interrupt).toHaveBeenCalledExactlyOnceWith("cancelled");
    expect(boundary.stopRequested).toBe(true);
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("holds an early terminal event until send resolves, while letting Stop confirm against it", async () => {
    const controller = new AbortController();
    const boundary = new TurnBoundary(controller.signal);
    const events = Effect.runSync(Queue.unbounded<ProviderRuntimeEvent>());
    const sendBlocked = Deferred.makeUnsafe<void>();
    const sendEntered = Deferred.makeUnsafe<void>();
    const interrupt = vi.fn(() => Effect.never);

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const running = yield* Effect.forkChild(
          boundary.run({
            expired: Effect.never,
            stallAction: "stop",
            onStall: () => Effect.void,
            interrupt,
            execution: Effect.gen(function* () {
              const consumer = yield* boundary.subscribeThenSend({
                connection: { subscribe: Effect.succeed(Stream.fromQueue(events)) },
                consume: (stream) =>
                  stream.pipe(
                    Stream.runForEach(() => boundary.acceptTerminal),
                    Effect.as("completed" as const),
                  ),
                send: Deferred.succeed(sendEntered, undefined).pipe(
                  Effect.andThen(Deferred.await(sendBlocked)),
                ),
              });
              return yield* Fiber.join(consumer);
            }),
          }),
        );
        yield* Deferred.await(sendEntered);
        yield* Queue.offer(
          events,
          decodeProviderRuntimeEvent({
            instanceId: "11111111-1111-4111-8111-111111111112",
            sessionId: "11111111-1111-4111-8111-111111111111",
            correlationId: "11111111-1111-4111-8111-111111111113",
            occurredAt: "2026-12-29T10:00:00.000Z",
            sequence: 1,
            kind: "completed",
          }),
        );
        // Stop arrives while send is still blocked and interrupt never answers:
        // the early terminal event confirms the provider stopped without committing success.
        controller.abort();
        return yield* Fiber.join(running);
      }),
    );
    expect(result).toEqual({ kind: "cancelled" });
    expect(interrupt).toHaveBeenCalledExactlyOnceWith("cancelled");
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });
});
