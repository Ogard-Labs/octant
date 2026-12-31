import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { MiddleTruncatedText } from "./MiddleTruncatedText";

describe("MiddleTruncatedText", () => {
  it("reads its last part from the left, though it is laid out from the right", () => {
    // Without a direction of its own "1042?tab=1" was drawn as "tab=1?1042".
    const { container } = render(<MiddleTruncatedText value="/orders/1042?tab=1" />);
    const tail = container.querySelector(".middle-truncated-text__tail");
    expect(tail?.querySelector("bdi")).toHaveAttribute("dir", "ltr");
    expect(tail).toHaveTextContent("1042?tab=1");
    expect(container.querySelector(".middle-truncated-text__head")).toHaveTextContent("/orders/");
  });
});
