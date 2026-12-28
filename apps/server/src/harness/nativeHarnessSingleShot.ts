import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type {
  ProviderAttachmentInput,
  ProviderFailure,
  ProviderInstanceId,
  ProviderModelId,
  ProviderSessionId,
  TurnUsage,
} from "@octant/contracts";
import type { ProviderDriver } from "@octant/provider-sdk/driver";
import { Effect, Fiber, Stream } from "effect";
import { subscribeThenSend } from "../providers/providerEventDelivery";

const MAX_TEXT_CHARACTERS = 16_384;

/**
 * How a one-shot request ended. A provider failure keeps its classification
 * so a caller that routes by slot can step around the model that failed;
 * `withheld` is a reply the caller must not use (it read outside content),
 * and `unreached` is a request that never got an answer (the connection could
 * not be made or broke).
 */
export type OneShotOutcome =
  | {
      readonly status: "completed";
      readonly text: string;
      /** What the provider reported the request used; absent when it reported nothing. */
      readonly usage?: TurnUsage;
    }
  | {
      readonly status: "withheld";
      /** The request was paid for even though its reply is not used. */
      readonly usage?: TurnUsage;
    }
  | { readonly status: "interrupted" }
  | { readonly status: "timed-out" }
  | { readonly status: "unreached" }
  | { readonly status: "failed"; readonly failure: ProviderFailure };

/**
 * One prompt, one reply, no tools. Used for the advisor's review and other
 * meta work the harness routes to a small slot: acquire, send, collect the
 * text until the provider's terminal event, stop.
 */
export async function completeOnce(input: OneShotInput): Promise<string | undefined> {
  const outcome = await completeOnceOutcome(input);
  return outcome.status === "completed" ? outcome.text : undefined;
}

export interface OneShotInput {
  readonly driver: ProviderDriver;
  readonly providerInstanceId: ProviderInstanceId;
  readonly modelId: ProviderModelId;
  readonly sessionId: ProviderSessionId;
  readonly projectRoot: string;
  readonly prompt: string;
  readonly instructions?: string;
  readonly timeoutMs: number;
  /**
   * Images sent with the prompt. Only a provider that takes native
   * attachments for the model accepts them; any other refuses the request,
   * so an image is never dropped silently.
   */
  readonly attachments?: ReadonlyArray<ProviderAttachmentInput>;
  /** Stops the request, and ends its connection, when the caller no longer wants the answer. */
  readonly signal?: AbortSignal;
  /**
   * Called with true as the prompt is handed to the provider: from here on it
   * may be paid for. Called again with false when the provider's own checks
   * refused it before anything left this computer.
   */
  readonly onSend?: (sent: boolean) => void;
}

export async function completeOnceOutcome(input: OneShotInput): Promise<OneShotOutcome> {
  const program = Effect.gen(function* () {
    const connection = yield* input.driver.acquire({
      instanceId: input.providerInstanceId,
      projectRoot: input.projectRoot,
      mode: THREAD_ROUTE.text,
    });
    yield* Effect.addFinalizer(() =>
      connection.stop(input.sessionId).pipe(Effect.catch(() => Effect.void)),
    );
    yield* connection.start({
      sessionId: input.sessionId,
      modelId: input.modelId,
      executionPolicy: "approval-gated",
      singleUse: true,
    });
    let text = "";
    let completed = false;
    let interrupted = false;
    let failure: ProviderFailure | undefined;
    // An answer steered by a page the runtime read would reach a thread with
    // no mark to say so, and nothing here can mark one, so it is not used.
    let readOutsideContent = false;
    let usage: TurnUsage | undefined;
    const collected = yield* subscribeThenSend({
      connection,
      consume: (events) =>
        events.pipe(
          Stream.filter((event) => event.sessionId === input.sessionId),
          Stream.takeUntil(
            (event) =>
              event.kind === "completed" || event.kind === "failed" || event.kind === "interrupted",
          ),
          Stream.runForEach((event) =>
            Effect.sync(() => {
              if (event.kind === "text-delta" && text.length < MAX_TEXT_CHARACTERS) {
                text += event.text;
              }
              if (event.kind === "completed") completed = true;
              if (event.kind === "interrupted") interrupted = true;
              if (event.kind === "failed") failure = event.failure;
              if (event.kind === "outside-content-read") readOutsideContent = true;
              // A later report covers the whole request, so it replaces an earlier one.
              if (event.kind === "usage") {
                usage = {
                  inputTokens: event.inputTokens,
                  outputTokens: event.outputTokens,
                  ...(event.reasoningTokens === undefined
                    ? {}
                    : { reasoningTokens: event.reasoningTokens }),
                  ...(event.cacheReadInputTokens === undefined
                    ? {}
                    : { cacheReadInputTokens: event.cacheReadInputTokens }),
                  ...(event.cacheWriteInputTokens === undefined
                    ? {}
                    : { cacheWriteInputTokens: event.cacheWriteInputTokens }),
                  ...(event.costUsd === undefined ? {} : { costUsd: event.costUsd }),
                  ...(event.estimatedCostUsd === undefined
                    ? {}
                    : { estimatedCostUsd: event.estimatedCostUsd }),
                };
              }
            }),
          ),
        ),
      send: Effect.suspend(() => {
        input.onSend?.(true);
        return connection
          .send({
            sessionId: input.sessionId,
            prompt: input.prompt,
            context:
              input.instructions === undefined
                ? []
                : [{ kind: "instructions", text: input.instructions }],
            attachments: [...(input.attachments ?? [])],
            tools: [],
          })
          .pipe(
            Effect.tapError((failure) =>
              Effect.sync(() => {
                if (failure.category === "invalid-configuration") input.onSend?.(false);
              }),
            ),
          );
      }),
    });
    yield* Fiber.join(collected);
    if (failure !== undefined) return { status: "failed", failure } as const;
    if (interrupted) return { status: "interrupted" } as const;
    if (!completed) return { status: "unreached" } as const;
    return readOutsideContent
      ? ({ status: "withheld", ...(usage === undefined ? {} : { usage }) } as const)
      : ({ status: "completed", text, ...(usage === undefined ? {} : { usage }) } as const);
  });
  try {
    return await Effect.runPromise(
      Effect.scoped(program).pipe(
        Effect.timeoutOrElse({
          duration: input.timeoutMs,
          orElse: () => Effect.succeed<OneShotOutcome>({ status: "timed-out" }),
        }),
      ),
      input.signal === undefined ? undefined : { signal: input.signal },
    );
  } catch {
    return { status: "unreached" };
  }
}
