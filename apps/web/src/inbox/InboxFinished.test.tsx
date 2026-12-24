import { decodeCodeBoardView, type CodeBoardCard } from "@octant/contracts/code-operations";
import type { WorkBoardCard } from "@octant/contracts/work-board";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  boardFixtureAt as generatedAt,
  boardFixtureId as id,
  boardSource,
  codeBoardCard as code,
  workBoardCard as work,
} from "../threadBoard/boardCards.test-fixtures";
import type { MarkThreadDone } from "../threadBoard/MarkDone";
import type { InboxFinishedSource } from "./InboxFinished";
import { InboxView, type InboxViewProps } from "./InboxView";

function finished(
  codeCards: readonly CodeBoardCard[],
  workCards: readonly WorkBoardCard[] = [],
  onMarkDone?: MarkThreadDone,
) {
  return {
    ...boardSource(codeCards, workCards),
    ...(onMarkDone === undefined ? {} : { onMarkDone }),
  } satisfies InboxFinishedSource;
}

function inbox(source: InboxFinishedSource, props: Partial<InboxViewProps> = {}) {
  const onOpenThread = vi.fn();
  render(
    <InboxView attentionItems={[]} finished={source} onOpenThread={onOpenThread} {...props} />,
  );
  return { onOpenThread };
}

describe("the Inbox's finished threads", () => {
  it("lists what the Board calls Finished below Needs you, with its own count and never in the page's", async () => {
    inbox(
      finished(
        [
          code("01", "Fix the parser"),
          // One status holds several groups: an ask is not a finished thread.
          code("02", "Asks a question", { statusReason: "awaiting-input" }),
        ],
        [work("03", "Quarterly brief")],
      ),
    );

    const list = await screen.findByRole("region", { name: "Finished (2)" });
    expect(within(list).getByText("Fix the parser")).toBeVisible();
    expect(within(list).getByText("Quarterly brief")).toBeVisible();
    expect(screen.queryByText("Asks a question")).toBeNull();
    expect(screen.getByRole("tab", { name: /Needs you/ })).toHaveTextContent("0");
    expect(screen.queryByText(/waiting on you/)).toBeNull();
    // The heading names the group and why its threads are there, as the Board's lane does.
    expect(within(list).getByRole("heading", { name: "Finished" })).toBeVisible();
    expect(within(list).getByText("Not marked done yet")).toBeVisible();
    // It wears the state's own mark; the rows under it do not repeat it.
    expect(list.querySelectorAll('.status-mark[data-tone="positive"]')).toHaveLength(1);
  });

  it("gives a thread the age its sidebar row and Board card give it", async () => {
    const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    inbox(finished([code("01", "Fix the parser", { lastMeaningfulActivityAt: twoWeeksAgo })]));
    const list = await screen.findByRole("region", { name: "Finished (1)" });
    expect(within(list).getByText("2w")).toBeVisible();
  });

  it("says nothing needs an answer and how many finished threads there are to look at", async () => {
    inbox(finished([code("01", "Fix the parser")]), { onStartThread: vi.fn() });
    const status = await screen.findByText("1 finished thread to look at.");
    expect(status.closest('[role="status"]')).toHaveTextContent("Nothing needs an answer");
    // The list below is the next step, so the page offers no other one.
    expect(screen.queryByRole("button", { name: "Start a thread" })).toBeNull();
  });

  it("opens a finished thread, and marks one done and reads the list again", async () => {
    const user = userEvent.setup();
    const onMarkDone = vi.fn<MarkThreadDone>(async () => true);
    const source = finished([code("01", "Fix the parser")], [], onMarkDone);
    source.loadCode.mockImplementationOnce(async (query) =>
      decodeCodeBoardView({
        version: 1,
        query,
        cards: [code("01", "Fix the parser"), code("02", "Write the docs")],
        generatedAt,
      }),
    );
    const { onOpenThread } = inbox(source);

    const list = await screen.findByRole("region", { name: "Finished (2)" });
    await user.click(within(list).getByRole("button", { name: /^Write the docs/ }));
    expect(onOpenThread).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: id("02"), source: "code", title: "Write the docs" }),
    );
    await user.click(within(list).getByRole("button", { name: "Mark done: Write the docs" }));
    expect(onMarkDone).toHaveBeenCalledExactlyOnceWith(
      { mode: "code", threadId: id("02") },
      expect.any(Function),
    );
    expect(await screen.findByRole("region", { name: "Finished (1)" })).toBeVisible();
    expect(screen.queryByText("Write the docs")).toBeNull();
  });

  it("draws the rest on Show all and moves the focus to the first of them", async () => {
    const user = userEvent.setup();
    inbox(
      finished(Array.from({ length: 27 }, (_, at) => code(String(at + 10), `Thread ${at + 1}`))),
    );
    const list = await screen.findByRole("region", { name: "Finished (27)" });
    expect(within(list).getAllByRole("listitem")).toHaveLength(25);

    within(list).getByRole("button", { name: "Show all 27" }).focus();
    await user.keyboard("{Enter}");

    const rows = within(list).getAllByRole("listitem");
    expect(rows).toHaveLength(27);
    expect(document.activeElement?.closest("li")).toBe(rows[25]);
  });

  it("keeps the list when the host refuses Mark done", async () => {
    const onMarkDone = vi.fn<MarkThreadDone>(async () => false);
    const source = finished([code("01", "Fix the parser")], [], onMarkDone);
    inbox(source);
    const button = await screen.findByRole("button", { name: "Mark done: Fix the parser" });
    await userEvent.click(button);
    await waitFor(() => expect(button).toBeEnabled());
    expect(screen.getByRole("region", { name: "Finished (1)" })).toBeVisible();
    expect(source.loadCode).toHaveBeenCalledTimes(1);
  });

  it("shows only the finished threads under the Finished filter, with their count on the chip", async () => {
    const user = userEvent.setup();
    inbox(finished([code("01", "Fix the parser")]), {
      attentionItems: [
        {
          signal: {
            threadId: id("09"),
            reason: "approval-required",
            source: "code",
            title: "Run the migration",
          },
        },
      ],
    });
    await screen.findByRole("region", { name: "Finished (1)" });
    expect(screen.getByRole("button", { name: /Run the migration.*Permission/ })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Inbox filters" }));
    const chip = screen.getByRole("button", { name: /^Finished/ });
    expect(chip).toHaveTextContent("1");
    expect(screen.getByRole("button", { name: /^All/ })).toHaveTextContent("1");
    await user.click(chip);
    expect(screen.queryByText("Run the migration")).toBeNull();
    expect(screen.getByText("Fix the parser")).toBeVisible();
  });
});
