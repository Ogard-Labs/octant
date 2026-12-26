import { render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { useComposerClearance } from "./useComposerClearance";

function box(top: number, bottom: number): DOMRect {
  return new DOMRect(0, top, 400, bottom - top);
}

/** A pane of 800px with a sheet over it and `foot` standing at its end. */
function Sheet(props: { readonly foot: ReadonlyArray<string> }) {
  const sheet = useRef<HTMLDivElement>(null);
  const clearance = useComposerClearance(sheet, true);
  return (
    <main>
      <div data-testid="sheet" ref={sheet}>
        {clearance}
      </div>
      {props.foot.map((className) =>
        className === "folded" ? (
          <div className="ask-stack" data-folded="true" key={className}>
            <button className="ask-fold" type="button" />
          </div>
        ) : (
          <div className={className} key={className} />
        ),
      )}
    </main>
  );
}

describe("what the narrow sheet stands clear of", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([
    ["the composer", ["thread-composer"], "108"],
    ["the card that asks above it", ["ask-stack", "thread-composer"], "308"],
    ["the line a request is folded to", ["folded", "thread-composer"], "152"],
    ["the pill of a thread that is only read", ["composer-notices--alone"], "58"],
  ])("stops over %s", (_what, foot, clearance) => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (this.classList.contains("thread-composer")) return box(700, 780);
        // The folded stack keeps 24px free over its line.
        if (this.classList.contains("ask-fold")) return box(656, 692);
        if (this.hasAttribute("data-folded")) return box(632, 708);
        if (this.classList.contains("ask-stack")) return box(500, 690);
        if (this.classList.contains("composer-notices--alone")) return box(750, 786);
        return box(0, 800);
      },
    );
    render(<Sheet foot={foot} />);
    expect(screen.getByTestId("sheet")).toHaveTextContent(clearance);
  });
});
