import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ThreadReferencesContext } from "../threadReferences/ThreadReferences";
import { listsOf, threadOnComputer } from "../threadReferences/threadReferenceLists.test-support";
import { Markdown, settledMarkdownBlocks } from "./Markdown";
import { MarkdownFileActionsContext, MarkdownLinkActionsContext } from "./markdownLinkActions";

describe("Markdown", () => {
  it("colours line count pairs in review prose without marking links or code", () => {
    const { container } = render(
      <Markdown
        body={
          "Changes include +72/−38 across five files. See [**+7 -2**](https://example.test) or `+9 -3`."
        }
        skipHtml
      />,
    );
    expect(container.querySelector('[data-diff-kind="addition"]')).toHaveTextContent("+72");
    expect(container.querySelector('[data-diff-kind="deletion"]')).toHaveTextContent("−38");
    expect(container.querySelector("strong")).toHaveTextContent("+7 -2");
    expect(container.querySelectorAll("[data-diff-kind]")).toHaveLength(2);
  });
  // A link definition renders nothing and makes the renderer parse the whole
  // document, so it is the reference for what split rendering must match.
  const WHOLE = "\n\n[unused-reference]: https://example.test";
  const streamedDocuments = [
    "# Title\n\nFirst paragraph with **bold**.\n\nSecond paragraph.",
    "- one\n- two\n\n- three, loose\n\nAfter the list.",
    "1. first\n\n   continued item\n2. second\n\nText",
    "```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nAfter code.",
    "> quote\n\n> another\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\nEnd",
    "Para\n\n---\n\n    indented code\n\nTail",
    "Streaming ```unterminated\n\n```js\nopen fence\n\nstill code\n```",
  ];

  it.each(streamedDocuments)("renders a streamed document the same as a whole parse: %#", (doc) => {
    const split = render(<Markdown body={doc} />).container.innerHTML;
    const whole = render(<Markdown body={doc + WHOLE} />).container.innerHTML;
    expect(settledMarkdownBlocks(doc + WHOLE)).toHaveLength(1);
    expect(split).toBe(whole);
  });

  it("keeps block splitting active when a bracketed colon line lives inside fenced code", () => {
    const doc =
      "First paragraph.\n\n```ts\ninterface Dict {\n  [key: string]: unknown;\n}\n```\n\nSecond paragraph.";
    expect(settledMarkdownBlocks(doc)).toHaveLength(3);
  });

  it("splits settled paragraphs so only the trailing block parses again", () => {
    expect(settledMarkdownBlocks("One.\n\nTwo.\n\nThr")).toEqual(["One.\n", "Two.\n", "Thr"]);
  });

  it("renders the syntax the two parsers it replaced each only half supported", () => {
    render(
      <Markdown
        body={[
          "A **bold** and an _italic_ and a ~~struck~~ word.",
          "",
          "- outer",
          "  - nested",
          "",
          "| Head |",
          "| ---- |",
          "| Cell |",
        ].join("\n")}
      />,
    );

    // One parser had lists and links but no italics; the other had italics but
    // no lists, quotes, or links. Neither had nesting, tables, or strikethrough.
    expect(screen.getByText("bold").tagName).toBe("STRONG");
    expect(screen.getByText("italic").tagName).toBe("EM");
    expect(screen.getByText("struck").tagName).toBe("DEL");
    expect(screen.getByText("nested").closest("ul")?.parentElement?.tagName).toBe("LI");
    expect(screen.getByRole("table")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Cell" })).toBeInTheDocument();
  });

  it("sends a fenced block to the shared code block, with its language", () => {
    render(<Markdown body={"```ts\nconst x = 1;\n```"} />);

    expect(screen.getByText("ts")).toBeInTheDocument();
    expect(screen.getByText(/const x = 1;/)).toBeInTheDocument();
    // An inline span is not a block, and must not become one.
    expect(screen.queryByRole("button", { name: /copy/i })).toBeInTheDocument();
  });

  it("keeps an inline code span inline", () => {
    render(<Markdown body="Run `bun test` first." />);

    expect(screen.getByText("bun test").tagName).toBe("CODE");
    expect(screen.queryByRole("button", { name: /copy/i })).not.toBeInTheDocument();
  });

  it("links only to http and https, and leaves anything else as text", () => {
    render(
      <Markdown body="[safe](https://example.com) and [unsafe](javascript:alert(1)) and [file](file:///etc/passwd)" />,
    );

    expect(screen.getByRole("link", { name: "safe" })).toHaveAttribute(
      "href",
      "https://example.com/",
    );
    expect(screen.queryByRole("link", { name: "unsafe" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "file" })).not.toBeInTheDocument();
    // A refused link keeps its text; it just stops being a link.
    expect(screen.getByText(/unsafe/)).toBeInTheDocument();
    expect(screen.getByText(/file/)).toBeInTheDocument();
  });

  it("draws a thread a reply names as its reference, and as its words where the window lists none", async () => {
    const id = "7a2d3c4b-5e6f-4a70-9b8c-0d1e2f3a4b5c";
    const body = `Closed [the release](octant:thread/${id}) and [a plan](octant:canvas/${id}).`;
    const listed = render(
      <ThreadReferencesContext.Provider
        value={listsOf({ code: [{ threadId: id, title: "Release", projectId: "project-1" }] })}
      >
        <Markdown body={body} />
      </ThreadReferencesContext.Provider>,
    );
    expect(await screen.findByRole("button", { name: /^Thread: the release/ })).toBeInTheDocument();
    listed.unmount();
    const paired = render(
      <ThreadReferencesContext.Provider
        value={{
          ...listsOf({}),
          elsewhere: [
            threadOnComputer({
              hostId: "studio",
              computer: "Studio",
              threadId: id,
              title: "Release",
            }),
          ],
        }}
      >
        <Markdown body={body} />
      </ThreadReferencesContext.Provider>,
    );
    expect(
      await screen.findByRole("button", { name: "Thread: the release, Code, Studio" }),
    ).toBeInTheDocument();
    paired.unmount();
    const { container } = render(<Markdown body={body} />);
    await vi.waitFor(() => expect(container).toHaveTextContent("Closed the release and a plan."));
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(container.querySelector("a")).toBeNull();
  });

  it("opens a file the reply links or names in code through the surface's file opener", () => {
    const openCitedFile = vi.fn();
    render(
      <MarkdownFileActionsContext.Provider value={{ openCitedFile }}>
        <Markdown body="See [http.ts:42](/Users/me/app/src/http.ts:42) and `src/app/routes.ts:7`, not `bun test`." />
      </MarkdownFileActionsContext.Provider>,
    );

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "http.ts:42" }));
    expect(openCitedFile).toHaveBeenLastCalledWith({ path: "/Users/me/app/src/http.ts", line: 42 });
    fireEvent.click(screen.getByRole("button", { name: "src/app/routes.ts:7" }));
    expect(openCitedFile).toHaveBeenLastCalledWith({ path: "src/app/routes.ts", line: 7 });
    expect(screen.getByText("bun test").tagName).toBe("CODE");
    expect(screen.queryByRole("button", { name: "bun test" })).not.toBeInTheDocument();
  });

  it("leaves a file link as its text where the surface cannot show files", () => {
    // Resolved as a URL, the path became a link to the app's own address.
    render(<Markdown body="See [the plan](/Users/me/notes/plan.md)." />);

    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByText(/the plan/)).toBeInTheDocument();
  });

  it("names an image instead of fetching it", () => {
    // `![](https://…)` would otherwise reach that host the moment the text
    // rendered, with nobody having clicked anything, and the URL carries
    // whatever its author put in it. Neither parser this replaced could render
    // an image at all.
    render(<Markdown body="![a diagram](https://tracker.example/p.gif?leak=secret)" />);

    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("a diagram")).toBeInTheDocument();
  });

  it("names an image that has no alt text", () => {
    render(<Markdown body="![](https://tracker.example/p.gif)" />);

    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText("Image")).toBeInTheDocument();
  });

  it("does not render raw HTML, whatever the source claims", () => {
    render(<Markdown body={'Before <img src="x" onerror="alert(1)"> after'} />);

    expect(document.querySelector("img")).toBeNull();
    expect(screen.getByText(/Before/)).toBeInTheDocument();
  });

  it("keeps its DOM across a re-render, so a selection in it survives", () => {
    // The parts must keep one identity for the life of the renderer. Building
    // them per render makes each one a new component type, so React remounts
    // every node and drops whatever pointed at them — a half-made text
    // selection, the focus, the scroll position.
    const { rerender } = render(<Markdown body="Here is the summary." transformText={(t) => t} />);
    const before = screen.getByText("Here is the summary.").firstChild;

    rerender(<Markdown body="Here is the summary." transformText={(t) => t} />);

    expect(screen.getByText("Here is the summary.").firstChild).toBe(before);
  });

  it("applies the text transform to prose but not to a code span or a URL", () => {
    render(
      <Markdown
        body={"See #12 in `#34` at https://example.com/#56"}
        transformText={(text) => text.replaceAll(/#(\d+)/g, "TICKET-$1")}
      />,
    );

    expect(screen.getByText(/See TICKET-12 in/)).toBeInTheDocument();
    // A code span is not prose, so its text survives verbatim.
    expect(screen.getByText("#34").tagName).toBe("CODE");
  });

  it("routes a link click through the surface's in-app open when it has one", () => {
    const openInApp = vi.fn();
    const openExternal = vi.fn();
    render(
      <MarkdownLinkActionsContext.Provider value={{ openExternal, openInApp }}>
        <Markdown body="See [the docs](https://example.com/docs)." />
      </MarkdownLinkActionsContext.Provider>,
    );

    fireEvent.click(screen.getByRole("link", { name: "the docs" }));

    expect(openInApp).toHaveBeenCalledWith("https://example.com/docs");
    expect(openExternal).not.toHaveBeenCalled();
  });

  it("falls back to the external open for a link whose surface has no Browser", () => {
    const openExternal = vi.fn();
    render(
      <MarkdownLinkActionsContext.Provider value={{ openExternal }}>
        <Markdown body="See [the docs](https://example.com/docs)." />
      </MarkdownLinkActionsContext.Provider>,
    );

    fireEvent.click(screen.getByRole("link", { name: "the docs" }));

    expect(openExternal).toHaveBeenCalledWith("https://example.com/docs");
  });

  it("offers in-app, external, and copy actions on a link's context menu", async () => {
    const openInApp = vi.fn();
    const openExternal = vi.fn();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(globalThis.navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(
      <MarkdownLinkActionsContext.Provider value={{ openExternal, openInApp }}>
        <Markdown body="See [the docs](https://example.com/docs)." />
      </MarkdownLinkActionsContext.Provider>,
    );

    fireEvent.contextMenu(screen.getByRole("link", { name: "the docs" }));

    expect(await screen.findByRole("menuitem", { name: "Open in Octant" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Open in external browser" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Copy URL" })).toBeVisible();

    fireEvent.click(screen.getByRole("menuitem", { name: "Copy URL" }));
    expect(writeText).toHaveBeenCalledWith("https://example.com/docs");
  });

  it("disables the in-app open where the surface cannot host a Browser", async () => {
    render(<Markdown body="See [the docs](https://example.com/docs)." />);

    fireEvent.contextMenu(screen.getByRole("link", { name: "the docs" }));

    expect(await screen.findByRole("menuitem", { name: "Open in Octant" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  });
});
