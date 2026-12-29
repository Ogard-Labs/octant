import { Questionnaire } from "@octant/contracts";
import { Schema } from "effect";
import { describe, expect, it } from "vitest";
import {
  ANSWERED_QUESTION_STEP,
  answeredQuestionStepId,
  answeredQuestionText,
} from "./answeredQuestions";
import { toolDisplayName } from "./toolKinds";

const questionnaire = Schema.decodeUnknownSync(Questionnaire)({
  version: 1,
  questions: [
    {
      id: "old-name",
      prompt: "Should the old name keep working?",
      selection: "single",
      options: [
        { id: "yes", label: "Yes, for one release" },
        { id: "no", label: "No" },
      ],
    },
    {
      id: "where",
      prompt: "Where to rename",
      selection: "multiple",
      options: [
        { id: "code", label: "Code" },
        { id: "docs", label: "Docs" },
        { id: "tests", label: "Tests" },
      ],
    },
  ],
});

describe("what an answered question leaves in the thread", () => {
  it("names each question with the words the person chose or wrote", () => {
    const text = answeredQuestionText({
      prompt: "Two questions",
      questionnaire,
      response: JSON.stringify({
        version: 1,
        answers: [
          { questionId: "old-name", selectedOptionIds: [], customAnswer: "Yes,\nbut warn" },
          { questionId: "where", selectedOptionIds: ["code", "tests"] },
        ],
        comment: "Take it slowly.",
      }),
    });
    expect(text).toBe(
      [
        "Should the old name keep working?\tYes, but warn",
        "Where to rename:\tCode, Tests",
        "Comment:\tTake it slowly.",
      ].join("\n"),
    );
  });

  it("keeps a plain question's answer, bounded and without a credential in it", () => {
    expect(answeredQuestionText({ prompt: "Which port?", response: "8080" })).toBe(
      "Which port?\t8080",
    );
    const text = answeredQuestionText({
      prompt: "How do I sign in?",
      response: `password: hunter2-long ${"x".repeat(2_000)}`,
    });
    expect(text).not.toContain("hunter2");
    expect(text!.length).toBeLessThan(520);
  });

  it("leaves nothing for an answer it cannot read, and never folds into the call that asked", () => {
    expect(
      answeredQuestionText({ prompt: "Two questions", questionnaire, response: "{}" }),
    ).toBeUndefined();
    expect(answeredQuestionText({ prompt: "Go on?", response: "  " })).toBeUndefined();
    expect(answeredQuestionStepId("ask-1")).not.toBe("ask-1");
    expect(toolDisplayName(ANSWERED_QUESTION_STEP)).toBe("Your answer");
  });
});
