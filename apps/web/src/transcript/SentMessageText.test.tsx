import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { listsOf } from "../threadReferences/threadReferenceLists.test-support";
import { ThreadReferencesContext } from "../threadReferences/ThreadReferences";
import { SentMessageText } from "./SentMessageText";

const lists = listsOf({
  code: [{ threadId: "thread-1", title: "Roadmap", projectId: "project-1" }],
});

function renderMessage(text: string, threadMentionIds?: ReadonlyArray<string>) {
  return render(
    <ThreadReferencesContext.Provider value={lists}>
      <SentMessageText text={text} threadMentionIds={threadMentionIds} />
    </ThreadReferencesContext.Provider>,
  );
}

describe("SentMessageText", () => {
  it("shows a mentioned thread as its chip where the message named it", async () => {
    const { container } = renderMessage("Continue from #[Roadmap] today", ["thread-1"]);

    // The chip is a lazy chunk; under a full parallel run its first load
    // outlasted the default 1s wait and failed this test once.
    expect(
      await screen.findByRole(
        "button",
        { name: "Thread: Roadmap, Code, octant" },
        { timeout: 5_000 },
      ),
    ).toBeVisible();
    expect(container.querySelector("p")).toHaveTextContent(/^Continue from .*Roadmap today$/);
    expect(container).not.toHaveTextContent("#[");
  });

  it("keeps the message's own text when it recorded no mention", () => {
    const { container } = renderMessage("Continue from #[Roadmap] today");
    expect(container).toHaveTextContent("Continue from #[Roadmap] today");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("keeps the text of a mentioned thread this window does not list", () => {
    const { container } = renderMessage("Continue from #[Elsewhere]", ["thread-2"]);
    expect(container).toHaveTextContent("Continue from #[Elsewhere]");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("highlights slash commands, skills, and file mentions as inline chips without adding buttons", () => {
    const text = "Run /review with $check-diff on @src/app.ts.";
    const { container } = renderMessage(text);

    expect(container).toHaveTextContent(text);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    const chips = [...container.querySelectorAll("[data-prompt-token]")].map((node) => ({
      kind: node.getAttribute("data-prompt-token"),
      text: node.textContent,
    }));
    expect(chips).toEqual([
      { kind: "command", text: "/review" },
      { kind: "skill", text: "$check-diff" },
      { kind: "file", text: "@src/app.ts" },
    ]);
  });

  it("labels multiple exact agent addresses without looking up linked computers or embedded issue keys", async () => {
    const member = "db74042e-f9f5-429a-8141-b06961f23a1d";
    const project = "0eca8218-cf17-4ed6-9bca-c52a07db674a";
    const tag = `@model(account/vendor/DEV-123, reasoning=high, member=${member}, project=${project})`;
    const { container } = renderMessage(`Ask @provider(account) and ${tag} on @README.md`);
    const chip = await screen.findByTitle(tag);
    expect(chip).toHaveTextContent(
      "@vendor/DEV-123 · Provider …ccount · high · Computer …f23a1d · Project …db674a",
    );
    expect(container.querySelectorAll("[data-prompt-token='agent']")).toHaveLength(2);
    expect(container.querySelector("[data-prompt-token='file']")).toHaveTextContent("@README.md");
    expect(container).not.toHaveTextContent(member);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("leaves URLs, Unix paths, email addresses, and currency values as plain text", () => {
    const text =
      "Email dev@example.com about https://example.com/review in /usr/local/bin for $100 or $HOME";
    const { container } = renderMessage(text);

    expect(container).toHaveTextContent(text);
    expect(container.querySelectorAll("[data-prompt-token]")).toHaveLength(0);
  });
});
