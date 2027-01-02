// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ComposerStartChoices } from "./ComposerStartChoices";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps the document in the order the line shows, and the controls as the line wraps", () => {
  let resize: (width: number) => void = () => undefined;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: (entries: ReadonlyArray<unknown>) => void) {
        resize = (width) => act(() => callback([{ contentRect: { width } }]));
      }
      observe() {}
      disconnect() {}
    },
  );
  render(
    <div className="composer-frame">
      <ComposerStartChoices
        details={<button type="button">Limits</button>}
        options={<button type="button">Coordinator</button>}
      />
    </div>,
  );
  const names = () => screen.getAllByRole("button").map((button) => button.textContent);
  const limits = screen.getByRole("button", { name: "Limits" });
  expect(names()).toEqual(["Limits", "Coordinator"]);
  resize(600);
  expect(names()).toEqual(["Coordinator", "Limits"]);
  resize(601);
  expect(names()).toEqual(["Limits", "Coordinator"]);
  expect(screen.getByRole("button", { name: "Limits" })).toBe(limits);
});
