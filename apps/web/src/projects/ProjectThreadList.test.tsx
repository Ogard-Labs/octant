import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { INDEFINITE_SNOOZE_UNTIL } from "@octant/domain";
import { threadCoordinatorMenuOffers } from "./ThreadRowMenu";
import { ThreadSnoozeHost, ThreadSnoozeProvider } from "./ThreadSnooze";
import { sidebarThreadsWithWorkers } from "../checkout/coordinatorWorkerListing";
import { describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { decodeProjectId, type ThreadBoardPullRequestSummaries } from "@octant/contracts";
import {
  DEFAULT_SIDEBAR_ROW_LAYOUTS,
  DEFAULT_SIDEBAR_ROW_PROPERTIES,
  type SidebarRowPropertyVisibility,
} from "@octant/contracts/shell";
import {
  ProjectThreadList,
  ProjectThreadRows,
  threadRowAgeFact,
  threadRowShortAge,
} from "./ProjectThreadList";
import { notePointer } from "./pointerRest";
import { ServerCodeProjectsContext } from "./serverProjectEntries";
import { FollowUpLineageContext } from "../followUps/followUpLineage";
import {
  SidebarRowLayoutContext,
  SidebarRowPropertiesContext,
} from "../shell/sidebarRowProperties";
import { threadRest } from "../shell/shellModeRouting";
import {
  SidebarThreadDragContext,
  type SidebarThreadDragTargets,
} from "../shell/useWorkspaceTabDrag";

const thread = {
  threadId: "thread-one",
  title: "Controller foundation",
  provider: { displayName: "Claude", driverKind: "claude" },
} as const;

const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");

function pullRequest(
  number: number,
  overrides: Partial<ThreadBoardPullRequestSummaries["items"][number]> = {},
): ThreadBoardPullRequestSummaries["items"][number] {
  return {
    identity: { projectId, repositoryOwner: "octant", repositoryName: "octant", number },
    title: `Sidebar pull request ${String(number)}`,
    state: "open",
    checks: "passing",
    review: "approved",
    mergeability: "mergeable",
    freshness: "fresh",
    readyToMerge: true,
    ...overrides,
  };
}

const identity12 = { projectId, repositoryOwner: "octant", repositoryName: "octant", number: 12 };

/** The info card loads on the first approach to a row, so it can open a moment before its content. */
function linkedIssue(identifier: string) {
  return {
    // The link store keys a Linear link by its node id, so each has its own.
    issue: { forge: "linear", identifier, issueId: `node-${identifier}` },
    source: "created-from",
    linkedAt: "2026-11-24T08:00:00.000Z",
  };
}

function linkedGithubIssue(number: number) {
  return {
    issue: { forge: "github", owner: "octant", repository: "octant", number },
    source: "person",
    linkedAt: "2026-11-24T08:00:00.000Z",
  };
}

async function findThreadDetails(): Promise<HTMLElement> {
  const card = await screen.findByRole("group", { name: "Thread details" });
  await waitFor(() => expect(card).not.toBeEmptyDOMElement());
  return card;
}

describe("ProjectThreadList nesting", () => {
  it("lists a started task right under the thread that suggested it, marked as nested", () => {
    const parent = { threadId: "parent", title: "Redesign the shell" };
    const other = { threadId: "other", title: "Write the docs" };
    const child = { threadId: "child", title: "Add a README" };
    render(
      <FollowUpLineageContext value={new Map([["child", "parent"]])}>
        <ProjectThreadList onSelectThread={vi.fn()} threads={[parent, other, child]} />
      </FollowUpLineageContext>,
    );
    const rows = [...document.querySelectorAll<HTMLElement>("[data-thread-id]")];
    expect(rows.map((row) => row.dataset.threadId)).toEqual(["parent", "child", "other"]);
    expect(rows[1]?.dataset.nestedTask).toBe("true");
    expect(rows[0]?.dataset.nestedTask).toBeUndefined();
  });
});

describe("ProjectThreadList look-alike titles", () => {
  it("keeps the endings of two titles that start alike in different checkouts", () => {
    const primary = { threadId: "primary", title: "Fix the sidebar scroll position" };
    const worktree = {
      threadId: "worktree",
      title: "Fix the sidebar title cut rule",
      checkoutChip: { checkoutKind: "managed-worktree" as const, label: "feature/rows" },
    };
    const alone = { threadId: "alone", title: "Write the notes for the preview" };
    render(
      <ProjectThreadList
        groupByCheckout
        onSelectThread={vi.fn()}
        threads={[primary, worktree, alone]}
      />,
    );
    const ending = (threadId: string) =>
      document.querySelector(`[data-thread-id="${threadId}"] .middle-truncated-text__tail`);
    // Each sits in a group of rows of its own, and both belong to one list.
    expect(document.querySelectorAll(".project-checkout")).toHaveLength(2);
    expect(ending("primary")).not.toBeNull();
    expect(ending("worktree")).not.toBeNull();
    // A title with no look-alike is one run of text, cut at its end.
    expect(ending("alone")).toBeNull();
  });
});

describe("ProjectThreadRows", () => {
  it("shows a thread's age and its pull request on the row itself, not only in the card", () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60_000).toISOString();
    render(
      <ProjectThreadRows
        actions={{}}
        onSelectThread={vi.fn()}
        threads={[
          {
            ...thread,
            updatedAt: twoHoursAgo,
            pullRequests: { items: [pullRequest(12, { state: "open" })], hiddenCount: 0 },
          },
        ]}
      />,
    );

    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(within(row).getByText("#12")).toBeVisible();
    expect(within(row).getByText("2h")).toBeVisible();
    expect(within(row).getByTitle("Pull request #12 · open · checks passing")).toHaveAttribute(
      "data-state",
      "open",
    );
    // One name for the whole row: title first, then the pull request, then the time.
    expect(row).toHaveAccessibleName(/^Controller foundation, pull request #12 open, Updated .+\d/);
  });

  it("shows how many more pull requests a thread has beside its first one", () => {
    render(
      <ProjectThreadRows
        actions={{}}
        onSelectThread={vi.fn()}
        threads={[
          {
            ...thread,
            pullRequests: {
              items: [pullRequest(327), pullRequest(326), pullRequest(325)],
              hiddenCount: 13,
            },
          },
        ]}
      />,
    );

    const row = screen.getByRole("button", { name: /Controller foundation/ });
    const chip = within(row).getByTitle(
      "Pull request #327 · open · checks passing and 15 more pull requests",
    );
    expect(chip).toHaveTextContent(/^#327\+15$/);
    expect(row).toHaveAccessibleName(
      "Controller foundation, pull request #327 open and 15 more pull requests",
    );
  });

  it("counts a thread's issues from its navigation entry alone, and hides them with the Pull request property", () => {
    const entry = {
      ...thread,
      linkedIssues: [
        {
          issue: { forge: "linear", identifier: "OCT-7", issueId: "node" },
          source: "created-from",
          linkedAt: "2026-11-26T09:00:00.000Z",
        },
      ],
      touchedIssues: {
        items: [
          { forge: "linear", identifier: "OCT-7", observedAt: "2026-11-26T10:00:00.000Z" },
          { forge: "linear", identifier: "OCT-8", observedAt: "2026-11-26T10:00:00.000Z" },
        ],
        hiddenCount: 0,
      },
    } as never;
    const { rerender } = render(
      <ProjectThreadRows actions={{}} onSelectThread={vi.fn()} threads={[entry]} />,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(
      within(row).getByTitle("Linear issue OCT-7 · Wrote to 1 issue besides OCT-7"),
    ).toHaveTextContent(/^OCT-7\+1$/);
    expect(row).toHaveAccessibleName(/issue OCT-7 and 1 issue/);

    rerender(
      <SidebarRowPropertiesContext.Provider
        value={{ ...DEFAULT_SIDEBAR_ROW_PROPERTIES.projects, pullRequest: false }}
      >
        <ProjectThreadRows actions={{}} onSelectThread={vi.fn()} threads={[entry]} />
      </SidebarRowPropertiesContext.Provider>,
    );
    expect(
      within(screen.getByRole("button", { name: /Controller foundation/ })).queryByText("OCT-7"),
    ).toBeNull();
  });

  it("keeps a long thread list bounded to the visible window", async () => {
    const threads = Array.from({ length: 80 }, (_, index) => ({
      threadId: `thread-${String(index)}`,
      title: `Thread ${String(index)}`,
    }));
    const container = document.createElement("div");
    container.style.height = "160px";
    container.style.overflowY = "auto";
    Object.defineProperty(container, "clientHeight", { configurable: true, value: 160 });
    Object.defineProperty(container, "offsetHeight", { configurable: true, value: 160 });
    Object.defineProperty(container, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 320, 160),
    });
    document.body.append(container);
    const offsetHeightDescriptor = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight",
    );
    try {
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get() {
          return this.hasAttribute("data-index")
            ? 32
            : (offsetHeightDescriptor?.get?.call(this) ?? 0);
        },
      });
      render(<ProjectThreadRows onSelectThread={vi.fn()} threads={threads} />, { container });

      await waitFor(() => {
        const rows = screen.getAllByRole("button");
        expect(rows.length).toBeGreaterThan(0);
        expect(rows.length).toBeLessThan(threads.length);
      });
    } finally {
      if (offsetHeightDescriptor === undefined) {
        Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
      } else {
        Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeightDescriptor);
      }
      container.remove();
    }
  });

  it("names a thread's provider and leaves its model off the row", () => {
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[{ ...thread, meta: "gpt-5.6-luna" }]}
      />,
    );

    expect(screen.getByTitle("Claude")).toBeVisible();
    expect(screen.queryByText("gpt-5.6-luna")).toBeNull();
    // The provider's mark ends the row's last line: here the title line.
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    const main = row.querySelector(".sidebar-navigation__thread-main");
    expect(main?.lastElementChild).toBe(row.querySelector(".sidebar-navigation__thread-provider"));
  });

  it.each([
    {
      activity: "working",
      unread: true,
      woke: true,
      word: "Working",
      label: "Controller foundation, Working, Snooze ended, Unread, Thinking",
    },
    {
      activity: "attention",
      unread: true,
      woke: false,
      word: "Needs you",
      label: "Controller foundation, Needs you: permission, Unread",
    },
    {
      activity: "unread",
      unread: true,
      woke: true,
      word: "Snooze ended",
      label: "Controller foundation, Snooze ended, Unread",
    },
  ] as const)(
    "shows the strongest state, gives its detail on hover and names every state: $label",
    (state) => {
      render(<ProjectThreadRows onSelectThread={vi.fn()} threads={[{ ...thread, ...state }]} />);
      const row = screen.getByRole("button", { name: /Controller foundation/ });
      expect(row).toHaveAccessibleName(state.label);
      const words = row.querySelectorAll(".sidebar-navigation__thread-word");
      expect(words).toHaveLength(1);
      expect(words[0]).toHaveAttribute(
        "title",
        expect.stringContaining(
          state.activity === "attention" ? "Needs you: permission" : state.word,
        ),
      );
      expect(words[0]).toHaveTextContent(state.word);
    },
  );

  it("gives a running turn's elapsed time at the end of its title and its word and spinner on the second line", () => {
    const fourteenMinutesAgo = new Date(Date.now() - 14 * 60_000).toISOString();
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[{ ...thread, activity: "working", turnStartedAt: fourteenMinutesAgo }]}
      />,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(within(row).getByTitle("Working 14m")).toHaveTextContent(/^Working$/);
    expect(row.querySelector(".sidebar-navigation__thread-main")).toHaveTextContent(/14m/);
  });

  it("marks a thread with nothing to report as idle, so its title reads a step down from a running or waiting one", () => {
    const { rerender } = render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[{ ...thread, activity: "idle", unread: false }]}
      />,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(row).toHaveAttribute("data-idle", "true");

    rerender(
      <ProjectThreadRows onSelectThread={vi.fn()} threads={[{ ...thread, activity: "working" }]} />,
    );
    expect(row).not.toHaveAttribute("data-idle");

    rerender(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[{ ...thread, activity: "unread", unread: true }]}
      />,
    );
    expect(row).not.toHaveAttribute("data-idle");
  });

  it("says what a working thread is doing in plain words under its title, and names no host for a local Project", () => {
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[
          {
            ...thread,
            activity: "working",
            projectId,
            liveStep: { kind: "tool", tool: "Edit", argument: "src/composerThreadDraft.ts" },
          },
        ]}
      />,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(within(row).getByText("Editing composerThreadDraft.ts")).toBeVisible();
    expect(row.querySelector(".sidebar-navigation__thread-host")).toBeNull();
    expect(row).toHaveAccessibleName(/Working, Editing composerThreadDraft\.ts$/);
  });

  it("names the server a server Project's working thread runs on, and says nothing of it once the turn ends", () => {
    const servers = {
      catalog: "ready" as const,
      projects: [
        { projectId, name: "Service", location: "studio-linux:/srv", serverName: "studio-linux" },
      ],
      folderProjects: [],
      refresh: vi.fn(),
    };
    const { rerender } = render(
      <ServerCodeProjectsContext.Provider value={servers}>
        <ProjectThreadRows
          onSelectThread={vi.fn()}
          threads={[{ ...thread, activity: "working", projectId }]}
        />
      </ServerCodeProjectsContext.Provider>,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(within(row).getByTitle("On studio-linux")).toHaveTextContent("studio-linux");
    expect(within(row).getByText("Thinking")).toBeVisible();

    rerender(
      <ServerCodeProjectsContext.Provider value={servers}>
        <ProjectThreadRows onSelectThread={vi.fn()} threads={[{ ...thread, projectId }]} />
      </ServerCodeProjectsContext.Provider>,
    );
    expect(row.querySelector(".sidebar-navigation__thread-detail")).toBeNull();
  });

  it("says how long an idle thread has waited on its pull request, once its new activity is read", () => {
    const sixMinutesAgo = new Date(Date.now() - 6 * 60_000).toISOString();
    const { rerender } = render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[{ ...thread, activity: "unread", unread: true, waitingSince: sixMinutesAgo }]}
      />,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(within(row).getByTitle("Finished")).toHaveTextContent("Finished");
    expect(row).toHaveAccessibleName("Controller foundation, Finished, Waiting");

    rerender(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[{ ...thread, activity: "idle", waitingSince: sixMinutesAgo }]}
      />,
    );
    expect(within(row).getByTitle("Waiting 6m")).toHaveTextContent(/^Waiting$/);
    expect(row.querySelector(".sidebar-navigation__thread-main")).toHaveTextContent(/6m/);
    expect(row).toHaveAccessibleName("Controller foundation, Waiting, 6 minutes");
  });

  it("says Finished for an unread thread, beside its time, and clears it when read", () => {
    const { rerender } = render(
      <ProjectThreadRows onSelectThread={vi.fn()} threads={[{ ...thread, unread: true }]} />,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(row.querySelector(".sidebar-navigation__thread-word")).toHaveAttribute(
      "data-activity",
      "unread",
    );
    expect(within(row).getByTitle("Finished")).toHaveTextContent("Finished");
    expect(row.querySelector(".sidebar-navigation__thread-unread-dot")).toBeNull();
    expect(row).toHaveAccessibleName("Controller foundation, Finished");

    rerender(
      <ProjectThreadRows onSelectThread={vi.fn()} threads={[{ ...thread, unread: false }]} />,
    );
    expect(row.querySelector(".sidebar-navigation__thread-word")).toBeNull();
  });

  it("marks every thread the window has open, not only the focused one", () => {
    render(
      <ProjectThreadRows
        activeThreadId="thread-a"
        onSelectThread={vi.fn()}
        openThreadIds={["thread-a", "thread-b"]}
        threads={[
          { threadId: "thread-a", title: "Focused" },
          { threadId: "thread-b", title: "Also open" },
          { threadId: "thread-c", title: "Not open" },
        ]}
      />,
    );

    const focused = screen.getByRole("button", { name: /Focused/ });
    const alsoOpen = screen.getByRole("button", { name: /Also open/ });
    const notOpen = screen.getByRole("button", { name: /Not open/ });

    // Open and focused stay two states: a split view marks both panes' threads,
    // and only the one holding focus is the current page.
    expect(focused).toHaveAttribute("data-open", "true");
    expect(alsoOpen).toHaveAttribute("data-open", "true");
    expect(notOpen).not.toHaveAttribute("data-open");
    expect(focused).toHaveAttribute("aria-current", "page");
    expect(alsoOpen).not.toHaveAttribute("aria-current");
  });

  it("folds a long list behind Show more, keeps the active thread visible, and unfolds on Show less", async () => {
    const threads = Array.from({ length: 12 }, (_, index) => ({
      threadId: `thread-${String(index)}`,
      title: `Thread ${String(index)}`,
    }));
    render(
      <ProjectThreadRows
        activeThreadId="thread-11"
        collapsedLimit={8}
        onSelectThread={vi.fn()}
        threads={threads}
      />,
    );
    expect(screen.getByRole("button", { name: /Thread 7/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Thread 8/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Thread 11/ })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await userEvent.click(screen.getByRole("button", { name: "Show 3 more" }));
    expect(screen.getByRole("button", { name: /Thread 8/ })).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Show less" }));
    expect(screen.queryByRole("button", { name: /Thread 8/ })).toBeNull();
  });

  it("offers a fold only when it would hide a row beyond the active thread", async () => {
    const threads = Array.from({ length: 9 }, (_, index) => ({
      threadId: String(index),
      title: `Planning session ${String(index + 1)}`,
      shelf: "snoozed" as const,
    }));
    const list = (activeThreadId: string) => (
      <ProjectThreadRows
        activeThreadId={activeThreadId}
        collapsedLimit={8}
        onSelectThread={vi.fn()}
        threads={threads}
      />
    );
    const { rerender } = render(list("8"));
    expect(screen.getByRole("button", { name: /Planning session 9/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.queryByRole("button", { name: /Show \d+ more|Show less/ })).toBeNull();

    rerender(list("0"));
    await userEvent.click(screen.getByRole("button", { name: "Show 1 more" }));
    expect(screen.getByRole("button", { name: "Show less" })).toBeVisible();
    rerender(list("8"));
    expect(screen.queryByRole("button", { name: /Show \d+ more|Show less/ })).toBeNull();
  });

  it("can fold a list back up after unfolding it past the virtualization threshold", async () => {
    // Unfolding is what pushes the list over the threshold, so the collapsed
    // list is measured and the expanded one is virtualized.
    const threads = Array.from({ length: 45 }, (_, index) => ({
      threadId: `thread-${String(index)}`,
      title: `Thread ${String(index)}`,
    }));
    render(<ProjectThreadRows collapsedLimit={8} onSelectThread={vi.fn()} threads={threads} />);

    await userEvent.click(screen.getByRole("button", { name: "Show 37 more" }));
    const collapse = screen.getByRole("button", { name: "Show less" });
    expect(collapse).toBeVisible();

    await userEvent.click(collapse);
    expect(screen.getByRole("button", { name: "Show 37 more" })).toBeVisible();
  });

  it("keeps the rows beside the open thread and the ends of a long list drawn", async () => {
    // Next and previous thread step through drawn rows, so a row far below the
    // visible window must still have its neighbours drawn.
    const threads = Array.from({ length: 100 }, (_, index) => ({
      threadId: `thread-${String(index)}`,
      title: `Thread ${String(index)}`,
    }));
    const container = document.createElement("div");
    container.style.height = "160px";
    container.style.overflowY = "auto";
    Object.defineProperty(container, "clientHeight", { configurable: true, value: 160 });
    Object.defineProperty(container, "offsetHeight", { configurable: true, value: 160 });
    Object.defineProperty(container, "getBoundingClientRect", {
      configurable: true,
      value: () => new DOMRect(0, 0, 320, 160),
    });
    document.body.append(container);
    const offsetHeightDescriptor = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "offsetHeight",
    );
    try {
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
        configurable: true,
        get() {
          return this.hasAttribute("data-index")
            ? 32
            : (offsetHeightDescriptor?.get?.call(this) ?? 0);
        },
      });
      render(
        <ProjectThreadRows activeThreadId="thread-60" onSelectThread={vi.fn()} threads={threads} />,
        { container },
      );

      await waitFor(() => {
        expect(screen.getAllByRole("button").length).toBeLessThan(threads.length);
      });
      for (const index of [0, 59, 60, 61, 99]) {
        expect(
          container.querySelector(`[data-thread-id="thread-${String(index)}"]`),
        ).not.toBeNull();
      }
      expect(container.querySelector('[data-thread-id="thread-40"]')).toBeNull();
    } finally {
      if (offsetHeightDescriptor === undefined) {
        Reflect.deleteProperty(HTMLElement.prototype, "offsetHeight");
      } else {
        Object.defineProperty(HTMLElement.prototype, "offsetHeight", offsetHeightDescriptor);
      }
      container.remove();
    }
  });

  it("shows a compact worktree chip only when the host projected one", () => {
    const { rerender } = render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[
          {
            ...thread,
            checkoutChip: { checkoutKind: "managed-worktree", label: "feature/x" },
          },
        ]}
      />,
    );

    expect(screen.getByText("feature/x")).toBeVisible();
    expect(screen.getByTitle("feature/x")).toBeVisible();

    rerender(<ProjectThreadRows onSelectThread={vi.fn()} threads={[thread]} />);
    expect(screen.queryByText("feature/x")).toBeNull();
  });

  it("marks a thread that needs the person with a named mark rather than a badge", () => {
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[{ ...thread, activity: "attention" }]}
      />,
    );

    expect(screen.getByTitle("Needs you: permission")).toBeVisible();
    expect(screen.queryByText("active")).toBeNull();
  });

  it("keeps the thread row menu clear of an open hover card", async () => {
    render(
      <ProjectThreadRows
        actions={{ onPinThread: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(row).toHaveAttribute("aria-haspopup", "menu");
    expect(row).toHaveAttribute("aria-expanded", "false");

    await userEvent.hover(row);
    const preview = await findThreadDetails();
    fireEvent.contextMenu(row);
    expect(row).toHaveAttribute("aria-expanded", "true");
    // The menu's items load with the first right-click.
    await waitFor(() =>
      expect(document.querySelector(".thread-row-context-menu")).toBeInTheDocument(),
    );
    await waitFor(() => expect(preview).not.toBeInTheDocument());
  });

  it("shows one thread's details at a time when focus is on one row and the pointer on another", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[thread, { threadId: "thread-two", title: "Release notes" }]}
      />,
    );
    await user.tab();
    expect(screen.getByRole("button", { name: /Controller foundation/ })).toHaveFocus();
    expect(await findThreadDetails()).toHaveTextContent("Controller foundation");

    await user.hover(screen.getByRole("button", { name: /Release notes/ }));
    await waitFor(() =>
      expect(screen.getByRole("group", { name: "Thread details" })).toHaveTextContent(
        "Release notes",
      ),
    );
  });

  it("opens no details card for the focus a closed row menu hands back, and opens it when the keyboard returns", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        actions={{ onPinThread: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    await user.tab();
    expect(row).toHaveFocus();
    expect(await findThreadDetails()).toBeVisible();
    fireEvent.contextMenu(row);
    await waitFor(() => expect(screen.getByRole("menu")).toHaveFocus());
    await user.keyboard("{Escape}");
    await waitFor(() => expect(row).toHaveFocus());
    // Well past the card's 400ms delay.
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)));
    expect(screen.queryByRole("group", { name: "Thread details" })).toBeNull();

    await user.tab();
    await user.tab({ shift: true });
    expect(row).toHaveFocus();
    expect(await findThreadDetails()).toBeVisible();
  });

  it("steps the card aside when the window crosses the narrow line while it is open", async () => {
    const user = userEvent.setup();
    const listeners = new Set<() => void>();
    const narrow = {
      matches: false,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    };
    vi.stubGlobal("matchMedia", () => narrow);
    try {
      render(<ProjectThreadRows onSelectThread={vi.fn()} threads={[thread]} />);
      await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
      const card = await findThreadDetails();
      expect(within(card).getByText("Controller foundation")).toBeVisible();

      // Placed beside the sidebar for the wide window, the card would be drawn
      // as wide as the sidebar's edge once narrow, so it gives way.
      narrow.matches = true;
      act(() => {
        for (const listener of listeners) listener();
      });
      expect(within(card).queryByText("Controller foundation")).toBeNull();
      expect(card.querySelector(".thread-row-info-card[data-moved]")).not.toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the hover card closed while a notice is showing, and opens it on the next approach once the notice is gone", async () => {
    const user = userEvent.setup();
    render(<ProjectThreadRows onSelectThread={vi.fn()} threads={[thread]} />);
    // A notice stands over everything at the window's top, where the card
    // would open under it.
    const stack = document.createElement("div");
    stack.className = "toast-stack";
    const notice = document.createElement("div");
    notice.className = "toast";
    notice.textContent = "Copied";
    stack.append(notice);
    document.body.append(stack);

    const row = screen.getByRole("button", { name: /Controller foundation/ });
    await user.hover(row);
    // Well past the card's 400ms delay.
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)));
    expect(screen.queryByRole("group", { name: "Thread details" })).toBeNull();

    await user.unhover(row);
    stack.remove();
    await user.hover(row);
    expect(await findThreadDetails()).toBeVisible();
  });

  it("keeps a row's details card closed when the row slides under a pointer that has not moved, and opens it once the pointer moves onto a row", async () => {
    const user = userEvent.setup();
    render(<ProjectThreadRows onSelectThread={vi.fn()} threads={[thread]} />);
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    // The pointer moved and stopped; a pin then moved the list, and the row
    // that arrived under it was reported as entered at the same position.
    act(() => {
      notePointer("mousemove", 40, 120);
      notePointer("mouseover", 40, 120);
    });
    await user.hover(row);
    // Well past the card's 400ms delay.
    await act(() => new Promise((resolve) => setTimeout(resolve, 900)));
    expect(screen.queryByRole("group", { name: "Thread details" })).toBeNull();

    act(() => {
      notePointer("mousemove", 44, 124);
    });
    await user.unhover(row);
    await user.hover(row);
    expect(await findThreadDetails()).toBeVisible();
  });

  it("opens the thread and attaches files dropped on a row outside the sidebar, even after a cancelled drag", () => {
    const onSelectThread = vi.fn();
    const drag: SidebarThreadDragTargets = {
      beginThreadDrag: vi.fn(),
      onPointerMove: vi.fn(),
      onPointerUp: vi.fn(),
      onPointerCancel: vi.fn(),
      // A cancelled drag of this row asks its next click to be ignored.
      consumeThreadClickSuppression: vi.fn(() => true),
      draggingRow: null,
      offerFiles: vi.fn(),
    };
    // The rows a server's Projects and a Project's overview draw.
    render(
      <SidebarThreadDragContext.Provider value={drag}>
        <ProjectThreadRows
          onSelectThread={onSelectThread}
          threads={[{ ...thread, mode: "work" }]}
        />
      </SidebarThreadDragContext.Provider>,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    const file = new File(["notes"], "notes.md", { type: "text/markdown" });
    const dataTransfer = { types: ["Files"], files: [file], dropEffect: "none" };
    fireEvent.dragOver(row, { dataTransfer });
    expect(row).toHaveAttribute("data-file-drop-over", "true");
    fireEvent.drop(row, { dataTransfer });

    expect(onSelectThread).toHaveBeenCalledWith("thread-one", "work");
    expect(drag.offerFiles).toHaveBeenCalledWith("thread-one", [file], "work");
    expect(row).not.toHaveAttribute("data-file-drop-over");
  });

  it("moves focus into the row menu and to its first item when it is opened from the keyboard", async () => {
    render(
      <ProjectThreadRows
        actions={{ onPinThread: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    row.focus();
    // Shift+F10 and the menu key ask the focused row for its context menu.
    fireEvent.contextMenu(row);
    await waitFor(() => expect(screen.getAllByRole("menuitem")[0]).toBeInTheDocument());
    // Focus moves into the menu once its items load, as it did when they
    // were drawn with the row, and the arrow keys reach the first item.
    await waitFor(() => expect(screen.getByRole("menu")).toHaveFocus());
    fireEvent.keyDown(screen.getByRole("menu"), { key: "ArrowDown" });
    await waitFor(() => expect(screen.getAllByRole("menuitem")[0]).toHaveFocus());
  });

  it("pins a thread from its own right-click menu", async () => {
    const onPinThread = vi.fn();
    render(
      <ProjectThreadRows actions={{ onPinThread }} onSelectThread={vi.fn()} threads={[thread]} />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.click(await screen.findByRole("menuitem", { name: "Pin to sidebar" }));

    expect(onPinThread).toHaveBeenCalledWith("thread-one", true);
  });

  it("draws no row of a thread's right-click menu in the danger ink, since an archived thread comes back", async () => {
    render(
      <ProjectThreadRows
        actions={{ onArchiveThread: vi.fn(), onPinThread: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });

    const menu = (await screen.findByRole("menuitem", { name: "Archive" })).closest(
      '[role="menu"]',
    );
    expect(menu?.querySelector("[data-destructive]")).toBeNull();
  });

  it("places a thread in a new split pane from its own right-click menu", async () => {
    const onPinInPane = vi.fn();
    render(
      <ProjectThreadRows actions={{ onPinInPane }} onSelectThread={vi.fn()} threads={[thread]} />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.click(await screen.findByRole("menuitem", { name: "Open beside" }));

    expect(onPinInPane).toHaveBeenCalledWith("thread-one");
    expect(screen.queryByRole("menuitem", { name: "Pin to sidebar" })).toBeNull();
  });

  it("groups copy actions under one compact submenu and marks actions with icons", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(
      <ProjectThreadRows
        actions={{ onPinThread: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });

    const menu = document.querySelector(".thread-row-context-menu");
    expect(menu).toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: "Copy title" })).toBeNull();
    expect(menu?.querySelectorAll(".thread-row-context-menu__icon").length).toBeGreaterThan(0);

    await userEvent.hover(screen.getByRole("menuitem", { name: "More" }));
    await userEvent.hover(await screen.findByRole("menuitem", { name: "Copy" }));
    expect(await screen.findByRole("menuitem", { name: "Copy title" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Copy thread ID" })).toBeVisible();
    await userEvent.click(screen.getByRole("menuitem", { name: "Copy title" }));
    expect(writeText).toHaveBeenCalledWith("Controller foundation");
  });

  it("files More in groups split by separators, opening first and Leave no trace last", async () => {
    render(
      <ProjectThreadRows
        actions={{
          onAttachAsContext: vi.fn(),
          onLeaveNoTrace: vi.fn(),
          onMarkFollowUp: vi.fn(),
          onPinThread: vi.fn(),
          onShareThread: vi.fn(),
        }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.hover(await screen.findByRole("menuitem", { name: "More" }));
    const last = await screen.findByRole("menuitem", { name: "Leave no trace in memory" });
    const more = last.closest('[role="menu"]');
    if (!(more instanceof HTMLElement)) throw new Error("Expected the More submenu.");
    const entries = [...more.querySelectorAll('[role="menuitem"], [role="separator"]')].map(
      (entry) => (entry.getAttribute("role") === "separator" ? "—" : entry.textContent),
    );
    expect(entries).toEqual([
      "Attach as context",
      "—",
      "Mark for follow-up",
      "—",
      "Copy",
      "Share as link…",
      "—",
      "Leave no trace in memory",
    ]);
  });

  it("renames a thread in place from its own right-click menu", async () => {
    const onRenameThread = vi.fn();
    render(
      <ProjectThreadRows
        onRenameThread={onRenameThread}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.click(await screen.findByRole("menuitem", { name: "Rename" }));

    const field = screen.getByRole("textbox", { name: "Rename thread" });
    await userEvent.clear(field);
    await userEvent.type(field, "Second direction{Enter}");

    expect(onRenameThread).toHaveBeenCalledWith("thread-one", "Second direction");
  });

  it("marks an unread thread read from its right-click menu, never unread", async () => {
    const onMarkThreadRead = vi.fn();
    const onMarkThreadUnread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onMarkThreadRead, onMarkThreadUnread }}
        onSelectThread={vi.fn()}
        threads={[{ ...thread, unread: true }]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });

    expect(screen.queryByRole("menuitem", { name: "Mark as unread" })).toBeNull();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Mark as read" }));

    expect(onMarkThreadRead).toHaveBeenCalledWith("thread-one");
    expect(onMarkThreadUnread).not.toHaveBeenCalled();
  });

  it("marks a read thread unread from its right-click menu, never read", async () => {
    const onMarkThreadRead = vi.fn();
    const onMarkThreadUnread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onMarkThreadRead, onMarkThreadUnread }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });

    expect(screen.queryByRole("menuitem", { name: "Mark as read" })).toBeNull();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Mark as unread" }));

    expect(onMarkThreadUnread).toHaveBeenCalledWith("thread-one");
    expect(onMarkThreadRead).not.toHaveBeenCalled();
  });

  it("marks a thread for follow-up from its right-click menu, never completing one it lacks", async () => {
    const onCompleteFollowUp = vi.fn();
    const onMarkFollowUp = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onCompleteFollowUp, onMarkFollowUp }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.hover(await screen.findByRole("menuitem", { name: "More" }));

    expect(screen.queryByRole("menuitem", { name: "Complete follow-up" })).toBeNull();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Mark for follow-up" }));

    expect(onMarkFollowUp).toHaveBeenCalledWith("thread-one");
    expect(onCompleteFollowUp).not.toHaveBeenCalled();
  });

  it("completes an open follow-up from its right-click menu, never marking a second one", async () => {
    const onCompleteFollowUp = vi.fn();
    const onMarkFollowUp = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onCompleteFollowUp, onMarkFollowUp }}
        onSelectThread={vi.fn()}
        threads={[{ ...thread, followUp: true }]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.hover(await screen.findByRole("menuitem", { name: "More" }));

    expect(screen.queryByRole("menuitem", { name: "Mark for follow-up" })).toBeNull();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Complete follow-up" }));

    expect(onCompleteFollowUp).toHaveBeenCalledWith("thread-one");
    expect(onMarkFollowUp).not.toHaveBeenCalled();
  });

  it("exports a thread from its own right-click menu", async () => {
    const onExportThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onExportThread }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.hover(await screen.findByRole("menuitem", { name: "More" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Export…" }));

    expect(onExportThread).toHaveBeenCalledWith("thread-one", "Controller foundation");
  });

  it("prepares a private snapshot from its own right-click menu", async () => {
    const onShareThread = vi.fn();
    render(
      <ProjectThreadRows actions={{ onShareThread }} onSelectThread={vi.fn()} threads={[thread]} />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.hover(await screen.findByRole("menuitem", { name: "More" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Share as link…" }));

    expect(onShareThread).toHaveBeenCalledWith("thread-one");
  });

  it("hands off a thread from its own right-click menu", async () => {
    const onHandOffThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onHandOffThread }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.hover(await screen.findByRole("menuitem", { name: "More" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Hand off…" }));

    expect(onHandOffThread).toHaveBeenCalledWith("thread-one", "Controller foundation", undefined);
  });

  it("moves a thread to another Project from its own right-click menu, only where the row can move", async () => {
    const onMoveToProject = vi.fn();
    const { unmount } = render(
      <ProjectThreadRows
        actions={{ onMoveToProject }}
        onSelectThread={vi.fn()}
        threads={[{ ...thread, projectId: "project-one" }]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.hover(await screen.findByRole("menuitem", { name: "More" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Move to Project…" }));

    expect(onMoveToProject).toHaveBeenCalledWith(
      "thread-one",
      "Controller foundation",
      "project-one",
    );
    unmount();

    render(
      <ProjectThreadRows
        actions={{ onMoveToProject, onPinThread: vi.fn(), canMoveToProject: () => false }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );
    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.hover(await screen.findByRole("menuitem", { name: "More" }));
    await screen.findByRole("menuitem", { name: "Copy" });
    expect(screen.queryByRole("menuitem", { name: "Move to Project…" })).toBeNull();
  });

  it("keeps the top level to the everyday groups, files the rest under More, and ends with Archive", async () => {
    const onExportThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{
          onPinThread: vi.fn(),
          onPinInPane: vi.fn(),
          onStartRenameThread: vi.fn(),
          onMarkThreadUnread: vi.fn(),
          onCompleteThread: vi.fn(),
          onSnoozeThread: vi.fn(),
          onAttachAsContext: vi.fn(),
          onMarkFollowUp: vi.fn(),
          onExportThread,
          onHandOffThread: vi.fn(),
          onLeaveNoTrace: vi.fn(),
          onArchiveThread: vi.fn(),
        }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });

    // A row's name, without the line some rows carry under it.
    const top = within(await screen.findByRole("menu", { name: /Actions for/ }))
      .getAllByRole("menuitem")
      .map((item) => item.querySelector(".thread-row-context-menu__item-label")?.textContent);
    expect(top).toEqual([
      "Open beside",
      "Pin to sidebar",
      "Rename",
      "Mark as unread",
      "Settle",
      "Snooze",
      "More",
      "Archive",
    ]);

    await userEvent.hover(screen.getByRole("menuitem", { name: "More" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Export…" }));
    expect(onExportThread).toHaveBeenCalledWith("thread-one", "Controller foundation");
  });

  it("offers no export when the host resolves no export client", async () => {
    render(
      <ProjectThreadRows
        actions={{ onPinThread: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });

    expect(await screen.findByRole("menuitem", { name: "Pin to sidebar" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Export…" })).toBeNull();
  });

  it("leaves the rows without a menu when the host offers no thread actions", async () => {
    render(<ProjectThreadRows onSelectThread={vi.fn()} threads={[thread]} />);

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });

    expect(screen.queryByRole("menuitem")).toBeNull();
  });

  it("exposes a pin action in the thread row's trailing gutter without selecting the thread", async () => {
    const onPinThread = vi.fn();
    const onSelectThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onPinThread }}
        onSelectThread={onSelectThread}
        threads={[thread]}
      />,
    );

    const pin = screen.getByRole("button", { name: "Pin thread" });
    expect(pin).toBeInTheDocument();
    await userEvent.click(pin);

    expect(onPinThread).toHaveBeenCalledWith("thread-one", true);
    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("exposes an unpin action when the thread is already pinned", async () => {
    const onPinThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onPinThread }}
        onSelectThread={vi.fn()}
        threads={[{ ...thread, pinned: true }]}
      />,
    );

    const unpin = screen.getByRole("button", { name: "Unpin thread" });
    await userEvent.click(unpin);

    expect(onPinThread).toHaveBeenCalledWith("thread-one", false);
  });

  it("exposes an archive action in the thread row's trailing gutter without selecting the thread", async () => {
    const onArchiveThread = vi.fn();
    const onSelectThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onArchiveThread }}
        onSelectThread={onSelectThread}
        threads={[thread]}
      />,
    );

    const archive = screen.getByRole("button", { name: "Archive thread" });
    await userEvent.click(archive);

    expect(onArchiveThread).toHaveBeenCalledWith("thread-one");
    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("keeps the inline action gutter after the thread title so the row does not jump", () => {
    render(
      <ProjectThreadRows
        actions={{ onPinThread: vi.fn(), onArchiveThread: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    const row = screen.getByRole("button", { name: /Controller foundation/ });
    const gutter = row.parentElement;
    expect(gutter).toHaveClass("sidebar-navigation__thread-row");
    expect(row.compareDocumentPosition(screen.getByRole("button", { name: "Pin thread" }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("shows a delayed info card with thread facts on hover", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        projectNameForThread={() => "Core Project"}
        threads={[{ ...thread, pinned: true, unread: true }]}
      />,
    );

    const row = screen.getByRole("button", { name: /Controller foundation/ });
    await user.hover(row);

    const card = await findThreadDetails();
    expect(card).toHaveTextContent("Controller foundation");
    expect(card).toHaveTextContent("Core Project");
    expect(card).toHaveTextContent("Pinned");
    // The card names the state in the row's own word for it, with its mark.
    expect(card).toHaveTextContent("Finished");
    expect(card).not.toHaveTextContent("Ready for review");
    expect(
      card.querySelector('.thread-row-info-card__fact[data-live="unread"] svg'),
    ).not.toBeNull();
    expect(card.querySelector(".thread-row-info-card__header")).toHaveTextContent(
      "Controller foundation",
    );
  });

  it("says once in the info card what a thread waits on the person for", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[{ ...thread, activity: "attention", awaitingKind: "user-input" }]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const live = (await findThreadDetails()).querySelector(
      '.thread-row-info-card__fact[data-live="attention"]',
    );
    expect(live).toHaveTextContent(/^Needs you: input$/);
  });

  it("names the thread's model in the info card as the composer names it, after its provider's glyph", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[{ ...thread, modelId: "claude-opus-5-5" }]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));

    const card = await findThreadDetails();
    expect(card).toHaveTextContent("Claude Opus 5.5");
    expect(card).not.toHaveTextContent("Claude · Opus");
    // The provider's own glyph stands before its name, not a generic mark.
    expect(card.querySelector('[data-driver-kind="claude"]')).not.toBeNull();
  });

  it("names a thread on the shelf Settled in its info card", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[{ ...thread, completedAt: "2026-09-01T10:00:00.000Z", shelf: "completed" }]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));

    const card = await findThreadDetails();
    expect(card).toHaveTextContent("Settled");
    expect(card).not.toHaveTextContent("Completed");
  });

  it.each([
    { word: "Failed", stop: { latestTurnFailed: true as const } },
    { word: "Limited", stop: { limited: {} } },
  ])(
    "keeps an unread $word turn out of Finished on the row and hover card",
    async ({ word, stop }) => {
      const user = userEvent.setup();
      render(
        <ProjectThreadRows
          onSelectThread={vi.fn()}
          threads={[{ ...thread, ...stop, unread: true }]}
        />,
      );
      const row = screen.getByRole("button", { name: /Controller foundation/ });
      expect(row).toHaveTextContent(word);
      expect(row).toHaveAccessibleName(/Unread/);
      expect(row).not.toHaveAccessibleName(/Finished/);
      await user.hover(row);
      const card = await findThreadDetails();
      expect(card).toHaveTextContent(word);
      expect(card).not.toHaveTextContent("Finished");
    },
  );

  it("names one live state in the info card: a running turn is Working, not also Finished", async () => {
    const user = userEvent.setup();
    const twoMinutesAgo = new Date(Date.now() - 2 * 60_000).toISOString();
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[{ ...thread, activity: "working", unread: true, turnStartedAt: twoMinutesAgo }]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));

    const card = await findThreadDetails();
    expect(card).toHaveTextContent("Working");
    expect(card).not.toHaveTextContent("Finished");
  });

  it("lets keyboard users reach and activate the pin action", async () => {
    const onPinThread = vi.fn();
    render(
      <ProjectThreadRows actions={{ onPinThread }} onSelectThread={vi.fn()} threads={[thread]} />,
    );

    const pin = screen.getByRole("button", { name: "Pin thread" });
    pin.focus();
    await userEvent.keyboard("{Enter}");

    expect(onPinThread).toHaveBeenCalledWith("thread-one", true);
  });

  it("exposes an overflow action that carries the same pin and archive actions", async () => {
    const onPinThread = vi.fn();
    const onArchiveThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onPinThread, onArchiveThread }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    const overflow = screen.getByRole("button", { name: "Thread actions" });
    expect(overflow).toBeInTheDocument();
    await userEvent.click(overflow);

    await userEvent.click(await screen.findByRole("menuitem", { name: "Pin thread" }));
    expect(onPinThread).toHaveBeenCalledWith("thread-one", true);

    await userEvent.click(overflow);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Archive thread" }));
    expect(onArchiveThread).toHaveBeenCalledWith("thread-one");
  });

  it("does not draw a leading divider when Archive is the only action", async () => {
    render(
      <ProjectThreadRows
        actions={{ onArchiveThread: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Thread actions" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Archive thread" })).toBeVisible();
    expect(within(menu).queryByRole("separator")).toBeNull();
  });

  it("keeps pin and archive reachable from the right-click menu as secondary actions", async () => {
    const onPinThread = vi.fn();
    const onArchiveThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onPinThread, onArchiveThread }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });

    await userEvent.click(await screen.findByRole("menuitem", { name: "Pin to sidebar" }));
    expect(onPinThread).toHaveBeenCalledWith("thread-one", true);

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
    expect(onArchiveThread).toHaveBeenCalledWith("thread-one");
  });

  it("marks a forked thread with a fork glyph before the row's actions", () => {
    const origin = { threadId: "thread-origin", title: "Original direction" };
    const forked = {
      threadId: "thread-fork",
      title: "Second direction",
      lineageParentThreadId: "thread-origin",
    };
    render(<ProjectThreadRows onSelectThread={vi.fn()} threads={[origin, forked, thread]} />);

    const forkRow = screen.getByRole("button", { name: /Second direction/ });
    const lineage = screen.getAllByRole("button", { name: "Fork lineage" });
    expect(lineage).toHaveLength(2);
    expect(forkRow.closest(".sidebar-navigation__thread-row")).toHaveAttribute(
      "data-has-lineage",
      "true",
    );
    expect(
      screen
        .getByRole("button", { name: /Controller foundation/ })
        .closest(".sidebar-navigation__thread-row"),
    ).not.toHaveAttribute("data-has-lineage");
    // It stands among the actions, so the row keeps no room of its own for it.
    const forkMark = lineage.find((mark) => forkRow.parentElement?.contains(mark));
    expect(forkMark?.parentElement).toHaveClass("sidebar-navigation__thread-actions");
    expect(forkMark?.parentElement?.firstElementChild).toBe(forkMark);
    expect(forkMark === undefined ? 0 : forkRow.compareDocumentPosition(forkMark)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(
      screen
        .getByRole("button", { name: /Controller foundation/ })
        .parentElement?.querySelector('[aria-label="Fork lineage"]'),
    ).toBeNull();
  });

  it("opens a lineage list of origin and forks from the fork mark", async () => {
    const origin = { threadId: "thread-origin", title: "Original direction" };
    const forked = {
      threadId: "thread-fork",
      title: "Second direction",
      lineageParentThreadId: "thread-origin",
    };
    const otherFork = {
      threadId: "thread-other",
      title: "Another try",
      lineageParentThreadId: "thread-origin",
    };
    render(<ProjectThreadRows onSelectThread={vi.fn()} threads={[origin, forked, otherFork]} />);

    const forkRow = screen.getByRole("button", { name: /Second direction/ });
    const originRow = screen.getByRole("button", { name: /Original direction/ });
    const forkMark = screen
      .getAllByRole("button", { name: "Fork lineage" })
      .find((mark) => forkRow.parentElement?.contains(mark) === true);
    const originMark = screen
      .getAllByRole("button", { name: "Fork lineage" })
      .find((mark) => originRow.parentElement?.contains(mark) === true);
    expect(forkMark).toBeDefined();
    expect(originMark).toBeDefined();
    if (forkMark === undefined || originMark === undefined) return;

    await userEvent.click(forkMark);
    const forkPopover = await screen.findByRole("dialog", { name: "Fork lineage" });
    expect(forkPopover).toHaveTextContent("Original direction");
    expect(forkPopover).toHaveTextContent("Second direction");
    expect(forkPopover).toHaveTextContent("Current");
    await userEvent.keyboard("{Escape}");

    await userEvent.click(originMark);
    const originPopover = await screen.findByRole("dialog", { name: "Fork lineage" });
    expect(originPopover).toHaveTextContent("Original direction");
    expect(originPopover).toHaveTextContent("Current");
    expect(originPopover).toHaveTextContent("Forks");
    expect(originPopover).toHaveTextContent("Another try");
    expect(originPopover).toHaveTextContent("Second direction");
  });

  it("activates a lineage entry through the row's selection path", async () => {
    const onSelectThread = vi.fn();
    const origin = { threadId: "thread-origin", title: "Original direction" };
    const forked = {
      threadId: "thread-fork",
      title: "Second direction",
      lineageParentThreadId: "thread-origin",
    };
    render(<ProjectThreadRows onSelectThread={onSelectThread} threads={[origin, forked]} />);

    const forkRow = screen.getByRole("button", { name: /Second direction/ });
    const forkMark = screen
      .getAllByRole("button", { name: "Fork lineage" })
      .find((mark) => forkRow.parentElement?.contains(mark) === true);
    expect(forkMark).toBeDefined();
    if (forkMark === undefined) return;
    await userEvent.click(forkMark);
    const popover = await screen.findByRole("dialog", { name: "Fork lineage" });
    await userEvent.click(within(popover).getByRole("button", { name: "Original direction" }));

    expect(onSelectThread).toHaveBeenCalledWith("thread-origin");
    expect(onSelectThread).toHaveBeenCalledTimes(1);
  });

  it("says when a fork's origin is no longer available", async () => {
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[
          {
            threadId: "thread-fork",
            title: "Second direction",
            lineageParentThreadId: "thread-gone",
          },
        ]}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Fork lineage" }));
    const popover = await screen.findByRole("dialog", { name: "Fork lineage" });
    expect(popover).toHaveTextContent("origin no longer available");
    expect(popover).toHaveTextContent("Second direction");
    expect(popover).toHaveTextContent("Current");
  });

  it("marks a fork source that has descendants and no parent", () => {
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[
          { threadId: "thread-origin", title: "Original direction" },
          {
            threadId: "thread-fork",
            title: "Second direction",
            lineageParentThreadId: "thread-origin",
          },
        ]}
      />,
    );

    const originRow = screen.getByRole("button", { name: /Original direction/ });
    const originMark = screen
      .getAllByRole("button", { name: "Fork lineage" })
      .find((mark) => originRow.parentElement?.contains(mark) === true);
    expect(originMark).toBeDefined();
    expect(originRow.parentElement).toContainElement(originMark ?? originRow);
  });

  it("leaves a thread with no provenance and no forks without a lineage control", () => {
    render(<ProjectThreadRows onSelectThread={vi.fn()} threads={[thread]} />);

    expect(screen.queryByRole("button", { name: "Fork lineage" })).toBeNull();
  });

  it("names the fork origin on the forked row's hover info card", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[
          { threadId: "thread-origin", title: "Original direction" },
          {
            threadId: "thread-fork",
            title: "Second direction",
            lineageParentThreadId: "thread-origin",
          },
        ]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Second direction/ }));
    const card = await findThreadDetails();
    expect(card).toHaveTextContent("Forked from Original direction");
  });

  it("lets keyboard users reach the fork mark without selecting the thread", async () => {
    const onSelectThread = vi.fn();
    render(
      <ProjectThreadRows
        onSelectThread={onSelectThread}
        threads={[
          { threadId: "thread-origin", title: "Original direction" },
          {
            threadId: "thread-fork",
            title: "Second direction",
            lineageParentThreadId: "thread-origin",
          },
        ]}
      />,
    );

    const forkRow = screen.getByRole("button", { name: /Second direction/ });
    const mark = screen
      .getAllByRole("button", { name: "Fork lineage" })
      .find((candidate) => forkRow.parentElement?.contains(candidate) === true);
    expect(mark).toBeInstanceOf(HTMLElement);
    if (!(mark instanceof HTMLElement)) return;
    mark.focus();
    await userEvent.keyboard("{Enter}");

    expect(await screen.findByRole("dialog", { name: "Fork lineage" })).toBeVisible();
    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("shows a checkout thread's linked pull request in the info card and opens it in Review", async () => {
    const user = userEvent.setup();
    const onOpenPullRequest = vi.fn();
    const onOpenPullRequestOnGithub = vi.fn();
    const onSelectThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onOpenPullRequest, onOpenPullRequestOnGithub }}
        onSelectThread={onSelectThread}
        projectNameForThread={() => "Core Project"}
        threads={[
          {
            ...thread,
            pullRequests: {
              items: [pullRequest(12, { freshness: "stale", readyToMerge: false })],
              hiddenCount: 0,
            },
          },
        ]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const card = await findThreadDetails();
    const reference = within(card).getByRole("button", { name: /Open pull request #12/ });
    expect(reference).toHaveAccessibleName(
      "Open pull request #12: Sidebar pull request 12 · octant/octant · Open · Checks passing · Approved · Stale snapshot",
    );
    expect(within(card).getByRole("button", { name: "Open #12 on GitHub" })).toBeVisible();

    await user.click(reference);

    expect(onOpenPullRequest).toHaveBeenCalledWith(identity12);
    expect(onOpenPullRequestOnGithub).not.toHaveBeenCalled();
    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("opens the pull request on GitHub with Cmd-click and through the explicit GitHub control", async () => {
    const user = userEvent.setup();
    const onOpenPullRequest = vi.fn();
    const onOpenPullRequestOnGithub = vi.fn();
    const onSelectThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onOpenPullRequest, onOpenPullRequestOnGithub }}
        onSelectThread={onSelectThread}
        threads={[{ ...thread, pullRequests: { items: [pullRequest(12)], hiddenCount: 0 } }]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const card = await findThreadDetails();

    await user.keyboard("{Meta>}");
    await user.click(within(card).getByRole("button", { name: /Open pull request #12/ }));
    await user.keyboard("{/Meta}");
    expect(onOpenPullRequestOnGithub).toHaveBeenCalledWith(identity12);
    expect(onOpenPullRequest).not.toHaveBeenCalled();

    await user.click(within(card).getByRole("button", { name: "Open #12 on GitHub" }));
    expect(onOpenPullRequestOnGithub).toHaveBeenCalledTimes(2);
    expect(onSelectThread).not.toHaveBeenCalled();
  });

  it("keeps the info card free of pull-request controls when the thread has none", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        actions={{ onOpenPullRequest: vi.fn(), onOpenPullRequestOnGithub: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const card = await findThreadDetails();

    expect(within(card).queryByRole("group", { name: "Linked pull requests" })).toBeNull();
    expect(within(card).queryByRole("button")).toBeNull();
  });

  it("shows a compact overflow count past the display bound and no external route without one", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        actions={{ onOpenPullRequest: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[
          {
            ...thread,
            pullRequests: {
              items: [pullRequest(12), pullRequest(13), pullRequest(14)],
              hiddenCount: 2,
            },
          },
        ]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const card = await findThreadDetails();
    const list = within(card).getByRole("group", { name: "Linked pull requests" });

    expect(within(list).getAllByRole("button")).toHaveLength(3);
    expect(list).toHaveTextContent("+2 more");
    expect(within(list).queryByRole("button", { name: /on GitHub/ })).toBeNull();
  });

  it("lists fifty pull requests of a thread in its hover card, one line each with its state", async () => {
    const user = userEvent.setup();
    const items = Array.from({ length: 50 }, (_, index) =>
      pullRequest(index + 1, index % 2 === 0 ? {} : { state: "merged", readyToMerge: false }),
    );
    render(
      <ProjectThreadRows
        actions={{ onOpenPullRequest: vi.fn(), onOpenPullRequestOnGithub: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[{ ...thread, pullRequests: { items, hiddenCount: 4 } }]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const card = await findThreadDetails();
    const list = within(card).getByRole("group", { name: "Linked pull requests" });

    expect(within(list).getAllByRole("button", { name: /^Open pull request #/ })).toHaveLength(50);
    expect(list).toHaveTextContent("+4 more");
    const merged = within(list).getByRole("button", { name: /^Open pull request #2:/ });
    expect(merged.querySelector("[data-pr-state]")).toHaveAttribute("data-forge-state", "merged");
    expect(within(merged).getByText("#2")).toHaveAttribute("data-forge-state", "merged");
    expect(merged).toHaveAttribute(
      "title",
      "#2 Sidebar pull request 2\noctant/octant · Merged · Checks passing · Approved\nOpens in side panel. Cmd-click opens in system browser.",
    );
    // One repository: the line spends its width on the title instead.
    expect(merged).not.toHaveTextContent("octant/octant");
    expect(merged).toHaveTextContent("#2Sidebar pull request 2");
  });

  it("shows a stack's layers as one joined run with each one's place, and names the layer below", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        actions={{ onOpenPullRequest: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[
          {
            ...thread,
            pullRequests: {
              items: [
                pullRequest(12, { stack: { position: 1, size: 2 } }),
                pullRequest(13, { stack: { position: 2, size: 2, parent: 12 } }),
                pullRequest(9),
              ],
              hiddenCount: 0,
            },
          },
        ]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const card = await findThreadDetails();
    const upper = within(card).getByRole("button", { name: /^Open pull request #13:/ });

    expect(upper).toHaveTextContent("#13Sidebar pull request 132 of 2");
    expect(upper).toHaveAccessibleName(/Layer 2 of 2 of a stack, on #12$/);
    expect(
      within(card)
        .getAllByRole("button", { name: /^Open pull request #/ })
        .map((line) => line.parentElement?.getAttribute("data-stack-join")),
    ).toEqual(["next", "previous", null]);
  });

  it("names the repository on each line only when the pull requests span repositories", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        actions={{ onOpenPullRequest: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[
          {
            ...thread,
            pullRequests: {
              items: [
                pullRequest(12),
                pullRequest(7, {
                  identity: {
                    projectId,
                    repositoryOwner: "octant",
                    repositoryName: "site",
                    number: 7,
                  },
                }),
              ],
              hiddenCount: 0,
            },
          },
        ]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const card = await findThreadDetails();

    expect(within(card).getByRole("button", { name: /^Open pull request #7:/ })).toHaveTextContent(
      "site",
    );
  });

  it("folds more than three pull requests into one Pull requests submenu of the row's menu", async () => {
    const user = userEvent.setup();
    const onOpenPullRequest = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onArchiveThread: vi.fn(), onOpenPullRequest, onPinThread: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[
          {
            ...thread,
            pullRequests: {
              items: [pullRequest(12), pullRequest(13), pullRequest(14), pullRequest(15)],
              hiddenCount: 0,
            },
          },
        ]}
      />,
    );

    await user.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await screen.findByRole("menu");
    expect(screen.queryByRole("menuitem", { name: "Open pull request #12" })).toBeNull();
    // The submenu opens on hover, as Snooze does; the right arrow reaches it by keyboard.
    await userEvent.hover(screen.getByRole("menuitem", { name: "Pull requests" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Open pull request #15" }));
    expect(onOpenPullRequest).toHaveBeenCalledWith({ ...identity12, number: 15 });
    await user.keyboard("{Escape}");

    const overflow = screen.getByRole("button", { name: "Thread actions" });
    overflow.focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("menuitem", { name: "Open pull request #14" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Open pull request #15" })).toBeNull();
  });

  it("shows five touched issues in the hover card and counts the rest", async () => {
    const user = userEvent.setup();
    const items = Array.from({ length: 7 }, (_, index) => ({
      forge: "github" as const,
      owner: "octant",
      repository: "octant",
      number: index + 1,
      title: `Issue ${String(index + 1)}`,
      ...(index === 0 ? { state: "closed" } : {}),
      observedAt: "2026-11-24T09:00:00.000Z",
    }));
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[{ ...thread, touchedIssues: { items, hiddenCount: 1 } }]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const card = await findThreadDetails();
    const group = within(card).getByRole("group", { name: "Issues" });

    expect(within(group).getAllByRole("img")).toHaveLength(5);
    expect(
      within(group).getByRole("img", { name: "GitHub issue #1, Issue 1, octant/octant, closed" }),
    ).toBeVisible();
    expect(within(group).getByText("#1")).toHaveAttribute("data-forge-state", "closed");
    expect(within(group).getByText("#2")).toHaveAttribute("data-forge-state", "unknown");
    expect(group).toHaveTextContent("+3 more");
    // The row itself never counts issues.
    expect(screen.getByRole("button", { name: /Controller foundation/ })).not.toHaveTextContent(
      /issue/i,
    );
  });

  it("a thread created from an issue lists that issue in its details card before it writes to it", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[
          { ...thread, linkedIssues: [linkedIssue("OCT-7"), linkedGithubIssue(3)] } as never,
        ]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const group = within(await findThreadDetails()).getByRole("group", { name: "Issues" });

    expect(
      within(group).getByRole("img", { name: "Linear issue OCT-7, Linked" }),
    ).toHaveTextContent(/^OCT-7Linked$/);
    expect(
      within(group).getByRole("img", { name: "GitHub issue #3, octant/octant, Linked" }),
    ).toHaveTextContent(/^#3Linked$/);
  });

  it("an issue both linked and written to is listed once, with the written title", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[
          {
            ...thread,
            linkedIssues: [linkedGithubIssue(3)],
            touchedIssues: {
              items: [
                {
                  forge: "github",
                  owner: "Octant",
                  repository: "Octant",
                  number: 4,
                  title: "Another issue",
                  observedAt: "2026-11-24T09:00:00.000Z",
                },
                {
                  forge: "github",
                  owner: "Octant",
                  repository: "Octant",
                  number: 3,
                  title: "Wide tables",
                  state: "closed",
                  observedAt: "2026-11-24T09:00:00.000Z",
                },
              ],
              hiddenCount: 0,
            },
          } as never,
        ]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const group = within(await findThreadDetails()).getByRole("group", { name: "Issues" });

    expect(
      within(group)
        .getAllByRole("img")
        .map((line) => line.getAttribute("aria-label")),
    ).toEqual([
      "GitHub issue #3, Wide tables, Octant/Octant, closed, Linked",
      "GitHub issue #4, Another issue, Octant/Octant",
    ]);
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(within(row).getByText("#3").closest("[data-forge-state]")).toHaveAttribute(
      "data-forge-state",
      "closed",
    );
  });

  it("counts linked issues toward the five its details card names", async () => {
    const user = userEvent.setup();
    // Written issues are counted as hidden only past the entry's bound of a
    // hundred, so these seven all arrive as items.
    const items = Array.from({ length: 7 }, (_, index) => ({
      forge: "linear",
      identifier: `OCT-${String(index + 10)}`,
      observedAt: "2026-11-24T09:00:00.000Z",
    }));
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        threads={[
          {
            ...thread,
            linkedIssues: [linkedIssue("OCT-1"), linkedIssue("OCT-2")],
            touchedIssues: { items, hiddenCount: 0 },
          } as never,
        ]}
      />,
    );

    await user.hover(screen.getByRole("button", { name: /Controller foundation/ }));
    const group = within(await findThreadDetails()).getByRole("group", { name: "Issues" });

    expect(within(group).getAllByRole("img")).toHaveLength(5);
    expect(group).toHaveTextContent("+4 more");
  });

  it("offers both pull-request destinations from the row menus for keyboard and coarse pointers", async () => {
    const user = userEvent.setup();
    const onOpenPullRequest = vi.fn();
    const onOpenPullRequestOnGithub = vi.fn();
    render(
      <ProjectThreadRows
        actions={{
          onArchiveThread: vi.fn(),
          onOpenPullRequest,
          onOpenPullRequestOnGithub,
          onPinThread: vi.fn(),
        }}
        onSelectThread={vi.fn()}
        threads={[{ ...thread, pullRequests: { items: [pullRequest(12)], hiddenCount: 0 } }]}
      />,
    );

    await user.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await user.click(await screen.findByRole("menuitem", { name: "Open pull request #12" }));
    expect(onOpenPullRequest).toHaveBeenCalledWith(identity12);

    const overflow = screen.getByRole("button", { name: "Thread actions" });
    overflow.focus();
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitem", { name: "Open #12 on GitHub" }));
    expect(onOpenPullRequestOnGithub).toHaveBeenCalledWith(identity12);
  });

  it("omits an unparseable updated timestamp from the hover info card", async () => {
    const user = userEvent.setup();
    render(
      <ProjectThreadRows
        onSelectThread={vi.fn()}
        projectNameForThread={() => "Core Project"}
        threads={[{ ...thread, updatedAt: "not-a-date" }]}
      />,
    );

    const row = screen.getByRole("button", { name: /Controller foundation/ });
    await user.hover(row);

    const card = await findThreadDetails();
    expect(card).not.toHaveTextContent("Updated");
    expect(card).not.toHaveTextContent("Invalid Date");
  });
});

describe("completing and snoozing from a thread row", () => {
  it("settles a thread from its right-click menu and offers Un-settle once it is settled", async () => {
    const onCompleteThread = vi.fn();
    const onReopenThread = vi.fn();
    const { rerender } = render(
      <ProjectThreadRows
        actions={{ onCompleteThread, onReopenThread }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    expect(screen.queryByRole("menuitem", { name: "Un-settle" })).toBeNull();
    const settle = await screen.findByRole("menuitem", { name: "Settle" });
    expect(screen.queryByRole("menuitem", { name: "Mark done" })).toBeNull();
    await userEvent.click(settle);
    expect(onCompleteThread).toHaveBeenCalledWith("thread-one");

    rerender(
      <ProjectThreadRows
        actions={{ onCompleteThread, onReopenThread }}
        onSelectThread={vi.fn()}
        threads={[{ ...thread, completedAt: "2026-09-01T10:00:00.000Z", shelf: "completed" }]}
      />,
    );
    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    expect(screen.queryByRole("menuitem", { name: "Settle" })).toBeNull();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Un-settle" }));
    expect(onReopenThread).toHaveBeenCalledWith("thread-one");
  });

  it.each([{ markedDone: true }, { workDone: true }])(
    "offers Reopen for an older thread with a Done mark (%o)",
    async (legacyMark) => {
      const onReopenThread = vi.fn();
      render(
        <ProjectThreadRows
          actions={{ onCompleteThread: vi.fn(), onReopenThread }}
          onSelectThread={vi.fn()}
          threads={[{ ...thread, ...legacyMark }]}
        />,
      );

      expect(screen.getByRole("button", { name: "Reopen thread" })).toBeInTheDocument();
      await userEvent.pointer({
        target: screen.getByRole("button", { name: /Controller foundation/ }),
        keys: "[MouseRight]",
      });
      expect(screen.queryByRole("menuitem", { name: "Settle" })).toBeNull();
      expect(screen.queryByRole("menuitem", { name: "Un-settle" })).toBeNull();
      await userEvent.click(await screen.findByRole("menuitem", { name: "Reopen" }));
      expect(onReopenThread).toHaveBeenCalledWith("thread-one");
    },
  );

  it("counts the full interval from the press in a Snooze submenu left open", async ({
    onTestFinished,
  }) => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 14, 23, 59) });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const onSnoozeThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onSnoozeThread }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    await userEvent.hover(await screen.findByRole("menuitem", { name: "Snooze" }));
    const hour = await screen.findByRole("menuitem", { name: /^In 1 hour/ });
    vi.setSystemTime(new Date(2026, 11, 15, 0, 4, 30));
    await userEvent.click(hour);

    expect(onSnoozeThread).toHaveBeenCalledExactlyOnceWith(
      thread.threadId,
      new Date(2026, 11, 15, 1, 4, 30).toISOString(),
    );
  });

  it("snoozes a thread until a wake time chosen from the Snooze submenu", async () => {
    const onSnoozeThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onSnoozeThread }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );

    await userEvent.pointer({
      target: screen.getByRole("button", { name: /Controller foundation/ }),
      keys: "[MouseRight]",
    });
    // A submenu opens on hover, the way it does under a pointer; keyboard
    // users reach the same list with the right arrow.
    await userEvent.hover(await screen.findByRole("menuitem", { name: "Snooze" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: /^Tomorrow/ }));

    expect(onSnoozeThread).toHaveBeenCalledTimes(1);
    const [threadId, until] = onSnoozeThread.mock.calls[0] as [string, string];
    expect(threadId).toBe("thread-one");
    expect(Date.parse(until)).toBeGreaterThan(Date.now());
    expect(new Date(until).getHours()).toBe(9);
  });

  it("offers Wake instead of Snooze on a snoozed row and says when it comes back", async () => {
    const onSnoozeThread = vi.fn();
    const onWakeThread = vi.fn();
    render(
      <ProjectThreadRows
        actions={{ onSnoozeThread, onWakeThread }}
        onSelectThread={vi.fn()}
        threads={[
          {
            ...thread,
            shelf: "snoozed",
            unread: true,
            updatedAt: new Date().toISOString(),
            snooze: {
              until: "2099-09-08T09:00:00.000Z",
              at: new Date().toISOString(),
              lastActivityAt: new Date(Date.now() - 120_000).toISOString(),
            },
            wakeLabel: "23h",
          },
        ]}
      />,
    );

    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(row).toHaveAttribute("data-shelf", "snoozed");
    expect(row).toHaveTextContent("23h");
    expect(row).toHaveAccessibleName(/Finished.*Wakes /);
    await userEvent.hover(row);
    const details = await findThreadDetails();
    expect(within(details).getByText(/^Wakes /).textContent).toBe(
      within(row).getByText("23h").title,
    );
    expect(within(details).getByText("Last active 2m ago")).toBeVisible();
    expect(within(details).getByText("Finished")).toBeVisible();
    await userEvent.unhover(row);
    expect(screen.getByRole("button", { name: "Wake thread" })).toBeVisible();
    await userEvent.pointer({ target: row, keys: "[MouseRight]" });
    expect(screen.queryByRole("menuitem", { name: "Snooze" })).toBeNull();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Wake" }));
    expect(onWakeThread).toHaveBeenCalledWith("thread-one");
    expect(onSnoozeThread).not.toHaveBeenCalled();
  });

  it("names the chosen checks in the snoozed row and card and clears them on Wake", async () => {
    const onWakeThread = vi.fn();
    const user = userEvent.setup();
    const parked = {
      ...thread,
      snooze: { until: INDEFINITE_SNOOZE_UNTIL, at: "2026-12-11T12:00:00.000Z" },
      checkWait: {
        generation: "40000000-0000-4000-8000-000000000004",
        target: { ...identity12, forge: "gitlab", host: "gitlab.com", headSha: "a".repeat(40) },
        outcome: "waiting",
      },
    } as const;
    const now = new Date("2026-12-12T11:15:00.000Z");
    const props = { actions: { onWakeThread }, onSelectThread: vi.fn() };
    const { rerender } = render(
      <ProjectThreadRows
        {...props}
        threads={[{ ...parked, ...threadRest(parked, { now, awaitingInput: false }) }]}
      />,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    const reason = "Snoozed until checks finish on GitLab !12";
    expect(row).toHaveAccessibleName(`${thread.title}, ${reason}`);
    expect(within(row).getByText("Checks")).toHaveAttribute("title", reason);
    await user.hover(row);
    expect(within(await findThreadDetails()).getByText(reason)).toBeVisible();
    await user.unhover(row);
    await user.click(screen.getByRole("button", { name: "Wake thread" }));
    expect(onWakeThread).toHaveBeenCalledExactlyOnceWith(thread.threadId);
    rerender(<ProjectThreadRows {...props} threads={[thread]} />);
    expect(row).toHaveAccessibleName(thread.title);
    expect(within(row).queryByText("Checks")).toBeNull();
  });

  it.each([
    ["passed", "Checks passed on GitHub #12"],
    ["failed", "Checks failed on GitHub #12"],
    ["head-changed", "GitHub #12 now points to a different commit"],
    ["closed", "GitHub #12 closed"],
    ["link-lost", "GitHub #12 is no longer linked"],
  ] as const)("explains why the check snooze ended for %s", (outcome, explanation) => {
    const returned = {
      ...thread,
      snooze: { at: "2026-12-11T12:00:00.000Z", until: "2026-12-12T09:00:00.000Z" },
      checkWait: {
        generation: "40000000-0000-4000-8000-000000000004",
        target: { ...identity12, forge: "github", host: "github.com", headSha: "b".repeat(40) },
        outcome,
      },
    } as const;
    const rest = threadRest(returned, {
      now: new Date(returned.snooze.until),
      awaitingInput: false,
    });
    render(
      <ProjectThreadRows
        actions={{}}
        onSelectThread={vi.fn()}
        threads={[{ ...returned, ...rest }]}
      />,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    const reason = `Snooze ended · ${explanation}`;
    expect(row).toHaveAccessibleName(`${thread.title}, ${reason}`);
    expect(within(row).getByTitle(reason)).toHaveTextContent("Snooze ended");
  });

  it("wakes just the focused thread without opening it and keeps Pin in its menu", async () => {
    const user = userEvent.setup();
    const onWakeThread = vi.fn();
    const onSelectThread = vi.fn();
    const now = new Date().toISOString();
    render(
      <ProjectThreadRows
        actions={{ onPinThread: vi.fn(), onWakeThread, onCompleteThread: vi.fn() }}
        onSelectThread={onSelectThread}
        threads={[
          {
            ...thread,
            navigationId: "code:thread-one",
            shelf: "snoozed",
            updatedAt: now,
            snooze: { until: INDEFINITE_SNOOZE_UNTIL, at: now },
          },
        ]}
      />,
    );
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(screen.queryByRole("button", { name: "Pin thread" })).toBeNull();
    expect(screen.getByRole("button", { name: "Settle thread" })).toBeVisible();
    await user.hover(row);
    expect(within(await findThreadDetails()).queryByText(/^Last active/)).toBeNull();
    await user.unhover(row);
    row.focus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Wake thread" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onWakeThread).toHaveBeenCalledExactlyOnceWith("code:thread-one");
    expect(onSelectThread).not.toHaveBeenCalled();
    await user.pointer({ target: row, keys: "[MouseRight]" });
    expect(await screen.findByRole("menuitem", { name: "Pin to sidebar" })).toBeVisible();
  });

  it("offers Snooze in both menus before opening a row whose snooze ended", async () => {
    const user = userEvent.setup();
    const onSelectThread = vi.fn();
    const onSnoozeThread = vi.fn();
    const onWakeThread = vi.fn();
    const snooze = { until: "2026-09-07T09:00:00.000Z", at: "2026-09-06T10:00:00.000Z" };
    render(
      <ProjectThreadRows
        actions={{ onSnoozeThread, onWakeThread, onPinThread: vi.fn() }}
        onSelectThread={onSelectThread}
        threads={[
          {
            ...thread,
            snooze,
            ...threadRest({ snooze }, { now: new Date(snooze.until), awaitingInput: false }),
          },
        ]}
      />,
    );
    const woke = screen.getByTitle("Snooze ended");
    expect(screen.queryByRole("button", { name: "Wake thread" })).toBeNull();
    expect(screen.getByRole("button", { name: "Pin thread" })).toBeVisible();
    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(row).toContainElement(woke);
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    expect(await screen.findByRole("menuitem", { name: "Snooze…" })).toBeVisible();
    expect(screen.queryByRole("menuitem", { name: "Wake thread" })).toBeNull();
    await user.keyboard("{Escape}");
    await user.pointer({ target: row, keys: "[MouseRight]" });
    const submenu = await screen.findByRole("menuitem", { name: "Snooze" });
    expect(screen.queryByRole("menuitem", { name: "Wake" })).toBeNull();
    act(() => submenu.focus());
    await user.keyboard("{ArrowRight}");
    const indefinitely = await screen.findByRole("menuitem", { name: /^Indefinitely/ });
    act(() => indefinitely.focus());
    await user.keyboard("{Enter}");
    expect(onSnoozeThread).toHaveBeenCalledExactlyOnceWith(
      thread.threadId,
      INDEFINITE_SNOOZE_UNTIL,
    );
    expect(onSelectThread).not.toHaveBeenCalled();
    expect(onWakeThread).not.toHaveBeenCalled();
  });

  it("offers Settle on a row's hover gutter, and Un-settle once the row is settled", async () => {
    const onCompleteThread = vi.fn();
    const onReopenThread = vi.fn();
    const { rerender } = render(
      <ProjectThreadRows
        actions={{ onCompleteThread, onReopenThread, onArchiveThread: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Settle thread" }));
    expect(onCompleteThread).toHaveBeenCalledWith("thread-one");
    expect(screen.queryByRole("button", { name: "Archive thread" })).toBeNull();

    rerender(
      <ProjectThreadRows
        actions={{ onCompleteThread, onReopenThread, onArchiveThread: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[{ ...thread, completedAt: new Date().toISOString() }]}
      />,
    );
    expect(screen.queryByRole("button", { name: "Settle thread" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Un-settle thread" }));
    expect(onReopenThread).toHaveBeenCalledWith("thread-one");
  });

  // Nothing hovers under a finger, so there the row's actions always show, and
  // "Settle" stood over every row's state and time.
  it("leaves only the overflow menu at a row's end in a narrow window and under a finger", ({
    onTestFinished,
  }) => {
    const styles = readFileSync(resolve(process.cwd(), "src/styles/shell.css"), "utf8");
    const narrow = "@media (pointer: coarse), (max-width: 560px) {";
    expect(styles).toContain(narrow);
    const sheet = document.createElement("style");
    // The test DOM has no width and no pointer to match, so the block holds as it stands.
    sheet.textContent = styles.replaceAll(narrow, "@media all {");
    document.head.append(sheet);
    onTestFinished(() => sheet.remove());
    render(
      <SidebarRowLayoutContext.Provider value={DEFAULT_SIDEBAR_ROW_LAYOUTS.activity}>
        <ProjectThreadRows
          actions={{ onCompleteThread: vi.fn(), onPinThread: vi.fn() }}
          onSelectThread={vi.fn()}
          threads={[thread]}
        />
      </SidebarRowLayoutContext.Provider>,
    );
    // The list's row opens on a quiet line, so its "Settle" has its word.
    expect(screen.getByLabelText("Settle thread")).toHaveAttribute("data-worded");
    const actions = screen.getByRole("button", { name: "Thread actions" }).parentElement;
    const shown = [...(actions?.querySelectorAll("button") ?? [])].filter(
      (button) => getComputedStyle(button).display !== "none",
    );
    expect(shown.map((button) => button.getAttribute("aria-label"))).toEqual(["Thread actions"]);
  });

  it("returns to the same thread's snooze choices without losing a custom time or submitting it", async () => {
    const user = userEvent.setup();
    const onSnoozeThread = vi.fn();
    render(
      <ThreadSnoozeProvider>
        <ThreadSnoozeHost />
        <ProjectThreadRows
          actions={{ onSnoozeThread }}
          onSelectThread={vi.fn()}
          threads={[thread]}
        />
      </ThreadSnoozeProvider>,
    );
    await user.click(screen.getByRole("button", { name: "Thread actions" }));
    await user.click(await screen.findByRole("menuitem", { name: "Snooze…" }));
    // This is the first time the lazy dialog is opened in this suite.
    await act(() => vi.dynamicImportSettled());
    await user.click(await screen.findByRole("button", { name: "Custom…" }));
    fireEvent.change(screen.getByLabelText("Date"), { target: { value: "2099-02-16" } });
    fireEvent.change(screen.getByLabelText("Time"), { target: { value: "13:45" } });
    await user.click(screen.getByRole("button", { name: "Back to snooze choices" }));
    expect(screen.getByRole("button", { name: "Custom…" })).toHaveFocus();
    expect(onSnoozeThread).not.toHaveBeenCalled();
    await user.keyboard("{Enter}");
    expect(screen.getByLabelText("Date")).toHaveFocus();
    expect(screen.getByLabelText("Date")).toHaveValue("2099-02-16");
    expect(screen.getByLabelText("Time")).toHaveValue("13:45");
    await user.click(screen.getByRole("button", { name: "Snooze" }));
    expect(onSnoozeThread).toHaveBeenCalledExactlyOnceWith(
      "thread-one",
      new Date(2099, 1, 16, 13, 45).toISOString(),
    );
  });

  it("reaches Settle and each wake time from the overflow menu too", async () => {
    const onCompleteThread = vi.fn();
    const onSnoozeThread = vi.fn();
    render(
      <ThreadSnoozeProvider>
        <ThreadSnoozeHost />
        <ProjectThreadRows
          actions={{ onCompleteThread, onSnoozeThread, onPinThread: vi.fn() }}
          onSelectThread={vi.fn()}
          threads={[thread]}
        />
      </ThreadSnoozeProvider>,
    );

    const overflow = screen.getByRole("button", { name: "Thread actions" });
    await userEvent.click(overflow);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Settle thread" }));
    expect(onCompleteThread).toHaveBeenCalledWith("thread-one");

    await userEvent.click(overflow);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Snooze…" }));
    const chooser = await screen.findByRole("dialog", { name: "Snooze" });
    const first = within(chooser).getByRole("button", { name: /^In 1 hour/ });
    await waitFor(() => expect(first).toHaveFocus());
    await userEvent.click(within(chooser).getByRole("button", { name: "Close snooze" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Snooze" })).toBeNull());
    expect(onSnoozeThread).not.toHaveBeenCalled();

    await userEvent.click(overflow);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Snooze…" }));
    await userEvent.click(await screen.findByRole("button", { name: /^Tomorrow/ }));
    expect(onSnoozeThread).toHaveBeenCalledTimes(1);
    expect(Date.parse((onSnoozeThread.mock.calls[0] as [string, string])[1])).toBeGreaterThan(
      Date.now(),
    );
  });
});

describe("ProjectThreadRows display properties", () => {
  const carried = {
    ...thread,
    checkoutChip: { checkoutKind: "managed-worktree", label: "feature/x" },
    pullRequests: { items: [pullRequest(12, { state: "open" })], hiddenCount: 0 },
    updatedAt: new Date(Date.now() - 2 * 60 * 60_000).toISOString(),
  } as const;

  const projectsDefaults: SidebarRowPropertyVisibility = {
    project: false,
    branch: true,
    pullRequest: true,
    lastUpdated: true,
    status: true,
  };

  function renderRows(rowProperties: SidebarRowPropertyVisibility) {
    return render(
      <SidebarRowPropertiesContext.Provider value={rowProperties}>
        <ProjectThreadRows onSelectThread={vi.fn()} threads={[carried]} />
      </SidebarRowPropertiesContext.Provider>,
    );
  }

  it("shows the branch, pull request, age, and status a Projects row carries by default", () => {
    renderRows(projectsDefaults);

    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(within(row).getByText("#12")).toBeVisible();
    expect(within(row).getByText("feature/x")).toBeVisible();
    expect(within(row).getByText("2h")).toBeVisible();
    expect(row).toHaveAccessibleName(
      /^Controller foundation, feature\/x, pull request #12 open, Updated .+\d/,
    );
  });

  it("omits a hidden property without leaving a gap in its place", () => {
    renderRows({
      project: false,
      branch: false,
      pullRequest: false,
      lastUpdated: false,
      status: false,
    });

    const row = screen.getByRole("button", { name: /Controller foundation/ });
    expect(within(row).queryByText("#12")).toBeNull();
    expect(within(row).queryByText("feature/x")).toBeNull();
    expect(within(row).queryByText("2h")).toBeNull();
    expect(row.querySelector(".sidebar-navigation__thread-state")).toBeNull();
    expect(row).toHaveAccessibleName("Controller foundation");
    // Nothing is left in their place: the copy holds the title alone.
    expect(row.querySelector(".sidebar-navigation__thread-copy")?.children).toHaveLength(1);
  });

  it("keeps a snoozed row's wake time when Last updated is hidden", () => {
    render(
      <SidebarRowPropertiesContext.Provider value={{ ...projectsDefaults, lastUpdated: false }}>
        <ProjectThreadRows
          onSelectThread={vi.fn()}
          threads={[
            {
              ...carried,
              shelf: "snoozed",
              snooze: { until: "2099-01-01T00:00:00.000Z", at: "2026-07-21T12:00:00.000Z" },
              wakeLabel: "3d",
            },
          ]}
        />
      </SidebarRowPropertiesContext.Provider>,
    );

    const row = screen.getByRole("button", { name: /Controller foundation/ });
    // The timestamp is gone; the promise of when the thread returns is not.
    expect(within(row).queryByText("2h")).toBeNull();
    expect(within(row).getByText("3d")).toBeVisible();
  });

  it("keeps a hidden pull request reachable from the row's own info card", async () => {
    const user = userEvent.setup();
    const onOpenPullRequest = vi.fn();
    render(
      <SidebarRowPropertiesContext.Provider
        value={{
          project: false,
          branch: false,
          pullRequest: false,
          lastUpdated: true,
          status: true,
        }}
      >
        <ProjectThreadRows
          actions={{ onOpenPullRequest }}
          onSelectThread={vi.fn()}
          threads={[carried]}
        />
      </SidebarRowPropertiesContext.Provider>,
    );

    const row = screen.getByRole("button", { name: /Controller foundation/ });
    await user.hover(row);

    // Hiding the row's chip is not hiding the link: the card the row already
    // owns keeps the exact pull request and its destinations.
    const card = await findThreadDetails();
    expect(within(card).getByRole("group", { name: "Linked pull requests" })).toBeVisible();
    await user.click(within(card).getByRole("button", { name: /Open pull request #12/ }));
    expect(onOpenPullRequest).toHaveBeenCalledWith(expect.objectContaining({ number: 12 }));
  });
});

describe("coordinator threads in a thread row's menu", () => {
  async function openMenu(title: RegExp) {
    await userEvent.pointer({
      target: screen.getByRole("button", { name: title }),
      keys: "[MouseRight]",
    });
  }

  async function openMore() {
    await userEvent.hover(await screen.findByRole("menuitem", { name: "More" }));
  }

  it("offers Make coordinator on an ordinary thread and Stop coordinating on a coordinator", async () => {
    const onSetCoordinator = vi.fn();
    const { rerender } = render(
      <ProjectThreadRows
        actions={{ onSetCoordinator }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );
    await openMenu(/Controller foundation/);
    await openMore();
    expect(screen.queryByRole("menuitem", { name: "Stop coordinating" })).toBeNull();
    // Make coordinator offers the worker-level choice the New coordinator draft offers.
    await userEvent.hover(await screen.findByRole("menuitem", { name: "Make coordinator" }));
    await userEvent.click(
      await screen.findByRole("menuitem", {
        name: "This thread's level or lower",
      }),
    );
    expect(onSetCoordinator).toHaveBeenCalledWith("thread-one", true, undefined);

    await openMenu(/Controller foundation/);
    await openMore();
    await userEvent.hover(await screen.findByRole("menuitem", { name: "Make coordinator" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Full access" }));
    expect(onSetCoordinator).toHaveBeenLastCalledWith("thread-one", true, "full-access");

    rerender(
      <ProjectThreadRows
        actions={{ onSetCoordinator }}
        onSelectThread={vi.fn()}
        threads={[{ ...thread, coordinator: true }]}
      />,
    );
    await openMenu(/Controller foundation/);
    await openMore();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Stop coordinating" }));
    expect(onSetCoordinator).toHaveBeenLastCalledWith("thread-one", false);
  });

  it("offers Coordinator limits on a coordinator and on no other thread", async () => {
    const onEditCoordinatorBounds = vi.fn();
    const actions = { onSetCoordinator: vi.fn(), onEditCoordinatorBounds };
    const { rerender } = render(
      <ProjectThreadRows actions={actions} onSelectThread={vi.fn()} threads={[thread]} />,
    );
    await openMenu(/Controller foundation/);
    await openMore();
    await screen.findByRole("menuitem", { name: "Make coordinator" });
    expect(screen.queryByRole("menuitem", { name: "Coordinator limits…" })).toBeNull();
    await userEvent.keyboard("{Escape}{Escape}");

    rerender(
      <ProjectThreadRows
        actions={actions}
        onSelectThread={vi.fn()}
        threads={[{ ...thread, coordinator: true }]}
      />,
    );
    await openMenu(/Controller foundation/);
    await openMore();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Coordinator limits…" }));
    expect(onEditCoordinatorBounds).toHaveBeenCalledExactlyOnceWith("thread-one");
  });

  it("offers Projects & folders with Make coordinator, on a coordinator, and never on a worker or a planner", async () => {
    const onEditCoordinatorPlaces = vi.fn();
    const actions = { onSetCoordinator: vi.fn(), onEditCoordinatorPlaces };
    const { rerender } = render(
      <ProjectThreadRows actions={actions} onSelectThread={vi.fn()} threads={[thread]} />,
    );
    const item = { name: "Projects & folders…" };
    await openMenu(/Controller foundation/);
    await openMore();
    // On an ordinary thread it is part of making it a coordinator.
    await screen.findByRole("menuitem", { name: "Make coordinator" });
    expect(screen.queryByRole("menuitem", item)).toBeNull();
    await userEvent.hover(screen.getByRole("menuitem", { name: "Make coordinator" }));
    await userEvent.click(await screen.findByRole("menuitem", item));
    expect(onEditCoordinatorPlaces).toHaveBeenCalledExactlyOnceWith("thread-one");

    const show = (over: object) =>
      rerender(
        <ProjectThreadRows
          actions={actions}
          onSelectThread={vi.fn()}
          threads={[{ ...thread, ...over }]}
        />,
      );
    show({ coordinator: true });
    await openMenu(/Controller foundation/);
    await openMore();
    await userEvent.click(await screen.findByRole("menuitem", item));
    expect(onEditCoordinatorPlaces).toHaveBeenCalledTimes(2);
    expect(actions.onSetCoordinator).not.toHaveBeenCalled();

    expect(
      threadCoordinatorMenuOffers(
        { ...thread, coordinatorThreadId: "c" },
        { onEditCoordinatorPlaces },
      ),
    ).toBe(false);
    expect(
      threadCoordinatorMenuOffers(
        { ...thread, coordinator: true, planner: true },
        { onEditCoordinatorPlaces },
      ),
    ).toBe(false);
  });

  it("turns Wake when a message arrives on and off from its checked state", async () => {
    const onSetMessageWake = vi.fn();
    const { rerender } = render(
      <ProjectThreadRows
        actions={{ onSetMessageWake }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );
    await openMenu(/Controller foundation/);
    await openMore();
    const off = await screen.findByRole("menuitemcheckbox", {
      name: "Wake when a message arrives",
    });
    expect(off).toHaveAttribute("aria-checked", "false");
    await userEvent.click(off);
    expect(onSetMessageWake).toHaveBeenCalledWith("thread-one", true);

    rerender(
      <ProjectThreadRows
        actions={{ onSetMessageWake }}
        onSelectThread={vi.fn()}
        threads={[{ ...thread, messageWake: true }]}
      />,
    );
    await openMenu(/Controller foundation/);
    await openMore();
    const on = await screen.findByRole("menuitemcheckbox", { name: "Wake when a message arrives" });
    expect(on).toHaveAttribute("aria-checked", "true");
    await userEvent.click(on);
    expect(onSetMessageWake).toHaveBeenLastCalledWith("thread-one", false);
  });

  it("offers Wake when a message arrives on a Work row of a list that mixes Chat and Work, and not on its Chat rows", async () => {
    const chat = { onSetRestartContinuation: vi.fn() };
    const work = { onSetMessageWake: vi.fn(), onSetRestartContinuation: vi.fn() };
    render(
      <ProjectThreadRows
        actions={{ byMode: { chat, work, code: {} } }}
        onSelectThread={vi.fn()}
        threads={[
          { ...thread, mode: "work", threadId: "work-one", title: "Work brief" },
          { ...thread, mode: "chat", threadId: "chat-one", title: "Chat question" },
        ]}
      />,
    );
    await openMenu(/Work brief/);
    await openMore();
    await userEvent.click(
      await screen.findByRole("menuitemcheckbox", { name: "Wake when a message arrives" }),
    );
    expect(work.onSetMessageWake).toHaveBeenCalledExactlyOnceWith("work-one", true);

    await openMenu(/Chat question/);
    await openMore();
    await screen.findByRole("menuitemcheckbox", { name: "Continue after restart" });
    expect(
      screen.queryByRole("menuitemcheckbox", { name: "Wake when a message arrives" }),
    ).toBeNull();
  });

  it("offers Coordinate on a thread a coordinator can take, and hands back a directed one", async () => {
    const actions = {
      onSetCoordinator: vi.fn(),
      onEditCoordinatorPlaces: vi.fn(),
      onCoordinateThreads: vi.fn(),
      onHandBackThreads: vi.fn(),
      onSetCoordinatorWake: vi.fn(),
    };
    const list = (row: Parameters<typeof ProjectThreadRows>[0]["threads"][number]) => (
      <ProjectThreadRows actions={actions} onSelectThread={vi.fn()} threads={[row]} />
    );
    const { rerender } = render(list({ ...thread, coordinatable: true }));
    await openMenu(/Controller foundation/);
    await openMore();
    expect(screen.queryByRole("menuitem", { name: "Hand back" })).toBeNull();
    await userEvent.click(await screen.findByRole("menuitem", { name: "Coordinate…" }));
    expect(actions.onCoordinateThreads).toHaveBeenCalledExactlyOnceWith(["thread-one"]);

    rerender(list({ ...thread, directorThreadId: "lead", directorTitle: "Release train" }));
    expect(
      screen.getByRole("button", { name: /Controller foundation.*Coordinator: Release train/ }),
    ).toBeVisible();
    await openMenu(/Controller foundation/);
    await openMore();
    expect(screen.queryByRole("menuitem", { name: "Coordinate…" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Make coordinator" })).toBeNull();
    const wake = await screen.findByRole("menuitemcheckbox", { name: "Wake automatically" });
    expect(wake).toHaveAttribute("aria-checked", "false");
    await userEvent.click(await screen.findByRole("menuitem", { name: "Hand back" }));
    expect(actions.onHandBackThreads).toHaveBeenCalledExactlyOnceWith(["thread-one"]);

    // An ordinary thread without a coordinator in its Project gets no dead item.
    rerender(list(thread));
    await openMenu(/Controller foundation/);
    await openMore();
    await screen.findByRole("menuitem", { name: "Make coordinator" });
    expect(screen.queryByRole("menuitem", { name: "Coordinate…" })).toBeNull();
  });

  it("offers a worker Wake for coordinator in place of the coordinator role", async () => {
    const onSetCoordinator = vi.fn();
    const onSetCoordinatorWake = vi.fn();
    const worker = { ...thread, coordinatorThreadId: "coordinator-one" };
    const { rerender } = render(
      <ProjectThreadRows
        actions={{ onSetCoordinator, onSetCoordinatorWake }}
        onSelectThread={vi.fn()}
        threads={[worker]}
      />,
    );
    await openMenu(/Controller foundation/);
    await openMore();
    expect(screen.queryByRole("menuitem", { name: "Make coordinator" })).toBeNull();
    const wake = await screen.findByRole("menuitemcheckbox", { name: "Wake for coordinator" });
    expect(wake).toHaveAttribute("aria-checked", "true");
    await userEvent.click(wake);
    expect(onSetCoordinatorWake).toHaveBeenCalledWith("thread-one", false);

    rerender(
      <ProjectThreadRows
        actions={{ onSetCoordinator, onSetCoordinatorWake }}
        onSelectThread={vi.fn()}
        threads={[{ ...worker, coordinatorWakeOff: true }]}
      />,
    );
    await openMenu(/Controller foundation/);
    await openMore();
    expect(
      await screen.findByRole("menuitemcheckbox", { name: "Wake for coordinator" }),
    ).toHaveAttribute("aria-checked", "false");
  });

  it("offers no coordinator role item on the designated planner, whose role follows its designation", async () => {
    render(
      <ProjectThreadRows
        actions={{ onSetCoordinator: vi.fn(), onSetMessageWake: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[{ ...thread, coordinator: true, planner: true }]}
      />,
    );
    await openMenu(/Controller foundation/);
    await openMore();
    await screen.findByRole("menuitemcheckbox", { name: "Wake when a message arrives" });
    expect(screen.queryByRole("menuitem", { name: "Stop coordinating" })).toBeNull();
    expect(screen.queryByRole("menuitem", { name: "Make coordinator" })).toBeNull();
  });

  it("never offers Wake for coordinator on a thread that no coordinator started", async () => {
    render(
      <ProjectThreadRows
        actions={{ onSetCoordinator: vi.fn(), onSetCoordinatorWake: vi.fn() }}
        onSelectThread={vi.fn()}
        threads={[thread]}
      />,
    );
    await openMenu(/Controller foundation/);
    await openMore();
    await screen.findByRole("menuitem", { name: "Make coordinator" });
    expect(screen.queryByRole("menuitemcheckbox", { name: "Wake for coordinator" })).toBeNull();
  });
});

describe("coordinators in a Project's thread list", () => {
  const coordinator = { threadId: "coordinator", title: "Backlog", coordinator: true };
  const working = {
    threadId: "worker-working",
    title: "Fix the flaky test",
    coordinatorThreadId: "coordinator",
    activity: "working" as const,
  };
  const asking = {
    threadId: "worker-asking",
    title: "Bump the parser",
    coordinatorThreadId: "coordinator",
    activity: "attention" as const,
  };
  const ordinary = { threadId: "ordinary", title: "Write the docs" };
  const orphan = { threadId: "orphan", title: "Old worker", coordinatorThreadId: "gone" };

  function renderList() {
    return render(
      <ProjectThreadList
        groupCoordinators
        onSelectThread={vi.fn()}
        threads={[ordinary, working, coordinator, asking, orphan]}
      />,
    );
  }

  it("lists coordinators first with their workers beneath them and only there", () => {
    sessionStorage.clear();
    renderList();
    const section = screen.getByRole("group", { name: "Coordinators" });
    const ids = (root: ParentNode) =>
      [...root.querySelectorAll<HTMLElement>("[data-thread-id]")].map(
        (row) => row.dataset.threadId,
      );
    expect(ids(section)).toEqual(["coordinator", "worker-working", "worker-asking"]);
    // A worker appears once; one whose coordinator is not listed stays an
    // ordinary row rather than disappearing.
    expect(ids(document)).toEqual([
      "coordinator",
      "worker-working",
      "worker-asking",
      "ordinary",
      "orphan",
    ]);
    expect(
      within(section).getByRole("img", { name: "Coordinator" }).closest("[data-thread-id]"),
    ).toHaveAttribute("data-thread-id", "coordinator");
  });

  it("folds a coordinator's workers, reports what they are doing, and remembers the fold", async () => {
    sessionStorage.clear();
    const { unmount } = renderList();
    const fold = screen.getByRole("button", { name: "Hide workers of Backlog" });
    expect(fold).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(fold);

    expect(screen.getByRole("button", { name: "Show workers of Backlog" })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(screen.queryByRole("button", { name: /Fix the flaky test/ })).toBeNull();
    expect(screen.getByRole("img", { name: "Backlog: 1 needs you, 1 working" })).toBeVisible();

    unmount();
    renderList();
    expect(screen.getByRole("button", { name: "Show workers of Backlog" })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Bump the parser/ })).toBeNull();
    sessionStorage.clear();
  });

  it("marks a listed worker with the worker mark, named for its coordinator", () => {
    sessionStorage.clear();
    render(
      <ProjectThreadList
        groupCoordinators
        onSelectThread={vi.fn()}
        threads={[coordinator, { ...working, activity: "idle", coordinatorTitle: "Backlog" }]}
      />,
    );
    const mark = screen.getByRole("img", { name: "Worker of Backlog" });
    expect(mark.closest("[data-thread-id]")).toHaveAttribute("data-thread-id", "worker-working");
    sessionStorage.clear();
  });

  it("lists only the coordinator when its workers are hidden, and still counts every request", () => {
    sessionStorage.clear();
    render(
      <ProjectThreadList
        groupCoordinators
        onSelectThread={vi.fn()}
        threads={[{ ...coordinator, hiddenWorkers: { working: 2, attention: 1 } }]}
      />,
    );
    expect(document.querySelectorAll("[data-thread-id]")).toHaveLength(1);
    const counts = screen.getByRole("img", { name: "Backlog: 1 needs you, 2 working" });
    expect(counts).toBeVisible();
    // Inside the row, beside its title. Drawn after the row they pushed its
    // time and menu out of the column every other row's stand in.
    expect(counts.closest("[data-thread-id]")).toHaveAttribute("data-thread-id", "coordinator");
    expect(
      screen.getByRole("button", { name: "Workers of Backlog are in its thread" }),
    ).toBeDisabled();
    sessionStorage.clear();
  });

  it("does not list a hidden worker because it is open", () => {
    sessionStorage.clear();
    const { threads: listed } = sidebarThreadsWithWorkers([coordinator, working], undefined);
    render(
      <ProjectThreadList
        activeThreadId="worker-working"
        groupCoordinators
        onSelectThread={vi.fn()}
        openThreadIds={["worker-working"]}
        threads={listed}
      />,
    );
    expect(document.querySelector("[data-thread-id='worker-working']")).toBeNull();
    sessionStorage.clear();
  });

  it("nests a coordinator's and a worker's follow-up children under them, never as top-level rows", () => {
    sessionStorage.clear();
    const coordChild = {
      threadId: "coord-child",
      title: "Research the parser",
      checkoutChip: { checkoutKind: "managed-worktree" as const, label: "research-parser" },
    };
    const workerChild = { threadId: "worker-child", title: "Check the fixtures" };
    render(
      <FollowUpLineageContext
        value={
          new Map([
            ["coord-child", "coordinator"],
            ["worker-child", "worker-working"],
            ["coordinator", "ordinary"],
            ["worker-working", "ordinary"],
          ])
        }
      >
        <ProjectThreadList
          groupCoordinators
          onSelectThread={vi.fn()}
          threads={[ordinary, working, coordinator, asking, orphan, coordChild, workerChild]}
        />
      </FollowUpLineageContext>,
    );
    const section = screen.getByRole("group", { name: "Coordinators" });
    const ids = (root: ParentNode) =>
      [...root.querySelectorAll<HTMLElement>("[data-thread-id]")].map(
        (row) => row.dataset.threadId,
      );
    // The coordinator's own child sits between its row and its counted
    // workers; the worker's child rides inside the worker rows. Neither is a
    // managed worker and neither is repeated at the top level.
    expect(ids(section)).toEqual([
      "coordinator",
      "coord-child",
      "worker-working",
      "worker-child",
      "worker-asking",
    ]);
    expect(ids(document)).toEqual([
      "coordinator",
      "coord-child",
      "worker-working",
      "worker-child",
      "worker-asking",
      "ordinary",
      "orphan",
    ]);
    sessionStorage.clear();
  });

  it("keeps a large coordinator's workers one measured list when one of them started a side task", () => {
    sessionStorage.clear();
    const workers = Array.from({ length: 45 }, (_, index) => ({
      ...working,
      threadId: `worker-${String(index)}`,
    }));
    const viewport = document.createElement("div");
    viewport.style.overflowY = "auto";
    document.body.append(viewport);
    Object.defineProperty(viewport, "clientHeight", { value: 160 });
    const offsetHeight = vi
      .spyOn(HTMLElement.prototype, "offsetHeight", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this === viewport ? 160 : this.hasAttribute("data-index") ? 32 : 0;
      });
    try {
      render(
        <FollowUpLineageContext value={new Map([["worker-child", "worker-0"]])}>
          <ProjectThreadList
            groupCoordinators
            onSelectThread={vi.fn()}
            threads={[
              coordinator,
              ...workers,
              { threadId: "worker-child", title: "Check the fixtures" },
            ]}
          />
        </FollowUpLineageContext>,
        { container: viewport },
      );
      expect(viewport.querySelectorAll(".project-threads__virtual-list")).toHaveLength(1);
      const drawn = [...viewport.querySelectorAll<HTMLElement>("[data-index]")];
      expect(drawn.length).toBeGreaterThan(2);
      expect(drawn.length).toBeLessThan(workers.length);
      // The side task rides in that list, right after the worker that started it.
      const ids = drawn.map(
        (row) => row.querySelector<HTMLElement>("[data-thread-id]")?.dataset.threadId,
      );
      expect(ids.slice(0, 3)).toEqual(["worker-0", "worker-child", "worker-1"]);
      // Only its row takes the extra step in.
      expect(
        drawn.map((row) => row.querySelector("[style*='margin']") !== null).slice(0, 3),
      ).toEqual([false, true, false]);
    } finally {
      offsetHeight.mockRestore();
      viewport.remove();
    }
    sessionStorage.clear();
  });
});

describe("A thread row's short age", () => {
  const now = new Date(2026, 10, 14, 12, 0, 0).getTime();
  const ago = (ms: number) => new Date(now - ms).toISOString();
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;

  it("reads now under a minute and never rounds a minute up to the next unit", () => {
    expect(threadRowShortAge(ago(59_000), now)).toBe("now");
    expect(threadRowShortAge(ago(MINUTE), now)).toBe("1m");
    expect(threadRowShortAge(ago(59 * MINUTE + 40_000), now)).toBe("59m");
    expect(threadRowShortAge(ago(HOUR), now)).toBe("1h");
    expect(threadRowShortAge(ago(23 * HOUR + 50 * MINUTE), now)).toBe("23h");
  });

  it("counts days to six, then weeks, then years, never past three characters", () => {
    expect(threadRowShortAge(ago(DAY), now)).toBe("1d");
    expect(threadRowShortAge(ago(6 * DAY + 23 * HOUR), now)).toBe("6d");
    expect(threadRowShortAge(ago(7 * DAY), now)).toBe("1w");
    expect(threadRowShortAge(ago(34 * DAY), now)).toBe("4w");
    expect(threadRowShortAge(ago(70 * DAY), now)).toBe("10w");
    expect(threadRowShortAge(ago(364 * DAY), now)).toBe("52w");
    expect(threadRowShortAge(ago(800 * DAY), now)).toBe("2y");
  });

  it("carries the full date and time as the row's tooltip", () => {
    const updatedAt = ago(3 * DAY);
    const fact = threadRowAgeFact({ updatedAt }, true, now);
    expect(fact?.label).toBe("3d");
    expect(fact?.title).toBe(
      `Updated ${new Date(updatedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`,
    );
  });

  it("is absent while Last updated is hidden", () => {
    expect(threadRowAgeFact({ updatedAt: ago(DAY) }, false, now)).toBeUndefined();
  });

  it("marks a snoozed thread's time as when it wakes, not how long ago it moved", () => {
    const until = new Date(2026, 11, 15, 9).toISOString();
    const fact = threadRowAgeFact({ wakeLabel: "3h", snooze: { until } }, false, now, "24h");
    expect(fact).toEqual({
      label: "3h",
      title: expect.stringMatching(/^Wakes .*09:00/),
      wakes: true,
    });
    expect(
      threadRowAgeFact(
        { wakeLabel: "Indefinitely", snooze: { until: INDEFINITE_SNOOZE_UNTIL } },
        false,
        now,
      ),
    ).toEqual({ label: "Indefinitely", title: "Snoozed indefinitely", wakes: true });
    expect(threadRowAgeFact({ updatedAt: ago(DAY) }, true, now)?.wakes).toBeUndefined();
  });
});
