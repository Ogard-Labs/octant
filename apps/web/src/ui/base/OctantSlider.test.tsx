import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OctantSlider } from "./OctantSlider";

/** How far along its track the slider's ink is told to go. */
function inkTo(name: string): number {
  const field = screen.getByRole("slider", { name }).closest<HTMLElement>(".octant-slider-field");
  return Number(field?.style.getPropertyValue("--oct-slider-at"));
}

describe("OctantSlider", () => {
  it("draws its ink as far as the value has come, and no further than its ends", () => {
    render(
      <>
        <OctantSlider aria-label="Part" max={50} min={10} onChange={() => undefined} value={20} />
        <OctantSlider aria-label="None" max={90} min={45} onChange={() => undefined} value={45} />
        <OctantSlider aria-label="Over" max={16} min={2} onChange={() => undefined} value={40} />
        <OctantSlider aria-label="Fixed" max={5} min={5} onChange={() => undefined} value={5} />
      </>,
    );
    expect(["Part", "None", "Over", "Fixed"].map(inkTo)).toEqual([0.25, 0, 1, 0]);
  });

  it("quiets the dots of a slider that cannot be moved", () => {
    render(<OctantSlider aria-label="Glass" disabled onChange={() => undefined} value={0} />);
    const slider = screen.getByRole("slider", { name: "Glass" });
    expect(slider).toBeDisabled();
    expect(slider.closest(".octant-slider-field")).toHaveAttribute("data-disabled", "true");
  });

  it("is the control alone where what it moves is the handle", () => {
    render(<OctantSlider aria-label="Pane" bare onChange={() => undefined} value={40} />);
    expect(screen.getByRole("slider", { name: "Pane" }).closest(".octant-slider-field")).toBeNull();
  });
});
