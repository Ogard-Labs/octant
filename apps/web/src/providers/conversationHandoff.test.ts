import type { PickerGroup } from "@octant/domain";
import { describe, expect, it } from "vitest";
import { pendingThreadHandoff, threadHandoffDisclosure } from "./conversationHandoff";

const native = "10000000-0000-4000-8000-000000000001";
const hosted = "10000000-0000-4000-8000-000000000002";
const group = (id: string, driverKind: string, displayName: string) =>
  ({ instance: { id, driverKind, displayName }, sections: [] }) as never as PickerGroup;
const groups = [group(native, "claude", "Claude"), group(hosted, "openai-compatible", "Gateway")];
const model = (providerInstanceId: string) => ({ providerInstanceId, modelId: "m" });

describe("pendingThreadHandoff", () => {
  it("draws the boundary from the provider holding the conversation to one that keeps its own session", () => {
    expect(
      pendingThreadHandoff({
        groups,
        selected: model(native),
        latest: model(hosted),
      }),
    ).toEqual({
      kind: "context-handoff",
      from: model(hosted),
      to: model(native),
      pending: true,
    });
  });

  it("draws nothing when the thread stays on its provider or the new one holds no session", () => {
    expect(
      pendingThreadHandoff({ groups, selected: model(native), latest: model(native) }),
    ).toBeUndefined();
    expect(
      pendingThreadHandoff({ groups, selected: model(hosted), latest: model(native) }),
    ).toBeUndefined();
    expect(
      pendingThreadHandoff({ groups, selected: model(native), latest: undefined }),
    ).toBeUndefined();
  });

  it("says a branch that has not run yet starts its session from the original's messages", () => {
    const branch = pendingThreadHandoff({
      groups,
      selected: model(native),
      latest: model(native),
      copyWithoutSession: "branch",
    });
    expect(branch?.kind).toBe("branch");
    // The branch stays on the original's provider and model, so no route is drawn.
    expect(branch?.from).toBeUndefined();
    expect(
      pendingThreadHandoff({
        groups,
        selected: model(hosted),
        latest: model(hosted),
        copyWithoutSession: "branch",
      }),
    ).toBeUndefined();
  });

  it("says a fork whose turns all ran in its source starts its session from the source's messages", () => {
    const fork = pendingThreadHandoff({
      groups,
      selected: model(native),
      latest: model(native),
      copyWithoutSession: "fork",
    });
    // The host records this turn's handoff as a fork, so the boundary reads
    // the same before the message as after it.
    expect(fork).toEqual({ kind: "fork", pending: true });
  });

  it("draws nothing for a thread that routes its turns through a model pool", () => {
    // The pool picks the provider when the message is sent and leaves the
    // thread's own unchanged, so the last routed turn says nothing about the next.
    expect(
      pendingThreadHandoff({
        groups,
        selected: model(native),
        latest: model(hosted),
        modelPool: { candidates: [model(native), model(hosted)] },
      }),
    ).toBeUndefined();
  });

  it("still says a pooled branch starts from its original's messages when every model in the pool keeps its own session", () => {
    const branch = {
      groups,
      selected: model(native),
      latest: model(native),
      copyWithoutSession: "branch",
    } as const;
    // Whichever model the pool picks opens a new session; which one is not known.
    expect(pendingThreadHandoff({ ...branch, modelPool: { candidates: [model(native)] } })).toEqual(
      { kind: "branch", pending: true },
    );
    // A candidate that replays the history the host holds needs no handoff.
    expect(
      pendingThreadHandoff({
        ...branch,
        modelPool: { candidates: [model(native), model(hosted)] },
      }),
    ).toBeUndefined();
  });
});

describe("threadHandoffDisclosure", () => {
  const omissions = {
    earlierMessages: 0,
    unfinishedReplies: 0,
    missingBodies: 1,
    oversizedBodies: 1,
    emptyBodies: 0,
    attachments: 2,
    truncatedMessages: 1,
    truncatedCharacters: 40,
    sourceTruncatedMessages: 0,
  };
  const label = (selection: { readonly providerInstanceId: string }) =>
    selection.providerInstanceId === native ? "Claude" : "Gateway";

  it("names every omission the host counted for a branch as for a switch", () => {
    const text = threadHandoffDisclosure(
      {
        reason: "branch",
        messages: 1,
        omissions,
        externalContentIngested: false,
        nativeSessionTransferred: false,
        hiddenReasoningTransferred: false,
      },
      label,
    );

    expect(text).toContain("Branched with 1 recent message of the original conversation");
    expect(text).toContain(
      "Left out: 1 message no longer stored, 1 message too large to read, 2 attachments.",
    );
    expect(text).toContain("1 message was shortened by 40 characters.");
  });

  it("reads a provider switch the way Code reads it", () => {
    expect(
      threadHandoffDisclosure(
        {
          reason: "provider-switch",
          previousProviderInstanceId: native as never,
          previousModelId: "m" as never,
          messages: 2,
          omissions: {
            ...omissions,
            missingBodies: 0,
            oversizedBodies: 0,
            attachments: 0,
            truncatedMessages: 0,
            truncatedCharacters: 0,
          },
          externalContentIngested: false,
          nativeSessionTransferred: false,
          hiddenReasoningTransferred: false,
        },
        label,
      ),
    ).toBe(
      "Handed over 2 recent messages from Claude as text. Hidden reasoning, tool activity and the previous session did not transfer.",
    );
  });
});
