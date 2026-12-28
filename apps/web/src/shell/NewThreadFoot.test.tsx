import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it } from "vitest";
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
