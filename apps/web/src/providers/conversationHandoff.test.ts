import type { PickerGroup } from "@octant/domain";
import { describe, expect, it } from "vitest";
import {
  accountMoveContinuesOn,
  accountMoveCopiesSession,
  folderlessSessionTail,
  pendingThreadHandoff,
  threadHandoffDisclosure,
  undeliveredHandoff,
} from "./conversationHandoff";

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

describe("a handoff that stopped before it finished", () => {
  const other = "10000000-0000-4000-8000-000000000003";
  const withOther = [...groups, group(other, "codex", "Codex")];
  const switched = {
    reason: "provider-switch",
    previousProviderInstanceId: hosted,
    previousModelId: "m",
  } as never;

  it("is the latest turn's own while that turn did not complete, and never a copied session", () => {
    expect(undeliveredHandoff({ handoff: switched, completed: false })).toBe(switched);
    expect(undeliveredHandoff({ handoff: switched, completed: true })).toBeUndefined();
    expect(
      undeliveredHandoff({ handoff: { reason: "account-move" }, completed: false }),
    ).toBeUndefined();
    expect(undeliveredHandoff({ handoff: undefined, completed: false })).toBeUndefined();
    expect(undeliveredHandoff(undefined)).toBeUndefined();
  });

  it("draws the boundary again from the provider the conversation came from, though the thread stayed where the stopped turn ran", () => {
    // The stopped turn already ran on the selected provider, so without its
    // record nothing said the next message hands the conversation over again.
    expect(
      pendingThreadHandoff({
        groups: withOther,
        selected: model(native),
        latest: model(native),
        undelivered: switched,
      }),
    ).toEqual({
      kind: "context-handoff",
      from: model(hosted),
      to: model(native),
      pending: true,
      noSessionCopy: true,
    });
    // Moved on to a third provider, it still comes from the first.
    expect(
      pendingThreadHandoff({
        groups: withOther,
        selected: model(other),
        latest: model(native),
        undelivered: switched,
      }),
    ).toMatchObject({ kind: "context-handoff", from: model(hosted), to: model(other) });
  });

  it("draws a branch's or a fork's boundary again after its first turn stopped", () => {
    for (const reason of ["branch", "fork"] as const) {
      expect(
        pendingThreadHandoff({
          groups: withOther,
          selected: model(native),
          latest: model(native),
          undelivered: { reason } as never,
        }),
      ).toEqual({ kind: reason, pending: true });
    }
    // On another provider since, the host reads the stopped turn as a switch.
    expect(
      pendingThreadHandoff({
        groups: withOther,
        selected: model(other),
        latest: model(native),
        undelivered: { reason: "branch" } as never,
      }),
    ).toEqual({
      kind: "context-handoff",
      from: model(native),
      to: model(other),
      pending: true,
      noSessionCopy: true,
    });
  });

  it("draws nothing again while the turn that carries the handoff is still going", () => {
    // Drawn under the reply still streaming, it said the next message starts
    // a new session, which is false once that reply finishes.
    for (const undelivered of [switched, { reason: "branch" }, { reason: "fork" }] as never[]) {
      expect(
        pendingThreadHandoff({
          groups: withOther,
          selected: model(native),
          latest: model(native),
          undelivered,
          turnGoing: true,
        }),
      ).toBeUndefined();
    }
    // Pointed elsewhere meanwhile, it still promises no copy of a session
    // that may hold less than the thread.
    expect(
      pendingThreadHandoff({
        groups: withOther,
        selected: model(other),
        latest: model(native),
        undelivered: switched,
        turnGoing: true,
      }),
    ).toEqual({
      kind: "context-handoff",
      from: model(native),
      to: model(other),
      pending: true,
      noSessionCopy: true,
    });
  });

  it("promises no copied session across a boundary when the latest turn left none to copy", () => {
    expect(
      pendingThreadHandoff({
        groups: withOther,
        selected: model(other),
        latest: model(native),
        noSessionToCopy: true,
      }),
    ).toMatchObject({ kind: "context-handoff", noSessionCopy: true });
  });
});

