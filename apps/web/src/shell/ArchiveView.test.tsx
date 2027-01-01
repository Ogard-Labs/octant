import { decodeThreadWithoutFolder } from "@octant/contracts/folderless-threads";
import { decodeProjectId } from "@octant/contracts/projects";
import { decodeProviderInstanceId, decodeProviderModelId } from "@octant/contracts/providers";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { ArchivedThreadEntry } from "./archivedThreads";
import { ArchiveView } from "./ArchiveView";

const projectId = decodeProjectId("10000000-0000-4000-8000-000000000001");

function archivedFolderlessThread() {
  return decodeThreadWithoutFolder({
    id: "20000000-0000-4000-8000-000000000001",
    projectId,
    title: "Archived conversation",
    lifecycle: "archived",
    providerInstanceId: decodeProviderInstanceId("30000000-0000-4000-8000-000000000001"),
    modelId: decodeProviderModelId("fixture-model"),
    researchEnabled: false,
    researchRouting: "automatic",
    personalityInstructions: "Be precise.",
    version: 1,
    createdAt: "2026-08-01T10:00:00.000Z",
    updatedAt: "2026-08-03T10:00:00.000Z",
  });
}

const archivedCheckoutThread = {
  id: "40000000-0000-4000-8000-000000000001",
  projectId: String(projectId),
  title: "Archived implementation",
  updatedAt: "2026-08-02T10:00:00.000Z",
} as never;

const archivedFolderThread = {
  id: "50000000-0000-4000-8000-000000000001",
  title: "Archived brief",
  updatedAt: "2026-08-01T10:00:00.000Z",
} as never;

const codeEntry: ArchivedThreadEntry = {
  mode: "code",
  projectId: String(projectId),
  threadId: "40000000-0000-4000-8000-000000000001",
  title: "Archived implementation",
  updatedAt: "2026-08-02T10:00:00.000Z",
};

const unfiledWorkEntry: ArchivedThreadEntry = {
  mode: "work",
  threadId: "50000000-0000-4000-8000-000000000001",
  title: "Archived brief",
  updatedAt: "2026-08-01T10:00:00.000Z",
};

