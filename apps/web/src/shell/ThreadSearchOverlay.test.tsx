import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ThreadSearchOverlay } from "./ThreadSearchOverlay";
import type { ThreadSearchThread } from "./threadSearchViewModel";

const threadSearchStyles = readFileSync(
  resolve(process.cwd(), "src/styles/thread-search.css"),
  "utf8",
);

const projects = [{ id: "p1", name: "Octant" }];

function thread(overrides: Partial<ThreadSearchThread> & { threadId: string }): ThreadSearchThread {
  return { mode: "chat", title: "Untitled", lifecycle: "active", ...overrides };
}

const threads: ReadonlyArray<ThreadSearchThread> = [
  thread({ threadId: "t1", title: "Release checklist", projectId: "p1" }),
  thread({ threadId: "t2", title: "Release notes" }),
  thread({ threadId: "t3", title: "Release archive", lifecycle: "archived" }),
  thread({ threadId: "t4", mode: "code", title: "Release branch" }),
];

function renderOverlay(overrides: Partial<Parameters<typeof ThreadSearchOverlay>[0]> = {}) {
  const onClose = vi.fn();
  const onOpenThread = vi.fn();
  render(
    <ThreadSearchOverlay
      onClose={onClose}
      onOpenThread={onOpenThread}
      projects={projects}
      threads={threads}
      {...overrides}
    />,
  );
  return { onClose, onOpenThread };
}

