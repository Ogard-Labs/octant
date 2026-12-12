import { describe, expect, it } from "vitest";
import { findPromptTokens } from "./promptTokens";

describe("prompt token highlighting in user messages", () => {
  it("finds /command, $skill, and @file tokens without matching URLs, emails, or currency", () => {
    const matches = findPromptTokens(
      "/review using $code-audit on @apps/mobile/src/ui/PlainBlocks.tsx, not https://example.com/a, user@example.com, or $50.",
    );
    expect(matches.map((item) => ({ kind: item.kind, value: item.value }))).toEqual([
      { kind: "command", value: "/review" },
      { kind: "skill", value: "$code-audit" },
      { kind: "file", value: "@apps/mobile/src/ui/PlainBlocks.tsx" },
    ]);
  });

  it("ignores Unix paths and environment variables", () => {
    expect(findPromptTokens("Check /usr/local/bin and $HOME/bin")).toEqual([]);
  });
});
