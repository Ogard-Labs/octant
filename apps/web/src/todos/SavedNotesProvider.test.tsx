import { TodoClientFailure } from "@octant/client-runtime/todo-client";
import { decodeSavedNoteCommand } from "@octant/contracts/saved-notes";
import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSavedNotes, type SavedNotes } from "./savedNotes";
import { fakeNoteHost, fixtureNote, noteId } from "./savedNotes.test-fixtures";
import { notesNeedNewerHost, SavedNotesProvider } from "./SavedNotesProvider";

let notes: SavedNotes | undefined;
function Reader(props: { readonly active: boolean }) {
  notes = useSavedNotes(props.active);
  const read = notes?.read;
  return (
    <p>
      {read === undefined || read.status === "loading"
        ? "reading"
        : read.status === "ready"
          ? `${String(read.view.notes.length)} read`
          : read.message}
    </p>
  );
}

function Window(props: {
  readonly host: Pick<ReturnType<typeof fakeNoteHost>, "client">;
  readonly active: boolean;
  readonly revision?: number;
  readonly place?: Partial<Parameters<typeof SavedNotesProvider>[0]["place"]>;
}) {
  return (
    <SavedNotesProvider
      client={props.host.client}
      place={{ key: "list", outdated: notesNeedNewerHost("Studio Mac"), ...props.place }}
      revision={props.revision ?? 0}
    >
      <Reader active={props.active} />
    </SavedNotesProvider>
  );
}

describe("the window's one reader of notes and prompts", () => {
  it("reads only while something holds it, and follows the host's changes then", async () => {
    const host = fakeNoteHost([fixtureNote(1)]);
    const view = render(<Window active={false} host={host} />);
    view.rerender(<Window active={false} host={host} revision={1} />);
    expect(host.client.read).not.toHaveBeenCalled();
    view.rerender(<Window active host={host} revision={1} />);
    expect(await screen.findByText("1 read")).toBeVisible();
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    view.rerender(<Window active host={host} revision={2} />);
    expect(await screen.findByText("0 read")).toBeVisible();
    view.rerender(<Window active={false} host={host} revision={2} />);
    vi.mocked(host.client.read).mockClear();
    view.rerender(<Window active={false} host={host} revision={3} />);
    expect(host.client.read).not.toHaveBeenCalled();
  });

  it("answers a change with the list as the host keeps it", async () => {
    const host = fakeNoteHost([fixtureNote(1)]);
    render(<Window active host={host} />);
    await screen.findByText("1 read");
    const outcome = await act(async () =>
      notes?.change(
        decodeSavedNoteCommand({
          kind: "edit-saved-note",
          noteId: noteId(1),
          expectedVersion: 1,
          title: "Note 1",
          text: "The password is hunter2",
        }),
      ),
    );
    expect(outcome).toMatchObject({
      status: "saved",
      view: { notes: [{ text: "The password is [hidden]" }] },
    });
  });

  it("answers a stale edit with the list as it is now", async () => {
    const host = fakeNoteHost([fixtureNote(1)]);
    render(<Window active host={host} />);
    await screen.findByText("1 read");
    const edit = (text: string) =>
      decodeSavedNoteCommand({
        kind: "edit-saved-note",
        noteId: noteId(1),
        expectedVersion: 1,
        title: "Note 1",
        text,
      });
    host.apply(edit("theirs"));
    const outcome = await act(async () => notes?.change(edit("mine")));
    expect(outcome).toMatchObject({ status: "refused" });
    const now = outcome?.status === "refused" ? await outcome.now : undefined;
    expect(now?.notes[0]?.text).toBe("theirs");
  });

  it("says that an older Octant there is why, and keeps no list", async () => {
    const host = fakeNoteHost([fixtureNote(1)]);
    vi.mocked(host.client.read).mockRejectedValue(new TodoClientFailure("Not found.", 404));
    render(<Window active host={host} />);
    expect(
      await screen.findByText("Notes and prompts need a newer Octant on Studio Mac."),
    ).toBeVisible();
    expect(notes?.read).not.toHaveProperty("view");
  });

  it("drops the list of a host it is no longer kept on", async () => {
    const host = fakeNoteHost([fixtureNote(1)]);
    const view = render(<Window active host={host} />);
    await screen.findByText("1 read");
    const away = "Studio Mac cannot be reached.";
    view.rerender(<Window active host={host} place={{ key: "other", unreachable: away }} />);
    await waitFor(() => expect(screen.getByText(away)).toBeVisible());
    expect(notes?.read).not.toHaveProperty("view");
  });
});
