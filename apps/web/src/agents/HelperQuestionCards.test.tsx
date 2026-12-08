import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { HelperQuestionCards } from "./HelperQuestionCards";

describe("the card for a wake about agents' questions", () => {
  it("shows the helper's words as the helper wrote them, not as escaped for the agent", () => {
    render(
      <HelperQuestionCards
        text={
          "From the host, not the person: a helper you started waits on a question.\n\nHelper runId r1, requestId q1. Its task: Fix &lt;it&gt;\n<helper-question>\nReturn Array&lt;string&gt; &amp; keep &amp;lt; as typed?\n</helper-question>"
        }
      />,
    );
    expect(screen.getByText(/Return Array<string> & keep &lt; as typed\?/)).toBeTruthy();
    // Only the helper's framed words are undone; the host's own lines stay as sent.
    expect(screen.getByText(/Its task: Fix &lt;it&gt;/)).toBeTruthy();
  });
});
