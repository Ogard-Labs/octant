import { describe, expect, it } from "vitest";
import {
  THREAD_RESPONSE_MESSAGES,
  encodeCheckoutFailure,
  encodeFolderlessFailure,
  isGoneThreadReply,
  isPendingThreadCreationReply,
  terminalHeldElsewhere,
  threadFailureWords,
} from "./threadResponses";

describe("thread replies for installed clients", () => {
  it.each([
    [THREAD_RESPONSE_MESSAGES.missing, "Chat thread was not found."],
    [THREAD_RESPONSE_MESSAGES.deleting, "Chat thread is being deleted."],
  ])("proves removal only with the exact published response for %s", (message, published) => {
    const failure = { category: "invalid", message, retryable: false };
    const reply = encodeFolderlessFailure(failure);
    expect(reply).toEqual({ ...failure, message: published });
    expect(isGoneThreadReply(reply.message)).toBe(true);
    expect(isGoneThreadReply(message)).toBe(false);
    expect(isGoneThreadReply(published + " Retry later.")).toBe(false);
    expect(threadFailureWords(reply.message)).toBe(message);
    expect(encodeCheckoutFailure(failure)).toBe(failure);
    expect(encodeFolderlessFailure({ ...failure, category: "unavailable" }).message).toBe(message);
  });

  it("preserves exactly the conflict for a reserved thread id", () => {
    const failure = { category: "conflict", message: THREAD_RESPONSE_MESSAGES.alreadyExists };
    const reply = encodeCheckoutFailure(failure);
    expect(reply.message).toBe("Code thread already exists.");
    expect(isPendingThreadCreationReply(reply.message)).toBe(true);
    expect(isPendingThreadCreationReply(failure.message)).toBe(false);
    expect(isPendingThreadCreationReply("That branch already exists.")).toBe(false);
    expect(threadFailureWords(reply.message)).toBe(failure.message);
    expect(encodeFolderlessFailure(failure)).toBe(failure);
  });

  it("recognizes a terminal held elsewhere without widening other refusals", () => {
    const failure = {
      category: "unauthorized",
      message: THREAD_RESPONSE_MESSAGES.terminalElsewhere,
    };
    const reply = encodeCheckoutFailure(failure);
    expect(reply.message).toBe("Terminal belongs to another code thread.");
    expect(terminalHeldElsewhere(reply.message)).toBe(true);
    expect(terminalHeldElsewhere(failure.message)).toBe(true);
    expect(terminalHeldElsewhere("That terminal is unavailable.")).toBe(false);
    expect(threadFailureWords(reply.message)).toBe(failure.message);
    expect(threadFailureWords("The log says " + reply.message)).toBe(
      "The log says " + reply.message,
    );
    expect(encodeCheckoutFailure({ ...failure, category: "unavailable" }).message).toBe(
      failure.message,
    );
  });
});