describe("ThreadSearchOverlay", () => {
  it("opens focused on a single search field without a mode filter", async () => {
    renderOverlay();

    const field = screen.getByRole("combobox", { name: "Search threads" });
    await waitFor(() => expect(field).toHaveFocus());
    expect(screen.getByRole("dialog", { name: "Search threads" })).toBeVisible();
    expect(screen.getByRole("listbox", { name: "Thread results" })).toBeVisible();
    expect(screen.queryByLabelText("Modes to search")).toBeNull();
    expect(
      screen.getByText(
        "Searches titles, messages, attachment names, artifacts, and tool output in live and archived threads. Every word must appear. Quote a phrase to match it exactly.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("group", { name: "Threads" })).toBeVisible();
    expect(screen.getByText("Release checklist")).toBeVisible();
    // Said as the shared dialog's width, which a width of its own loses to:
    // the overlay opened at the 420px default.
    expect(threadSearchStyles).toMatch(
      /\.thread-search\s*\{[^}]*--octant-dialog-width:\s*var\(--oct-dialog-md\);[^}]*--octant-dialog-height:/s,
    );
    expect(threadSearchStyles).not.toMatch(/\.thread-search\s*\{[^}]*\bwidth:\s*min\(/s);
  });

  it("labels tool output and opens its operation without showing a mode", async () => {
    const user = userEvent.setup();
    const { onOpenThread } = renderOverlay({
      initialQuery: "release",
      contentHits: [
        // The host also matched this listed thread's title; it shows once.
        {
          mode: "chat",
          threadId: "t1",
          title: "Release checklist",
          lifecycle: "active",
          field: "title",
          snippet: "Release checklist",
        },
        {
          mode: "code",
          threadId: "c9",
          projectId: "p1",
          title: "CI",
          lifecycle: "active",
          turnId: "op1",
          field: "tool",
          snippet: "release.yml failed",
        },
      ],
    });

    expect(screen.queryByText(/^(All|Chat|Work|Code)$/)).toBeNull();
    expect(screen.getAllByRole("option", { name: /Release checklist/ })).toHaveLength(1);
    const tool = screen.getByRole("option", { name: /CI/ });
    expect(tool).toHaveTextContent("Tool output");
    expect(tool).toHaveTextContent("Octant");

    await user.click(tool);
    expect(onOpenThread).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: "code",
        threadId: "c9",
        projectId: "p1",
        turnId: "op1",
        field: "tool",
      }),
    );
  });

  it("finds a coordinator's worker and marks it as that coordinator's worker", async () => {
    renderOverlay({
      threads: [
        thread({ threadId: "w1", mode: "code", title: "Release fix", workerOf: "Backlog" }),
        thread({ threadId: "t5", mode: "code", title: "Release docs" }),
      ],
    });
    const worker = (await screen.findByText("Release fix")).closest("[role=option]");
    expect(worker).not.toBeNull();
    expect(
      within(worker as HTMLElement).getByRole("img", { name: "Worker of Backlog" }),
    ).toBeVisible();
    const ordinary = screen.getByText("Release docs").closest("[role=option]");
    expect(within(ordinary as HTMLElement).queryByRole("img")).toBeNull();
  });

  it("offers existing shell actions as compact quick actions", async () => {
    const user = userEvent.setup();
    const onNewThread = vi.fn();
    const onNewProject = vi.fn();
    const onOpenSettings = vi.fn();
    const { onClose } = renderOverlay({ onNewThread, onNewProject, onOpenSettings });

    expect(screen.getByRole("group", { name: "Quick actions" })).toBeVisible();
    expect(threadSearchStyles).toMatch(
      /\.thread-search__quick-actions \.thread-search__quick-action\s*\{[^}]*display:\s*flex;[^}]*justify-content:\s*flex-start;/s,
    );
    expect(screen.queryByRole("button", { name: "New chat" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "New thread" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(onNewThread).toHaveBeenCalledOnce();

    expect(screen.getByRole("button", { name: "Add Project" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Settings" })).toBeVisible();
  });

  it("lists every kind together with its folder label", async () => {
    const user = userEvent.setup();
    renderOverlay({
      threads: [...threads, thread({ threadId: "w1", mode: "work", title: "Release plan" })],
    });

    await user.type(screen.getByRole("combobox"), "release");

    const options = screen.getAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      "Release branchNo Project",
      "Release checklistOctant",
      "Release notesNo Project",
      "Release planNo Project",
      "Release archiveNo ProjectArchived",
    ]);
    // The Project's mark stands before its name; a thread with none is words alone.
    expect(options.map((option) => option.querySelector(".project-mark") !== null)).toEqual([
      false,
      true,
      false,
      false,
      false,
    ]);
  });

  it("lists a Work message match after the title matches and opens it at its turn", async () => {
    const user = userEvent.setup();
    const { onOpenThread } = renderOverlay({
      threads: [thread({ threadId: "t1", title: "Release brief" })],
      contentHits: [
        {
          mode: "work",
          threadId: "w2",
          title: "Quiet title",
          projectId: "p1",
          lifecycle: "active",
          turnId: "turn-7",
          snippet: "the release moved",
        },
      ],
    });

    await user.type(screen.getByRole("combobox"), "release");
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[1]).toHaveTextContent("Quiet title");
    expect(options[1]).toHaveTextContent("the release moved");
    await user.click(options[1] as HTMLElement);

    expect(onOpenThread).toHaveBeenCalledWith(
      expect.objectContaining({ mode: "work", threadId: "w2", turnId: "turn-7", projectId: "p1" }),
    );
  });

  it("opens on a query handed over from the sidebar filter and lists its hits", () => {
    renderOverlay({ initialQuery: "release" });

    expect(screen.getByRole("combobox")).toHaveValue("release");
    expect(screen.getAllByRole("option")).toHaveLength(4);
  });

  it("groups archived hits after live ones and marks them in words", async () => {
    const user = userEvent.setup();
    renderOverlay();

    await user.type(screen.getByRole("combobox"), "release");

    expect(screen.getByRole("group", { name: "Threads" })).toBeVisible();
    const archived = screen.getByRole("group", { name: "Archived" });
    expect(archived).toHaveTextContent("Archived");
    expect(screen.getByText("4 matching threads.")).toBeVisible();
  });

  it("moves the active option with the arrow keys and opens it with Enter", async () => {
    const user = userEvent.setup();
    const { onOpenThread } = renderOverlay();

    const field = screen.getByRole("combobox");
    await user.type(field, "release");
    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(field).toHaveAttribute("aria-activedescendant", "thread-search-option-3");
    expect(screen.getAllByRole("option")[3]).toHaveAttribute("aria-selected", "true");

    await user.keyboard("{Enter}");
    expect(onOpenThread).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: "t3", archived: true, folderLabel: "No Project" }),
    );
  });

  it("wraps arrow navigation and honours Home and End", async () => {
    const user = userEvent.setup();
    renderOverlay();

    const field = screen.getByRole("combobox");
    await user.type(field, "release");
    await user.keyboard("{ArrowUp}");
    expect(field).toHaveAttribute("aria-activedescendant", "thread-search-option-3");
    await user.keyboard("{Home}");
    expect(field).toHaveAttribute("aria-activedescendant", "thread-search-option-0");
    await user.keyboard("{End}");
    expect(field).toHaveAttribute("aria-activedescendant", "thread-search-option-3");
  });

  it("opens a clicked hit", async () => {
    const user = userEvent.setup();
    const { onOpenThread } = renderOverlay();

    await user.type(screen.getByRole("combobox"), "checklist");
    await user.click(screen.getAllByRole("option")[0] as HTMLElement);

    expect(onOpenThread).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: "t1", projectId: "p1" }),
    );
  });

  it("dismisses on Escape", async () => {
    const user = userEvent.setup();
    const { onClose } = renderOverlay();

    await waitFor(() => expect(screen.getByRole("combobox")).toHaveFocus());
    await user.keyboard("{Escape}");

    expect(onClose).toHaveBeenCalledOnce();
  });

  it("says so plainly when nothing matches", async () => {
    const user = userEvent.setup();
    renderOverlay();

    await user.type(screen.getByRole("combobox"), "nothing here");

    expect(screen.getByText("No matching threads.")).toBeVisible();
    expect(screen.queryAllByRole("option")).toHaveLength(0);
  });

  it("never reports a refused archived listing as no matching threads", async () => {
    const user = userEvent.setup();
    renderOverlay({ archivedListing: "unavailable" });

    await user.type(screen.getByRole("combobox"), "nothing here");

    expect(
      screen.getByText("No matching live threads; archived threads are unavailable."),
    ).toBeVisible();
    expect(screen.queryByText("No matching threads.")).toBeNull();
  });

  it("keeps archived results visible when another archive is unavailable", () => {
    renderOverlay({ archivedListing: "unavailable", initialQuery: "release" });

    expect(screen.getByRole("group", { name: "Archived" })).toHaveTextContent("Release archive");
    expect(screen.getByText(/Some archived threads are unavailable/)).toBeVisible();
  });

  it("never reports a refused message search as a complete empty match", async () => {
    const user = userEvent.setup();
    renderOverlay({ contentListing: "unavailable" });

    await user.type(screen.getByRole("combobox"), "nothing here");

    expect(screen.getByText("No matching threads; message search is unavailable.")).toBeVisible();
    expect(screen.getByText(/only listed thread titles are matched/)).toBeVisible();
    expect(screen.queryByText("No matching threads.")).toBeNull();
  });

  it("never reports a refused host thread list as a complete empty match", async () => {
    const user = userEvent.setup();
    renderOverlay({ listing: "unavailable", threads: [] });

    await user.type(screen.getByRole("combobox"), "nothing here");

    expect(
      screen.getByText("No matching threads; this computer's thread list is unavailable."),
    ).toBeVisible();
    expect(screen.queryByText("No matching threads.")).toBeNull();
  });

  it("waits for the host thread list before reporting a complete empty match", async () => {
    const user = userEvent.setup();
    renderOverlay({ listing: "loading", threads: [] });

    await user.type(screen.getByRole("combobox"), "nothing here");

    expect(
      screen.getByText("No matching threads yet; more results are still loading."),
    ).toBeVisible();
    expect(screen.queryByText("No matching threads.")).toBeNull();
  });

  it("warns in words when the host thread list is not fully loaded", () => {
    renderOverlay({ listing: "loading" });

    expect(
      screen.getByText("Threads are still loading, so these results may be incomplete."),
    ).toBeVisible();
  });

  it("warns when a thread list is unavailable without hiding other results", () => {
    renderOverlay({ listing: "unavailable" });

    expect(screen.getByText("Release notes")).toBeVisible();
    expect(
      screen.getByText("A thread list is unavailable, so these results may be incomplete."),
    ).toBeVisible();
  });
});
