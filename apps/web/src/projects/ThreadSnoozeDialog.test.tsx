import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SnoozeDialog } from "./ThreadSnoozeDialog";

afterEach(() => {
  vi.useRealTimers();
});

function openAt(now: Date) {
  vi.useFakeTimers({ now });
  const onSnooze = vi.fn();
  render(
    <SnoozeDialog
      request={{ title: "Weekly signups", choosePreset: true, onSnooze }}
      onClose={vi.fn()}
    />,
  );
  return onSnooze;
}

it("refreshes at midnight without moving focus and gives a full hour from the press", () => {
  const snooze = openAt(new Date(2026, 11, 14, 23, 59, 45));
  const hour = screen.getByRole("button", { name: /^In 1 hour/ });
  const weekday = new Date(2026, 11, 15).toLocaleDateString(undefined, { weekday: "short" });
  hour.focus();
  expect(hour).toHaveTextContent(weekday);

  act(() => vi.advanceTimersByTime(15_000));
  expect(hour).not.toHaveTextContent(weekday);
  expect(hour).toHaveFocus();

  act(() => vi.advanceTimersByTime(4 * 60_000 + 17_000));
  expect(hour).toHaveTextContent(/1:04/);
  fireEvent.click(hour);
  expect(snooze).toHaveBeenCalledExactlyOnceWith(new Date(2026, 11, 15, 1, 4, 17).toISOString());
});

it("catches up on return to the window and keeps a disappearing choice inside the keyboard flow", () => {
  const snooze = openAt(new Date(2026, 11, 14, 16, 58));
  screen.getByRole("button", { name: /^This evening/ }).focus();
  vi.setSystemTime(new Date(2026, 11, 14, 17, 4));
  fireEvent.focus(window);
  expect(screen.queryByText("This evening")).toBeNull();
  expect(screen.getByRole("button", { name: /^In 3 hours/ })).toHaveFocus();
  expect(snooze).not.toHaveBeenCalled();
});

it("disables an expired custom time at the minute boundary without losing the draft", () => {
  const snooze = openAt(new Date(2026, 11, 14, 23, 59, 45));
  fireEvent.click(screen.getByRole("button", { name: "Custom…" }));
  const time = screen.getByLabelText("Time");
  const submit = screen.getByRole("button", { name: "Snooze" });
  fireEvent.change(time, { target: { value: "00:00" } });
  act(() => vi.advanceTimersByTime(14_999));
  expect(submit).toBeEnabled();
  submit.focus();
  act(() => vi.advanceTimersByTime(1));
  expect(submit).toBeDisabled();
  expect(time).toHaveFocus();
  expect(screen.getByText("Choose a time in the future.")).toBeVisible();
  expect(screen.getByLabelText("Date")).toHaveAttribute("min", "2026-12-15");
  expect(time).toHaveValue("00:00");
  expect(snooze).not.toHaveBeenCalled();
  fireEvent.change(time, { target: { value: "00:01" } });
  fireEvent.click(submit);
  expect(snooze).toHaveBeenCalledExactlyOnceWith(new Date(2026, 11, 15, 0, 1).toISOString());
});

it("checks the custom time when the window returns before another tick", () => {
  const snooze = openAt(new Date(2026, 11, 14, 23, 59));
  fireEvent.click(screen.getByRole("button", { name: "Custom…" }));
  const submit = screen.getByRole("button", { name: "Snooze" });
  expect(submit).toBeEnabled();
  const date = screen.getByLabelText("Date");
  date.focus();
  vi.setSystemTime(new Date(2026, 11, 15, 9, 1));
  fireEvent.focus(window);
  expect(submit).toBeDisabled();
  expect(date).toHaveFocus();
  expect(snooze).not.toHaveBeenCalled();
});
