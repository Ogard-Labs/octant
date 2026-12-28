import { WIRE_THREAD_COMMAND } from "@octant/contracts/thread-wire";
import {
  CodeOperationId,
  CodeRewindFilesUnavailableReason,
  CheckoutTurnChangedFiles,
  decodeHostAnswer,
} from "@octant/contracts";
import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  MOBILE_REWIND_FILES_NEED_COMPUTER,
  MOBILE_REWIND_FILES_UNAVAILABLE,
  buildMobileCodeRewindCommand,
  composerAfterRewind,
  forkMobileFolderlessThread,
  forkMobileCheckoutThread,
  mobileTextMessages,
  mobileCodeRewindFilesOffer,
  mobileCheckoutTurnTargets,
  mobileForkTitle,
  mobileRewindScopes,
  mobileFolderTurnTargets,
  previewMobileCodeRewind,
  rewindMobileFolderlessThread,
  rewindMobileCheckoutThread,
  rewindMobileFolderThread,
} from "./mobileThreadRewind";
import type { MobileRemoteTransport } from "./mobileInboxClient";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const digest = `sha256:${"a".repeat(64)}`;

function ref(n: number) {
  return { contentId: uuid(n), digest, byteLength: 1 };
}
function content(n: number, role: "user" | "assistant" | "snippet", body: string) {
  return { contentId: uuid(n), role, body, digest, byteLength: body.length };
}
function turn(n: number, user: number, reply: number | undefined, extra: object = {}) {
  return {
    id: uuid(n),
    sequence: n,
    userMessageRef: ref(user),
    attempts:
      reply === undefined
        ? []
        : [{ id: uuid(n + 500), outcome: "completed", responseRefs: [ref(reply)] }],
    ...extra,
  };
}

/** Three turns, the last one removed by an earlier rewind. */
const folderlessView = {
  thread: {
    id: uuid(900),
    version: 7,
    title: "Plan the trip",
    updatedAt: "2026-11-01T10:00:00.000Z",
  },
  turns: [
    turn(1, 11, 12),
    turn(2, 21, 22),
    turn(3, 31, 32, { rewound: { rewindId: uuid(99), rewoundAt: "2026-11-01T10:00:00.000Z" } }),
  ],
  contents: [
    content(11, "user", "one"),
    content(12, "assistant", "reply one"),
    content(21, "user", "two"),
    content(22, "assistant", "reply two"),
    content(31, "user", "three"),
    content(32, "assistant", "reply three"),
  ],
};

function transportReturning(body: unknown, status = 200) {
  const authenticatedFetch = vi.fn(
    async (_input: Parameters<MobileRemoteTransport["authenticatedFetch"]>[0]) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  );
  return {
    transport: { hostId: "host-1", authenticatedFetch } satisfies MobileRemoteTransport,
    authenticatedFetch,
  };
}

