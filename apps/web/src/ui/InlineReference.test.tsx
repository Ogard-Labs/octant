import { decodeProjectId } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ChatRichText } from "../chat/ChatRichText";
import {
  PullRequestCatalogContext,
  type PullRequestCatalog,
} from "../code/PullRequestReferenceCatalog";
import { Markdown } from "../markdown/Markdown";
import { TrackerReferenceProvider } from "../tracker/TrackerReferenceContext";
import type { TrackerReferenceResolvePorts } from "../tracker/trackerReferenceResolve";

const projectId = decodeProjectId("00000000-0000-4000-8000-000000000901");
const pullRequest = {
  identity: { projectId, repositoryOwner: "octant", repositoryName: "octant", number: 42 },
  title: "Keep the composer focused after send",
  state: "merged" as const,
};
const catalog: PullRequestCatalog = {
  connectedRepositories: new Map([["octant/octant", projectId]]),
  entriesByKey: new Map([["octant/octant#42", pullRequest]]),
  entriesByProjectNumber: new Map([[`${String(projectId)}:42`, pullRequest]]),
};
const ports: TrackerReferenceResolvePorts = {
  linear: {
    available: true,
    getIssue: async () => ({
      kind: "resolved",
      title: "Focus returns to the composer",
      url: "https://linear.app/example/issue/ABC-99",
      state: "open",
    }),
  },
};

describe("references in a reply", () => {
  it("draws a pull request and a Linear issue through one recipe: a glyph and a label, no box", async () => {
    render(
      <TrackerReferenceProvider ports={ports}>
        <PullRequestCatalogContext value={catalog}>
          <ChatRichText body="Merged in https://github.com/octant/octant/pull/42 for #ABC-99." />
        </PullRequestCatalogContext>
      </TrackerReferenceProvider>,
    );

    const pull = screen.getByRole("button", { name: /^Pull request #42/ });
    const issue = await screen.findByRole("link", { name: /^#ABC-99:/ });
    for (const reference of [pull, issue]) {
      expect(reference).toHaveClass("inline-reference");
      expect(reference.querySelector(":scope > .inline-reference__glyph > svg")).not.toBeNull();
      expect(reference.querySelector(":scope > .inline-reference__label")).not.toBeNull();
    }
    expect(pull.querySelector(".inline-reference__glyph")).toHaveAttribute(
      "data-pr-state",
      "merged",
    );
    expect(issue.querySelector(".inline-reference__label")).toHaveTextContent("#ABC-99");
  });

  it("draws a link the same way in a reply and in a pull request's description", () => {
    render(
      <>
        <ChatRichText body="See [the guide](https://example.com/guide)." />
        <Markdown body="See [the notes](https://example.com/notes)." className="pr-detail__prose" />
      </>,
    );
    expect(screen.getByRole("link", { name: "the guide" })).toHaveClass("reading-link");
    expect(screen.getByRole("link", { name: "the notes" })).toHaveClass("reading-link");
  });
});
