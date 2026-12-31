import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DotMeter, DotMeterPace } from "./DotMeter";

describe("a meter drawn in dots", () => {
  it("says what it measures and how much, in whole percent", () => {
    render(<DotMeter label="5-hour limit" share={0.664} valueText="66% left" />);
    const meter = screen.getByRole("meter", { name: "5-hour limit" });
    expect(meter).toHaveValue(66);
    expect(meter).toHaveAttribute("aria-valuemin", "0");
    expect(meter).toHaveAttribute("aria-valuemax", "100");
    expect(meter).toHaveAttribute("aria-valuetext", "66% left");
  });

  it("is decoration where the words beside it say it all", () => {
    const { container } = render(<DotMeter share={0.4} />);
    expect(screen.queryByRole("meter")).toBeNull();
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
  });

  it("tells nothing and everything apart from almost", () => {
    const reach = (share: number) =>
      render(<DotMeter share={share} />).container.firstElementChild?.getAttribute("data-reach");
    expect(reach(0)).toBe("none");
    expect(reach(0.001)).toBeNull();
    expect(reach(0.999)).toBeNull();
    expect(reach(1)).toBe("full");
  });

  it("never reaches past its ends, whatever it is given", () => {
    const share = (given: number) =>
      (
        render(<DotMeter share={given} />).container.firstElementChild as HTMLElement
      ).style.getPropertyValue("--dot-meter-share");
    expect([share(-1), share(2), share(Number.NaN)]).toEqual(["0", "1", "0"]);
  });

  it("measures the parts by the whole meter, so none is made wider than it is", () => {
    const { container } = render(
      <DotMeter
        parts={[
          { key: "one", share: 0.25 },
          { key: "two", share: 0.005, kind: "cache" },
        ]}
        share={0.255}
      />,
    );
    const parts = [...container.querySelectorAll<HTMLElement>(".dot-meter__part")];
    expect(parts.map((part) => part.style.flexBasis)).toEqual(["25%", "0.5%"]);
    expect(parts[1]).toHaveAttribute("data-kind", "cache");
  });

  it("names the mark for an even pace only where it is told what to say", () => {
    const { container } = render(
      <>
        <DotMeterPace label="Even spending would leave 40%" share={0.4} />
        <DotMeterPace share={0.4} />
      </>,
    );
    expect(screen.getByRole("img", { name: "Even spending would leave 40%" })).toBeInTheDocument();
    expect(container.lastElementChild).toHaveAttribute("aria-hidden", "true");
  });
});