describe("mobile fork and rewind", () => {
  it("leaves out the messages a rewind removed and names each message's targets", () => {
    const messages = mobileTextMessages(folderlessView as never);
    expect(messages.map((message) => message.content.body)).toEqual([
      "one",
      "reply one",
      "two",
      "reply two",
    ]);
    const [one, replyOne, two, replyTwo] = messages;
    // The first message has nothing before it to fork through.
    expect(one?.targets).toMatchObject({
      rewindFromId: uuid(1),
      rewindPrompt: "one",
      removedTurns: 2,
    });
    expect(one?.targets?.forkThroughId).toBeUndefined();
    expect(replyOne?.targets).toMatchObject({
      forkThroughId: uuid(1),
      rewindFromId: uuid(2),
      rewindPrompt: "two",
      removedTurns: 1,
    });
    // A person's message forks through the reply before it.
    expect(two?.targets).toMatchObject({ forkThroughId: uuid(1), rewindFromId: uuid(2) });
    // The last reply has no later turn to rewind to.
    expect(replyTwo?.targets?.rewindFromId).toBeUndefined();
    expect(replyTwo?.targets?.forkThroughId).toBe(uuid(2));
    // Only a reply names itself, for a Side Chat to offer to its source's draft.
    expect(replyTwo?.targets?.reply).toMatchObject({ turnId: uuid(2) });
    expect(two?.targets?.reply).toBeUndefined();
  });

  it("orders Chat messages by active turn and attempt even when host content ids sort backwards", () => {
    const viewWithUuidSortedContents = {
      thread: folderlessView.thread,
      turns: [
        {
          id: uuid(1),
          sequence: 1,
          userMessageRef: ref(90),
          attempts: [
            { id: uuid(501), outcome: "interrupted", responseRefs: [] },
            { id: uuid(502), outcome: "failed", responseRefs: [] },
            { id: uuid(503), outcome: "completed", responseRefs: [ref(10)] },
          ],
        },
        turn(2, 50, 20),
      ],
      // Mirrors SQLite readFolderlessContentBodies ordering by content_id ASC.
      contents: [
        content(10, "assistant", "later retry reply"),
        content(20, "assistant", "second reply"),
        content(50, "user", "second prompt"),
        content(90, "user", "first prompt"),
      ],
    };

    const messages = mobileTextMessages(viewWithUuidSortedContents as never);
    expect(messages.map((message) => message.content.body)).toEqual([
      "first prompt",
      "later retry reply",
      "second prompt",
      "second reply",
    ]);
  });

  it("keeps Sees images descriptions and citation snippets out of visible Chat messages", () => {
    const viewWithAuxiliaryContents = {
      thread: folderlessView.thread,
      turns: [
        {
          id: uuid(1),
          sequence: 1,
          userMessageRef: ref(11),
          attempts: [
            {
              id: uuid(501),
              outcome: "completed",
              describedImages: [
                {
                  attachmentId: uuid(701),
                  name: "login.png",
                  describedBy: { provider: "Local Vision", model: "Vision" },
                  description: ref(15),
                },
              ],
              responseRefs: [ref(12)],
            },
          ],
        },
        turn(2, 21, 22),
      ],
      citations: [{ citationId: uuid(801), snippetRef: ref(16) }],
      contents: [
        content(11, "user", "What is on this screen?"),
        content(12, "assistant", "It is a sign-in form."),
        content(15, "user", "Generated description of login.png"),
        content(16, "snippet", "Citation snippet text"),
        content(21, "user", "Unrelated follow-up"),
        content(22, "assistant", "Follow-up reply"),
      ],
    };

    const messages = mobileTextMessages(viewWithAuxiliaryContents as never);
    expect(messages.map((message) => message.content.body)).toEqual([
      "What is on this screen?",
      "It is a sign-in form.",
      "Unrelated follow-up",
      "Follow-up reply",
    ]);
  });

  it("returns the removed message above a draft already in the composer", () => {
    expect(composerAfterRewind("old message", "")).toBe("old message");
    expect(composerAfterRewind("old message", "half typed")).toBe("old message\n\nhalf typed");
  });

  it("names a fork once instead of stacking suffixes", () => {
    expect(mobileForkTitle("Plan (fork)", "fork")).toBe("Plan (fork)");
    expect(mobileForkTitle("Plan (branch 2)", "branch")).toBe("Plan (branch)");
    expect(mobileForkTitle("  ", "fork")).toBe("Task (fork)");
  });

  it("offers files from a phone only where the host asks no approval", () => {
    expect(mobileCodeRewindFilesOffer("full-access")).toEqual({ kind: "offered" });
    for (const posture of ["approval-gated", "auto-accept-edits"] as const) {
      expect(mobileCodeRewindFilesOffer(posture)).toEqual({
        kind: "conversation-only",
        reason: MOBILE_REWIND_FILES_NEED_COMPUTER,
      });
    }
    expect(mobileCodeRewindFilesOffer("plan").kind).toBe("conversation-only");
  });

  it("offers the files choice only when the preview says files can come back", () => {
    expect(
      mobileRewindScopes({
        kind: "changes",
        previewOperationId: uuid(1) as never,
        threadPaths: ["a.ts"],
        otherPaths: [],
        total: 1,
      }),
    ).toEqual(["both", "conversation", "files"]);
    expect(mobileRewindScopes({ kind: "unchanged" })).toEqual(["conversation"]);
    expect(mobileRewindScopes({ kind: "unavailable", reason: "no" })).toEqual(["conversation"]);
  });

  it("sends the Chat rewind on the thread's version and the first turn it removes", async () => {
    const { transport, authenticatedFetch } = transportReturning({
      kind: "thread-rewound",
      thread: { ...folderlessView.thread },
      rewindId: uuid(70),
      fromTurnId: uuid(2),
      removedTurnIds: [uuid(2)],
      rewoundAt: "2026-11-01T10:00:00.000Z",
    });
    await expect(
      rewindMobileFolderlessThread({
        transport,
        thread: folderlessView.thread as never,
        fromTurnId: uuid(2),
      }),
    ).rejects.toThrow(); // the fixture thread is not a full thread, so the host answer is refused
    const request = authenticatedFetch.mock.calls[0]?.[0];
    expect(request?.path).toBe("/api/chat/commands");
    expect(JSON.parse(String(request?.body))).toEqual({
      kind: WIRE_THREAD_COMMAND.text.rewind,
      threadId: uuid(900),
      expectedVersion: 7,
      turnId: uuid(2),
    });
  });

  it("tells the person nothing changed when the host reports a newer version", async () => {
    const { transport } = transportReturning({}, 409);
    await expect(
      forkMobileFolderlessThread({
        transport,
        thread: folderlessView.thread as never,
        throughTurnId: uuid(1),
      }),
    ).rejects.toMatchObject({
      category: "stale",
      message: "The thread changed on the host. Nothing changed.",
    });
  });

  it("asks the Work route to rewind and hands back the removed prompt", async () => {
    const { transport, authenticatedFetch } = transportReturning({
      kind: "thread-rewound",
      threadId: uuid(800),
      fromRequestId: uuid(2),
      removedTurns: 2,
      prompt: "second ask",
    });
    const result = await rewindMobileFolderThread({
      transport,
      threadId: uuid(800),
      fromRequestId: uuid(2),
    });
    expect(result.prompt).toBe("second ask");
    const request = authenticatedFetch.mock.calls[0]?.[0];
    expect(request?.path).toBe("/api/work/turns/rewind");
    expect(JSON.parse(String(request?.body))).toMatchObject({
      kind: WIRE_THREAD_COMMAND.folder.rewind,
      threadId: uuid(800),
      fromRequestId: uuid(2),
    });
  });

  it("asks the host to fork a checkout thread through the turn the person chose", async () => {
    const { transport, authenticatedFetch } = transportReturning({ kind: "nope" });
    await expect(
      forkMobileCheckoutThread({
        transport,
        sourceThreadId: uuid(700),
        sourceTitle: "Fix login",
        throughOperationId: uuid(5),
      }),
    ).rejects.toThrow();
    const body = JSON.parse(String(authenticatedFetch.mock.calls[0]?.[0].body));
    expect(body).toMatchObject({
      kind: WIRE_THREAD_COMMAND.checkout.fork,
      sourceThreadId: uuid(700),
      throughOperationId: uuid(5),
      title: "Fix login (fork)",
    });
  });

  it("shows the files a Code rewind would put back before anything changes", async () => {
    const { transport, authenticatedFetch } = transportReturning({});
    authenticatedFetch.mockImplementationOnce(async (input) => {
      const command = JSON.parse(String(input.body));
      return new Response(
        JSON.stringify({
          kind: "rewind-preview",
          operationId: command.operationId,
          fromOperationId: uuid(5),
          removedTurns: 3,
          rollback: "handoff",
          files: {
            kind: "changes",
            selection: { threadPaths: ["src/a.ts"], stateToken: "b".repeat(64) },
            changes: {
              files: [
                { path: "src/a.ts", insertions: 1, deletions: 0 },
                { path: "person.txt", insertions: 1, deletions: 0 },
              ],
              total: 2,
              truncated: false,
            },
          },
        }),
        { status: 200 },
      );
    });
    const preview = await previewMobileCodeRewind(transport, {
      threadId: uuid(700) as never,
      checkoutId: uuid(701) as never,
      fromOperationId: uuid(5),
    });
    expect(preview.removedTurns).toBe(3);
    expect(preview.files).toEqual({
      kind: "changes",
      previewOperationId: JSON.parse(String(authenticatedFetch.mock.calls[0]?.[0].body))
        .operationId,
      threadPaths: ["src/a.ts"],
      otherPaths: ["person.txt"],
      total: 2,
    });
    if (preview.files.kind !== "changes") throw new Error("Missing file preview");
    const input = {
      threadId: uuid(700) as never,
      checkoutId: uuid(701) as never,
      fromOperationId: uuid(5),
      previewOperationId: preview.files.previewOperationId,
      scope: "files",
    } as const;
    expect(buildMobileCodeRewindCommand(input)).toMatchObject({ ...input, fileScope: "thread" });
    expect(buildMobileCodeRewindCommand({ ...input, fileScope: "folder" })).toMatchObject({
      ...input,
      fileScope: "folder",
    });
    expect(JSON.parse(String(authenticatedFetch.mock.calls[0]?.[0].body)).kind).toBe(
      "preview-code-rewind",
    );
  });

  it("keeps files out of Rewind when an older host only knows how to reset the folder", async () => {
    const { transport, authenticatedFetch } = transportReturning({});
    authenticatedFetch.mockImplementationOnce(async (input) => {
      const command = JSON.parse(String(input.body));
      return Response.json({
        kind: "rewind-preview",
        operationId: command.operationId,
        fromOperationId: uuid(5),
        removedTurns: 1,
        rollback: "handoff",
        files: {
          kind: "changes",
          changes: {
            files: [{ path: "person.txt", insertions: 1, deletions: 0 }],
            total: 1,
            truncated: false,
          },
        },
      });
    });
    const { files } = await previewMobileCodeRewind(transport, {
      threadId: uuid(700) as never,
      checkoutId: uuid(701) as never,
      fromOperationId: uuid(5),
    });
    expect(files).toMatchObject({ kind: "unavailable", reason: expect.stringContaining("host") });
    expect(mobileRewindScopes(files)).toEqual(["conversation"]);
  });

  it("says a Code rewind's files stay put when their point was saved in another checkout", async () => {
    const { transport, authenticatedFetch } = transportReturning({});
    authenticatedFetch.mockImplementationOnce(async (input) => {
      const command = JSON.parse(String(input.body));
      return new Response(
        JSON.stringify({
          kind: "rewind-preview",
          operationId: command.operationId,
          fromOperationId: uuid(5),
          removedTurns: 1,
          rollback: "handoff",
          files: { kind: "unavailable", reason: "unreadable", detail: "other-checkout" },
        }),
        { status: 200 },
      );
    });
    const preview = await previewMobileCodeRewind(transport, {
      threadId: uuid(700) as never,
      checkoutId: uuid(701) as never,
      fromOperationId: uuid(5),
    });
    expect(preview.files).toEqual({
      kind: "unavailable",
      reason: "This point was saved in another checkout, so only the conversation can go back.",
    });
  });

  it("still lets a phone built before the detail decode the preview and rewind the conversation", () => {
    // The rewind preview exactly as phones built before the detail decode
    // it: strict structs, and an unavailable files part with no `detail`.
    const OlderPhoneRewindPreview = Schema.Struct({
      kind: Schema.Literal("rewind-preview"),
      operationId: CodeOperationId,
      fromOperationId: CodeOperationId,
      removedTurns: Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0))),
      files: Schema.Union([
        Schema.Struct({
          kind: Schema.Literal("changes"),
          changes: CheckoutTurnChangedFiles,
        }),
        Schema.Struct({ kind: Schema.Literal("unchanged") }),
        Schema.Struct({
          kind: Schema.Literal("unavailable"),
          reason: CodeRewindFilesUnavailableReason,
        }),
      ]),
      rollback: Schema.Literals(["native", "handoff"]),
    });
    const answer = {
      kind: "rewind-preview",
      operationId: uuid(810),
      fromOperationId: uuid(5),
      removedTurns: 1,
      rollback: "handoff",
      files: { kind: "unavailable", reason: "unreadable", detail: "other-checkout" },
    };

    // Read strictly, the unknown field would refuse the whole preview; a host
    // answer drops it, which is what keeps that phone able to rewind.
    expect(() =>
      Schema.decodeUnknownSync(OlderPhoneRewindPreview, { onExcessProperty: "error" })(answer),
    ).toThrow();
    const decoded = decodeHostAnswer(OlderPhoneRewindPreview)(answer);
    expect(decoded.files).toEqual({ kind: "unavailable", reason: "unreadable" });
    if (decoded.files.kind !== "unavailable") throw new Error("files");
    const files = {
      kind: "unavailable" as const,
      reason: MOBILE_REWIND_FILES_UNAVAILABLE[decoded.files.reason],
    };
    expect(files.reason).toBe("The files could not be compared with this point.");
    expect(mobileRewindScopes(files)).toEqual(["conversation"]);
  });

  it("shows the host's own sentence when a Code rewind is refused", async () => {
    const { transport, authenticatedFetch } = transportReturning({});
    authenticatedFetch.mockImplementationOnce(async (input) => {
      const command = JSON.parse(String(input.body));
      return new Response(
        JSON.stringify({
          kind: "operation-failed",
          operationId: command.operationId,
          failure: {
            category: "waiting",
            message:
              "A turn is running in this thread. Wait for it to finish or stop it, then rewind.",
          },
        }),
        { status: 200 },
      );
    });
    await expect(
      rewindMobileCheckoutThread(transport, {
        threadId: uuid(700) as never,
        checkoutId: uuid(701) as never,
        fromOperationId: uuid(5),
        scope: "conversation",
      }),
    ).rejects.toThrow("A turn is running in this thread.");
  });

  it("targets a Work message the way the desktop does", () => {
    const turns = [
      { requestId: uuid(1), prompt: "first" },
      { requestId: uuid(2), prompt: "second" },
    ] as never;
    expect(mobileFolderTurnTargets(turns, 0, "user")).toEqual({
      rewindFromId: uuid(1),
      rewindPrompt: "first",
      removedTurns: 2,
    });
    expect(mobileFolderTurnTargets(turns, 0, "assistant")).toEqual({
      forkThroughId: uuid(1),
      rewindFromId: uuid(2),
      rewindPrompt: "second",
      removedTurns: 1,
    });
    expect(mobileFolderTurnTargets(turns, 1, "assistant").rewindFromId).toBeUndefined();
  });

  it("offers a Code fork only after a finished turn and returns no empty prompt", () => {
    const turns = [
      { operationId: uuid(1), status: "failed", prompt: "first" },
      { operationId: uuid(2), status: "completed", prompt: "" },
      { operationId: uuid(3), status: "completed", prompt: "third" },
    ];
    expect(mobileCheckoutTurnTargets(turns, 1, "user").forkThroughId).toBeUndefined();
    expect(mobileCheckoutTurnTargets(turns, 1, "user").rewindPrompt).toBeUndefined();
    expect(mobileCheckoutTurnTargets(turns, 2, "user").forkThroughId).toBe(uuid(2));
    expect(mobileCheckoutTurnTargets(turns, 0, "assistant").rewindPrompt).toBeUndefined();
  });

  it("returns no message to the composer where somebody else wrote it", () => {
    const sender = { kind: "thread", threadId: uuid(9) } as const;
    const work = [
      { requestId: uuid(1), prompt: "first" },
      { requestId: uuid(2), prompt: "second", sender },
    ] as never;
    const code = [
      { operationId: uuid(1), status: "completed", prompt: "first" },
      { operationId: uuid(2), status: "completed", prompt: "second", sender },
    ];
    const chat = {
      ...folderlessView,
      turns: folderlessView.turns.map((turn) => ({ ...turn, sender })),
    } as never;
    for (const targets of [
      mobileFolderTurnTargets(work, 1, "user"),
      mobileFolderTurnTargets(work, 0, "assistant"),
      mobileCheckoutTurnTargets(code, 1, "user"),
      mobileCheckoutTurnTargets(code, 0, "assistant"),
      mobileTextMessages(chat)[0]?.targets,
    ]) {
      expect(targets?.rewindFromId).toBeDefined();
      expect(targets).not.toHaveProperty("rewindPrompt");
    }
  });
});
