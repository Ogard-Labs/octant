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
import { sidebarThreads } from "../../../app/sidebarThreads";
import { threadRowState } from "../../../projects/threadRowState";
import {
  buildSidebarStatusView,
  FINISHED_GROUP_ID,
  PINNED_GROUP_ID,
} from "../../../shell/activityViewModel";
import type { ChatThreadNavigationItem } from "../../../shell/navigationModel";
import { sidebarFinishedThreads } from "../../../shell/runningNow";
import type { BoardEntry } from "../../../threadBoard/readThreadBoard";
import type { WorkingNowThread } from "../../workingNow";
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

/** The window's row of a board card's thread, unopened since its turn ended. */
function unopened(
  card: BoardEntry["card"],
  overrides: Partial<ChatThreadNavigationItem> = {},
): WorkingNowThread {
  return {
    mode: "binding" in card ? "work" : "code",
    thread: {
      threadId: String(card.threadId),
      title: card.title,
      projectId: String(card.projectId),
      activity: "unread",
      unread: true,
      ...(card.lastMeaningfulActivityAt === null
        ? {}
        : { updatedAt: card.lastMeaningfulActivityAt }),
      ...overrides,
    },
  };
}

function finished(
  cards: ReadonlyArray<BoardEntry["card"]>,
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
      threads: cards.map((card) => unopened(card)),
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

const HEADING = "Finished since you looked";
const texts = (section: HTMLElement) =>
  rows(section).map((row) => row.querySelector(".home-section__text")?.textContent);

describe("Finished since you looked", () => {
  it("lists the threads latest first, each with its Project, what came out and its age", async () => {
    renderSection(
      "finished",
      finished([
        codeBoardCard("01", "Older", { ...changed(2), lastMeaningfulActivityAt: minutesAgo(90) }),
        workBoardCard("02", "Newer", {
          artifacts: { count: 2 },
          lastMeaningfulActivityAt: minutesAgo(5),
        }),
      ]),
    );
    const section = await findSection(HEADING);
    expect(texts(section)).toEqual([
      "NewerOctant · 2 files made · 5m",
      "OlderOctant · 2 files changed · 1h",
    ]);
    // Beside its button a narrow row cuts the facts before the age, not the age.
    expect(rows(section)[1]?.querySelector(".home-section__row-meta-age")?.textContent).toBe(
      " · 1h",
    );
    expect(rows(section)[0]?.querySelector("[data-project-mark], .project-mark")).not.toBeNull();
    // The whole section is in one state, so its heading says it and no row repeats it.
    expect(section.querySelector("[data-slot='status-chip']")).toBeNull();
    expect(within(section).getByText("2")).toBeVisible();
  });

  it("lists a Chat thread, and one the board has not answered for, with its Project or No Project, its age and Open", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    const chat = listedThread(3, { title: "Plan the week", unread: true }, "chat");
    const code = unopened(codeBoardCard("01", "Tidy the settings pages"), {
      updatedAt: minutesAgo(8),
    });
    renderSection(
      "finished",
      finished([], {
        board: { status: "loading" },
        finished: { threads: [chat, code], onOpenThread },
      }),
    );
    const section = await findSection(HEADING);
    expect(texts(section)).toEqual([
      "Plan the weekNo Project · 3m",
      "Tidy the settings pagesOctant · 8m",
    ]);
    await user.click(within(section).getByRole("button", { name: "Open Plan the week" }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(chat);
    // Mark done is the board's to offer: Chat has no delivery to confirm.
    await user.click(screen.getByRole("button", { name: "More for Plan the week" }));
    expect((await screen.findAllByRole("menuitem")).map((item) => item.textContent)).toEqual([
      "Open thread",
    ]);
  });

  it("offers Review where files changed and Open elsewhere", async () => {
    const user = userEvent.setup();
    const onReview = vi.fn();
    const onOpenThread = vi.fn();
    const withFiles = codeBoardCard("01", "Tidy the settings pages", {
      ...changed(9),
      lastMeaningfulActivityAt: minutesAgo(1),
    });
    const without = codeBoardCard("02", "Search in place", {
      lastMeaningfulActivityAt: minutesAgo(2),
    });
    renderSection(
      "finished",
      finished([withFiles, without], { finished: { onReview, onOpenThread } }),
    );
    const section = await findSection(HEADING);
    await user.click(
      within(section).getByRole("button", { name: "Review Tidy the settings pages" }),
    );
    expect(onReview).toHaveBeenCalledExactlyOnceWith(boardEntry(withFiles));
    await user.click(within(section).getByRole("button", { name: "Open Search in place" }));
    expect(onOpenThread).toHaveBeenCalledExactlyOnceWith(unopened(without));
  });

  it("marks a thread Done from the row's menu and reads the board again once the host took it", async () => {
    const user = userEvent.setup();
    const reread = vi.fn();
    const onMarkDone = vi.fn(async () => true);
    const card = workBoardCard("01", "Draft the brief");
    renderSection("finished", finished([card], { board: { reread }, finished: { onMarkDone } }));
    await findSection(HEADING);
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
});

describe("Finished on Home and in the sidebar", () => {
  const FACTS: ReadonlyArray<Partial<ChatThreadNavigationItem>> = [
    { unread: true },
    { unread: true, waitingSince: minutesAgo(4) },
    { unread: true, activity: "working" },
    { unread: true, activity: "attention", awaitingKind: "approval" },
    { unread: true, followUp: true },
    { unread: true, latestTurnFailed: true },
    { unread: true, limited: {} },
    { unread: true, woke: true },
    { unread: true, shelf: "snoozed" },
    { unread: true, shelf: "completed" },
    { activity: "idle" },
  ];
  const window = (["chat", "work", "code"] as const).map((mode) =>
    FACTS.map(
      (facts, index): ChatThreadNavigationItem => ({
        threadId: `${mode}-${String(index)}`,
        title: `${mode} ${String(index)}`,
        updatedAt: minutesAgo(index),
        ...facts,
      }),
    ),
  );
  const [chat = [], work = [], code = []] = window;
  const hiddenWorker = { threadId: "worker", title: "A worker", unread: true };

  /** What the sidebar draws of these rows, and what Home is handed of the same ones. */
  function bothLists(codeSidebarThreads: ReadonlyArray<ChatThreadNavigationItem>) {
    const { local } = sidebarThreads({
      allProjects: [],
      readyModes: ["chat", "work", "code"],
      coordinators: false,
      server: { projects: [], workProjects: [] },
      navigation: {
        markedChatNavigation: chat,
        workProjectThreads: work,
        codeSidebarThreads,
        withProviderMark: (row) => row,
      },
    });
    const { groups } = buildSidebarStatusView({
      projects: [],
      // Rows at rest stand on their own shelves, outside the state headings.
      threads: local.filter((thread) => thread.shelf === undefined),
    });
    const listed = (mode: WorkingNowThread["mode"], threads: typeof chat) =>
      threads.map((thread) => ({ mode, thread }));
    return {
      groups,
      home: sidebarFinishedThreads(
        [
          ...listed("chat", chat),
          ...listed("work", work),
          ...listed("code", [...codeSidebarThreads, hiddenWorker]),
        ],
        codeSidebarThreads,
      ),
    };
  }

  it("are the same threads, whatever else each thread's row says", async () => {
    const { groups, home } = bothLists(code);
    const group = groups.find(({ id }) => id === FINISHED_GROUP_ID);
    const expected = ["chat", "work", "code"].flatMap((mode) => [`${mode} 0`, `${mode} 1`]);
    expect(group?.threads.map(({ title }) => title).toSorted()).toEqual(expected.toSorted());

    renderSection("finished", finished([], { finished: { threads: home } }));
    const section = await findSection(HEADING);
    expect(home.map(({ thread }) => thread.title).toSorted()).toEqual(expected.toSorted());
    // Home draws five of the six the sidebar's heading counts, and says so.
    expect(section.querySelector(".home-section__count")?.textContent).toBe(
      `5 of ${String(group?.threads.length)}`,
    );
  });

  it("agree on a pinned thread too, which the sidebar keeps under Pinned with the word Finished", () => {
    const pinned = { threadId: "pin", title: "Pinned", unread: true, pinned: true };
    const { groups, home } = bothLists([pinned]);
    const row = groups.find(({ id }) => id === PINNED_GROUP_ID)?.threads[0];
    expect(row === undefined ? undefined : threadRowState(row).state?.status).toBe("unread");
    expect(home.map(({ thread }) => thread.threadId)).toContain("pin");
  });
});
