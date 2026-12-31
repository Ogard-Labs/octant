import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { drawTypedText } from "../composer/typedText";
import { useHeldWhileTyping } from "./useHeldWhileTyping";

let drawn = 0;
function Message(props: { readonly text: string }) {
  drawn += 1;
  return <p>{props.text}</p>;
}
function Thread(props: { readonly text: string }) {
  return <section>{useHeldWhileTyping(<Message text={props.text} />)}</section>;
}

describe("useHeldWhileTyping", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    drawn = 0;
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("leaves the messages as they were drawn for each key, and catches up when the typing rests", () => {
    const { container, rerender } = render(<Thread text="one" />);
    expect(drawn).toBe(1);
    for (const text of ["two", "three", "four"]) {
      act(() => drawTypedText(() => rerender(<Thread text={text} />)));
      act(() => vi.advanceTimersByTime(100));
    }
    expect(drawn).toBe(1);
    expect(container).toHaveTextContent("one");
    act(() => vi.advanceTimersByTime(200));
    expect(drawn).toBe(2);
    expect(container).toHaveTextContent("four");
  });

  it("draws a change that is not typing at once", () => {
    const { container, rerender } = render(<Thread text="one" />);
    act(() => drawTypedText(() => rerender(<Thread text="two" />)));
    rerender(<Thread text="three" />);
    expect(container).toHaveTextContent("three");
  });
});
