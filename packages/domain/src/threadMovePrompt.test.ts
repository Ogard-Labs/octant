import { describe, expect, it } from "vitest";
import {
  requestedMoveContinuation,
  readThreadMovePrompt,
  replaceableMoveRead,
  resolveMoveComputer,
  threadMoveChoices,
} from "./threadMovePrompt";

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const computers = [
  { name: "Studio Mac", memberId: first },
  { name: "Devbox", memberId: second },
];

describe("asking to move the current thread", () => {
  it.each([
    [
      'Hi need to reboot this mac, please move this thread to @"Studio Mac" and continue',
      "Studio Mac",
      true,
    ],
    ['Please continue on @"Studio Mac"', "Studio Mac", true],
    ["can you move this thread and work to @Office-MBP and continue there?", "Office-MBP", true],
    [
      'Could you please move this conversation and its changes over to @"Studio Mac", then resume there?',
      "Studio Mac",
      true,
    ],
    ["Please transfer the thread with my work to @Devbox", "Devbox", false],
    [
      "Move this thread and the uncommitted changes to @Devbox and keep working there.",
      "Devbox",
      true,
    ],
    ["Can you keep working on @Devbox?", "Devbox", true],
    ["  Continue on @devbox.  ", "devbox", true],
    ["Can you resume this conversation on @“Studio Mac”?", "Studio Mac", true],
    ["Please move this thread to @Devbox", "Devbox", false],
    ["Move this thread to @Devbox, then continue there.", "Devbox", true],
    ["I need to restart my computer. Please continue on @devbox!", "devbox", true],
    ["Hi, I’m going to reboot this Mac. Please continue on @Devbox.", "Devbox", true],
  ] as const)("recognizes %s", (draft, name, continuing) => {
    expect(readThreadMovePrompt(draft)).toEqual({ target: { name }, continuing });
  });

  it.each([
    "Don't move this thread to @devbox",
    "Please do not continue on @devbox",
    "Explain how to move this thread to @devbox",
    'Write "Please continue on @devbox"',
    "Build this on @devbox",
    "Can you move this thread and work on the tests to @devbox?",
    "Move this thread and delete the changes to @devbox",
    "Can you move this thread and work to @devbox and continue there with a deployment?",
    "Move this thread and work to @devbox or @studio",
    "Do not move this thread and work to @devbox",
    "Continue on @src/index.ts",
    "Continue on @model(personal/agent)",
    "Continue on @provider(work)",
    "Continue on @devbox or @studio",
    "Continue on @devbox and delete my files",
    "Continue on @devbox\nRun the deployment",
    "Move another thread to @devbox",
    'Continue on @"Devbox',
    "Please continue on @",
    "Please continue on devbox",
  ])("leaves other messages alone, including %s", (draft) => {
    expect(readThreadMovePrompt(draft)).toBeUndefined();
  });

  it("leaves paths and structured agent queries in the usual picker", () => {
    for (const query of [
      "src/file",
      "model(x)",
      "provider(personal)",
      "computer(",
      "name:profile",
    ]) {
      expect(
        threadMoveChoices(computers, "Continue on @" + query, { start: 12, query }),
      ).toBeUndefined();
    }
    expect(readThreadMovePrompt("Continue on @" + "x".repeat(30_000))).toBeUndefined();
  });

  it("keeps an existing computer mention bound to its Project", () => {
    expect(
      readThreadMovePrompt("Continue on @computer(" + first + ", project=" + second + ")"),
    ).toEqual({
      target: { memberId: first, projectId: second },
      continuing: true,
    });
  });

  it("matches one complete name without guessing from a prefix or a duplicate", () => {
    expect(resolveMoveComputer(computers, { name: "STUDIO mac" })).toEqual(computers[0]);
    expect(resolveMoveComputer(computers, { name: "Studio" })).toBeUndefined();
    expect(resolveMoveComputer(computers, { memberId: first })).toEqual(computers[0]);
    expect(resolveMoveComputer(computers, { memberId: crypto.randomUUID() })).toBeUndefined();
    expect(
      resolveMoveComputer([...computers, { name: "DEVBOX", memberId: first }], { name: "Devbox" }),
    ).toBeUndefined();
  });

  it("offers only move targets at the destination and inserts one quoted name", () => {
    const request = "can you move this thread and work to @Stu";
    expect(
      threadMoveChoices(computers, request, { start: request.indexOf("@"), query: "Stu" })?.[0]
        ?.memberId,
    ).toBe(first);
    const draft = "Please continue on @Stu";
    const choices = threadMoveChoices(computers, draft, {
      start: draft.indexOf("@"),
      query: "Stu",
    });
    expect(choices).toEqual([{ memberId: first, label: "Studio Mac", reference: '@"Studio Mac"' }]);
    expect(threadMoveChoices(computers, "Build on @", { start: 9, query: "" })).toBeUndefined();
    expect(threadMoveChoices(computers, "Continue on @", { start: 12, query: "" })).toHaveLength(2);
    expect(threadMoveChoices(computers, "Continue on @x", { start: 12, query: "x" })).toHaveLength(
      1,
    );
  });

  it("puts an exact name first and rejects reassignment of a name shown in the picker", () => {
    const draft = "Continue on @devbox";
    const known = [
      { name: "Devbox-2", memberId: first },
      { name: "Devbox", memberId: second },
    ];
    const choices = threadMoveChoices(known, draft, { start: 12, query: "devbox" });
    expect(choices?.[0]?.memberId).toBe(second);
    const request = readThreadMovePrompt(draft, known);
    if (!request) throw new Error("Expected a request to continue.");
    expect(resolveMoveComputer(known, request.target)?.memberId).toBe(second);
    expect(
      resolveMoveComputer([{ name: "Devbox", memberId: first }], request.target),
    ).toBeUndefined();
  });

  it("allows a new request to replace only a read", () => {
    expect(replaceableMoveRead({ kind: "prompt" })).toBe(true);
    expect(replaceableMoveRead({ kind: "preview" })).toBe(true);
    expect(replaceableMoveRead({ kind: "preview", askPhone: "a".repeat(64) })).toBe(false);
    for (const kind of ["confirm", "cancel", "retry", "publish-handover"] as const)
      expect(replaceableMoveRead({ kind })).toBe(false);
  });

  it("distinguishes homonyms and round-trips punctuation in a computer name", () => {
    const targets = [
      { name: "Office", memberId: first },
      { name: "OFFICE", memberId: second },
      { name: 'José’s "Mac"', memberId: crypto.randomUUID() },
    ];
    const choices = threadMoveChoices(targets, "Continue on @", { start: 12, query: "" });
    expect(new Set(choices?.map((item) => item.label.toLowerCase())).size).toBe(3);
    for (const choice of choices ?? []) {
      const parsed = readThreadMovePrompt("Continue on " + choice.reference);
      expect(parsed && resolveMoveComputer(targets, parsed.target)?.memberId).toBe(choice.memberId);
    }
  });
});

describe("move continuation", () => {
  it("accepts a move without a message or a single reviewed route", () => {
    expect(requestedMoveContinuation({})).toBeUndefined();
    expect(requestedMoveContinuation({ continueText: true })).toBe("chat");
    expect(requestedMoveContinuation({ continueFolder: true })).toBe("work");
    expect(requestedMoveContinuation({ continueCheckout: true })).toBe("code");
  });

  it("rejects conflicting requests from any pair of routes", () => {
    expect(requestedMoveContinuation({ continueText: true, continueFolder: true })).toBe(
      "conflict",
    );
    expect(requestedMoveContinuation({ continueText: true, continueCheckout: true })).toBe(
      "conflict",
    );
    expect(requestedMoveContinuation({ continueFolder: true, continueCheckout: true })).toBe(
      "conflict",
    );
  });
});