describe("ArchiveView", () => {
  it("reads its newest page again when a thread leaves the lists", async () => {
    const archivedThreads = vi
      .fn()
      .mockResolvedValueOnce({ threads: [] })
      .mockResolvedValue({ threads: [archivedCheckoutThread] });
    const page = (revision: string) => (
      <ArchiveView
        checkoutThreadClient={reader}
        onOpenThread={vi.fn()}
        projects={[]}
        revision={revision}
      />
    );
    const reader = { archivedThreads };
    const { rerender } = render(page("a b"));
    await waitFor(() => expect(archivedThreads).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Archived implementation")).not.toBeInTheDocument();

    rerender(page("a"));
    expect(await screen.findByText("Archived implementation")).toBeVisible();
  });

  it("lists archived threads from every mode and filters them by Project", async () => {
    const user = userEvent.setup();
    render(
      <ArchiveView
        folderlessThreadClient={{
          archivedThreads: vi.fn(async () => ({ threads: [archivedFolderlessThread()] })),
        }}
        checkoutThreadClient={{
          archivedThreads: vi.fn(async () => ({ threads: [archivedCheckoutThread] })),
        }}
        folderArchiveClient={{
          archivedThreads: vi.fn(async () => ({ threads: [archivedFolderThread] })),
        }}
        onOpenThread={vi.fn()}
        projects={[
          { id: String(projectId), name: "Octant" },
          { id: "10000000-0000-4000-8000-000000000002", name: "Site" },
        ]}
      />,
    );

    expect(await screen.findByRole("button", { name: /Archived conversation/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Archived implementation/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Archived brief/ })).toBeVisible();
    expect(screen.queryByText(/^(Chat|Work|Code)$/)).toBeNull();
    // A row names its Project behind the Project's mark; a thread in none names no mark.
    const markOf = (name: RegExp) =>
      screen.getByRole("button", { name }).querySelector(".project-mark");
    expect(markOf(/Archived implementation/)).toHaveAttribute("data-scene");
    expect(markOf(/Archived brief/)).toBeNull();

    const choose = async (project: string) => {
      await user.click(screen.getByRole("button", { name: /^Filter/ }));
      await user.click(await screen.findByRole("menuitemradio", { name: project }));
      await user.keyboard("{Escape}");
    };
    await choose("Octant");
    expect(screen.getByRole("button", { name: "Filter, 1 active" })).toBeVisible();
    expect(screen.getByRole("button", { name: /Archived conversation/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Archived implementation/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Archived brief/ })).not.toBeInTheDocument();

    // A Project with no archived thread says so without claiming the archive is empty.
    await choose("Site");
    expect(screen.getByText("No match")).toBeVisible();
    expect(screen.getByText("No archived threads belong to this Project.")).toBeVisible();
    expect(screen.queryByText("Nothing archived")).not.toBeInTheDocument();
  });

  it("says when each thread was archived and finds one by its title or its Project", async () => {
    const user = userEvent.setup();
    render(
      <ArchiveView
        checkoutThreadClient={{
          archivedThreads: vi.fn(async () => ({ threads: [archivedCheckoutThread] })),
        }}
        folderArchiveClient={{
          archivedThreads: vi.fn(async () => ({ threads: [archivedFolderThread] })),
        }}
        onOpenThread={vi.fn()}
        projects={[{ id: String(projectId), name: "Octant" }]}
      />,
    );
    const code = await screen.findByRole("button", { name: /Archived implementation/ });
    expect(code).toHaveTextContent(/OctantArchived .+ ago/);
    expect(code.querySelector("time")).toHaveAttribute("title", expect.stringMatching(/2026/));

    const search = screen.getByRole("searchbox", { name: "Search archived threads" });
    await user.type(search, "octa");
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    await user.clear(search);
    await user.type(search, "brief");
    expect(screen.getByRole("listitem")).toHaveTextContent("Archived brief");
    await user.type(search, " nothing");
    expect(screen.getByText("No archived threads match the search.")).toBeVisible();
    // The search stays, as the way out of its own result.
    expect(search).toBeVisible();
  });

  it("shows only the empty line while nothing is archived, with no filter to frame it", async () => {
    render(
      <ArchiveView
        folderlessThreadClient={{ archivedThreads: vi.fn(async () => ({ threads: [] })) }}
        onOpenThread={vi.fn()}
        projects={[{ id: String(projectId), name: "Octant" }]}
      />,
    );

    expect(await screen.findByText("Nothing archived")).toBeVisible();
    expect(
      screen.getByText(/Projects and threads you archive.*until you restore them/),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Filter/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();
  });

  it("holds the list's place in outline while the archive loads, with no filter yet", () => {
    render(
      <ArchiveView
        folderlessThreadClient={{ archivedThreads: vi.fn(() => new Promise<never>(() => {})) }}
        onOpenThread={vi.fn()}
        projects={[{ id: String(projectId), name: "Octant" }]}
      />,
    );

    expect(screen.getByRole("status", { name: "Loading archive" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Filter/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Nothing archived")).not.toBeInTheDocument();
  });

  it("says the archive could not be read, not that nothing is archived, when its reads fail", async () => {
    render(
      <ArchiveView
        folderlessThreadClient={{ archivedThreads: vi.fn(async () => ({ threads: [] })) }}
        checkoutThreadClient={{
          archivedThreads: vi.fn(async () => Promise.reject(new Error("offline"))),
        }}
        folderArchiveClient={{
          archivedThreads: vi.fn(async () => Promise.reject(new Error("offline"))),
        }}
        onOpenThread={vi.fn()}
        projects={[]}
      />,
    );

    expect(await screen.findByText("Archive unavailable")).toBeVisible();
    expect(screen.getByText("Some of the archive could not be read for now.")).toBeVisible();
    expect(screen.queryByText("Nothing archived")).not.toBeInTheDocument();
  });

  it("opens an archived thread through the caller's authoritative route", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    render(
      <ArchiveView
        folderlessThreadClient={{ archivedThreads: vi.fn(async () => ({ threads: [] })) }}
        checkoutThreadClient={{
          archivedThreads: vi.fn(async () => ({ threads: [archivedCheckoutThread] })),
        }}
        onOpenThread={onOpenThread}
        projects={[{ id: String(projectId), name: "Octant" }]}
      />,
    );

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Archived implementation/ })).toBeVisible(),
    );
    await user.click(screen.getByRole("button", { name: /Archived implementation/ }));
    expect(onOpenThread).toHaveBeenCalledWith(codeEntry);
  });

  it("lists archived Projects above the threads, each with Restore", async () => {
    const user = userEvent.setup();
    const onRestoreProject = vi.fn(async () => true);
    const archivedThreads = async () => ({ threads: [] });
    render(
      <ArchiveView
        archivedProjects={[{ id: "10000000-0000-4000-8000-000000000002", name: "harbor" }]}
        checkoutThreadClient={{ archivedThreads }}
        onOpenThread={vi.fn()}
        onRestoreProject={onRestoreProject}
        projects={[]}
      />,
    );
    const list = await screen.findByRole("list", { name: "Archived Projects" });
    expect(within(list).getByText("harbor")).toBeVisible();
    expect(screen.queryByText("Nothing archived")).toBeNull();
    await user.click(within(list).getByRole("button", { name: "Restore harbor" }));
    expect(onRestoreProject).toHaveBeenCalledWith("10000000-0000-4000-8000-000000000002");
  });

  it("restores a row with its own button, drops it once the host accepts, and keeps one the host refuses", async () => {
    const user = userEvent.setup();
    const onOpenThread = vi.fn();
    let undoCode = () => {};
    const onRestoreThread = vi.fn(async (entry: ArchivedThreadEntry, onUndone: () => void) => {
      if (entry.mode === "code") undoCode = onUndone;
      return entry.mode === "code";
    });
    render(
      <ArchiveView
        folderlessThreadClient={{ archivedThreads: vi.fn(async () => ({ threads: [] })) }}
        checkoutThreadClient={{
          archivedThreads: vi.fn(async () => ({ threads: [archivedCheckoutThread] })),
        }}
        folderArchiveClient={{
          archivedThreads: vi.fn(async () => ({
            threads: [{ ...(archivedFolderThread as object), completionConfirmed: true } as never],
          })),
        }}
        onOpenThread={onOpenThread}
        onRestoreThread={onRestoreThread}
        projects={[{ id: String(projectId), name: "Octant" }]}
      />,
    );

    await user.click(
      await screen.findByRole("button", { name: "Restore Archived implementation" }),
    );
    expect(onRestoreThread).toHaveBeenCalledWith(codeEntry, expect.any(Function));
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Restore Archived implementation" }),
      ).not.toBeInTheDocument(),
    );
    // Its Undo archived it again, so it is back on the page.
    act(() => undoCode());
    expect(
      await screen.findByRole("button", { name: "Restore Archived implementation" }),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Restore Archived brief" }));
    // A Work task marked Done says so, so its Undo can mark it Done again.
    expect(onRestoreThread).toHaveBeenLastCalledWith(
      { ...unfiledWorkEntry, workDone: true },
      expect.any(Function),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Restore Archived brief" })).toBeEnabled(),
    );
    // Restore is its own button; the row still opens the thread to read.
    expect(onOpenThread).not.toHaveBeenCalled();
  });

  it("loads older archived threads on request and asks for the next page by its cursor", async () => {
    const user = userEvent.setup();
    const archivedThreads = vi
      .fn()
      .mockResolvedValueOnce({ threads: [archivedCheckoutThread], nextCursor: "cursor-1" })
      .mockResolvedValueOnce({
        threads: [
          {
            id: "40000000-0000-4000-8000-000000000002",
            projectId: String(projectId),
            title: "Older implementation",
            updatedAt: "2026-07-01T10:00:00.000Z",
          },
        ],
      });
    render(
      <ArchiveView
        folderlessThreadClient={{ archivedThreads: vi.fn(async () => ({ threads: [] })) }}
        checkoutThreadClient={{ archivedThreads }}
        onOpenThread={vi.fn()}
        projects={[{ id: String(projectId), name: "Octant" }]}
      />,
    );

    expect(await screen.findByRole("button", { name: /Archived implementation/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Older implementation/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show older" }));

    expect(await screen.findByRole("button", { name: /Older implementation/ })).toBeVisible();
    expect(archivedThreads).toHaveBeenLastCalledWith({ before: "cursor-1", limit: 50 });
    expect(screen.queryByRole("button", { name: "Show older" })).not.toBeInTheDocument();
  });

  it("pages archived text threads from the host's archive read, the next page by its cursor", async () => {
    const user = userEvent.setup();
    const archivedThreads = vi
      .fn()
      .mockResolvedValueOnce({ threads: [archivedFolderlessThread()], nextCursor: "chat-cursor-1" })
      .mockResolvedValueOnce({
        threads: [
          {
            ...archivedFolderlessThread(),
            id: "20000000-0000-4000-8000-000000000002",
            title: "Older conversation",
            updatedAt: "2026-07-01T10:00:00.000Z",
          },
        ],
      });
    render(
      <ArchiveView
        folderlessThreadClient={{ archivedThreads }}
        onOpenThread={vi.fn()}
        projects={[{ id: String(projectId), name: "Octant" }]}
      />,
    );

    expect(await screen.findByRole("button", { name: /Archived conversation/ })).toBeVisible();
    expect(archivedThreads).toHaveBeenLastCalledWith({ limit: 50 });
    await user.click(screen.getByRole("button", { name: "Show older" }));

    expect(await screen.findByRole("button", { name: /Older conversation/ })).toBeVisible();
    expect(archivedThreads).toHaveBeenLastCalledWith({ before: "chat-cursor-1", limit: 50 });
    expect(screen.queryByRole("button", { name: "Show older" })).not.toBeInTheDocument();
  });

  it("keeps available threads visible with one notice when archive reads fail", async () => {
    render(
      <ArchiveView
        folderlessThreadClient={{
          archivedThreads: vi.fn(async () => Promise.reject(new Error("no route"))),
        }}
        checkoutThreadClient={{
          archivedThreads: vi.fn(async () => ({ threads: [archivedCheckoutThread] })),
        }}
        folderArchiveClient={{
          archivedThreads: vi.fn(async () => Promise.reject(new Error("no route"))),
        }}
        onOpenThread={vi.fn()}
        projects={[{ id: String(projectId), name: "Octant" }]}
      />,
    );

    expect(await screen.findByRole("button", { name: /Archived implementation/ })).toBeVisible();
    expect(screen.getByText("Some archived threads are unavailable for now.")).toBeVisible();
  });

  it("waits for the first visible Code row through several pages the window cannot browse", async () => {
    const visible = Promise.withResolvers<{
      threads: ReadonlyArray<typeof archivedCheckoutThread>;
    }>();
    const code = vi
      .fn()
      .mockResolvedValueOnce({ threads: [], nextCursor: "hidden-1" })
      .mockResolvedValueOnce({ threads: [], nextCursor: "hidden-2" })
      .mockReturnValueOnce(visible.promise);
    const work = vi.fn().mockResolvedValue({ threads: [archivedFolderThread], nextCursor: "work" });
    render(
      <ArchiveView
        checkoutThreadClient={{ archivedThreads: code }}
        folderArchiveClient={{ archivedThreads: work }}
        onOpenThread={vi.fn()}
        projects={[]}
      />,
    );
    await waitFor(() => expect(code).toHaveBeenCalledTimes(3));
    expect(code).toHaveBeenNthCalledWith(2, { before: "hidden-1", limit: 50 });
    expect(code).toHaveBeenNthCalledWith(3, { before: "hidden-2", limit: 50 });
    expect(screen.getByRole("status", { name: "Loading archive" })).toBeVisible();
    expect(screen.queryByText("Archived brief")).not.toBeInTheDocument();
    expect(work).toHaveBeenCalledTimes(1);
    await act(async () => visible.resolve({ threads: [archivedCheckoutThread] }));
    expect(
      within(screen.getByRole("list"))
        .getAllByRole("button")
        .map((row) => row.textContent),
    ).toEqual([
      expect.stringContaining("Archived implementation"),
      expect.stringContaining("Archived brief"),
    ]);
  });

  it("releases the other modes if an empty archive page repeats its cursor", async () => {
    const stuck = { threads: [], nextCursor: "stuck" };
    const code = vi
      .fn()
      .mockResolvedValueOnce(stuck)
      .mockResolvedValueOnce(stuck)
      .mockResolvedValue({ threads: [] });
    render(
      <ArchiveView
        checkoutThreadClient={{ archivedThreads: code }}
        folderArchiveClient={{ archivedThreads: async () => ({ threads: [archivedFolderThread] }) }}
        onOpenThread={vi.fn()}
        projects={[]}
      />,
    );
    expect(await screen.findByText("Archived brief")).toBeVisible();
    expect(screen.getByText("Some archived threads are unavailable for now.")).toBeVisible();
    expect(code).toHaveBeenCalledTimes(2);
  });

  it("uses activity for the merged order, the rows held back and the mode Show older asks", async () => {
    const user = userEvent.setup();
    const changed = (title: string, day: number, update: number) => {
      const updatedAt = `2026-08-${update}T00:00:00.000Z`;
      return {
        id: title,
        projectId,
        title,
        updatedAt,
        quietUpdate: { at: updatedAt, activityAt: `2026-08-0${day}T00:00:00.000Z` },
      };
    };
    const chat = vi
      .fn()
      .mockResolvedValueOnce({ threads: [changed("Pinned chat", 4, 10)], nextCursor: "chat" })
      .mockResolvedValueOnce({
        threads: [changed("Tied chat", 4, 11), changed("Older chat", 1, 14)],
      });
    const code = vi
      .fn()
      .mockResolvedValueOnce({ threads: [changed("Renamed code", 2, 13)], nextCursor: "code" })
      .mockResolvedValueOnce({ threads: [] });
    const work = vi.fn().mockResolvedValue({ threads: [changed("Unpinned work", 4, 12)] });
    render(
      <ArchiveView
        folderlessThreadClient={{ archivedThreads: chat }}
        checkoutThreadClient={{ archivedThreads: code }}
        folderArchiveClient={{ archivedThreads: work }}
        onOpenThread={vi.fn()}
        projects={[]}
      />,
    );
    const titles = () =>
      within(screen.getByRole("list"))
        .getAllByRole("button")
        .map((row) => row.textContent);
    expect(await screen.findByText("Pinned chat")).toBeVisible();
    expect(titles()).toEqual([expect.stringContaining("Pinned chat")]);
    await user.click(screen.getByRole("button", { name: "Show older" }));
    expect(await screen.findByText("Renamed code")).toBeVisible();
    expect(chat).toHaveBeenLastCalledWith({ before: "chat", limit: 50 });
    expect(code).toHaveBeenCalledTimes(1);
    expect(titles()).toEqual(
      ["Pinned chat", "Tied chat", "Unpinned work", "Renamed code"].map((title) =>
        expect.stringContaining(title),
      ),
    );
    await user.click(screen.getByRole("button", { name: "Show older" }));
    expect(await screen.findByText("Older chat")).toBeVisible();
    expect(code).toHaveBeenLastCalledWith({ before: "code", limit: 50 });
    expect(titles().at(-1)).toContain("Older chat");
  });

  it("holds back older threads of other modes until a mode's next page loads, so no later row lands above one already shown", async () => {
    const user = userEvent.setup();
    const checkoutArchivedThreads = vi
      .fn()
      .mockResolvedValueOnce({
        threads: [
          {
            id: "40000000-0000-4000-8000-000000000003",
            projectId: String(projectId),
            title: "Newest implementation",
            updatedAt: "2026-08-10T10:00:00.000Z",
          },
        ],
        nextCursor: "code-cursor-1",
      })
      .mockResolvedValueOnce({
        threads: [
          {
            id: "40000000-0000-4000-8000-000000000004",
            projectId: String(projectId),
            title: "Midweek implementation",
            updatedAt: "2026-08-04T10:00:00.000Z",
          },
        ],
      });
    render(
      <ArchiveView
        folderlessThreadClient={{
          archivedThreads: vi.fn(async () => ({ threads: [archivedFolderlessThread()] })),
        }}
        checkoutThreadClient={{ archivedThreads: checkoutArchivedThreads }}
        folderArchiveClient={{
          archivedThreads: vi.fn(async () => ({ threads: [archivedFolderThread] })),
        }}
        onOpenThread={vi.fn()}
        projects={[{ id: String(projectId), name: "Octant" }]}
      />,
    );
    const rowTitles = () =>
      within(screen.getByRole("list"))
        .getAllByRole("button")
        .map((row) => row.textContent);

    expect(await screen.findByRole("button", { name: /Newest implementation/ })).toBeVisible();
    expect(rowTitles()).toEqual([expect.stringContaining("Newest implementation")]);

    await user.click(screen.getByRole("button", { name: "Show older" }));

    expect(await screen.findByRole("button", { name: /Midweek implementation/ })).toBeVisible();
    expect(rowTitles()).toEqual([
      expect.stringContaining("Newest implementation"),
      expect.stringContaining("Midweek implementation"),
      expect.stringContaining("Archived conversation"),
      expect.stringContaining("Archived brief"),
    ]);
    expect(checkoutArchivedThreads).toHaveBeenLastCalledWith({
      before: "code-cursor-1",
      limit: 50,
    });
    expect(screen.queryByRole("button", { name: "Show older" })).not.toBeInTheDocument();
  });
});
