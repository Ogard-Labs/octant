import { describe, expect, it } from "vitest";
import { inferDecisionSuggestions } from "./decisionSuggestions";

describe("questions suggested from a completed reply", () => {
  it("quotes actual choices inside a long reply and preserves source offsets", () => {
    const one = "Should I keep the current layout or try the compact one?";
    const two = "Which style do you prefer?";
    const context = "The sidebar is ready.";
    const reply = `${"Lots of detail. ".repeat(2_000)}📄\r\n${context} ${one} The rest is unchanged.\r\n- **${two}**\nMore details follow.`;
    expect(inferDecisionSuggestions(reply)).toEqual([
      { ask: one, excerpt: `${context} ${one}`, offset: reply.indexOf(one) },
      { ask: two, excerpt: two, offset: reply.indexOf(two) },
    ]);
  });

  it("keeps separate questions in source order, bounded and deduplicated", () => {
    const reply = [
      "1. Skal jeg legge til en test?",
      "2) Which target should we build?",
      "Which target should we build?",
      "Would you like me to open a PR? Should I also update the guide?",
    ].join("\n");
    expect(inferDecisionSuggestions(reply).map((item) => item.ask)).toEqual([
      "Skal jeg legge til en test?",
      "Which target should we build?",
      "Would you like me to open a PR?",
    ]);
  });

  it("keeps a distinct question but skips the ask and replacement named by an explicit decision", () => {
    const ask = "Should I publish on Friday?";
    const supersedes = "Should I publish today?";
    const body = JSON.stringify({
      ask,
      supersedes,
      options: [{ label: "Friday", recommended: true }],
    });
    const reply = `${ask}\n${supersedes}\nShould I update the guide?\n\n\`\`\`octant-decision\n${body}\n\`\`\``;
    expect(inferDecisionSuggestions(reply).map((item) => item.ask)).toEqual([
      "Should I update the guide?",
    ]);
  });

  it.each(["-->", "--!>"])("resumes reading after a comment closed by %s", (close) => {
    const ask = "Should I update the guide?";
    const reply = ["<!--", "Should I publish this?", close, ask].join("\n");
    expect(inferDecisionSuggestions(reply).map((item) => item.ask)).toEqual([ask]);
  });

  it("never reads code, quotations, hidden reasoning or follow-up suggestions", () => {
    const ask = "Should I do this?";
    const reply = [
      "> " + ask,
      "    " + ask,
      '"' + ask + '"',
      "`" + ask + "`",
      "You asked:",
      ask,
      "~~~~md",
      ask,
      "~~~",
      ask,
      "~~~~",
      "```octant-follow-ups",
      ask,
      "```",
      "<think>",
      ask,
      "</think><thinking>",
      ask,
      "</thinking>",
      "<!--",
      ask,
      "-->",
      "<blockquote>",
      ask,
      "</blockquote>",
      "Should I keep tests enabled?",
      "```js",
      ask,
    ].join("\n");
    expect(inferDecisionSuggestions(reply).map((item) => item.ask)).toEqual([
      "Should I keep tests enabled?",
    ]);
  });

  it.each([
    "What went wrong? The task ran out of memory.",
    "She wrote “Done. Should I continue? Thanks.”",
    "Example text: `Fixed. Should I publish? Explain why.`",
    "Should we retry? Yes, we should.",
    "Which option should I choose?\n\n**Answer:** The shorter one.",
    "Should I keep the defaults?\nI decided to use them.",
    "Should I keep the password in the file?",
    "Do you want token=abcdefgh12345678?",
    "Should I choose " + "x".repeat(110) + "?",
    "<reasoning>\nShould I continue?",
  ])("ignores noise, answered questions and unsafe text in %s", (text) => {
    expect(inferDecisionSuggestions(text)).toEqual([]);
  });

  it("keeps sensitive context out of a safe question", () => {
    const ask = "Should we retry the job?";
    expect(inferDecisionSuggestions(`An API key is missing. ${ask}`)[0]?.excerpt).toBe(ask);
  });
});
