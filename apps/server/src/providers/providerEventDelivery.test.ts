import { getEventListeners } from "node:events";
import {
  CorrelationId,
  UtcTimestamp,
  decodeProviderInstanceId,
  decodeProviderSessionId,
  type ProviderRuntimeEvent,
} from "@octant/contracts";
import { Effect, Fiber, Queue, Schema, Stream } from "effect";
import { describe, expect, it } from "vitest";
import {
  isTerminalTurnEvent,
  observeCompletedTurn,
  subscribeThenSend,
  waitForTurnStop,
} from "./providerEventDelivery";

const decodeCorrelationId = Schema.decodeUnknownSync(CorrelationId);
const decodeTimestamp = Schema.decodeUnknownSync(UtcTimestamp);

const instanceId = decodeProviderInstanceId("ffffffff-ffff-4fff-8fff-ffffffffffff");
const sessionId = decodeProviderSessionId("11111111-1111-4111-8111-111111111111");

const envelope = (sequence: number) => ({
  instanceId,
  sessionId,
  sequence,
  correlationId: decodeCorrelationId(String(instanceId)),
  occurredAt: decodeTimestamp("2026-09-04T12:00:00.000Z"),
});

describe("provider event delivery", () => {
  it("honors Stop between preparing and starting the watcher", async () => {
    const controller = new AbortController();
    const stop = waitForTurnStop(controller.signal);
    controller.abort();
    await Effect.runPromise(stop.pipe(Effect.timeout(1_000)));
    expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
  });

  it("detaches the Stop listener when the turn ends first", async () => {
    const controller = new AbortController();
    await Effect.runPromise(
      Effect.gen(function* () {
        const watcher = yield* Effect.forkChild(waitForTurnStop(controller.signal), {
          startImmediately: true,
        });
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(1);
        yield* Fiber.interrupt(watcher);
        expect(getEventListeners(controller.signal, "abort")).toHaveLength(0);
      }),
    );
  });

  it("skips the completion snapshot when nobody requested it", () => {
    Effect.runSync(
      observeCompletedTurn(undefined, () => {
        throw new Error("unexpected completion snapshot");
      }),
    );
  });

  it("ends a turn on a waiting result but keeps listening during a request", () => {
    expect(isTerminalTurnEvent({ kind: "waiting" })).toBe(true);
    expect(isTerminalTurnEvent({ kind: "approval-request" })).toBe(false);
    expect(isTerminalTurnEvent({ kind: "user-input-request" })).toBe(false);
  });

  it("reads a turn the provider answers while the send is still running", async () => {
    const observed: Array<ProviderRuntimeEvent["kind"]> = [];
    let readingEvents = false;
    let readingWhenSent = false;

    const program = Effect.gen(function* () {
      const published = yield* Queue.unbounded<ProviderRuntimeEvent>();
      const consumer = yield* subscribeThenSend({
        connection: {
          subscribe: Effect.sync(() => {
            readingEvents = true;
            return Stream.fromQueue(published);
          }),
        },
        consume: (events) =>
          events.pipe(
            Stream.takeUntil(isTerminalTurnEvent),
            Stream.runForEach((event) =>
              Effect.sync(() => {
                observed.push(event.kind);
              }),
            ),
          ),
        // A provider that answers immediately publishes its whole turn from
        // inside send, without ever handing control back to the consumer.
        send: Effect.gen(function* () {
          readingWhenSent = readingEvents;
          yield* Queue.offer(published, { ...envelope(1), kind: "text-delta", text: "answer" });
          yield* Queue.offer(published, { ...envelope(2), kind: "completed" });
        }),
      });
      yield* Fiber.join(consumer);
    }).pipe(Effect.scoped, Effect.timeout(2_000));

    await Effect.runPromise(program);
    expect(readingWhenSent).toBe(true);
    expect(observed).toEqual(["text-delta", "completed"]);
  });
});
