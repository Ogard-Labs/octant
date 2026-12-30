import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ThreadNavigationItem } from "../shell/navigationModel";
import { ArchiveProjectDialog, archiveProjectWords } from "./ArchiveProjectDialog";

const { offerUndo } = vi.hoisted(() => ({ offerUndo: vi.fn() }));
vi.mock("../app/threadRestUndoStore", () => ({ offerUndo }));

const project = { id: "77777777-7777-4777-8777-777777777777" as never, name: "Harbor" };

function thread(id: string, more: Partial<ThreadNavigationItem> = {}): ThreadNavigationItem {
  return {
    threadId: id,
    title: id,
    projectId: String(project.id),
    ...more,
  } as ThreadNavigationItem;
}

describe("ArchiveProjectDialog", () => {
  beforeEach(() => offerUndo.mockClear());

  it("says how many threads go with the Project and what is still going on", () => {
    expect(archiveProjectWords([])).toMatch(/^It leaves the sidebar\./);
    expect(archiveProjectWords([thread("a")])).toMatch(/^Its one thread leaves/);
    expect(
      archiveProjectWords([
        thread("a", { activity: "attention" }),
        thread("b", { activity: "working" }),
        thread("c"),
      ]),
    ).toMatch(
      /^Its 3 threads leave the sidebar with it\. Of these, 1 waits for you and 1 is still/,
    );
  });

  it("archives only when asked to, then offers Undo", async () => {
    const user = userEvent.setup();
    const setArchived = vi.fn(async () => true);
    const onClose = vi.fn();
    render(
      <ArchiveProjectDialog
        onClose={onClose}
        project={project}
        setArchived={setArchived}
        threads={[thread("a"), thread("b", { projectId: "another" })]}
      />,
    );
    expect(screen.getByText(/Its one thread leaves/)).toBeVisible();
    expect(setArchived).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Archive Project" }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(setArchived).toHaveBeenLastCalledWith(project.id, true);
    await waitFor(() => expect(offerUndo).toHaveBeenCalledOnce());
    offerUndo.mock.calls[0]?.[0].undo();
    expect(setArchived).toHaveBeenLastCalledWith(project.id, false);
  });

  it("offers no Undo when the archive was refused", async () => {
    render(
      <ArchiveProjectDialog
        onClose={vi.fn()}
        project={project}
        setArchived={vi.fn(async () => false)}
        threads={[]}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Archive Project" }));
    expect(offerUndo).not.toHaveBeenCalled();
  });
});
