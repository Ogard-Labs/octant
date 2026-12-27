import { describe, expect, it, vi } from "vitest";
import { decodeSideChatDraftReturnReference } from "@octant/contracts";
import { acceptContinuationDraft, createThreadDrafts, messageIdentity } from "./threadDrafts";

describe("what is being written in a thread", () => {
  it("is cleared by the send that took it, and not what was written since", () => {
    const drafts = createThreadDrafts();
    const cleared: string[] = [];
    drafts.onSent((thread, text) => cleared.push(`${thread} ${text}`));
    drafts.keep("a", "one");
    drafts.sent("a", "one");
    expect(drafts.read("a")).toBe("");
    drafts.keep("a", "two");
    drafts.sent("a", "one");
    expect(drafts.read("a")).toBe("two");
    expect(cleared).toEqual(["a one", "a one"]);
  });

  it("leaves with the computer it was written to", () => {
    const drafts = createThreadDrafts();
    drafts.keep("a:1", "one");
    drafts.keep("b:1", "two");
    drafts.keepOnly((thread) => thread.startsWith("b:"));
    expect(drafts.read("a:1")).toBe("");
    expect(drafts.read("b:1")).toBe("two");
  });

  it("remembers words whose send had no clear answer until they are sent", () => {
    const drafts = createThreadDrafts();
    drafts.noteMayBeSent("a", " one ");
    expect(drafts.mayBeSent("a")).toBe("one");
    expect(drafts.mayBeSent("b")).toBeUndefined();
    drafts.sent("a", "one");
    expect(drafts.mayBeSent("a")).toBeUndefined();
  });
});

describe("what was written before the app was closed", () => {
  it("does not replace words written in this run with words kept from before the restart", () => {
    const drafts = createThreadDrafts(() => 10);
    drafts.keep("a", "typed now");
    drafts.restore([
      { thread: "a", text: "kept earlier", at: 1 },
      { thread: "b", text: "other", fileMentions: ["src/x.ts"], mode: "work", at: 2 },
      { thread: "c", text: "", mayBeSent: "sent maybe", at: 3 },
    ]);
    expect(drafts.read("a")).toBe("typed now");
    expect(drafts.read("b")).toBe("other");
    expect(drafts.readFileMentions("b")).toEqual(["src/x.ts"]);
    expect(drafts.readMode("b")).toBe("work");
    expect(drafts.mayBeSent("c")).toBe("sent maybe");
  });

  it("does not bring back words cleared or sent in this run before the kept ones were read", () => {
    const drafts = createThreadDrafts(() => 10);
    drafts.keep("a", "typed now");
    drafts.keep("a", "");
    drafts.keep("b", "sent now");
    drafts.sent("b", "sent now");
    drafts.restore([
      { thread: "a", text: "kept earlier", at: 1 },
      { thread: "b", text: "kept earlier", at: 2 },
    ]);
    expect(drafts.read("a")).toBe("");
    expect(drafts.read("b")).toBe("");
  });

  it("lists each draft with its marks and when it last changed, and tells listeners", () => {
    let now = 100;
    const drafts = createThreadDrafts(() => now);
    let changes = 0;
    const stop = drafts.onChange(() => (changes += 1));
    drafts.keep("a", "one", "code");
    now = 200;
    drafts.noteUnanswered("a", { words: "one", id: "m1" });
    drafts.noteMayBeSent("b", "two");
    expect(drafts.entries()).toEqual([
      { thread: "a", text: "one", mode: "code", unanswered: { words: "one", id: "m1" }, at: 200 },
      { thread: "b", text: "", mayBeSent: "two", at: 200 },
    ]);
    expect(changes).toBe(3);
    stop();
    drafts.keep("a", "");
    expect(changes).toBe(3);
  });
});

it("accepts the copied text only into an empty composer on the chosen pairing", () => {
  const drafts = createThreadDrafts();
  drafts.keep("a:1", "local");
  expect(acceptContinuationDraft(drafts, "a:1", "copy")).toBe(false);
  drafts.noteMayBeSent("b:1", "awaiting answer");
  expect(acceptContinuationDraft(drafts, "b:1", "copy")).toBe(false);
  expect(acceptContinuationDraft(drafts, "c:1", "  copy ")).toBe(true);
  expect(drafts.read("c:1")).toBe("  copy ");
  expect(drafts.read("a:1")).toBe("local");
  expect(drafts.read("b:1")).toBe("");
});

it("remembers a change of Project without changing the words and clears it on send", () => {
  const drafts = createThreadDrafts();
  const changed = vi.fn();
  drafts.onChange(changed);
  drafts.keep("new", "Read", "code", "atlas");
  drafts.keep("new", "Read", "work", "notes");
  expect(changed).toHaveBeenCalledTimes(2);
  const restored = createThreadDrafts();
  restored.restore(drafts.entries());
  expect(restored.readMode("new")).toBe("work");
  expect(restored.readProjectId("new")).toBe("notes");
  restored.sent("new", "Read");
  expect(restored.readProjectId("new")).toBeUndefined();
});

describe("Side Chat replies put into a draft", () => {
  const id = (last: number) => `00000000-0000-4000-8000-${String(last).padStart(12, "0")}`;
  const reply = (turn: number) =>
    decodeSideChatDraftReturnReference({
      sidecarThreadId: id(1),
      sourceThreadId: id(2),
      sourceMode: "work",
      turnId: id(turn),
      attemptId: id(turn + 100),
      answerDigest: "a".repeat(64),
    });

  it("go after what was written, once each and four at most, and tell an open composer", () => {
    const drafts = createThreadDrafts(() => 10);
    const taken: string[] = [];
    drafts.onPutIn((thread, text) => taken.push(`${thread}: ${text}`));
    drafts.keep("a", "Mine");
    expect(drafts.addSideChatReply("a", "Theirs", reply(10))).toBe("added");
    expect(drafts.read("a")).toBe("Mine\n\nTheirs");
    expect(taken).toEqual(["a: Mine\n\nTheirs"]);
    expect(drafts.addSideChatReply("a", "Theirs", reply(10))).toBe("already-there");
    for (const turn of [11, 12, 13]) drafts.addSideChatReply("a", "More", reply(turn));
    expect(drafts.addSideChatReply("a", "Too many", reply(14))).toBe("full");
    expect(drafts.read("a")).not.toContain("Too many");
    expect(drafts.entries()[0]?.sideChatReturns).toHaveLength(4);
  });

  it("leave with the words, and come back with a message that was not sent", () => {
    const drafts = createThreadDrafts(() => 10);
    drafts.addSideChatReply("a", "Theirs", reply(10));
    drafts.sent("a", "Theirs");
    expect(drafts.readSideChatReturns("a")).toEqual([]);
    drafts.keep("a", "Theirs");
    expect(drafts.bringBackSideChatReturns("a", [reply(10)])).toBe(true);
    expect(drafts.readSideChatReturns("a")).toEqual([reply(10)]);
    expect(drafts.bringBackSideChatReturns("a", [reply(11), reply(12), reply(13), reply(14)])).toBe(
      false,
    );
    drafts.keep("a", "");
    expect(drafts.readSideChatReturns("a")).toEqual([]);
  });

  it("make the same words another message", () => {
    const words = { prompt: "Go", attachmentIds: [], mentionPaths: undefined };
    const plain = messageIdentity({ ...words, sideChatReturns: undefined });
    expect(messageIdentity({ ...words, sideChatReturns: [] })).toBe(plain);
    expect(messageIdentity({ ...words, sideChatReturns: [reply(10)] })).not.toBe(plain);
  });
});
