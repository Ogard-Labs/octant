import { decodeNativeHarnessSessionView, type FolderlessThreadView } from "@octant/contracts";
import { describe, expect, it } from "vitest";
import { folderlessThreadAnswers, sessionAnswers } from "./threadAnswers";

const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`;
const at = (minute: number) => `2026-09-05T12:${String(minute).padStart(2, "0")}:00.000Z`;

const questionnaire = {
  questions: [
    {
      id: "formats",
      prompt: "Which formats?",
      selection: "multiple",
      options: [
        { id: "pdf", label: "PDF" },
        { id: "md", label: "Markdown" },
      ],
    },
    {
      id: "open",
      prompt: "Open the file?",
      selection: "single",
      options: [
        { id: "yes", label: "Open it" },
        { id: "no", label: "Save only" },
      ],
    },
  ],
};

function session(over: { questions?: unknown; approvals?: unknown }) {
  return decodeNativeHarnessSessionView({
    session: {
      id: id(1),
      threadId: id(2),
      mode: "code",
      leadSlotId: "default",
      lead: { hostId: id(3), providerInstanceId: id(4), modelId: "model" },
      status: "running",
      turnsRun: 1,
      cutovers: 0,
      startedAt: at(0),
      updatedAt: at(1),
      version: 1,
    },
    routes: [],
    turns: [],
    reductions: [],
    interventions: [],
    activatedFollowUpIds: [],
    questions: [],
    ...over,
  });
}

describe("sessionAnswers", () => {
  const approval = (n: number, over: object) => ({
    id: id(n),
    toolName: "bash",
    summary: `Ask ${String(n)}`,
    approvalClass: "shell",
    askedAt: at(1),
    settledAt: at(n),
    ...over,
  });

  it("lists what the person allowed and refused, newest first", () => {
    const view = session({
      approvals: [
        approval(11, { status: "approved" }),
        approval(12, { status: "denied" }),
        approval(13, { status: "approved", remembered: true }),
      ],
    });
    expect(sessionAnswers(view).map(({ asked, answer }) => [asked, answer])).toEqual([
      ["Run a shell command: Ask 13", "Allowed for this session"],
      ["Run a shell command: Ask 12", "Denied"],
      ["Run a shell command: Ask 11", "Allowed once"],
    ]);
  });

  it("leaves out what is still open and what lapsed without an answer", () => {
    const { settledAt: _settled, ...open } = approval(14, { status: "pending" });
    const view = session({ approvals: [open, approval(15, { status: "expired" })] });
    expect(sessionAnswers(view)).toEqual([]);
  });
});

describe("folderlessThreadAnswers", () => {
  const chat = (answeredQuestions: ReadonlyArray<object>) =>
    ({ turns: [{ attempts: [{}, { answeredQuestions }] }] }) as unknown as FolderlessThreadView;

  it("reads a set as the choices it made, and never shows a secret", () => {
    const answers = folderlessThreadAnswers(
      chat([
        { requestId: "q1", prompt: "Token?", options: [], secret: true, answeredAt: at(1) },
        {
          requestId: "q2",
          prompt: "Before I save",
          options: [],
          questionnaire,
          answer: JSON.stringify({
            version: 1,
            answers: [
              { questionId: "formats", selectedOptionIds: ["pdf", "md"] },
              { questionId: "open", selectedOptionIds: ["no"] },
            ],
          }),
          answeredAt: at(2),
        },
      ]),
    );
    expect(answers.map(({ asked, answer }) => [asked, answer])).toEqual([
      ["Which formats?", "PDF, Markdown"],
      ["Open the file?", "Save only"],
      ["Token?", "A secret, which Octant did not keep"],
    ]);
  });
});
