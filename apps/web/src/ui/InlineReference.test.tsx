import { decodeProjectId } from "@octant/contracts";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FolderlessRichText } from "../folderless/FolderlessRichText";
import {
  PullRequestCatalogContext,
  type PullRequestCatalog,
} from "../checkout/PullRequestReferenceCatalog";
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
          <FolderlessRichText body="Merged in https://github.com/octant/octant/pull/42 for #ABC-99." />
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
    for (const part of [".inline-reference__glyph", ".inline-reference__label"]) {
      expect(pull.querySelector(part)).toHaveAttribute("data-forge-state", "merged");
      expect(issue.querySelector(part)).toHaveAttribute("data-forge-state", "open");
    }
    expect(issue.querySelector(".inline-reference__label")).toHaveTextContent("#ABC-99");
  });

  it("keeps signed diff pairs intact in table cells, emphasis and prose beside references", () => {
    const { container } = render(
      <PullRequestCatalogContext value={catalog}>
        <FolderlessRichText
          body={[
            "| PR | Size |",
            "| -- | ---- |",
            "| octant/octant#42 | +112/−23, 5 files |",
            "| [#42](https://github.com/octant/octant/pull/42) | **+4,088/-174, 31 files** |",
            "",
            "Also +21 −0 and (+7 / -3).",
          ].join("\n")}
        />
      </PullRequestCatalogContext>,
    );
    expect(container.querySelector("strong")?.textContent).toBe("+4,088/-174, 31 files");
    expect(container.querySelector("p")?.textContent).toBe("Also +21 −0 and (+7 / -3).");
    const counts = (kind: string) =>
      Array.from(
        container.querySelectorAll(`[data-diff-kind="${kind}"]`),
        (node) => node.textContent,
      );
    expect(counts("addition")).toEqual(["+112", "+4,088", "+21", "+7"]);
    expect(counts("deletion")).toEqual(["−23", "-174", "−0", "-3"]);
    const chips = screen.getAllByRole("button", { name: /^Pull request #42/ });
    expect(chips).toHaveLength(2);
    for (const chip of chips) {
      expect(chip.querySelector(".inline-reference__label")).toHaveAttribute(
        "data-forge-state",
        "merged",
      );
    }
  });

  it("leaves code, links, paths, measurements and single signed numbers alone", () => {
    const { container } = render(
      <FolderlessRichText
        body={[
          "Use `+12/-3` or [**+8/−1**](https://example.com/+8/-1).",
          "src/+1/-2/file.ts +1/-2.txt x+1/-2 +2/-3% +2/-3.5 +2.4/-3 +45, -68 and +3 or −2.",
          "",
          "```",
          "+90/−4",
          "```",
        ].join("\n")}
      />,
    );
    expect(screen.getByRole("link", { name: "+8/−1" })).toHaveAttribute(
      "href",
      "https://example.com/+8/-1",
    );
    expect(container.querySelector("[data-diff-kind]")).toBeNull();
  });

  it("draws a link the same way in a reply and in a pull request's description", () => {
    render(
      <>
        <FolderlessRichText body="See [the guide](https://example.com/guide)." />
        <Markdown body="See [the notes](https://example.com/notes)." className="pr-detail__prose" />
      </>,
    );
    expect(screen.getByRole("link", { name: "the guide" })).toHaveClass("reading-link");
    expect(screen.getByRole("link", { name: "the notes" })).toHaveClass("reading-link");
  });
});
