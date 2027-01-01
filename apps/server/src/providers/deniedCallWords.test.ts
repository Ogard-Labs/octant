import type { ProviderRuntimeEvent } from "@octant/contracts";
import type { ProviderApprovalAnswer } from "@octant/provider-sdk/driver";
import { Effect, Stream } from "effect";
import { describe, expect, it } from "vitest";
import { withDeniedCallWords } from "./deniedCallWords";

const asked = (over: Record<string, unknown> = {}) => ({
  kind: "approval-request",
  sessionId: "s-1",
  requestId: "req-1",
  toolCallId: "call-1",
  ...over,
});
const failed = (toolCallId = "call-1", sessionId = "s-1") => ({
  kind: "tool-failure",
  sessionId,
  toolCallId,
  message: "Tool failed.",
});
const answer = (over: Partial<ProviderApprovalAnswer> = {}) =>
  ({ sessionId: "s-1", requestId: "req-1", approved: false, ...over }) as ProviderApprovalAnswer;

/** Plays a runtime's events in order, with the answers given between them. */
async function failureWords(
  script: ReadonlyArray<Record<string, unknown> | { readonly answer: ProviderApprovalAnswer }>,
  refuses = false,
): Promise<ReadonlyArray<string>> {
  let connection:
    | {
        readonly answerApproval: (input: ProviderApprovalAnswer) => Effect.Effect<unknown, unknown>;
      }
    | undefined;
  const events = Stream.fromIterable(script).pipe(
    Stream.mapEffect((entry) =>
      "answer" in entry
        ? Effect.ignore(connection!.answerApproval(entry["answer"] as ProviderApprovalAnswer)).pipe(
            Effect.as(undefined),
          )
        : Effect.succeed(entry as unknown as ProviderRuntimeEvent),
    ),
    Stream.filter((event): event is ProviderRuntimeEvent => event !== undefined),
  );
  const driver = withDeniedCallWords({
    acquire: () =>
      Effect.succeed({
        subscribe: Effect.succeed(events),
        answerApproval: () => (refuses ? Effect.fail("gone") : Effect.void),
      }),
  } as never);
  return Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const acquired = yield* driver.acquire({} as never);
        connection = acquired;
        const words: string[] = [];
        yield* Stream.runForEach(yield* acquired.subscribe, (event) =>
          Effect.sync(() => {
            if (event.kind === "tool-failure") words.push(event.message);
          }),
        );
        return words;
      }),
    ),
  );
}

describe("a call whose approval was denied", () => {
  it("says it was denied and did not run, with the reason", async () => {
    expect(await failureWords([asked(), { answer: answer() }, failed()])).toEqual([
      "Denied, so it did not run.",
    ]);
    expect(
      await failureWords([asked(), { answer: answer({ reason: "Ask Sam first." }) }, failed()]),
    ).toEqual(["Denied, so it did not run. Reason: Ask Sam first."]);
  });

  it("keeps the runtime's words for a call that was allowed, or another call", async () => {
    expect(await failureWords([asked(), { answer: answer({ approved: true }) }, failed()])).toEqual(
      ["Tool failed."],
    );
    expect(
      await failureWords([
        asked(),
        { answer: answer() },
        failed("call-2"),
        failed("call-1", "s-2"),
      ]),
    ).toEqual(["Tool failed.", "Tool failed."]);
  });

  it("keeps them when the runtime never took the denial, or named no call", async () => {
    expect(await failureWords([asked(), { answer: answer() }, failed()], true)).toEqual([
      "Tool failed.",
    ]);
    expect(
      await failureWords([asked({ toolCallId: undefined }), { answer: answer() }, failed()]),
    ).toEqual(["Tool failed."]);
  });
});
