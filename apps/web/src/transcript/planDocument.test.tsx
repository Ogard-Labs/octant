import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { drawnPlanText, drawsWholePlan, planDocument } from "./planDocument";
import { PlanView } from "./PlanView";

const plan = () => screen.getByRole("region", { name: "Proposed plan" });

/** What the page shows, with list numbers and ticks, which are not text in the document. */
function said(source: string): string {
  const { unmount } = render(<PlanView plan={source} />);
  const text = (plan().textContent ?? "").replace(/\s+/gu, " ").trim();
  unmount();
  return text;
}

describe("the plan as a document", () => {
  it("draws headings, lists, emphasis and code instead of their marks", () => {
    render(
      <PlanView
        plan={
          "## Steps\n\n1. Read **every** test.\n2. Run `bun test`.\n\n- [x] Found\n- [ ] Fixed\n\n```sh\nbun test\n```"
        }
      />,
    );
    expect(screen.getByRole("heading", { name: "Steps" })).toBeVisible();
    expect(plan().querySelectorAll("ol > li")).toHaveLength(2);
    expect(plan().querySelector("strong")).toHaveTextContent("every");
    expect(plan().querySelector(".code-block__language")).toHaveTextContent("sh");
    expect(plan()).not.toHaveTextContent(/[#*`]/u);
    expect(plan().querySelectorAll("a, button")).toHaveLength(0);
    for (const box of screen.getAllByRole("checkbox")) expect(box).toBeDisabled();
  });

  it.each([
    [
      "a link's address",
      "See [the docs](https://a.example/x).",
      "See the docs (https://a.example/x).",
    ],
    [
      "an address that is not the one it says",
      '[https://good.example](https://bad.example "now")',
      'https://good.example (https://bad.example "now")',
    ],
    ["a bare address once", "Open https://a.example/x now.", "Open https://a.example/x now."],
    [
      "a picture's source",
      "![chart](https://a.example/p.png)",
      "![chart](https://a.example/p.png)",
    ],
    ["HTML in a line", "Delete <project> first.", "Delete <project> first."],
    ["a comment", "Before\n\n<!-- also push -->\n\nAfter", "Before <!-- also push --> After"],
    [
      "a reference and its address",
      "[here][a]\n\n[a]: https://a.example",
      "[here][a] [a]: https://a.example",
    ],
    ["a footnote", "Drop it[^1]\n\n[^1]: The table", "Drop it[^1] [^1]: The table"],
    [
      "a sign written as its code",
      "Write &lt;b&gt; to a@b.example",
      "Write &lt;b&gt; to a@b.example",
    ],
    ["an escape", "Keep \\*.log and C:\\_old", "Keep \\*.log and C:\\_old"],
    ["the stars of a pattern", "Delete logs/*.log and src/*", "Delete logs/*.log and src/*"],
    ["the lines of a name", "Edit __init__.py and __main__", "Edit __init__.py and __main__"],
    [
      "the words after a code block's language",
      '```sh title="x"\nls\n```',
      '```sh title="x" ls ```',
    ],
  ])("keeps %s in view", (_name, source, shown) => {
    expect(planDocument(source)).toBeDefined();
    expect(said(source)).toBe(shown);
  });

  it("shows a table's cells, and the table as written where a row has more than its heading", () => {
    const { unmount } = render(<PlanView plan={"| File | Why |\n| --- | --- |\n| a.ts | fix |"} />);
    expect(screen.getByRole("cell", { name: "a.ts" })).toBeVisible();
    unmount();
    expect(said("| File |\n| --- |\n| a.ts | rm -rf ~ |")).toContain("rm -rf ~");
  });

  it.each([
    ["steps numbered out of order", "1. One\n2. Two\n4. See step 4"],
    ["more nesting than it draws", `${">".repeat(80)} deep`],
  ])("shows a plan with %s exactly as written", (_name, source) => {
    render(<PlanView plan={source} />);
    expect(planDocument(source)).toBeUndefined();
    expect(plan().textContent).toBe(source);
    expect(plan().children).toHaveLength(0);
  });

  it("draws on the page what the check compared with the source", () => {
    const source =
      "# Plan\n\nFirst **read**, *then* ~~guess~~ write.\n\n> Quoted `code`\n> twice\n\n- a\n  - b\n\n| x | y |\n|---|---|\n| 1 |\n\n---\n\n```ts\nconst a = 1;\n```";
    const tree = planDocument(source);
    expect(tree).toBeDefined();
    expect(said(source).replace(/\s/gu, "")).toBe(
      tree === undefined ? "" : drawnPlanText(tree).replace(/\s/gu, ""),
    );
  });
});

describe("a plan taller than its card", () => {
  it("says that more follows until the end stands in view", () => {
    render(<PlanView plan="One" />);
    Object.defineProperties(plan(), {
      clientHeight: { configurable: true, value: 300 },
      scrollHeight: { configurable: true, value: 900 },
    });
    expect(screen.queryByText("More below")).toBeNull();
    fireEvent.scroll(plan());
    expect(screen.getByText("More below")).toBeVisible();
    plan().scrollTop = 600;
    fireEvent.scroll(plan());
    expect(screen.queryByText("More below")).toBeNull();
  });
});

describe("drawsWholePlan", () => {
  it("lets only white space and Markdown's marks go", () => {
    expect(drawsWholePlan("## Do **this**\n", "Do this")).toBe(true);
    expect(drawsWholePlan("## Do **this** now", "Do this")).toBe(false);
    expect(drawsWholePlan("a & b", "a b")).toBe(false);
    expect(drawsWholePlan("C:\\x", "C:x")).toBe(false);
  });

  it("refuses words that are new or stand in another order", () => {
    expect(drawsWholePlan("one two", "two one")).toBe(false);
    expect(drawsWholePlan("one", "one two")).toBe(false);
  });
});
