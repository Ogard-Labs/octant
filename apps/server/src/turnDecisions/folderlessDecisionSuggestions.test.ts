import {
  decodeFolderlessNavigationRow,
  decodeFolderlessThreadView,
  type FolderlessThreadView,
} from "@octant/contracts/folderless-threads";
import { describe, expect, it, vi } from "vitest";
import { FolderlessDecisionSuggestions } from "./folderlessDecisionSuggestions";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const threadId = id(1);
const providerInstanceId = id(2);
const now = "2026-12-15T10:00:00.000Z";
const first = "Should we share the draft?";
const other = "Which file should I use?";

function view(
  sequence: number,
  options: { readonly retry?: boolean; readonly rewind?: boolean } = {},
): FolderlessThreadView {
  const contents = [
    "Should I repeat this prompt?",
    "Draft ready. Should we ",
    "share the draft?",
    other,
  ].map((body, index) => ({
    contentId: id(10 + index),
    role: index === 0 ? "user" : "assistant",
    body,
    digest: "b".repeat(64),
    byteLength: body.length,
  }));
  const refs = contents.map(({ contentId, digest, byteLength }) => ({
    contentId,
    digest,
    byteLength,
  }));
  function attempt(turn: number, n: number, outcome: string) {
    return {
      id: id(20 + n),
      threadId,
      turnId: id(30 + turn),
      outcome,
      providerInstanceId,
      providerSessionId: id(40),
      contextManifestId: id(41),
      modelId: "test",
      responseRefs: turn === 1 ? refs.slice(1, 3) : refs.slice(3),
      citationIds: [],
      createdAt: now,
      updatedAt: now,
    };
  }
  return decodeFolderlessThreadView({
    thread: {
      id: threadId,
      title: "Review",
      lifecycle: "active",
      providerInstanceId,
      modelId: "test",
      researchEnabled: false,
      researchRouting: "automatic",
      personalityInstructions: "Clear and brief.",
      version: 1,
      createdAt: now,
      updatedAt: now,
    },
    lastSequence: sequence,
    turns: [1, 2].map((n) => ({
      id: id(30 + n),
      sequence: n,
      threadId,
      userMessageRef: refs[0],
      attachmentIds: [],
      attempts:
        n === 1
          ? [attempt(1, 1, "completed"), ...(options.retry ? [attempt(1, 2, "completed")] : [])]
          : [attempt(2, 3, "completed"), attempt(2, 4, "failed")],
      createdAt: now,
      ...(options.rewind && n === 2 ? { rewound: { rewindId: id(50), rewoundAt: now } } : {}),
    })),
    contents,
    attachments: [],
    citations: [],
    workItems: [],
    workListVersion: 0,
    followUpVersion: 0,
  });
}

function navigation(v: FolderlessThreadView) {
  return decodeFolderlessNavigationRow({
    id: threadId,
    title: v.thread.title,
    providerInstanceId,
    updatedAt: now,
    lastSequence: v.lastSequence,
    followUpOpen: false,
    executing: false,
  });
}

describe("Chat decision suggestions", () => {
  it("quotes completed assistant replies across turns and rechecks visibility before serving a cached result", () => {
    const chat = view(4);
    let listed = true;
    const read = vi.fn(() => chat);
    const source = new FolderlessDecisionSuggestions({
      threads: () => [navigation(chat)],
      listed: () => listed,
      read,
    });
    expect(source.list(id(99))).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    const rows = source.list();
    expect(rows.map((row) => row.text)).toEqual([first, other]);
    expect(rows[0]).toMatchObject({
      mode: "chat",
      threadId,
      threadTitle: "Review",
      sourceTurnId: id(31),
      sourceOffset: "Draft ready. ".length,
      requestedAt: now,
      excerpt: "Draft ready. " + first,
    });
    expect(source.list(threadId)).toEqual(rows);
    expect(read).toHaveBeenCalledTimes(1);
    listed = false;
    expect(source.list()).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("removes rewound replies and gives a regenerated question its own identity", () => {
    let chat = view(4);
    const sources = { threads: () => [navigation(chat)], listed: () => true, read: () => chat };
    const source = new FolderlessDecisionSuggestions(sources);
    const old = source.list()[0]?.deferralKey;
    expect(old).toMatch(/^[a-f0-9]{64}$/u);
    expect(new FolderlessDecisionSuggestions(sources).list()[0]?.deferralKey).toBe(old);
    chat = view(6, { rewind: true, retry: true });
    const rows = source.list();
    expect(rows.map((row) => row.text)).toEqual([first]);
    expect(rows[0]?.deferralKey).not.toBe(old);
  });

  it("does not expose incomplete replies or threads put away by the person", () => {
    const chat = view(4);
    const read = vi.fn(() => ({ ...chat, contents: chat.contents.slice(0, 2) }));
    const row = navigation(chat);
    const source = new FolderlessDecisionSuggestions({
      threads: () => [row],
      listed: () => true,
      read,
    });
    expect(source.list()).toEqual([]);
    read.mockClear();
    const completed = new FolderlessDecisionSuggestions({
      threads: () => [{ ...row, completedAt: row.updatedAt }],
      listed: () => true,
      read,
    });
    expect(completed.list(threadId)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("does not promote a mismatched response or a private part to a suggestion", () => {
    const chat = view(4);
    const contents = chat.contents.map((part, index) =>
      index === 1
        ? { ...part, digest: "a".repeat(64) }
        : index === 3
          ? { ...part, parts: [{ kind: "reasoning", text: other }] }
          : part,
    );
    const source = new FolderlessDecisionSuggestions({
      threads: () => [navigation(chat)],
      listed: () => true,
      read: () => decodeFolderlessThreadView({ ...chat, contents }),
    });
    expect(source.list()).toEqual([]);
  });
});
