import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MiddleTruncatedText } from "./MiddleTruncatedText";

describe("MiddleTruncatedText", () => {
  it("keeps the last part and lets what leads there give way", () => {
    const { container } = render(<MiddleTruncatedText value="/orders/1042?tab=1" />);
    expect(container.querySelector(".kept-end__head")).toHaveAttribute("data-text", "/orders/");
    expect(container.querySelector(".kept-end__tail")).toHaveAttribute("data-text", "1042?tab=1");
  });

  it("holds its text once, so the short reading is neither read nor copied", () => {
    const { container } = render(<MiddleTruncatedText value="/orders/1042?tab=1" />);
    expect(container.textContent).toBe("/orders/1042?tab=1");
    expect(container.querySelector(".kept-end__short")).toHaveAttribute("aria-hidden", "true");
  });

  it("has no end to keep in a text of one part", () => {
    const { container } = render(<MiddleTruncatedText value="example.com" />);
    expect(container.querySelector(".kept-end__short")).toBeNull();
    expect(container.textContent).toBe("example.com");
  });
});
