import { describe, expect, it, vi } from "vitest";
import {
  createFollowUpSuggestionClient,
  FollowUpSuggestionClientFailure,
} from "./followUpSuggestionClient";

const threadId = "00000000-0000-4000-8000-000000000031";
const turnId = "00000000-0000-4000-8000-000000000032";

function clientAnswering(status: number, body: unknown) {
  const fetch = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  return createFollowUpSuggestionClient({
    baseUrl: "http://127.0.0.1:1",
    fetch: fetch as unknown as typeof globalThis.fetch,
    windowCapability: "capability",
  });
}

it("keeps ranked alternatives in order and accepts older hosts with a single prediction", async () => {
  const base = {
    threadId,
    mode: "chat",
    suggestedBy: { providerInstanceId: "00000000-0000-4000-8000-000000000001", modelId: "example" },
    followUps: { turnId, suggestions: [] },
    nextMessage: "Run the tests",
    activatedFollowUpIds: [],
  };
  const ranked = { ...base, nextMessageAlternatives: ["Review the diff", "Summarize the change"] };
  for (const suggestions of [base, ranked]) {
    await expect(clientAnswering(200, { suggestions }).suggestions(threadId)).resolves.toEqual(
      suggestions,
    );
  }
});

describe("follow-up suggestion client: dismissing a set", () => {
  it("says the set is dismissed when the host records it", async () => {
    await expect(
      clientAnswering(200, { dismissed: true }).dismiss(threadId, { turnId } as never),
    ).resolves.toBe("dismissed");
  });

  it("says the set is no longer offered when a newer reply replaced it or the host predates dismissing", async () => {
    // A host from before dismissing reads the body as an activation with no
    // suggestion and refuses it as unknown, the same answer a newer host gives
    // for a set a later reply replaced.
    await expect(
      clientAnswering(404, {
        kind: "follow-up-refused",
        reason: "suggestion-not-found",
        message: "The follow-up was refused: suggestion-not-found.",
      }).dismiss(threadId, { turnId } as never),
    ).resolves.toBe("not-offered");
  });

  it("says the set is no longer offered when the host refuses a set a newer reply replaced", async () => {
    await expect(
      clientAnswering(404, {
        kind: "follow-up-refused",
        reason: "suggestion-not-found",
        message: "Those follow-up suggestions are no longer offered.",
      }).dismiss(threadId, { turnId } as never),
    ).resolves.toBe("not-offered");
  });

  it("distinguishes an in-flight or settled activation refusal from an obsolete set", async () => {
    await expect(
      clientAnswering(409, {
        kind: "follow-up-refused",
        reason: "already-activated",
        message: "The follow-up was refused: already-activated.",
      }).dismiss(threadId, { turnId } as never),
    ).resolves.toBe("already-activated");
  });

  it("still fails when the window may not act on the thread", async () => {
    await expect(
      clientAnswering(403, { error: "Not allowed." }).dismiss(threadId, { turnId } as never),
    ).rejects.toBeInstanceOf(FollowUpSuggestionClientFailure);
  });
});
