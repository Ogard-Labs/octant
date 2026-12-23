import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { ASK_PRESENTATION } from "@octant/theme/status-presentation";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { TurnHeader, TurnLiveLine, TurnTime, turnTimeTitle } from "./TurnHeader";
import { TurnActivityRows } from "./TurnActivityRows";
import { ReplyDetailContext } from "./replyDetail";
import { runningCommand, type TurnActivity } from "./turnActivity";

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
            ? "Waiting"
            : outcome === "cancelled"
              ? "You stopped this turn"
              : outcome[0]?.toUpperCase() + outcome.slice(1),
        ),
      ).toBeVisible();
    },
  );

  it.each([
    ["approval", "Permission"],
    ["user-input", "Input"],
  ] as const)("says what a turn held on an %s asks, and draws no live line", (ask, word) => {
    const at = { held: ASK_PRESENTATION[ask], startedAt: "2026-01-02T03:04:05.000Z" };
    const { container } = render(
      <>
        <TurnHeader outcome="running" {...at} />
        <TurnLiveLine outcome="running" {...at} />
      </>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(word);
    expect(screen.getByRole("status")).toHaveAttribute("data-tone", "held");
    expect(screen.queryByText("Working")).not.toBeInTheDocument();
    expect(container.querySelector(".octant-spinner")).toBeNull();
  });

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

    it("shows elapsed turn time on the active command, falling back to the live line when steps are hidden", () => {
      runningAt(14);
      const activity: TurnActivity = {
        reasoning: "",
        rows: [
          {
            kind: "tool",
            id: "check",
            toolName: "Bash",
            state: "running",
            argument: "bun run test",
          },
        ],
      };
      const command = runningCommand(activity, startedAt);
      const turn = (
        <>
          <TurnActivityRows activity={activity} running liveCommand={command} />
          <TurnLiveLine outcome="running" startedAt={startedAt} step="Bash" liveCommand={command} />
        </>
      );
      const view = render(turn);
      const row = screen.getByRole("button", { name: "Bash, running" });
      expect(row).toHaveTextContent("14s");
      expect(screen.queryByText("Working")).toBeNull();
      const live = screen.getByRole("status");
      expect(live).toHaveTextContent("Bash");
      act(() => void vi.advanceTimersByTime(1000));
      expect(screen.getByText("15s")).toBeVisible();
      expect(screen.getByRole("status")).not.toHaveTextContent("15s");
      const finished: TurnActivity = {
        reasoning: "",
        rows: [
          { kind: "tool", id: "check", toolName: "Bash", state: "completed", summary: "Passed" },
        ],
      };
      expect(runningCommand(finished, startedAt)).toBeUndefined();
      view.rerender(
        <>
          <TurnActivityRows activity={finished} running />
          <TurnLiveLine outcome="running" startedAt={startedAt} />
        </>,
      );
      expect(screen.getByRole("status")).toBe(live);
      expect(live).toBeEmptyDOMElement();
      expect(screen.getByRole("button", { name: "Bash, done" })).not.toHaveTextContent("15s");
      view.rerender(
        <ReplyDetailContext.Provider value="answers">{turn}</ReplyDetailContext.Provider>,
      );
      expect(screen.getByText("Working")).toBeVisible();
      expect(screen.getByText("15s")).toBeVisible();
      expect(screen.queryByRole("button", { name: "Bash, running" })).toBeNull();
    });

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
        <TurnLiveLine
          held={ASK_PRESENTATION["user-input"]}
          outcome="running"
          startedAt={startedAt}
        />,
      );
      expect(container).toBeEmptyDOMElement();
    });

    it("draws its mark and word in the in-progress blue, 12px clear of the reply above", () => {
      runningAt(5);
      render(<TurnLiveLine outcome="running" startedAt={startedAt} step="Read" />);
      const word = screen.getByText("Working");
      expect(word).toHaveClass("turn-header__live-word");
      expect(word.previousElementSibling).toHaveAttribute("data-tone", "progress");
      expect(word.closest(".turn-live-line")).not.toBeNull();
      const css = readFileSync(resolve(process.cwd(), "src/styles/components.css"), "utf8");
      expect(css).toMatch(/\n\.turn-live-line \{\s*margin-block-start: var\(--oct-space-3\);\s*\}/);
      expect(css).toMatch(/\n\.turn-header__live-word \{\s*color: var\(--oct-in-progress\);\s*\}/);
    });

    it("keeps the plain line for a turn with no start time", () => {
      render(<TurnHeader outcome="running" />);
      expect(screen.getByText("Working")).toBeVisible();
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
