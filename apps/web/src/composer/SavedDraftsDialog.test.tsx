import { LOCAL_HOST_ID } from "@octant/contracts/host";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ComposerStashDraft, ComposerStashLocation } from "./composerStashDraft";
import { SavedDraftsDialog } from "./SavedDraftsDialog";

const location: ComposerStashLocation = {
  host: LOCAL_HOST_ID,
  mode: "code",
  projectId: null,
  composerId: "composer-1",
  threadId: null,
};

function draft(text: string): ComposerStashDraft {
  return { text, caret: 0, files: [], context: [] };
}

describe("SavedDraftsDialog", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps the rows' height while a search narrows them, down to the no-match line", () => {
    // In the app the dialog's list has no size yet when the dialog mounts; it
    // has one by the time the person types. jsdom lays nothing out, so the
    // height is given: none at first, the whole list's after.
    let laidOut = false;
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(() =>
      laidOut ? 143 : 0,
    );
    render(
      <SavedDraftsDialog
        binding={{
          target: {
            location,
            attachmentLimit: 10,
            attachmentByteLimit: 1_000_000,
            readsImages: true,
            context: [],
          },
          draft: draft(""),
          prepare: vi.fn(),
        }}
        busy={false}
        entries={[
          { id: "a", source: location, savedAt: 0, draft: draft("Write the release note") },
          { id: "b", source: location, savedAt: 0, draft: draft("Look at the sidebar") },
        ]}
        onClose={vi.fn()}
        onRemove={vi.fn()}
        onRestore={vi.fn()}
        warning={undefined}
      />,
    );

    laidOut = true;
    const field = screen.getByRole("searchbox", { name: "Search drafts" });
    expect(screen.getByRole("list")).not.toHaveStyle({ minHeight: "143px" });

    fireEvent.change(field, { target: { value: "release" } });
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
    expect(screen.getByRole("list")).toHaveStyle({ minHeight: "143px" });

    fireEvent.change(field, { target: { value: "zzz" } });
    expect(screen.getByText("No saved drafts match.").parentElement).toHaveStyle({
      minHeight: "143px",
    });
  });
});
