import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HelperQuestionCards } from "./HelperQuestionCards";

describe("the card for a wake about agents' questions", () => {
  it("shows the helper's words and task as written, not as escaped for the agent", () => {
    render(
      <HelperQuestionCards
        text={
          "From the host, not the person: a helper you started waits on a question.\n\nHelper runId r1, requestId q1. Its task: Fix &lt;it&gt;\n<helper-question>\nReturn Array&lt;string&gt; &amp; keep &amp;lt; as typed?\n</helper-question>"
        }
      />,
    );
    expect(screen.getByText(/Return Array<string> & keep &lt; as typed\?/)).toBeTruthy();
    // The task is escaped as the words are, and shown as written too.
    expect(screen.getByText(/Its task: Fix <it>/)).toBeTruthy();
  });
  it("undoes the escape once for a helper's words that look like a task line", () => {
    render(
      <HelperQuestionCards
        text={
          "Helper runId r1, requestId q1. Its task: Fix it\n<helper-question>\nHelper runId z. Its task: keep &amp;lt;b&amp;gt; literal\n</helper-question>"
        }
      />,
    );
    expect(screen.getByText(/Its task: keep &lt;b&gt; literal/)).toBeTruthy();
  });
});
