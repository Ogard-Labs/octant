import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TurnHeader, TurnLiveLine, TurnTime, turnTimeTitle } from "./TurnHeader";

describe("TurnHeader", () => {
  it("keeps successful reply status without a Completed word and leaves the actions to the reply's end", () => {
    render(
      <TurnHeader at="2026-01-02T03:04:05.000Z" outcome="completed" workedFor="Worked for 4s" />,
    );
    expect(screen.queryByText("Completed")).not.toBeInTheDocument();
    expect(screen.getByText("Worked for 4s")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Fork from here" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy message" })).not.toBeInTheDocument();
  });

  it.each(["failed", "interrupted", "waiting", "cancelled"] as const)(
    "keeps the %s outcome visible",
    (outcome) => {
      render(<TurnHeader outcome={outcome} />);
      expect(
        screen.getByText(
          outcome === "waiting"
            ? "Waiting for approval"
            : outcome[0]?.toUpperCase() + outcome.slice(1),
        ),
      ).toBeVisible();
    },
  );

  it("keeps provider details out of the transcript row while exposing them with the timestamp on hover", () => {
    const provider = "Pi RPC — GPT-5.3 Codex Spark";
    const at = "2026-01-02T03:04:05.000Z";

    render(<TurnHeader at={at} outcome="completed" provider={provider} />);

    expect(screen.queryByText(provider)).not.toBeInTheDocument();
    expect(screen.getByTitle(`${provider} · ${turnTimeTitle(at)}`)).toBeInTheDocument();
  });

  describe("a running turn", () => {
    const startedAt = "2026-01-02T03:04:05.000Z";
    afterEach(() => vi.useRealTimers());

    function runningAt(offsetSeconds: number) {
      vi.useFakeTimers();
      vi.setSystemTime(Date.parse(startedAt) + offsetSeconds * 1000);
    }

    it("counts from the turn's own start, once a second, and stops when it unmounts", () => {
      runningAt(12);
      const { unmount } = render(<TurnLiveLine outcome="running" startedAt={startedAt} />);
      expect(screen.getByText("Working")).toBeVisible();
      expect(screen.getByText("12s")).toBeVisible();

      act(() => void vi.advanceTimersByTime(1000));
      expect(screen.getByText("13s")).toBeVisible();
      act(() => void vi.advanceTimersByTime(52_000));
      expect(screen.getByText("1m 5s")).toBeVisible();

      unmount();
      expect(vi.getTimerCount()).toBe(0);
    });

    it("names the current step in the live region and keeps the clock out of it", () => {
      runningAt(3);
      const { rerender } = render(
        <TurnLiveLine outcome="running" startedAt={startedAt} step="Read" />,
      );
      const live = screen.getByRole("status");
      expect(live).toHaveTextContent("Read");
      expect(live).not.toHaveTextContent(/\d+s/);
      expect(live).toHaveAttribute("aria-live", "polite");

      act(() => void vi.advanceTimersByTime(1000));
      expect(live).not.toHaveTextContent(/\d+s/);

      rerender(<TurnLiveLine outcome="running" startedAt={startedAt} />);
      expect(screen.getByRole("status")).toBeEmptyDOMElement();
      expect(screen.getByText("4s")).toBeVisible();
    });

    it("names a step again once a later tool runs, whatever the reply said before", () => {
      runningAt(3);
      const { rerender } = render(<TurnLiveLine outcome="running" startedAt={startedAt} />);
      rerender(<TurnLiveLine outcome="running" startedAt={startedAt} step="Bash" />);
      expect(screen.getByRole("status")).toHaveTextContent("Bash");
    });

    it("leaves the header without a status while the line at the turn's end shows it", () => {
      runningAt(5);
      render(
        <>
          <TurnHeader outcome="running" startedAt={startedAt} step="Read" />
          <p>Reply so far</p>
          <TurnLiveLine outcome="running" startedAt={startedAt} step="Read" />
        </>,
      );
      expect(screen.getAllByText("Working")).toHaveLength(1);
      expect(
        screen.getByText("Reply so far").compareDocumentPosition(screen.getByText("Working")),
      ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it("draws no live line for a turn waiting on the person or already settled", () => {
      for (const outcome of ["waiting", "completed", "failed"] as const) {
        const { container, unmount } = render(
          <TurnLiveLine outcome={outcome} startedAt={startedAt} />,
        );
        expect(container).toBeEmptyDOMElement();
        unmount();
      }
      const { container } = render(
        <TurnLiveLine label="Waiting for your answer" outcome="running" startedAt={startedAt} />,
      );
      expect(container).toBeEmptyDOMElement();
    });

    it("keeps the plain line for a turn with no start time", () => {
      render(<TurnHeader outcome="running" />);
      expect(screen.getByText("Working…")).toBeVisible();
    });
  });
});

describe("TurnTime", () => {
  it("offers a prompt link of a sent message beside Copy message", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    render(<TurnTime copyValue="Plan the launch" linkMode="work" />);

    expect(screen.getByRole("button", { name: "Copy message" })).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "Copy prompt link" }));

    expect(writeText).toHaveBeenCalledWith("octant://work/new?prompt=Plan%20the%20launch");
  });

  it("offers no prompt link for a message with nothing a link can carry", async () => {
    render(<TurnTime copyValue={"\u200B"} linkMode="chat" />);
    await act(async () => vi.dynamicImportSettled());

    expect(screen.queryByRole("button", { name: "Copy prompt link" })).toBeNull();
  });
});
