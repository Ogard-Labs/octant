import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  onAnotherComputer,
  ThreadConnectionNotice,
  WindowConnectionContext,
} from "../transcript/ThreadConnectionNotice";
import { HostConnectionNotice, useHostConnectionReports } from "./HostConnectionNotice";

function Window(props: { readonly children: React.ReactNode }) {
  const connection = useHostConnectionReports();
  return (
    <WindowConnectionContext value={connection.reports}>
      <div data-testid="stack">
        <HostConnectionNotice
          lost={connection.lost}
          onRetry={connection.retry}
          recoveries={connection.recoveries}
        />
      </div>
      {props.children}
    </WindowConnectionContext>
  );
}

afterEach(() => vi.useRealTimers());

describe("the window's lost-connection notice", () => {
  it("says once that this computer is out of reach, however many panes are open, and Retry tries every pane", async () => {
    const user = userEvent.setup();
    const first = vi.fn();
    const second = vi.fn();
    render(
      <Window>
        <ThreadConnectionNotice connected={false} onRetry={first} />
        <ThreadConnectionNotice connected={false} onRetry={second} />
      </Window>,
    );

    const stack = screen.getByTestId("stack");
    expect(within(stack).getAllByText("Can't reach this computer")).toHaveLength(1);
    expect(screen.queryByTestId("thread-connection-notice")).toBeNull();
    await user.click(within(stack).getByRole("button", { name: "Retry now" }));
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
  });

  it("keeps a thread on another computer's own notice in its pane", () => {
    render(
      <Window>
        <ThreadConnectionNotice anotherComputer connected={false} onRetry={vi.fn()} />
      </Window>,
    );

    expect(screen.getByTestId("thread-connection-notice")).toHaveTextContent(
      "Can't reach this computer",
    );
    expect(within(screen.getByTestId("stack")).queryByText("Can't reach this computer")).toBeNull();
  });

  it("says Reconnected for a moment when the host answers again", () => {
    vi.useFakeTimers();
    const view = (connected: boolean) => (
      <Window>
        <ThreadConnectionNotice connected={connected} />
      </Window>
    );
    const { rerender } = render(view(false));
    rerender(view(true));

    expect(within(screen.getByTestId("stack")).getByText("Reconnected")).toBeVisible();
    act(() => vi.advanceTimersByTime(4_100));
    expect(within(screen.getByTestId("stack")).queryByText("Reconnected")).toBeNull();
  });

  it("says nothing when the only pane closes during an outage", () => {
    const view = (open: boolean) => (
      <Window>{open ? <ThreadConnectionNotice connected={false} /> : null}</Window>
    );
    const { rerender } = render(view(true));
    expect(
      within(screen.getByTestId("stack")).getByText("Can't reach this computer"),
    ).toBeVisible();
    rerender(view(false));

    expect(within(screen.getByTestId("stack")).queryByText("Reconnected")).toBeNull();
    expect(within(screen.getByTestId("stack")).queryByText("Can't reach this computer")).toBeNull();
  });

  it("keeps Retry and the draft reassurance in view while a downloaded update stays reachable", async () => {
    const user = userEvent.setup();
    const viewUpdate = vi.fn();
    render(
      <HostConnectionNotice lost onRetry={vi.fn()} recoveries={0} onViewUpdate={viewUpdate} />,
    );
    const row = screen.getByRole("status");
    expect(row).toHaveTextContent("Reconnecting. Your drafts are kept.");
    expect(within(row).getByRole("button", { name: "Retry now" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Dismiss notification" })).toBeNull();
    await user.click(within(row).getByRole("button", { name: "View downloaded update" }));
    expect(viewUpdate).toHaveBeenCalledOnce();
  });

  it("takes a host id other than this computer's for another computer", () => {
    expect(onAnotherComputer(undefined)).toBe(false);
    expect(onAnotherComputer("11111111-1111-4111-8111-111111111111" as never)).toBe(true);
  });
});
