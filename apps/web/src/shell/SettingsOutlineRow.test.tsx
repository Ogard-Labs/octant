import { render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it } from "vitest";
import type { SettingsOutlineEntry } from "../settings/primitives";
import { SettingsOutlineRow } from "./SettingsOutlineRow";

/** A page with its sections, in a window of the given height. */
function page(input: {
  readonly sections: number;
  readonly page: number;
  readonly window: number;
}) {
  const scrollRoot = createRef<HTMLElement>();
  const root = document.createElement("main");
  Object.defineProperty(root, "scrollHeight", { value: input.page });
  Object.defineProperty(root, "clientHeight", { value: input.window });
  scrollRoot.current = root;
  const entries: ReadonlyArray<SettingsOutlineEntry> = Array.from(
    { length: input.sections },
    (_unused, index) => ({
      id: `section-${String(index + 1)}`,
      title: `Section ${String(index + 1)}`,
      element: document.createElement("section"),
    }),
  );
  return render(<SettingsOutlineRow entries={entries} scrollRoot={scrollRoot} />);
}

describe("SettingsOutlineRow", () => {
  it("links every section of a page that runs past its window", () => {
    page({ sections: 5, page: 1800, window: 900 });
    const row = screen.getByRole("navigation", { name: "On this page" });
    expect(row.querySelectorAll("a")).toHaveLength(5);
  });

  it("draws no links on a page whose sections are all in view, and keeps their line", () => {
    const { container } = page({ sections: 5, page: 700, window: 900 });
    expect(screen.queryByRole("navigation", { name: "On this page" })).not.toBeInTheDocument();
    // The slot stays, so a window made shorter does not move the page.
    expect(container.querySelector(".settings-view__outline")).toBeInTheDocument();
  });

  it("draws no links on a tall page with fewer than four sections", () => {
    page({ sections: 3, page: 1800, window: 900 });
    expect(screen.queryByRole("navigation", { name: "On this page" })).not.toBeInTheDocument();
  });
});
