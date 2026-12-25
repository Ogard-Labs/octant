import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ComposerNotices } from "../composer/composerNotices.test-support";
import {
  onAnotherComputer,
  useThreadConnectionNotice,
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

/** A thread's pane: what it says about its connection stands in its composer's pill. */
function Pane(props: Parameters<typeof useThreadConnectionNotice>[0]) {
  const notice = useThreadConnectionNotice(props);
  return (
    <div data-testid="pane">
      <ComposerNotices notices={notice === undefined ? [] : [notice]} />
    </div>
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
        <Pane connected={false} onRetry={first} />
        <Pane connected={false} onRetry={second} />
      </Window>,
    );

    const stack = screen.getByTestId("stack");
    expect(within(stack).getAllByText("Can't reach this computer")).toHaveLength(1);
    for (const pane of screen.getAllByTestId("pane"))
      expect(within(pane).queryByText("Can't reach this computer")).toBeNull();
    await user.click(within(stack).getByRole("button", { name: "Retry now" }));
    expect(first).toHaveBeenCalledOnce();
    expect(second).toHaveBeenCalledOnce();
  });

  it("keeps a thread on another computer's own message in its composer, with Retry", async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    render(
      <Window>
        <Pane anotherComputer connected={false} onRetry={retry} />
      </Window>,
    );

    const pane = screen.getByTestId("pane");
    expect(within(pane).getByRole("alert")).toHaveTextContent(
      "Can't reach this computer. Reconnecting. Your draft is kept.",
    );
    await user.click(within(pane).getByRole("button", { name: "Retry now" }));
    expect(retry).toHaveBeenCalledOnce();
    expect(within(screen.getByTestId("stack")).queryByText("Can't reach this computer")).toBeNull();
  });

  it("says Reconnected for a moment when the host answers again", () => {
    vi.useFakeTimers();
    const view = (connected: boolean) => (
      <Window>
        <Pane connected={connected} />
      </Window>
    );
    const { rerender } = render(view(false));
    rerender(view(true));

    expect(within(screen.getByTestId("stack")).getByText("Reconnected")).toBeVisible();
    act(() => vi.advanceTimersByTime(4_100));
    expect(within(screen.getByTestId("stack")).queryByText("Reconnected")).toBeNull();
  });

  it("says nothing when the only pane closes during an outage", () => {
    const view = (open: boolean) => <Window>{open ? <Pane connected={false} /> : null}</Window>;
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
