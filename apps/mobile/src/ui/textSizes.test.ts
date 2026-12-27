// @vitest-environment jsdom
import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it } from "vitest";
import { fonts } from "../../design-system/tokens";
import { Text } from "./Text";
import { sizedText, TextSizesContext, USUAL_TEXT_SIZES, type TextSizes } from "./textSizes";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const unmounts: Array<() => void> = [];
afterEach(() => {
  for (const unmount of unmounts.splice(0)) act(unmount);
});

function draw(sizes: Partial<TextSizes>, child: ReactNode): HTMLElement {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  unmounts.push(() => {
    root.unmount();
    container.remove();
  });
  act(() =>
    root.render(
      createElement(TextSizesContext.Provider, { value: { ...USUAL_TEXT_SIZES, ...sizes } }, child),
    ),
  );
  return container;
}
const sizeOf = (container: HTMLElement, id: string) =>
  (container.querySelector(`[data-testid="${id}"]`) as HTMLElement).style.fontSize;

it("draws code at the code size and everything else at the interface's", () => {
  const drawn = draw(
    { interface: 1.5, code: 2 },
    createElement(
      "div",
      null,
      createElement(Text, { testID: "words", style: { fontSize: 16, lineHeight: 22 } }, "Words"),
      createElement(
        Text,
        { testID: "code", style: [{ fontSize: 10 }, { fontFamily: fonts.mono }] },
        "code",
      ),
      createElement(
        Text,
        { testID: "fixed", allowFontScaling: false, style: { fontSize: 9 } },
        "M",
      ),
    ),
  );
  expect(sizeOf(drawn, "words")).toBe("24px");
  expect(sizeOf(drawn, "code")).toBe("20px");
  expect(sizeOf(drawn, "fixed")).toBe("9px");
});

it("sizes text inside text once, and as the text around it", () => {
  const drawn = draw(
    { interface: 1.5, code: 2 },
    createElement(
      Text,
      { style: { fontSize: 16 } },
      createElement(Text, { testID: "bold", style: { fontWeight: "600" } }, "bold"),
      createElement(
        Text,
        { testID: "inline", style: { fontFamily: fonts.mono, fontSize: 14 } },
        "inline",
      ),
    ),
  );
  expect(sizeOf(drawn, "bold")).toBe("");
  expect(sizeOf(drawn, "inline")).toBe("21px");
});

it("keeps the two sizes together inside the most an element allows", () => {
  const style = { fontSize: 10, lineHeight: 14 };
  expect(sizedText({ style, size: 1, limit: 1.3, inside: false })).toEqual({ style, limit: 1.3 });
  // A smaller size leaves the system more room before the same end.
  expect(sizedText({ style, size: 0.5, limit: 1.3, inside: false })).toEqual({
    style: { fontSize: 5, lineHeight: 7 },
    limit: 2.6,
  });
  expect(sizedText({ style, size: 2, limit: 1.25, inside: false })).toEqual({
    style: { fontSize: 12.5, lineHeight: 17.5 },
    limit: 1,
  });
});
