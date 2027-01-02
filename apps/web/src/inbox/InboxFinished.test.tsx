import type { CodeBoardCard } from "@octant/contracts/code-operations";
import type { WorkBoardCard } from "@octant/contracts/work-board";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  boardFixtureId as id,
  boardSource,
  codeBoardCard as code,
  workBoardCard as work,
} from "../threadBoard/boardCards.test-fixtures";
import { FailedThreadsContext } from "../threadBoard/failedThreads";
import { InboxView, type InboxViewProps } from "./InboxView";

function finished(codeCards: readonly CodeBoardCard[], workCards: readonly WorkBoardCard[] = []) {
  return boardSource(codeCards, workCards);
}

function inbox(source: ReturnType<typeof finished>, props: Partial<InboxViewProps> = {}) {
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
    // Nothing asks, so no heading stands over an empty part.
    expect(screen.queryByRole("heading", { name: "Needs you" })).toBeNull();
    expect(screen.queryByText(/waiting on you/)).toBeNull();
    // The heading names the group and why its threads are there, as the Board's lane does.
    expect(within(list).getByRole("heading", { name: "Finished" })).toBeVisible();
    // Needs you has no mark, so no heading of the page has one and their names start together.
    expect(document.querySelector(".page-section__head > .status-mark")).toBeNull();
    expect(within(list).getByText("Not settled yet")).toBeVisible();
    // A row leads with its state, as every row of the page does.
    expect(list.querySelectorAll('.page-list .status-mark[data-tone="positive"]')).toHaveLength(2);
  });

  it("lists the threads whose latest turn failed above them, and none the person stopped", async () => {
    render(
      <FailedThreadsContext value={new Set([id("02")])}>
        <InboxView
          attentionItems={[]}
          finished={finished([
            code("01", "Fix the parser"),
            code("02", "Update the packages", { statusReason: "interrupted" }),
            code("03", "Stopped by hand", { statusReason: "interrupted" }),
          ])}
          onOpenThread={vi.fn()}
        />
      </FailedThreadsContext>,
    );
    const failed = await screen.findByRole("region", { name: "Failed (1)" });
    expect(within(failed).getByText("Update the packages")).toBeVisible();
    const list = screen.getByRole("region", { name: "Finished (1)" });
    expect(within(list).getByText("Fix the parser")).toBeVisible();
    expect(failed.compareDocumentPosition(list)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.queryByText("Stopped by hand")).toBeNull();
  });

  it("says on a finished row what the thread made, and nothing where the host has no fresh count", async () => {
    inbox(
      finished(
        [
          code("01", "Fix the parser", {
            changedFiles: {
              kind: "observed",
              freshness: "fresh",
              changedPathCount: 4,
              stagedCount: 0,
              committedAhead: 1,
              workingTreeClean: true,
              insertions: 4,
              deletions: 0,
            },
          }),
          code("02", "Read the logs"),
        ],
        [work("03", "Quarterly brief", { artifacts: { count: 2 } })],
      ),
    );

    const list = await screen.findByRole("region", { name: "Finished (3)" });
    const row = (title: string) => within(list).getByText(title).closest("li");
    expect(row("Fix the parser")).toHaveTextContent("4 files changed");
    expect(row("Quarterly brief")).toHaveTextContent("2 files made");
    expect(row("Read the logs")?.querySelector(".oct-meta")).toBeNull();
  });

  it("gives a thread the age its sidebar row and Board card give it", async () => {
    const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
    inbox(finished([code("01", "Fix the parser", { lastMeaningfulActivityAt: twoWeeksAgo })]));
    const list = await screen.findByRole("region", { name: "Finished (1)" });
    expect(within(list).getByText("2w")).toBeVisible();
  });

  it("says under the title that nothing needs the person while finished threads are listed", async () => {
    inbox(finished([code("01", "Fix the parser")]), { onStartThread: vi.fn() });
    // Before the finished threads are read the page is empty and says so itself.
    await screen.findByRole("region", { name: "Finished (1)" });
    expect(screen.getByText("Nothing needs you")).toHaveClass("surface-header__detail");
    // The list below is the next step, so the page offers no other one.
    expect(screen.queryByRole("button", { name: "Start a thread" })).toBeNull();
  });

  it("opens a finished thread, and offers nothing else where the window cannot settle it", async () => {
    const user = userEvent.setup();
    const { onOpenThread } = inbox(finished([code("02", "Write the docs")]));

    const list = await screen.findByRole("region", { name: "Finished (1)" });
    expect(within(list).getAllByRole("button")).toHaveLength(1);
    await user.click(within(list).getByRole("button", { name: /^Write the docs/ }));
    expect(onOpenThread).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: id("02"), source: "code", title: "Write the docs" }),
    );
  });

  it("settles a finished thread, which leaves the list and its count, and Undo brings it back", async () => {
    const user = userEvent.setup();
    const parser = code("01", "Fix the parser");
    const brief = work("03", "Quarterly brief");
    const source = finished([parser], [brief]);
    const all = await source.loadCheckout({ version: 1 });
    const undo: Array<() => void> = [];
    const settleListed = vi.fn(({ mode }: { readonly mode: "code" | "work" }) =>
      mode === "work"
        ? undefined
        : async (onUndone: () => void) => {
            source.loadCheckout.mockResolvedValue({ ...all, cards: [] });
            undo.push(onUndone);
            return true;
          },
    );
    inbox(source, { settleListed });

    const list = await screen.findByRole("region", { name: "Finished (2)" });
    expect(settleListed).toHaveBeenCalledWith({ mode: "code", threadId: id("01") });
    expect(within(list).getAllByRole("button", { name: /^Settle/ })).toHaveLength(1);
    await user.click(within(list).getByRole("button", { name: "Settle: Fix the parser" }));

    await screen.findByRole("region", { name: "Finished (1)" });
    expect(screen.queryByText("Fix the parser")).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: /^Quarterly brief/ })).toHaveFocus(),
    );

    source.loadCheckout.mockResolvedValue(all);
    act(() => undo[0]?.());
    expect(await screen.findByRole("button", { name: "Settle: Fix the parser" })).toBeVisible();
    expect(screen.getByRole("region", { name: "Finished (2)" })).toBeVisible();
  });

  it("moves the focus to the page's title when the last finished thread is settled", async () => {
    const source = finished([code("01", "Fix the parser")]);
    const all = await source.loadCheckout({ version: 1 });
    inbox(source, {
      settleListed: () => async () => {
        source.loadCheckout.mockResolvedValue({ ...all, cards: [] });
        return true;
      },
    });
    await userEvent.click(await screen.findByRole("button", { name: "Settle: Fix the parser" }));
    await waitFor(() => expect(screen.getByRole("heading", { name: "Inbox" })).toHaveFocus());
    expect(screen.queryByRole("region", { name: /^Finished/ })).toBeNull();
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

  it("shows only the finished threads under the Finished filter, with their count in the Filter menu", async () => {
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
    expect(screen.getByRole("button", { name: "Run the migration" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Filter" }));
    const choice = await screen.findByRole("menuitemradio", { name: /^Finished/ });
    expect(choice).toHaveTextContent("1");
    expect(screen.getByRole("menuitemradio", { name: /^All/ })).toHaveTextContent("1");
    await user.click(choice);
    expect(screen.queryByText("Run the migration")).toBeNull();
    expect(screen.getByText("Fix the parser")).toBeVisible();
  });
});
