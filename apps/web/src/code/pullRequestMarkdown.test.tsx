import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  PullRequestMarkdown,
  cleanPullRequestMarkdownProse,
  detectReviewFindingCallout,
  parsePullRequestMarkdown,
} from "./pullRequestMarkdown";

describe("pull request markdown formatting", () => {
  it("strips GitHub HTML comments and normalizes line breaks outside code fences", () => {
    const raw = [
      "<!-- template marker -->",
      "First line<br/>Second line",
      "",
      "```html",
      "<!-- keep inside fence -->",
      "<details><summary>Literal</summary>body</details>",
      "```",
    ].join("\n");

    const cleaned = cleanPullRequestMarkdownProse(raw);
    expect(cleaned).not.toContain("template marker");
    expect(cleaned).toContain("First line  \nSecond line");
    expect(cleaned).toContain("<!-- keep inside fence -->");
    expect(parsePullRequestMarkdown(raw)).toEqual([{ kind: "markdown", body: cleaned }]);
  });

  it("renders GitHub <details><summary> blocks as native collapsed disclosures", async () => {
    const user = userEvent.setup();
    const raw = [
      "Summary intro.",
      "",
      "<details>",
      "<summary><strong>Walkthrough</strong> (3 files)</summary>",
      "",
      "Hidden walkthrough details.",
      "</details>",
    ].join("\n");

    const { container } = render(<PullRequestMarkdown body={raw} className="pr-detail__prose" />);
    expect(screen.getByText("Summary intro.")).toBeVisible();
    const details = container.querySelector("details");
    const summary = screen.getByText("Walkthrough (3 files)");
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);

    await user.click(summary);
    expect(details?.open).toBe(true);
    expect(screen.getByText("Hidden walkthrough details.")).toBeVisible();
  });

  it("detects structured high, medium, and low review severity markers", () => {
    expect(detectReviewFindingCallout("[P1] Missing auth check on route")).toEqual({
      severity: "high",
      label: "High",
      tone: "negative",
    });
    expect(detectReviewFindingCallout("**[Medium]** Consider memoizing selector")).toEqual({
      severity: "medium",
      label: "Medium",
      tone: "held",
    });
    expect(detectReviewFindingCallout("[Nit] Rename local variable")).toEqual({
      severity: "low",
      label: "Low",
      tone: "neutral",
    });
    expect(detectReviewFindingCallout("Looks great overall, ship it!")).toBeUndefined();
  });
});
