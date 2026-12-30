import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SettingsOutlineEntry } from "../settings/primitives";
import { SettingsOutline } from "./SettingsOutline";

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
  return render(<SettingsOutline entries={entries} scrollRoot={scrollRoot} />);
}

describe("SettingsOutline", () => {
  it("links every section of a page that runs past its window", () => {
    page({ sections: 5, page: 1800, window: 900 });
    const list = screen.getByRole("navigation", { name: "On this page" });
    expect(list.querySelectorAll("a")).toHaveLength(5);
  });

  it("draws no links on a page whose sections are all in view", () => {
    page({ sections: 5, page: 700, window: 900 });
    expect(screen.queryByRole("navigation", { name: "On this page" })).not.toBeInTheDocument();
  });

  it("draws no links on a tall page with fewer than four sections", () => {
    page({ sections: 3, page: 1800, window: 900 });
    expect(screen.queryByRole("navigation", { name: "On this page" })).not.toBeInTheDocument();
  });

  describe("the section it marks", () => {
    /** A 900px window over a 1200px page, whose last three sections can never reach the top. */
    function scrollingPage() {
      vi.stubGlobal("requestAnimationFrame", undefined);
      const root = document.createElement("main");
      Object.defineProperty(root, "scrollHeight", { value: 1200 });
      Object.defineProperty(root, "clientHeight", { value: 900 });
      const entries = [100, 350, 600, 800, 1000].map((top, index) => {
        const element = document.createElement("section");
        const box = () => ({ top: top - root.scrollTop }) as DOMRect;
        element.getBoundingClientRect = box;
        element.getClientRects = () => [box()] as unknown as DOMRectList;
        element.scrollIntoView = () => {
          root.scrollTop = Math.min(top, 300);
        };
        return {
          id: `section-${String(index + 1)}`,
          title: `Section ${String(index + 1)}`,
          element,
        };
      });
      render(<SettingsOutline entries={entries} scrollRoot={{ current: root }} />);
      return {
        scrollTo(position: number) {
          root.scrollTop = position;
          fireEvent.scroll(root);
        },
        scrolled: () => fireEvent.scroll(root),
        marked: () =>
          screen.getAllByRole("link", { current: "location" }).map((a) => a.textContent),
      };
    }

    afterEach(() => vi.unstubAllGlobals());

    it("reaches every section by the bottom of the page, the last one there", () => {
      const settings = scrollingPage();
      expect(settings.marked()).toEqual(["Section 1"]);
      const seen = new Set<string | null>();
      for (let position = 0; position <= 300; position += 5) {
        settings.scrollTo(position);
        for (const title of settings.marked()) seen.add(title);
      }
      expect([...seen]).toEqual(["Section 1", "Section 2", "Section 3", "Section 4", "Section 5"]);
      expect(settings.marked()).toEqual(["Section 5"]);
    });

    it("marks the section that fills the view, not the one whose last rows are leaving it", () => {
      const settings = scrollingPage();
      // Section 2 stands 200px down a 900px window.
      settings.scrollTo(150);
      expect(settings.marked()).toEqual(["Section 2"]);
    });

    it("marks the section a link led to until the page is scrolled on", () => {
      const settings = scrollingPage();
      fireEvent.click(screen.getByRole("link", { name: "Section 3" }));
      settings.scrolled();
      expect(settings.marked()).toEqual(["Section 3"]);
      settings.scrollTo(100);
      expect(settings.marked()).toEqual(["Section 1"]);
    });
  });
});
