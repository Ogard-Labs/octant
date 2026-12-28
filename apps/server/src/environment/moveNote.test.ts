import { createHash } from "node:crypto";
import {
  PERSONAL_MOVE_NOTE_BYTES,
  decodeMovedConversation,
} from "@octant/contracts/thread-move-requests";
import { describe, expect, it } from "vitest";
import { holdSecretValue } from "../process/secretRedaction";
import { buildMoveNote, checkedMoveNote, scrubLocalFolders } from "./moveNote";

const now = "2026-12-14T08:00:00.000Z";
const input = {
  sourceName: "Laptop",
  hasCheckout: true,
  conversation: decodeMovedConversation({
    title: "Finish the chapter",
    turns: ["Old question", "Review the ending"].map((userText) => ({
      userText,
      createdAt: now,
      attempts: [
        { createdAt: now, updatedAt: now, modelId: "model-a", responses: ["Ready to edit"] },
      ],
    })),
    files: [{ path: "notes.md", unstaged: "Private draft" }],
    commits: [{ raw: "Commit body", files: [{ path: "notes.md" }, { path: "intro.md" }] }],
  }),
  deliveryTarget: "Open a pull request",
  plan: {
    title: "Review",
    status: "proposed",
    steps: [{ title: "Read the draft", status: "done" }],
  },
  testVerdict: "passed",
  newFiles: 3,
  projectTerminals: 1,
  schedules: 2,
} as const;

describe("portable move notes", () => {
  it("builds a free note from the latest exchange, plan, unique changes, verdict and local counts", () => {
    const note = buildMoveNote(input);
    expect(note).toMatch(
      /## Objective\nFinish the chapter.*Open a pull request.*## Latest instructions\nReview the ending.*## The agent's latest answer\nReady to edit.*## Plan.*Review.*done.*Read the draft.*## Changed files\n- notes.md\n- intro.md.*## Last test result\npassed.*## What stayed behind.*3 new files.*1 Project terminal.*2 schedules.*Sign-ins, memory and tool activity/s,
    );
    expect(note).not.toMatch(/Old question|Private draft|Commit body|model-a/);
  });

  it("omits checkout details from a thread with only a folder", () => {
    const note = buildMoveNote({ ...input, hasCheckout: false });
    expect(note).toContain("Review the ending");
    expect(note).not.toMatch(/Changed files|notes\.md|Last test result|passed/);
  });

  it("replaces local folders and redacts issued secrets before clipping", () => {
    const secret = "synthetic-issued-secret-5462";
    const release = holdSecretValue(secret);
    try {
      const note = buildMoveNote({
        ...input,
        plan: { ...input.plan, title: secret + " /Users/Person/Private Docs" },
      });
      expect(note).toContain("a folder on Laptop");
      expect(note).not.toMatch(/issued-secret|Person|Private Docs/);
      for (const path of [
        "/home/dev",
        "/tmp/demo",
        "/root/demo",
        "/private/tmp",
        "/var/lib",
        "C:\\Users\\Dev",
        "file:///demo",
        "/Volumes/Data/Project",
      ]) {
        expect(scrubLocalFolders("See " + path, "Laptop")).toEqual("See a folder on Laptop");
      }
    } finally {
      release();
    }
  });

  it("drops trailing sections to fit the UTF-8 bound and caps the file list", () => {
    const files = Array.from({ length: 220 }, (_, index) => ({ path: "file-" + index }));
    const note = buildMoveNote({ ...input, conversation: { ...input.conversation, files } });
    expect(note).toContain("file-199");
    expect(note).not.toContain("file-200");
    const long = buildMoveNote({
      ...input,
      plan: {
        ...input.plan,
        steps: Array.from({ length: 40 }, () => ({ status: "pending", title: "漢".repeat(512) })),
      },
    });
    expect(long).toContain("Review the ending");
    expect(long).not.toContain("## Plan");
    expect(Buffer.byteLength(long ?? "")).toBeLessThanOrEqual(PERSONAL_MOVE_NOTE_BYTES);
  });

  it("drops mismatched, unsafe and oversized notes even with a valid conversation", () => {
    const digest = (value: string) => createHash("sha256").update(value).digest("hex");
    for (const text of [
      "/private/tmp/file",
      "漢".repeat(12000),
      "providerSessionId: do-not-carry",
    ]) {
      expect(checkedMoveNote(text, digest(text))).toBeUndefined();
    }
    expect(checkedMoveNote("different", digest("expected"))).toBeUndefined();
    expect(checkedMoveNote("expected", digest("expected"))).toEqual("expected");
  });
});
