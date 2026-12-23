import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  boardFixtureProject,
  codeBoardCard,
  openPullRequest,
  workBoardCard,
} from "../../../threadBoard/boardCards.test-fixtures";
import {
  boardEntry,
  findSection,
  homeSources,
  listedThread,
  NOW,
  renderSection,
} from "../HomeSectionsView.test-fixtures";
import { finishedOutcome } from "./finished";
import type { HomeReadSources } from "./sources";

const changed = (count: number, freshness: "fresh" | "stale" = "fresh") => ({
  changedFiles: {
    kind: "observed",
    freshness,
    changedPathCount: count,
    stagedCount: 0,
    committedAhead: 1,
    workingTreeClean: true,
    insertions: count,
    deletions: 0,
  },
});

const minutesAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

function finished(
  cards: ReadonlyArray<Parameters<typeof boardEntry>[0]>,
  overrides: {
    readonly board?: Partial<HomeReadSources["board"]>;
    readonly finished?: Partial<HomeReadSources["finished"]>;
  } = {},
): HomeReadSources {
  const base = homeSources();
  return {
    ...base,
    board: { ...base.board, entries: cards.map(boardEntry), ...overrides.board },
    finished: {
      ...base.finished,
      projectNames: new Map([[boardFixtureProject, "Octant"]]),
      ...overrides.finished,
    },
  };
}

function rows(section: HTMLElement): ReadonlyArray<HTMLElement> {
  return [...section.querySelectorAll<HTMLElement>(".home-section__row")];
}

describe("what came out of a finished thread", () => {
  it("names the changed files and the pull request, and says nothing of a reading that is old or empty", () => {
    const words = (card: Parameters<typeof finishedOutcome>[0]) =>
      finishedOutcome(card).map((fact) =>
        typeof fact === "string" ? fact : `${fact.prefix ?? ""}${fact.reference}`,
      );
    const pullRequestSummaries = {
      items: [openPullRequest(3040, "Tidy the settings pages")],
      hiddenCount: 0,
    };
    expect(words(codeBoardCard("01", "A", { ...changed(9), pullRequestSummaries }))).toEqual([
      "9 files changed",
      "Pull request #3040",
    ]);
    expect(words(codeBoardCard("01", "A", changed(1)))).toEqual(["1 file changed"]);
    expect(words(codeBoardCard("01", "A", changed(0)))).toEqual([]);
    expect(words(codeBoardCard("01", "A", changed(4, "stale")))).toEqual([]);
    expect(words(codeBoardCard("01", "A"))).toEqual([]);
  });

  it("names the file a Work thread made, or how many", () => {
    const made = (artifacts: Record<string, unknown>) =>
      finishedOutcome(workBoardCard("01", "A", { artifacts }));
    expect(made({ count: 1, latestDisplayName: "Plan.docx" })).toEqual(["Plan.docx"]);
    expect(made({ count: 3, latestDisplayName: "Plan.docx" })).toEqual(["3 files made"]);
    expect(made({ count: 0 })).toEqual([]);
  });
});

describe("Finished on Home", () => {
  it("lists the threads nobody has marked Done, latest first, each with its Project, what came out and its age", async () => {
    renderSection(
      "finished",
      finished([
        codeBoardCard("01", "Older", { ...changed(2), lastMeaningfulActivityAt: minutesAgo(90) }),
        workBoardCard("02", "Newer", {
          artifacts: { count: 2 },
          lastMeaningfulActivityAt: minutesAgo(5),
        }),
        codeBoardCard("03", "Marked Done", {
          status: "done",
          statusReason: "delivery-satisfied",
        }),
        codeBoardCard("04", "Paused", { status: "ready", statusReason: "interrupted" }),
      ]),
    );
    const section = await findSection("Finished");
    expect(
      rows(section).map((row) => row.querySelector(".home-section__text")?.textContent),
    ).toEqual(["NewerOctant · 2 files made · 5m", "OlderOctant · 2 files changed · 1h"]);
    // Beside its button a narrow row cuts the facts before the age, not the age.
    expect(rows(section)[1]?.querySelector(".home-section__row-meta-age")?.textContent).toBe(
      " · 1h",
    );
    expect(rows(section)[0]?.querySelector("[data-project-mark], .project-mark")).not.toBeNull();
    // The whole section is in one state, so its heading says it and no row repeats it.
    expect(section.querySelector("[data-slot='status-chip']")).toBeNull();
    expect(within(section).getByText("2")).toBeVisible();
  });

  it("offers Review where files changed and Open elsewhere", async () => {
    const user = userEvent.setup();
    const onReview = vi.fn();
    const onOpenEntry = vi.fn();
    const withFiles = codeBoardCard("01", "Tidy the settings pages", {
      ...changed(9),
      lastMeaningfulActivityAt: minutesAgo(1),
    });
    const without = codeBoardCard("02", "Search in place", {
      lastMeaningfulActivityAt: minutesAgo(2),
    });
    renderSection(
      "finished",
      finished([withFiles, without], { board: { onOpenEntry }, finished: { onReview } }),
    );
    const section = await findSection("Finished");
    await user.click(
      within(section).getByRole("button", { name: "Review Tidy the settings pages" }),
    );
    expect(onReview).toHaveBeenCalledExactlyOnceWith(boardEntry(withFiles));
    await user.click(within(section).getByRole("button", { name: "Open Search in place" }));
    expect(onOpenEntry).toHaveBeenCalledExactlyOnceWith(boardEntry(without));
  });

  it("marks a thread Done from the row's menu and reads the board again once the host took it", async () => {
    const user = userEvent.setup();
    const reread = vi.fn();
    const onMarkDone = vi.fn(async () => true);
    const card = workBoardCard("01", "Draft the brief");
    renderSection("finished", finished([card], { board: { reread }, finished: { onMarkDone } }));
    await findSection("Finished");
    await user.click(screen.getByRole("button", { name: "More for Draft the brief" }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark done" }));
    expect(onMarkDone).toHaveBeenCalledExactlyOnceWith(
      { mode: "work", threadId: String(card.threadId) },
      reread,
    );
    await waitFor(() => expect(reread).toHaveBeenCalledTimes(1));

    onMarkDone.mockResolvedValue(false);
    await user.click(screen.getByRole("button", { name: "More for Draft the brief" }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark done" }));
    await waitFor(() => expect(onMarkDone).toHaveBeenCalledTimes(2));
    expect(reread).toHaveBeenCalledTimes(1);
  });

  it("leaves out a thread that runs again or asks for something, whatever the board last read", async () => {
    const card = codeBoardCard("01", "Runs again");
    renderSection(
      "finished",
      finished(
        [card, codeBoardCard("02", "Rests"), codeBoardCard("03", "Executes", { executing: true })],
        {
          finished: {
            threads: [listedThread(1, { threadId: String(card.threadId), activity: "working" })],
          },
        },
      ),
    );
    const section = await findSection("Finished");
    expect(
      rows(section).map((row) => row.querySelector(".home-section__row-title")?.textContent),
    ).toEqual(["Rests"]);
  });

  it("says the board could not be read, unless it still has what it read before", async () => {
    const failed = { status: "failed" } as const;
    const { rerenderSection } = renderSection("finished", finished([], { board: failed }));
    expect(await screen.findByText("Octant could not read your finished threads.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();

    rerenderSection(finished([codeBoardCard("01", "Kept")], { board: failed }));
    expect(within(await findSection("Finished")).getByText("Kept")).toBeVisible();
  });
});
