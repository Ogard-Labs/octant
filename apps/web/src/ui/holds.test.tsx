import { render } from "@testing-library/react";
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { describe, expect, it } from "vitest";
import { act } from "react";
import { markHolds, readHolds, useMarkedPlace } from "./holds";

const settled = () => act(async () => await Promise.resolve());

describe("markHolds", () => {
  it("says whether the place holds anything, as its parts come and go", async () => {
    const Part = (props: { readonly shown: boolean }) => (props.shown ? <i>part</i> : null);
    const Place = (props: { readonly shown: boolean }) => (
      <div data-testid="place" ref={markHolds}>
        <Part shown={props.shown} />
      </div>
    );
    const { getByTestId, rerender } = render(<Place shown={false} />);
    const place = getByTestId("place");
    expect(place).toHaveAttribute("data-holds", "nothing");
    rerender(<Place shown />);
    await settled();
    expect(place).toHaveAttribute("data-holds", "something");
    rerender(<Place shown={false} />);
    await settled();
    expect(place).toHaveAttribute("data-holds", "nothing");
  });

  it("is right in the commit a part is drawn in, for the part that measures itself there", () => {
    const seen: Array<string | undefined> = [];
    const Part = (props: { readonly place: HTMLElement }) => {
      useLayoutEffect(() => {
        readHolds(props.place);
        seen.push(props.place.dataset["holds"]);
      }, [props.place]);
      return createPortal(<i>drawn</i>, props.place);
    };
    const place = document.createElement("div");
    const unmark = markHolds(place);
    expect(place).toHaveAttribute("data-holds", "nothing");
    render(<Part place={place} />);
    expect(seen).toEqual(["something"]);
    unmark?.();
  });

  it("keeps the place for its owner, and marks what another part draws into it", async () => {
    const Owner = (props: { readonly filled: boolean; readonly here: boolean }) => {
      const [place, setPlace] = useState<HTMLElement | null>(null);
      const ref = useMarkedPlace<HTMLElement>(setPlace);
      return (
        <section data-kept={place === null ? "no" : "yes"} data-testid="owner">
          {props.here ? <div data-testid="place" ref={ref} /> : null}
          {place === null || !props.filled ? null : createPortal(<i>drawn</i>, place)}
        </section>
      );
    };
    const { getByTestId, rerender } = render(<Owner filled={false} here />);
    expect(getByTestId("owner")).toHaveAttribute("data-kept", "yes");
    expect(getByTestId("place")).toHaveAttribute("data-holds", "nothing");
    rerender(<Owner filled here />);
    await settled();
    expect(getByTestId("place")).toHaveAttribute("data-holds", "something");
    rerender(<Owner filled here={false} />);
    expect(getByTestId("owner")).toHaveAttribute("data-kept", "no");
  });
});
