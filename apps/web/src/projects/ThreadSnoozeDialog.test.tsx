import { decodeAggregateVersion } from "@octant/contracts/events";
import { decodeProjectId } from "@octant/contracts/projects";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import type { CodeCheckChoice } from "../checkout/checkoutThreadCommands";
import type { SnoozeCheckChoices } from "./ThreadSnooze";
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

const pending: CodeCheckChoice = {
  expectedVersion: decodeAggregateVersion(4),
  target: {
    projectId: decodeProjectId("10000000-0000-4000-8000-000000000001"),
    forge: "github",
    host: "github.com",
    repositoryOwner: "example",
    repositoryName: "web",
    number: 14,
    headSha: "a".repeat(40),
  },
};

it("offers each pending request by site and keeps the full target when chosen by keyboard", async () => {
  const user = userEvent.setup();
  const other = {
    ...pending,
    target: { ...pending.target, host: "git.example.test", headSha: "b".repeat(40) },
  };
  const choose = vi.fn();
  const onClose = vi.fn();
  const onSnooze = vi.fn();
  const checkChoices = { threadId: "row", load: async () => [pending, other], choose };
  render(
    <SnoozeDialog
      request={{ title: "Ship", choosePreset: true, onSnooze, checkChoices }}
      onClose={onClose}
    />,
  );
  const first = await screen.findByRole("button", {
    name: "Until checks finish GitHub #14 · example/web",
  });
  screen.getByRole("button", { name: "Custom…" }).focus();
  await user.tab();
  expect(first).toHaveFocus();
  await user.tab();
  expect(
    screen.getByRole("button", { name: /Until checks finish .*git\.example\.test/ }),
  ).toHaveFocus();
  await user.keyboard("{Enter}");
  expect(choose).toHaveBeenCalledExactlyOnceWith("row", other);
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(onSnooze).not.toHaveBeenCalled();
});

it("reads once per open thread and discards late replies when the row changes", async () => {
  const late = Promise.withResolvers<readonly CodeCheckChoice[]>();
  const next = { ...pending, target: { ...pending.target, number: 27 } };
  const load = vi.fn((id: string) => (id === "old" ? late.promise : Promise.resolve([next])));
  const choose = vi.fn();
  const dialog = (threadId: string) => (
    <SnoozeDialog
      request={{
        title: threadId,
        choosePreset: true,
        onSnooze: vi.fn(),
        checkChoices: { threadId, load: (id) => load(id), choose },
      }}
      onClose={vi.fn()}
    />
  );
  const { rerender } = render(dialog("old"));
  rerender(dialog("old"));
  rerender(dialog("new"));
  const row = await screen.findByRole("button", { name: /Until checks finish GitHub #27/ });
  await act(async () => late.resolve([pending]));
  expect(load.mock.calls).toEqual([["old"], ["new"]]);
  expect(screen.queryAllByRole("button", { name: /Until checks finish/ })).toEqual([row]);
  fireEvent.click(row);
  expect(choose).toHaveBeenCalledExactlyOnceWith("new", next);
});

it("keeps the version from the open chooser after the same thread receives new callbacks", async () => {
  const dialog = (choices: Omit<SnoozeCheckChoices, "threadId">) => (
    <SnoozeDialog
      request={{
        title: "Ship",
        choosePreset: true,
        onSnooze: vi.fn(),
        checkChoices: { threadId: "row", ...choices },
      }}
      onClose={vi.fn()}
    />
  );
  const initial = { load: async () => [pending], choose: vi.fn() };
  const { rerender } = render(dialog(initial));
  const row = await screen.findByRole("button", { name: /Until checks finish GitHub #14/ });
  const updated = {
    load: vi.fn(async () => [{ ...pending, expectedVersion: decodeAggregateVersion(5) }]),
    choose: vi.fn(),
  };
  rerender(dialog(updated));
  fireEvent.click(row);
  expect(updated.load).not.toHaveBeenCalled();
  expect(initial.choose).not.toHaveBeenCalled();
  expect(updated.choose).toHaveBeenCalledExactlyOnceWith("row", pending);
});

it("skips checks on the custom step and keeps the regular choices after a failed read", async () => {
  const load = vi.fn().mockRejectedValue(new Error("Offline"));
  const onSnooze = vi.fn();
  const checkChoices = { threadId: "row", load, choose: vi.fn() };
  render(<SnoozeDialog request={{ title: "Ship", onSnooze, checkChoices }} onClose={vi.fn()} />);
  expect(load).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Back to snooze choices" }));
  expect(load).toHaveBeenCalledExactlyOnceWith("row");
  expect(screen.queryByText("Until checks finish")).toBeNull();
  expect(screen.getByRole("button", { name: "Custom…" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: /^In 1 hour/ }));
  expect(onSnooze).toHaveBeenCalledTimes(1);
  expect(checkChoices.choose).not.toHaveBeenCalled();
});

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

it("says the weekday and how far off a custom time is, never the date a second way", () => {
  openAt(new Date(2026, 11, 14, 18, 0));
  fireEvent.click(screen.getByRole("button", { name: "Custom…" }));
  const time = screen.getByLabelText("Time");
  expect(screen.getByText(/^Wakes Tuesday, in 15 hours \(.+\)$/)).toBeVisible();
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-12-14" } });
  fireEvent.change(time, { target: { value: "18:25" } });
  expect(screen.getByText(/^Wakes Monday, in 25 minutes /)).toBeVisible();
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-12-26" } });
  expect(screen.getByText(/^Wakes Saturday, in 12 days /)).toBeVisible();
});

it("counts hours to a time later the same day, however many", () => {
  openAt(new Date(2026, 11, 14, 0, 5));
  fireEvent.click(screen.getByRole("button", { name: "Custom…" }));
  fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2026-12-14" } });
  fireEvent.change(screen.getByLabelText("Time"), { target: { value: "23:50" } });
  expect(screen.getByText(/^Wakes Monday, in 24 hours /)).toBeVisible();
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
