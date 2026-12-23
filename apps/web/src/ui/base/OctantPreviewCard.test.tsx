import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { OctantPreviewCard } from "./OctantPreviewCard";

function TwoCards() {
  return (
    <>
      <OctantPreviewCard content="About one" delay={60} label="Card one">
        <button type="button">One</button>
      </OctantPreviewCard>
      <OctantPreviewCard content="About two" delay={60} label="Card two">
        <button type="button">Two</button>
      </OctantPreviewCard>
    </>
  );
}

describe("OctantPreviewCard", () => {
  it("closes the card the keyboard opened when the pointer opens another, and the other way round", async () => {
    const user = userEvent.setup();
    render(<TwoCards />);

    await user.tab();
    expect(screen.getByRole("button", { name: "One" })).toHaveFocus();
    expect(await screen.findByRole("group", { name: "Card one" })).toBeVisible();

    await user.hover(screen.getByRole("button", { name: "Two" }));
    expect(await screen.findByRole("group", { name: "Card two" })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("group", { name: "Card one" })).toBeNull());

    // Focus is still on the first; moving it to a third place and back asks again.
    act(() => screen.getByRole("button", { name: "One" }).blur());
    await user.tab();
    expect(await screen.findByRole("group", { name: "Card one" })).toBeVisible();
    await waitFor(() => expect(screen.queryByRole("group", { name: "Card two" })).toBeNull());
  });

  it("waits its full delay for a second card while the first is still open", async () => {
    const user = userEvent.setup();
    render(
      <>
        <OctantPreviewCard content="About one" delay={0} label="Card one">
          <button type="button">One</button>
        </OctantPreviewCard>
        <OctantPreviewCard content="About two" delay={5_000} label="Card two">
          <button type="button">Two</button>
        </OctantPreviewCard>
      </>,
    );
    await user.tab();
    expect(await screen.findByRole("group", { name: "Card one" })).toBeVisible();

    await user.hover(screen.getByRole("button", { name: "Two" }));
    await act(() => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(screen.getByRole("group", { name: "Card one" })).toBeVisible();
    expect(screen.queryByRole("group", { name: "Card two" })).toBeNull();
  });
});
