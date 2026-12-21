import { describe, expect, it, vi } from "vitest";
import { acceptContinuationDraft, createThreadDrafts } from "./threadDrafts";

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
