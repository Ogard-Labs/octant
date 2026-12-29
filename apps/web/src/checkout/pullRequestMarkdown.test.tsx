import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MarkdownLinkActionsContext } from "../markdown/markdownLinkActions";
import {
  PullRequestImageGalleryProvider,
  PullRequestMarkdown,
  cleanPullRequestMarkdownProse,
  detectReviewFindingCallout,
  extractPullRequestImages,
  firstPlainLine,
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

  it("previews a folded comment by its words, whatever a link's or a picture's address holds", () => {
    expect(
      firstPlainLine(
        "![The page](https://x.test/Foo_(bar).png) as in [the docs](app/(auth)/a.md).",
      ),
    ).toBe("The page as in the docs.");
    expect(firstPlainLine("![](https://x.test/Foo_(bar).png)\nIt **works** now.")).toBe(
      "It works now.",
    );
  });

  it("keeps remote screenshots un-fetched at rest and opens a keyboard-navigable lightbox on click", async () => {
    const user = userEvent.setup();
    const body = [
      "![Before shot](https://example.com/before.png)",
      '<img src="https://example.com/after.png" alt="After shot" />',
      "```md",
      "![Ignored fence](https://example.com/ignored.png)",
      "```",
    ].join("\n");
    const images = extractPullRequestImages(body);
    expect(images).toEqual([
      { src: "https://example.com/before.png", alt: "Before shot" },
      { src: "https://example.com/after.png", alt: "After shot" },
    ]);

    const openExternal = vi.fn();
    const { container } = render(
      <MarkdownLinkActionsContext.Provider value={{ openExternal }}>
        <PullRequestImageGalleryProvider images={images}>
          <PullRequestMarkdown body={body} />
        </PullRequestImageGalleryProvider>
      </MarkdownLinkActionsContext.Provider>,
    );
    // Privacy rule: no remote <img> is fetched until the person explicitly opens the lightbox.
    expect(container.querySelector("img")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Before shot" }));
    const dialog = await screen.findByRole("dialog", { name: "Before shot" });
    expect(within(dialog).getByRole("img", { name: "Before shot" })).toHaveAttribute(
      "src",
      "https://example.com/before.png",
    );
    expect(dialog).toHaveTextContent("1 / 2");

    await user.click(within(dialog).getByRole("button", { name: "Open image in browser" }));
    expect(openExternal).toHaveBeenCalledWith("https://example.com/before.png");

    await user.keyboard("{ArrowRight}");
    expect(within(dialog).getByRole("img", { name: "After shot" })).toHaveAttribute(
      "src",
      "https://example.com/after.png",
    );
    expect(dialog).toHaveTextContent("2 / 2");
  });

  it("preserves inline code examples while stripping nested HTML comments in prose", () => {
    const raw = [
      "<!-- template note mentioning `foo` -->",
      "Before <!<!-- inner -->-- outer -->after",
      "Use `<br>` and `<!-- marker -->` and ``<details><summary>Lit</summary>body</details>``.",
      'Inline image example: `![ignored](https://example.com/inline.png)` and `<img src="https://example.com/inline-tag.png" />`.',
    ].join("\n");

    const cleaned = cleanPullRequestMarkdownProse(raw);
    expect(cleaned).not.toContain("template note");
    expect(cleaned).not.toContain("inner");
    expect(cleaned).not.toContain("outer");
    expect(cleaned).toContain("Before after");
    expect(cleaned).toContain("Use `<br>` and `<!-- marker -->`");
    expect(cleaned).toContain("``<details><summary>Lit</summary>body</details>``");

    const segments = parsePullRequestMarkdown(raw);
    expect(segments).toHaveLength(1);
    expect(segments[0]).toEqual({ kind: "markdown", body: cleaned });
    expect(extractPullRequestImages(raw)).toEqual([]);
  });

  it("preserves reference-style link definitions across <details> disclosure segments", async () => {
    const user = userEvent.setup();
    const raw = [
      "See [CI logs][ci] before the disclosure.",
      "",
      "<details>",
      "<summary><strong>Fix</strong> `<br>` handling</summary>",
      "",
      "Check [build output][ci] inside the disclosure.",
      "</details>",
      "",
      "[ci]: https://example.com/build",
    ].join("\n");

    render(<PullRequestMarkdown body={raw} className="pr-detail__prose" />);
    const outerLink = screen.getByRole("link", { name: "CI logs" });
    expect(outerLink).toHaveAttribute("href", "https://example.com/build");

    const summary = screen.getByText("Fix `<br>` handling");
    await user.click(summary);
    const innerLink = screen.getByRole("link", { name: "build output" });
    expect(innerLink).toHaveAttribute("href", "https://example.com/build");
  });

  it("preserves indented code blocks during HTML preprocessing and disclosure parsing", () => {
    const raw = [
      "HTML example:",
      "",
      "    <!-- keep indented comment -->",
      "    <details><summary>Literal HTML example</summary>",
      "    line one<br/>line two",
      "    </details>",
      "    ![ignored indented](https://example.com/indented.png)",
      "",
      "After example.",
    ].join("\n");

    const cleaned = cleanPullRequestMarkdownProse(raw);
    expect(cleaned).toContain("    <!-- keep indented comment -->");
    expect(cleaned).toContain("    line one<br/>line two");
    expect(extractPullRequestImages(raw)).toEqual([]);

    const segments = parsePullRequestMarkdown(raw);
    expect(segments).toEqual([{ kind: "markdown", body: cleaned }]);

    const { container } = render(<PullRequestMarkdown body={raw} />);
    expect(container.querySelector("details")).toBeNull();
    expect(container.querySelector("pre")).toHaveTextContent("Literal HTML example");

    const leadingBlock = "    <details><summary>At start</summary>body</details>";
    expect(parsePullRequestMarkdown(leadingBlock)).toEqual([
      { kind: "markdown", body: leadingBlock },
    ]);
  });
});
