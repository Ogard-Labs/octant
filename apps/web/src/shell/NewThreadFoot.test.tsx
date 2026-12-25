import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { expect, it, vi } from "vitest";
import { NewThreadFoot } from "./NewThreadFoot";

it("offers the newest finished thread to go on with, between the counts and Home", async () => {
  const onOpen = vi.fn();
  const { container, rerender } = render(
    <NewThreadFoot
      finished={{ title: "Round prices on the order page", onOpen }}
      needYou={1}
      onOpenHome={vi.fn()}
      working={0}
    />,
  );
  expect(container.textContent).toBe(
    "1 thread needs you · Continue Round prices on the order page · Home",
  );
  await userEvent.click(
    screen.getByRole("button", { name: "Continue Round prices on the order page" }),
  );
  expect(onOpen).toHaveBeenCalledOnce();

  // Nothing finished says nothing about it.
  rerender(<NewThreadFoot needYou={0} onOpenHome={vi.fn()} working={0} />);
  expect(screen.queryByRole("button", { name: /Continue/ })).toBeNull();
});
