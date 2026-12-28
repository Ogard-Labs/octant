import { describe, expect, it } from "vitest";
import type { CheckoutConversationTurnHandoff } from "@octant/contracts";
import { conversationHandoffDisclosure } from "./providerSwitchHandoff";

const none = {
  earlierMessages: 0,
  unfinishedReplies: 0,
  missingBodies: 0,
  oversizedBodies: 0,
  emptyBodies: 0,
  attachments: 0,
  truncatedMessages: 0,
  truncatedCharacters: 0,
  sourceTruncatedMessages: 0,
};

type SwitchHandoff = Extract<
  CheckoutConversationTurnHandoff,
  { readonly previousProviderInstanceId: unknown; readonly messages: unknown }
>;

const label = () => "Local — One";

function handoff(overrides: Partial<SwitchHandoff> = {}): SwitchHandoff {
  return {
    reason: "provider-switch",
    previousProviderInstanceId: "80000000-0000-4000-8000-0000000000a1" as never,
    previousModelId: "model-one" as never,
    messages: 2,
    omissions: none,
    externalContentIngested: false,
    ...overrides,
  };
}

describe("provider switch handoff disclosure", () => {
  it("says a move to another account carried the provider's own session", () => {
    const text = conversationHandoffDisclosure(
      {
        reason: "account-move-native-session",
        previousProviderInstanceId: "80000000-0000-4000-8000-0000000000a1" as never,
        previousModelId: "model-one" as never,
        previousSessionId: "80000000-0000-4000-8000-0000000000b1" as never,
      },
      label,
    );
    expect(text).toContain("Moved from Local — One.");
    expect(text).toContain("copied into this account and continued");
  });

  it("says why a move to another account handed over as text", () => {
    const text = conversationHandoffDisclosure(
      handoff({ accountMoveTextCause: "provider-cannot-carry" }),
      label,
    );
    expect(text).toContain("Handed over 2 recent messages");
    expect(text).toContain("This provider's session cannot be copied to another account.");
  });

  it("says a fresh session after a rewind carried only the kept turns", () => {
    const text = conversationHandoffDisclosure(handoff({ reason: "rewind" }), label);
    expect(text).toContain("After the rewind, a fresh session started with 2 recent messages");
    expect(text).toContain("The removed turns");
    expect(
      conversationHandoffDisclosure(
        {
          reason: "rewind-native-session",
          previousSessionId: "80000000-0000-4000-8000-0000000000a2" as never,
          throughOperationId: "80000000-0000-4000-8000-0000000000a3" as never,
        },
        label,
      ),
    ).toContain("continued its own session cut back to the last kept reply");
  });

  it("names how much was cut and which messages were already cut short when recorded", () => {
    const text = conversationHandoffDisclosure(
      handoff({
        omissions: {
          ...none,
          truncatedMessages: 1,
          truncatedCharacters: 1_200,
          sourceTruncatedMessages: 2,
        },
      }),
      label,
    );
    expect(text).toContain("1 message was shortened by 1200 characters.");
    expect(text).toContain("2 messages were already cut short when recorded.");
  });

  it("describes outside content as the thread's, not as part of the excerpts", () => {
    const text = conversationHandoffDisclosure(handoff({ externalContentIngested: true }), label);
    expect(text).toContain("This thread has taken in outside content.");
    expect(text).not.toContain("Some of it came from outside content");
  });

  it("says how much of a fork's handoff came from the conversation it was forked from", () => {
    const text = conversationHandoffDisclosure(
      handoff({
        messages: 6,
        omissions: { ...none, earlierMessages: 4 },
        inherited: {
          forkedFrom: {
            threadId: "80000000-0000-4000-8000-0000000000b1" as never,
            throughOperationId: "80000000-0000-4000-8000-0000000000b2",
          },
          messages: 4,
          externalContentIngested: true,
        },
      }),
      label,
    );
    expect(text).toContain("Handed over 6 recent messages");
    expect(text).toContain(
      "4 of them come from the conversation this was forked from, up to the reply it was forked from.",
    );
    expect(text).toContain("Left out: 4 earlier messages.");
    expect(text).toContain("The thread it was forked from has taken in outside content.");
    expect(text).not.toContain("This thread has taken in outside content.");
  });
});

describe("fork handoff disclosure", () => {
  const forkedFrom = {
    threadId: "80000000-0000-4000-8000-0000000000b1" as never,
    throughOperationId: "80000000-0000-4000-8000-0000000000b2",
  };

  it("says a text fork carried excerpts up to the fork point and what stayed behind", () => {
    const text = conversationHandoffDisclosure(
      {
        reason: "fork",
        forkedFrom,
        messages: 3,
        omissions: { ...none, missingBodies: 1 },
        externalContentIngested: true,
      },
      label,
    );
    expect(text).toContain("Forked with 3 recent messages of the source conversation as text");
    expect(text).toContain("Left out: 1 message no longer stored.");
    expect(text).toContain("The source thread has taken in outside content.");
    expect(text).toContain("the source's session and its later replies did not transfer");
  });

  it("says a fork that continued the source's session kept its tool activity", () => {
    const text = conversationHandoffDisclosure(
      { reason: "fork-native-session", forkedFrom },
      label,
    );
    expect(text).toContain("continuing the source's own session");
    expect(text).toContain("tool activity");
    expect(text).toContain("later replies did not transfer");
  });
});