describe("the session a text thread's next message takes up", () => {
  const attempt = (providerInstanceId: string, createdAt: string) =>
    ({ providerInstanceId, modelId: "m", createdAt, outcome: "completed" }) as never;
  const turn = (id: string, sequence: number, attempts: ReadonlyArray<never>, rewoundAt?: string) =>
    ({
      id,
      sequence,
      attempts,
      ...(rewoundAt === undefined ? {} : { rewound: { rewindId: "r", rewoundAt } }),
    }) as never;

  it("is the latest turn's latest attempt in a thread that was never rewound", () => {
    const first = attempt(native, "2026-12-01T10:00:00.000Z");
    const tail = folderlessSessionTail([turn("a", 1, [first])]);
    expect(tail).toMatchObject({ attempt: first, rewound: false });
    expect(folderlessSessionTail([])).toEqual({
      turn: undefined,
      attempt: undefined,
      rewound: false,
    });
  });

  it("is the rewound tail's, marked rewound, until an attempt runs on a kept turn", () => {
    const kept = attempt(native, "2026-12-01T10:00:00.000Z");
    const removed = attempt(hosted, "2026-12-01T10:05:00.000Z");
    const rewound = [turn("a", 1, [kept]), turn("b", 2, [removed], "2026-12-01T10:10:00.000Z")];
    expect(folderlessSessionTail(rewound)).toMatchObject({ attempt: removed, rewound: true });

    // A retry of the kept turn after the rewind started a session of its own.
    const retried = attempt(native, "2026-12-01T10:15:00.000Z");
    expect(
      folderlessSessionTail([
        turn("a", 1, [kept, retried]),
        turn("b", 2, [removed], "2026-12-01T10:10:00.000Z"),
      ]),
    ).toMatchObject({ attempt: retried, rewound: false });
  });

  it("is nothing when the rewind kept no turn: the thread starts again as it did at first", () => {
    const removed = attempt(native, "2026-12-01T10:05:00.000Z");
    expect(folderlessSessionTail([turn("a", 1, [removed], "2026-12-01T10:10:00.000Z")])).toEqual({
      turn: undefined,
      attempt: undefined,
      rewound: true,
    });
  });
});

describe("whether the Move to account dialog may promise a copied session", () => {
  const work = "10000000-0000-4000-8000-000000000011";
  const personal = "10000000-0000-4000-8000-000000000012";
  const signedOut = "10000000-0000-4000-8000-000000000013";
  const accounts = [group(work, "claude", "Work"), group(personal, "claude", "Personal")];

  it("does when the session is held by another account of the target's provider", () => {
    expect(
      accountMoveCopiesSession({
        groups: accounts,
        accounts: [],
        sessionAccountId: work,
        targets: [group(personal, "claude", "Personal")],
      }),
    ).toBe(true);
    // The account that holds it is signed out, so only the computer's own
    // list still names it; the host copies from it all the same.
    expect(
      accountMoveCopiesSession({
        groups: accounts,
        accounts: [{ id: signedOut, driverKind: "claude", displayName: "Old" }] as never,
        sessionAccountId: signedOut,
        targets: [group(personal, "claude", "Personal")],
      }),
    ).toBe(true);
  });

  it("does not when the last reply ran on another provider, or the thread holds no session to copy", () => {
    expect(
      accountMoveCopiesSession({
        groups: [...accounts, ...groups],
        accounts: [],
        sessionAccountId: hosted,
        targets: [group(personal, "claude", "Personal")],
      }),
    ).toBe(false);
    expect(
      accountMoveCopiesSession({
        groups: accounts,
        accounts: [],
        sessionAccountId: undefined,
        targets: [group(personal, "claude", "Personal")],
      }),
    ).toBe(false);
  });
});

describe("the account a move back simply continues on", () => {
  const work = "10000000-0000-4000-8000-000000000011";
  const personal = "10000000-0000-4000-8000-000000000012";
  const session = { providerInstanceId: work, modelId: "m" };

  it("is the listed account that already holds the thread's session", () => {
    expect(
      accountMoveContinuesOn({
        session,
        modelId: "m",
        targets: [group(work, "claude", "Work"), group(personal, "claude", "Personal")],
      }),
    ).toBe(work);
  });

  it("is none when the session's account is not listed, or the next message takes no session up", () => {
    expect(
      accountMoveContinuesOn({
        session,
        modelId: "m",
        targets: [group(personal, "claude", "Personal")],
      }),
    ).toBeUndefined();
    expect(
      accountMoveContinuesOn({
        session: undefined,
        modelId: "m",
        targets: [group(work, "claude", "Work")],
      }),
    ).toBeUndefined();
  });

  it("is none on another model the provider cannot carry the session on to", () => {
    const target = group(work, "claude", "Work");
    expect(
      accountMoveContinuesOn({ session, modelId: "other", targets: [target] }),
    ).toBeUndefined();
    expect(
      accountMoveContinuesOn({
        session,
        modelId: "other",
        targets: [{ ...target, modelSwitch: "supported" }],
      }),
    ).toBe(work);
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
