import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { FileHead } from "./FileHead";

const styles = readFileSync(resolve(import.meta.dirname, "../styles/files-viewer.css"), "utf8");

const place = () => screen.queryByRole("navigation", { name: "File location" })?.textContent;

describe("the line over an open file", () => {
  it("names the folder alone, since the tab names the file", () => {
    render(<FileHead path="src/checkout/App.tsx" />);
    expect(place()).toBe("src/checkout");
  });

  it("names the whole path where no tab tells the file apart", () => {
    render(<FileHead path="src/checkout/App.tsx" tabShowsFileName={false} within="main" />);
    expect(place()).toBe("src/checkout/App.tsx");
    expect(screen.getByText("main")).toBeVisible();
  });

  it("stands with nothing in it, so no file's text starts higher than another's", () => {
    render(<FileHead path="package.json" />);
    expect(place()).toBeUndefined();
    expect(screen.getByRole("banner")).toBeEmptyDOMElement();
  });

  it("keeps one line at every width: the counts give way first, then Review", () => {
    const [, counts] =
      /@container file-head \(max-width: (\d+)px\) \{\s*\.file-head__controls > \.code-diff-pane__file-counts \{\s*display: none;/.exec(
        styles,
      ) ?? [];
    const [, review] =
      /@container file-head \(max-width: (\d+)px\) \{\s*\.file-head__review \{\s*display: none;/.exec(
        styles,
      ) ?? [];
    expect(Number(counts)).toBeGreaterThan(Number(review));
    expect(styles).toMatch(/\.file-head__controls \{[^}]*flex: none;/);
  });

  it("says what may not be done here, and ends with its controls", () => {
    render(
      <FileHead notes={["Plan · read-only"]} path="src/a.ts">
        <button type="button">Review</button>
      </FileHead>,
    );
    expect(screen.getByText("Plan · read-only")).toBeVisible();
    expect(screen.getByRole("banner").lastElementChild).toContainElement(
      screen.getByRole("button", { name: "Review" }),
    );
  });
});
