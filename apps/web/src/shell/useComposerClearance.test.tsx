import { render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { THREAD_FOOT, useComposerClearance } from "./useComposerClearance";

function box(top: number, bottom: number): DOMRect {
  return new DOMRect(0, top, 400, bottom - top);
}

function Sheet(props: { readonly clear?: string }) {
  const sheet = useRef<HTMLDivElement>(null);
  const clearance = useComposerClearance(sheet, true, undefined, props.clear);
  return (
    <main>
      <div data-testid="sheet" ref={sheet}>
        {clearance}
      </div>
      <div className="ask-stack" />
      <div className="thread-composer" />
    </main>
  );
}

describe("what the narrow sheet stands clear of", () => {
  afterEach(() => vi.restoreAllMocks());

  it("stops over the composer, and over the card that asks above it where a caller names both", () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (this.classList.contains("thread-composer")) return box(700, 780);
        if (this.classList.contains("ask-stack")) return box(500, 690);
        return box(0, 800);
      },
    );
    const { rerender } = render(<Sheet />);
    expect(screen.getByTestId("sheet")).toHaveTextContent("108");
    rerender(<Sheet clear={THREAD_FOOT} />);
    expect(screen.getByTestId("sheet")).toHaveTextContent("308");
  });
});
