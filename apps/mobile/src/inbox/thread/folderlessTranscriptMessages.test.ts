import { describe, expect, it } from "vitest";
import { folderlessTranscriptMessages } from "./folderlessTranscriptMessages";

const ref = (contentId: string) => ({ contentId, digest: contentId });
const fragment = (id: string, body: string) => ({ ...ref(id), role: "assistant", body });

function replies(contents: ReadonlyArray<object>) {
  return folderlessTranscriptMessages({
    turns: [
      {
        id: "original",
        userMessageRef: ref("prompt"),
        attempts: [
          { outcome: "interrupted", responseRefs: [ref("a"), ref("b")] },
          { outcome: "completed", responseRefs: [ref("c"), ref("d")] },
        ],
      },
      { id: "next", userMessageRef: ref("next-prompt"), attempts: [] },
    ],
    contents: [
      { ...ref("prompt"), role: "user", body: "Delegate this" },
      ...contents,
      { ...ref("next-prompt"), role: "user", body: "Continue" },
    ],
  } as never).filter((row) => row.content.role === "assistant");
}

describe("Chat reply fragments on the phone", () => {
  it("keeps retries apart and moves the completed answer's actions to its stable row", () => {
    const first = fragment("c", "Second ");
    const rows = replies([
      fragment("d", "try"),
      fragment("b", "ing"),
      first,
      fragment("a", "Wait"),
    ]);
    expect(rows.map((row) => row.reply?.body)).toEqual(["Waiting", "Second try"]);
    expect(rows[0]?.targets).toBeUndefined();
    expect(rows[1]?.content).toBe(first);
    expect(first.body).toBe("Second ");
    expect(rows[1]?.targets).toMatchObject({
      forkThroughId: "original",
      rewindFromId: "next",
      rewindPrompt: "Continue",
    });
  });

  it("does not present incomplete or mismatched text as a reply", () => {
    const rows = replies([
      fragment("b", "missing the start"),
      fragment("c", "incomplete"),
      { ...fragment("d", "mismatch"), digest: "wrong" },
    ]);
    expect(rows.map((row) => row.reply?.body)).toEqual([
      "Reply unavailable.",
      "Reply unavailable.",
    ]);
  });

  it("preserves structured parts when a reply is already one complete message", () => {
    const parts = [{ kind: "reasoning", text: "Plan" }];
    const rows = folderlessTranscriptMessages({
      turns: [
        {
          id: "t",
          userMessageRef: ref("prompt"),
          attempts: [{ outcome: "completed", responseRefs: [ref("a")] }],
        },
      ],
      contents: [{ ...fragment("a", "Plan"), parts }],
    } as never);
    expect(rows[0]?.content.parts).toBe(parts);
    expect(rows[0]?.reply).toBeUndefined();
  });
});
