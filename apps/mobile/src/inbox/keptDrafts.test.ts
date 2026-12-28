import { describe, expect, it } from "vitest";
import {
  KEPT_DRAFT_MAX_AGE_MS,
  KEPT_DRAFTS,
  draftIsKept,
  keptDraftsText,
  restoreKeptDrafts,
} from "./keptDrafts";
import type { KeptDraft } from "./threadDrafts";

const studio = { hostId: "host-1", hostKeyFingerprint: "key-1", keyId: "device-1" };
const NOW = 1_800_000_000_000;
const thread = (id: string, host = studio) =>
  `${host.hostKeyFingerprint}:${host.hostId}:work:${id}`;
const draft = (id: string, extra: Partial<KeptDraft> = {}): KeptDraft => ({
  thread: thread(id),
  text: `words ${id}`,
  at: NOW - 1000,
  ...extra,
});

describe("kept drafts", () => {
  it("brings back each thread's unsent words, file mentions and unanswered message for the pairing they were written under", () => {
    const entries: ReadonlyArray<KeptDraft> = [
      draft("a", {
        fileMentions: ["src/a.ts"],
        mode: "code",
        projectId: "atlas",
        unanswered: { words: "words a", id: "m1" },
        mayBeSent: "words a",
      }),
      draft("b"),
    ];
    const text = keptDraftsText(entries, [studio], NOW);
    expect(text).toBeDefined();
    expect(restoreKeptDrafts(text ?? null, [studio], NOW)).toEqual(
      expect.arrayContaining([...entries]),
    );
    expect(restoreKeptDrafts(text ?? null, [studio], NOW)).toHaveLength(2);
  });

  it("drops drafts older than seven days, and those of a computer paired again or taken off the phone", () => {
    const old = draft("old", { at: NOW - KEPT_DRAFT_MAX_AGE_MS - 1 });
    const text = keptDraftsText([old, draft("fresh")], [studio], NOW);
    expect(restoreKeptDrafts(text ?? null, [studio], NOW).map((entry) => entry.thread)).toEqual([
      thread("fresh"),
    ]);
    // Written, then read later than seven days after the change.
    const written = keptDraftsText([draft("fresh")], [studio], NOW);
    expect(restoreKeptDrafts(written ?? null, [studio], NOW + KEPT_DRAFT_MAX_AGE_MS)).toEqual([]);
    expect(restoreKeptDrafts(written ?? null, [{ ...studio, keyId: "device-2" }], NOW)).toEqual([]);
    expect(
      restoreKeptDrafts(written ?? null, [{ ...studio, hostKeyFingerprint: "key-2" }], NOW),
    ).toEqual([]);
    expect(restoreKeptDrafts(written ?? null, [], NOW)).toEqual([]);
    // A draft of a computer no longer paired is not written.
    expect(keptDraftsText([draft("a")], [], NOW)).toBeUndefined();
  });

  it("keeps only safe attachment labels for eligible drafts, never paths or secrets", () => {
    const names = [
      "report.pdf",
      "/private/tmp/photo.png",
      "sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCD",
    ];
    const untraced = new Map([[studio.hostId, new Set(["work:hidden"])]]);
    const saved = keptDraftsText(
      [
        draft("one", { attachmentNames: names }),
        draft("hidden", { attachmentNames: ["private.pdf"] }),
        draft("secret", { text: names[2] ?? "", attachmentNames: ["secret.pdf"] }),
      ],
      [studio],
      NOW,
      untraced,
    );
    expect(saved).not.toContain("private");
    expect(saved).not.toContain("secret");
    expect(saved).not.toContain("sk-ant");
    const back = restoreKeptDrafts(saved ?? null, [studio], NOW);
    expect(back).toEqual([draft("one", { attachmentNames: ["report.pdf", "", ""] })]);
    expect(restoreKeptDrafts(saved ?? null, [{ ...studio, keyId: "new-key" }], NOW)).toEqual([]);
  });

  it("keeps the hundred most recently written drafts and never one over 32 KB", () => {
    const many = Array.from({ length: KEPT_DRAFTS + 20 }, (_, index) =>
      draft(`t${index}`, { at: NOW - 100_000 + index }),
    );
    const huge = draft("huge", { text: "x".repeat(33 * 1024), at: NOW });
    const text = keptDraftsText([...many, huge], [studio], NOW);
    const back = restoreKeptDrafts(text ?? null, [studio], NOW);
    expect(back).toHaveLength(KEPT_DRAFTS);
    expect(back.some((entry) => entry.thread === thread("huge"))).toBe(false);
    expect(back.some((entry) => entry.thread === thread("t0"))).toBe(false);
    expect(back.some((entry) => entry.thread === thread(`t${KEPT_DRAFTS + 19}`))).toBe(true);
  });

  it("never keeps the words of a Leave no trace thread or words that hold a secret", () => {
    const secret = draft("secret", {
      text: "use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789ABCD",
    });
    const untraced = new Map([[studio.hostId, new Set(["work:hidden"])]]);
    const text = keptDraftsText(
      [draft("hidden"), secret, draft("ordinary")],
      [studio],
      NOW,
      untraced,
    );
    expect(restoreKeptDrafts(text ?? null, [studio], NOW).map((entry) => entry.thread)).toEqual([
      thread("ordinary"),
    ]);
  });

  it("keeps where a Side Chat reply came from, and drops what is no such reference", () => {
    const reference = {
      sidecarThreadId: "00000000-0000-4000-8000-000000000001",
      sourceThreadId: "00000000-0000-4000-8000-000000000002",
      sourceMode: "work",
      turnId: "00000000-0000-4000-8000-000000000003",
      attemptId: "00000000-0000-4000-8000-000000000004",
      answerDigest: "a".repeat(64),
    };
    const entry = {
      ...draft("a"),
      sideChatReturns: [reference] as unknown as NonNullable<KeptDraft["sideChatReturns"]>,
    };
    const text = keptDraftsText([entry], [studio], NOW) ?? "";
    expect(restoreKeptDrafts(text, [studio], NOW)).toEqual([entry]);
    expect(restoreKeptDrafts(text.replace("a".repeat(64), "not a digest"), [studio], NOW)).toEqual([
      draft("a"),
    ]);
  });

  it("says beforehand which words outlast the app", () => {
    expect(draftIsKept(draft("a"))).toBe(true);
    expect(draftIsKept(draft("a", { text: "x".repeat(33 * 1024) }))).toBe(false);
  });

  it("ignores text that is not a kept list", () => {
    expect(restoreKeptDrafts(null, [studio], NOW)).toEqual([]);
    expect(restoreKeptDrafts("not json", [studio], NOW)).toEqual([]);
    expect(restoreKeptDrafts('{"version":2,"drafts":[]}', [studio], NOW)).toEqual([]);
  });
});
