import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it } from "vitest";
import { SceneryContext } from "../theme/Scenery";
import {
  isGuidedTourOpen,
  markGuidedTourDue,
  markGuidedTourSeen,
  resetGuidedTour,
} from "../tour/guidedTourState";
import { NewThreadFoot } from "./NewThreadFoot";

beforeEach(() => localStorage.clear());
afterEach(() => {
  localStorage.clear();
  act(() => resetGuidedTour());
});

it("offers the tour until it has been seen, and is nothing at all otherwise", async () => {
  const { container } = render(<NewThreadFoot />);
  expect(container).toBeEmptyDOMElement();

  act(() => markGuidedTourDue());
  await userEvent.click(screen.getByRole("button", { name: "Take the tour" }));
  expect(isGuidedTourOpen()).toBe(true);

  act(() => markGuidedTourSeen());
  expect(container).toBeEmptyDOMElement();
});

it("stands on glass over a landscape", () => {
  const offer = () => screen.getByRole("button", { name: "Take the tour" });
  act(() => markGuidedTourDue());
  const { unmount } = render(<NewThreadFoot />);
  expect(offer().closest(".thread-pill")).toBeNull();
  unmount();

  render(
    <SceneryContext
      value={{
        landscape: { kind: "ridges", strength: 1, grey: false },
        effect: { kind: "dither", cell: 3, levels: 8 },
      }}
    >
      <NewThreadFoot />
    </SceneryContext>,
  );
  expect(offer().closest(".thread-pill")).not.toBeNull();
});
