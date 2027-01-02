import { TodoClientFailure } from "@octant/client-runtime/todo-client";
import { decodeProjectId } from "@octant/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { SAVED_NOTE_TEXT_MAX_CHARACTERS } from "@octant/contracts/saved-notes";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { hasLiveComposerDrafts } from "../composer/liveComposerDrafts";
import type { NoteToUse } from "./NotesView";
import { fakeNoteHost, fixtureNote, NOTE_HOST, noteId } from "./savedNotes.test-fixtures";
import { notesNeedNewerHost, SavedNotesProvider } from "./SavedNotesProvider";
import { TodosPage, type TodosPageView } from "./TodosPage";
import type { TodoStartTarget } from "./todoThreadModel";

const WEB = { id: decodeProjectId("00000000-0000-4000-8000-0000000000a1"), name: "Storefront" };
const DOCS = { id: decodeProjectId("00000000-0000-4000-8000-0000000000a2"), name: "Handbook" };
const inWeb = [{ hostId: NOTE_HOST, projectId: String(WEB.id), name: WEB.name }];

let listKey = "";
beforeEach(() => {
  listKey = crypto.randomUUID();
});
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

function Page(props: {
  readonly host: ReturnType<typeof fakeNoteHost>;
  readonly view?: TodosPageView;
  readonly unreachable?: string;
  readonly revision?: number;
  readonly begin?: boolean;
  /** Something else is on the screen. */
  readonly closed?: boolean;
  readonly onStart?: (note: NoteToUse, target: TodoStartTarget) => void;
}) {
  const [view, setView] = useState<TodosPageView>(props.view ?? "note");
  const [begin, setBegin] = useState(props.begin === true);
  const away = props.unreachable === undefined ? {} : { unreachable: props.unreachable };
  return (
    <SavedNotesProvider
      client={props.host.client}
      place={{ key: listKey, outdated: notesNeedNewerHost("Studio Mac"), ...away }}
      revision={props.revision ?? 0}
    >
      {props.closed === true ? null : (
        <TodosPage
          begin={begin}
          notes={{
            listKey,
            source: { remote: false, ...away },
            projects: [WEB, DOCS],
            onStart: props.onStart ?? (() => undefined),
          }}
          onBegun={() => setBegin(false)}
          onViewChange={setView}
          todos={{
            list: { read: { status: "loading" }, change: () => new Promise(() => undefined) },
            projects: [],
          }}
          view={view}
        />
      )}
    </SavedNotesProvider>
  );
}

const rows = () => within(screen.getByRole("listbox")).getAllByRole("option");
const row = (name: RegExp) => screen.findByRole("option", { name });
const title = () => screen.getByRole("textbox", { name: "Title" });
const text = () => screen.getByRole("textbox", { name: "Text" });
/** Goes on where the text ends; a click in jsdom, which has no layout, lands before it. */
const writeOn = async (user: ReturnType<typeof userEvent.setup>, words: string) => {
  act(() => text().focus());
  await user.keyboard(words);
};

/** Puts the open one in a Project from its menu, and under a tag. */
const putInProject = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "Add Project" }));
  await user.click(await screen.findByRole("menuitemcheckbox", { name: "Storefront" }));
  await user.keyboard("{Escape}");
};
const tagIt = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "Add tag" }));
  await user.type(await screen.findByRole("combobox", { name: "Find or add a tag" }), "trip");
  await user.keyboard("{Enter}{Escape}");
};

/** Once a menu was used, the focus may be given back to its button when another's own is gone. */
const openFilterOnce = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "Filter" }));
  await screen.findByRole("menuitemcheckbox", { name: "No Project" });
  await user.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("menuitemcheckbox")).toBeNull());
};

/** The host takes its time with every change until it is let go. */
function slow(host: ReturnType<typeof fakeNoteHost>) {
  const go = Promise.withResolvers<void>();
  host.change.mockImplementation(async (command) => {
    await go.promise;
    return host.apply(command);
  });
  return () => act(async () => go.resolve());
}

/** jsdom measures nothing, so the pane is given its width. */
function paneIs(width: number) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
    DOMRect.fromRect({ width, height: 600 }),
  );
}

describe("the list beside the open one", () => {
  it("opens on the most recent one, and says how many are saved", async () => {
    render(<Page host={fakeNoteHost([fixtureNote(2), fixtureNote(1)])} />);
    expect(await row(/^Note 1/)).toHaveAttribute("aria-selected", "true");
    expect(title()).toHaveValue("Note 1");
    expect(text()).toHaveValue("The words of 1");
    expect(screen.getByText("2 notes")).toBeVisible();
  });

  it("is moved through with the arrows, and Enter goes into the text", async () => {
    const user = userEvent.setup();
    render(<Page host={fakeNoteHost([fixtureNote(1), fixtureNote(2)])} />);
    const first = await row(/^Note 1/);
    act(() => first.focus());
    await user.keyboard("{ArrowDown}");
    expect(await row(/^Note 2/)).toHaveFocus();
    expect(title()).toHaveValue("Note 2");
    await user.keyboard("{Enter}");
    expect(text()).toHaveFocus();
    expect(text()).toHaveValue("The words of 2");
  });

  it("asks before it deletes, and opens the one beside it", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1), fixtureNote(2)]);
    const answer = slow(host);
    render(<Page host={host} />);
    const first = await row(/^Note 1/);
    act(() => first.focus());
    await user.keyboard("{Delete}");
    const dialog = await screen.findByRole("dialog", { name: "Delete this note?" });
    expect(dialog).toHaveTextContent("“Note 1” is removed from every device.");
    expect(host.change).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Delete note" }));
    // At once, and the keyboard goes on in the list.
    const second = await row(/^Note 2/);
    expect(rows()).toEqual([second]);
    expect(title()).toHaveValue("Note 2");
    expect(second).toHaveFocus();
    await answer();
    expect(host.view().notes).toHaveLength(1);
    expect(second).toHaveFocus();
  });

  it("offers a new one in the place of the last one deleted", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1)]);
    render(<Page host={host} />);
    const only = await row(/^Note 1/);
    act(() => only.focus());
    await user.keyboard("{Delete}");
    await user.click(await screen.findByRole("button", { name: "Delete note" }));
    expect(await screen.findByText("No notes yet")).toBeVisible();
    expect(screen.getByRole("button", { name: "New note" })).toHaveFocus();
  });

  it("offers a new one in the place of the only one a search shows", async () => {
    const user = userEvent.setup();
    render(<Page host={fakeNoteHost([fixtureNote(1), fixtureNote(2)])} />);
    await row(/^Note 1/);
    await user.type(screen.getByRole("searchbox", { name: "Search notes" }), "Note 1");
    await user.keyboard("{ArrowDown}{Delete}");
    await user.click(await screen.findByRole("button", { name: "Delete note" }));
    expect(await screen.findByText("No note matches.")).toBeVisible();
    await act(async () => undefined);
    expect(screen.getByRole("button", { name: "New note" })).toHaveFocus();
  });

  it("shows one again, with what was being written in it, when it could not be deleted", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1), fixtureNote(2)]);
    render(<Page host={host} />);
    const first = await row(/^Note 1/);
    await writeOn(user, " mine");
    host.change.mockRejectedValue(new Error("The connection was lost."));
    act(() => first.focus());
    await user.keyboard("{Delete}");
    await user.click(await screen.findByRole("button", { name: "Delete note" }));
    expect(await screen.findByText("Not deleted. The connection was lost.")).toBeVisible();
    expect(rows()).toHaveLength(2);
    expect(text()).toHaveValue("The words of 1 mine");
    expect(await row(/^Note 1/)).toHaveFocus();
  });

  it("leaves the person where they write when one could not be deleted, and says so", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1), fixtureNote(2)]);
    const answer = Promise.withResolvers<never>();
    host.change.mockImplementationOnce(() => answer.promise);
    render(<Page host={host} />);
    const first = await row(/^Note 1/);
    act(() => first.focus());
    await user.keyboard("{Delete}");
    await user.click(await screen.findByRole("button", { name: "Delete note" }));
    await writeOn(user, " and");
    await act(async () => answer.reject(new Error("The connection was lost.")));
    expect(rows()).toHaveLength(2);
    await user.keyboard(" on");
    expect(text()).toHaveValue("The words of 2 and on");
    expect(text()).toHaveFocus();
    expect(screen.getByText("“Note 1” was not deleted. The connection was lost.")).toBeVisible();
    await user.click(await row(/^Note 1/));
    expect(screen.getByText("Not deleted. The connection was lost.")).toBeVisible();
    expect(screen.queryByText(/was not deleted/)).toBeNull();
  });

  it("deletes one the host may have, though the answer to its first save never came", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost();
    host.change.mockImplementationOnce(async (command) => {
      host.apply(command);
      throw new Error("The answer never came.");
    });
    render(<Page host={host} />);
    await user.click(await screen.findByRole("button", { name: "New note" }));
    await writeOn(user, "Once");
    fireEvent.blur(window);
    await screen.findByText("Not saved yet", { selector: ".note-page__state" });
    act(() => rows()[0]?.focus());
    await user.keyboard("{Delete}");
    await user.click(await screen.findByRole("button", { name: "Delete note" }));
    await waitFor(() => expect(host.view().notes).toHaveLength(0));
    expect(screen.getByText("No notes yet")).toBeVisible();
  });

  it("lets go of one never saved, though the host did not hear that it was deleted", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost();
    const answer = Promise.withResolvers<never>();
    host.change.mockImplementationOnce(() => answer.promise);
    render(<Page host={host} />);
    await user.click(await screen.findByRole("button", { name: "New note" }));
    await user.keyboard("Once");
    act(() => rows()[0]?.focus());
    await user.keyboard("{Delete}");
    await user.click(await screen.findByRole("button", { name: "Delete note" }));
    expect(host.change).toHaveBeenCalledTimes(1);
    await act(async () => answer.reject(new Error("The connection was lost.")));
    expect(screen.getByText("No notes yet")).toBeVisible();
  });

  it.each(["", ", also once it was emptied"])(
    "deletes a new one for good whose first save is still on its way%s",
    async (emptied) => {
      const user = userEvent.setup();
      const host = fakeNoteHost();
      const answer = slow(host);
      render(<Page host={host} />);
      await user.click(await screen.findByRole("button", { name: "New note" }));
      await user.keyboard("Once");
      fireEvent.blur(window);
      if (emptied !== "") await user.clear(title());
      act(() => rows()[0]?.focus());
      await user.keyboard("{Delete}");
      await user.click(await screen.findByRole("button", { name: "Delete note" }));
      await answer();
      expect(host.change).toHaveBeenCalledTimes(2);
      expect(host.view().notes).toHaveLength(0);
      expect(screen.getByText("No notes yet")).toBeVisible();
    },
  );

  it.each(["known", "not known"])(
    "keeps one deleted when another window's first save, %s here, comes to the host after that",
    async (told) => {
      const user = userEvent.setup();
      const host = fakeNoteHost();
      const { title, text: words, projects, tags } = fixtureNote(1);
      const saving = { id: noteId(1), kind: "note", title, text: words, projects, tags };
      const sent = told === "known" ? [{ title, text: words }] : [];
      const changedAt = new Date().toISOString();
      localStorage.setItem(
        `octant.notes.unsaved.v1:${listKey}:${noteId(1)}:other`,
        JSON.stringify({ ...saving, sent, steps: { other: 1 }, changedAt }),
      );
      render(<Page host={host} />);
      await waitFor(() => expect(host.client.read).toHaveBeenCalled());
      act(() => screen.getByRole("option", { name: /^Note 1/ }).focus());
      await user.keyboard("{Delete}");
      await user.click(await screen.findByRole("button", { name: "Delete note" }));
      await waitFor(() => expect(host.change).toHaveBeenCalledTimes(1));
      const { id: noteIdNow, kind: noteKind, ...added } = saving;
      host.apply({ kind: "add-saved-note", noteId: noteIdNow, noteKind, ...added });
      expect(host.view().notes).toHaveLength(0);
    },
  );

  it("shows none that another window saved and deleted while this page was closed", async () => {
    const host = fakeNoteHost([fixtureNote(1)]);
    const view = render(<Page host={host} />);
    await row(/^Note 1/);
    view.rerender(<Page closed host={host} />);
    // All that is heard here is that it was saved. The list says now what it said before.
    const { id, kind, title, text: words, projects, tags } = fixtureNote(2);
    const base = { title, text: words, version: 1 };
    const changedAt = new Date().toISOString();
    const draft = { id, kind, title, text: words, projects, tags, base, sent: [], changedAt };
    const key = `octant.notes.unsaved.v1:${listKey}:${id}:other`;
    const newValue = JSON.stringify({ ...draft, steps: { other: 1 } });
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key, newValue })));
    view.rerender(<Page host={host} />);
    expect(rows()).toHaveLength(2);
    await waitFor(() => expect(rows()).toHaveLength(1));
  });

  it("is searched in titles, texts and tags, and says when nothing matches", async () => {
    const user = userEvent.setup();
    render(
      <Page
        host={fakeNoteHost([
          fixtureNote(1),
          fixtureNote(2, { tags: ["harbour"] }),
          fixtureNote(3, { text: "Harbour wall" }),
        ])}
      />,
    );
    await row(/^Note 1/);
    await user.type(screen.getByRole("searchbox", { name: "Search notes" }), "harbour");
    expect(rows().map((each) => each.id)).toEqual([
      `note-row-${noteId(2)}`,
      `note-row-${noteId(3)}`,
    ]);
    await user.keyboard("{ArrowDown}");
    expect(await row(/^Note 2/)).toHaveFocus();
    await user.type(screen.getByRole("searchbox"), " none");
    expect(screen.getByText("No note matches.")).toBeVisible();
  });

  it("is filtered by Project and tag", async () => {
    const user = userEvent.setup();
    render(
      <Page
        host={fakeNoteHost([fixtureNote(1), fixtureNote(2, { projects: inWeb, tags: ["a"] })])}
      />,
    );
    await row(/^Note 1/);
    await user.click(screen.getByRole("button", { name: "Filter" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Storefront" }));
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "a" }));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.getByRole("button", { name: "Filter, 2 active" })).toBeVisible();
  });
});

describe("writing", () => {
  it("saves when another row is opened, with no Save button", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1), fixtureNote(2)]);
    render(<Page host={host} />);
    await row(/^Note 1/);
    await writeOn(user, " and more");
    expect(screen.queryByRole("button", { name: /save/i })).toBeNull();
    expect(screen.queryByText("Not saved yet")).toBeNull();
    expect(host.change).not.toHaveBeenCalled();
    await user.click(await row(/^Note 2/));
    await waitFor(() => expect(host.view().notes[0]?.text).toBe("The words of 1 and more"));
  });

  it("saves when the view, the page and the window are left", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1)]);
    const page = render(<Page host={host} />);
    await row(/^Note 1/);
    await writeOn(user, "1");
    fireEvent.blur(window);
    await waitFor(() => expect(host.view().notes[0]?.text).toBe("The words of 11"));
    await writeOn(user, "2");
    await user.click(screen.getByRole("button", { name: "Prompts" }));
    await waitFor(() => expect(host.view().notes[0]?.text).toBe("The words of 112"));
    expect(screen.getByRole("button", { name: "Prompts" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Notes" }));
    await writeOn(user, "3");
    page.unmount();
    await waitFor(() => expect(host.view().notes[0]?.text).toBe("The words of 1123"));
  });

  it("begins a new one in its title, goes on in its text, and forgets it when empty", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1)]);
    render(<Page host={host} />);
    await row(/^Note 1/);
    await user.click(screen.getByRole("button", { name: "New note" }));
    expect(title()).toHaveFocus();
    expect(rows()).toHaveLength(2);
    await user.keyboard("{Enter}");
    expect(text()).toHaveFocus();
    await user.click(await row(/^Note 1/));
    expect(rows()).toHaveLength(1);
    expect(host.change).not.toHaveBeenCalled();
  });

  it("shows the words the host kept, with the caret where it was", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1, { text: "" })]);
    render(<Page host={host} />);
    await row(/^Note 1/);
    await writeOn(user, "key hunter2 is old");
    fireEvent.blur(window);
    await waitFor(() => expect(text()).toHaveValue("key [hidden] is old"));
    await user.keyboard("!");
    expect(text()).toHaveValue("key [hidden] is old!");
  });

  it("draws lists and boxes as a message box does, and a box can be ticked", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1, { text: "- **Lease**\n- [ ] Ask Jonas" })]);
    render(<Page host={host} />);
    await row(/^Note 1/);
    const box = await within(text()).findByRole("checkbox", { name: "Task" });
    expect(text().querySelector("[data-composer-line='bullet']")).toHaveTextContent("Lease");
    expect(text().querySelector("[data-composer-style='bold']")).toHaveTextContent("Lease");
    await user.click(box);
    expect(text()).toHaveValue("- **Lease**\n- [x] Ask Jonas");
    // It is kept as it is typed, so closing the window has nothing to ask about.
    expect(hasLiveComposerDrafts()).toBe(false);
  });

  it("keeps a text too long to save, and says how much to take out", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([
      fixtureNote(1, { text: "x".repeat(SAVED_NOTE_TEXT_MAX_CHARACTERS - 1) }),
    ]);
    render(<Page host={host} />);
    await row(/^Note 1/);
    await writeOn(user, "yz");
    expect(screen.getByText("Too long to save. Take out 1 character.")).toBeVisible();
    expect(text()).toHaveAccessibleDescription("Too long to save. Take out 1 character.");
    expect(text()).toHaveAttribute("aria-invalid", "true");
    fireEvent.blur(window);
    expect(host.change).not.toHaveBeenCalled();
    await user.keyboard("{Backspace}");
    expect(screen.queryByText(/Too long to save/)).toBeNull();
    fireEvent.blur(window);
    await waitFor(() => expect(host.view().notes[0]?.text).toMatch(/xy$/));
  });

  it("goes on in a new one when the answer to an earlier change comes late", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1)]);
    render(<Page host={host} />);
    await row(/^Note 1/);
    await writeOn(user, " and more");
    const answer = Promise.withResolvers<void>();
    host.change.mockImplementationOnce(async (command) => {
      const list = host.apply(command);
      await answer.promise;
      return list;
    });
    await user.click(screen.getByRole("button", { name: "New note" }));
    await user.keyboard("Milk");
    fireEvent.blur(window);
    await waitFor(() => expect(screen.getByText("2 notes")).toBeVisible());
    // That answer is the list from before the new one.
    vi.mocked(host.client.read).mockReturnValue(new Promise(() => undefined));
    await act(async () => answer.resolve());
    await user.keyboard(" and eggs");
    expect(title()).toHaveValue("Milk and eggs");
    expect(screen.queryByText(/Deleted elsewhere/)).toBeNull();
  });

  it("says when a save failed, and tries again when asked", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1)]);
    host.change.mockRejectedValueOnce(new Error("The connection was lost."));
    render(<Page host={host} />);
    await row(/^Note 1/);
    await writeOn(user, "!");
    fireEvent.blur(window);
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(host.view().notes[0]?.text).toBe("The words of 1!"));
    await waitFor(() => expect(screen.queryByText("Not saved yet")).toBeNull());
    expect(text()).toHaveFocus();
  });

  it("keeps what was written after a save whose answer never came", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost();
    host.change.mockImplementationOnce(async (command) => {
      host.apply(command);
      throw new Error("The answer never came.");
    });
    render(<Page host={host} />);
    await user.click(await screen.findByRole("button", { name: "New note" }));
    await writeOn(user, "First line");
    fireEvent.blur(window);
    await screen.findByText("Not saved yet", { selector: ".note-page__state" });
    await writeOn(user, " and everything after it");
    fireEvent.blur(window);
    await waitFor(() =>
      expect(host.view().notes[0]?.text).toBe("First line and everything after it"),
    );
    expect(host.view().notes).toHaveLength(1);
    expect(text()).toHaveValue("First line and everything after it");
    expect(screen.queryByText(/elsewhere/)).toBeNull();
  });

  it("asks which text stays when another device changed it", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1)]);
    const page = render(<Page host={host} />);
    await row(/^Note 1/);
    await writeOn(user, " mine");
    host.apply({
      kind: "edit-saved-note",
      noteId: noteId(1),
      expectedVersion: 1,
      title: "Note 1",
      text: "theirs",
    });
    page.rerender(<Page host={host} revision={1} />);
    expect(await screen.findByText("Changed elsewhere.")).toBeVisible();
    expect(text()).toHaveValue("The words of 1 mine");
    await user.click(screen.getByRole("button", { name: "Show it" }));
    expect(text()).toHaveValue("theirs");
    expect(text()).toHaveFocus();
    expect(host.change).not.toHaveBeenCalled();
  });

  it("asks what becomes of the words in one that was deleted elsewhere", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1), fixtureNote(2)]);
    const page = render(<Page host={host} />);
    await row(/^Note 1/);
    await writeOn(user, " mine");
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    page.rerender(<Page host={host} revision={1} />);
    expect(await screen.findByText("Deleted elsewhere.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep mine" }));
    expect(text()).toHaveFocus();
    await waitFor(() => expect(host.view().notes[0]?.text).toBe("The words of 1 mine"));
    await writeOn(user, "!");
    const kept = String(host.view().notes[0]?.id);
    host.apply({ kind: "delete-saved-note", noteId: kept });
    page.rerender(<Page host={host} revision={2} />);
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(await row(/^Note 2/)).toHaveFocus();
    expect(rows()).toHaveLength(1);
  });

  it("keeps the focus on the page when the one in hand is deleted elsewhere", async () => {
    const host = fakeNoteHost([fixtureNote(1), fixtureNote(2)]);
    const page = render(<Page host={host} />);
    await row(/^Note 1/);
    act(() => text().focus());
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    page.rerender(<Page host={host} revision={1} />);
    // The whole of the next one, so what is typed on lands in no other note.
    await waitFor(() => expect(screen.getByRole("article", { name: "Note 2" })).toHaveFocus());
    act(() => text().focus());
    host.apply({ kind: "delete-saved-note", noteId: noteId(2) });
    page.rerender(<Page host={host} revision={2} />);
    expect(await screen.findByText("No notes yet")).toBeVisible();
    await waitFor(() => expect(screen.getByRole("button", { name: "New note" })).toHaveFocus());
  });

  it.each([
    { answer: "Cancel", on: "article" },
    { answer: "Delete note", on: "option" },
  ])(
    "goes on to the $on beside it when $answer answers for one that was deleted elsewhere",
    async ({ answer, on }) => {
      const user = userEvent.setup();
      const host = fakeNoteHost([fixtureNote(1), fixtureNote(2)]);
      const page = render(<Page host={host} />);
      const first = await row(/^Note 1/);
      await openFilterOnce(user);
      act(() => first.focus());
      await user.keyboard("{Delete}");
      const cancel = await screen.findByRole("button", { name: "Cancel" });
      await waitFor(() => expect(cancel).toHaveFocus());
      host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
      page.rerender(<Page host={host} revision={1} />);
      await waitFor(() => expect(first).not.toBeInTheDocument());
      await user.click(screen.getByRole("button", { name: answer }));
      await act(async () => undefined);
      expect(screen.getByRole(on, { name: /^Note 2/ })).toHaveFocus();
    },
  );

  it("gives the focus back to the menu that asked when the answer is Cancel", async () => {
    const user = userEvent.setup();
    render(<Page host={fakeNoteHost([fixtureNote(1), fixtureNote(2)])} />);
    await row(/^Note 1/);
    const trigger = screen.getByRole("button", { name: "Actions for Note 1" });
    await user.click(trigger);
    const item = await screen.findByRole("menuitem", { name: /^Delete/ });
    const menu = screen.getByRole("menu");
    // It closes over a moment, as in a browser, so the dialog takes the focus from it.
    const closed = Promise.withResolvers<void>();
    Object.defineProperty(menu, "getAnimations", { value: () => [{ finished: closed.promise }] });
    await user.click(item);
    const cancel = await screen.findByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    await act(async () => closed.resolve());
    await waitFor(() => expect(menu).not.toBeInTheDocument());
    await user.click(cancel);
    await act(async () => undefined);
    expect(trigger).toHaveFocus();
  });

  it("has the focus again when the list host has refused the list for a while", async () => {
    const host = fakeNoteHost([fixtureNote(1)]);
    const page = render(<Page host={host} />);
    await row(/^Note 1/);
    act(() => text().focus());
    vi.mocked(host.client.read).mockRejectedValueOnce(new TodoClientFailure("Pair again.", 403));
    page.rerender(<Page host={host} revision={1} />);
    expect(await screen.findByText("Pair again.")).toBeVisible();
    page.rerender(<Page host={host} revision={2} />);
    await waitFor(() => expect(screen.getByRole("article", { name: "Note 1" })).toHaveFocus());
  });

  it("goes on to the page when the row with the focus no longer matches the search", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1, { tags: ["trip"] })]);
    const page = render(<Page host={host} />);
    await row(/^Note 1/);
    await user.type(screen.getByRole("searchbox", { name: "Search notes" }), "trip");
    act(() => rows()[0]?.focus());
    host.apply({ kind: "set-saved-note-tags", noteId: noteId(1), tags: [] });
    page.rerender(<Page host={host} revision={1} />);
    expect(await screen.findByText("No note matches.")).toBeVisible();
    await waitFor(() => expect(screen.getByRole("article", { name: "Note 1" })).toHaveFocus());
  });

  it("leaves the focus alone when it is somewhere else", async () => {
    const host = fakeNoteHost([fixtureNote(1), fixtureNote(2)]);
    const page = render(<Page host={host} />);
    await row(/^Note 1/);
    act(() => text().focus());
    const search = screen.getByRole("searchbox", { name: "Search notes" });
    act(() => search.focus());
    host.apply({ kind: "delete-saved-note", noteId: noteId(1) });
    page.rerender(<Page host={host} revision={1} />);
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(search).toHaveFocus();
  });

  it.each(["the last one was deleted", "the search hid the row it was on"])(
    "leaves the focus where the person took it after %s, each time the list is read",
    async (what) => {
      const user = userEvent.setup();
      const host = fakeNoteHost([fixtureNote(1)]);
      const page = render(<Page host={host} />);
      const only = await row(/^Note 1/);
      act(() => only.focus());
      if (what === "the last one was deleted") {
        await user.keyboard("{Delete}");
        await user.click(await screen.findByRole("button", { name: "Delete note" }));
        expect(await screen.findByText("No notes yet")).toBeVisible();
      } else {
        await user.type(screen.getByRole("searchbox", { name: "Search notes" }), "none");
        expect(screen.getByText("No note matches.")).toBeVisible();
      }
      // A click beside everything.
      await user.click(document.body);
      page.rerender(<Page host={host} revision={1} />);
      await act(async () => undefined);
      expect(document.body).toHaveFocus();
    },
  );

  it("asks a prompt for its text", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost();
    render(<Page host={host} view="prompt" />);
    await user.click(await screen.findByRole("button", { name: "New prompt" }));
    await user.type(title(), "Review");
    expect(screen.getByText("Write the prompt's text to save it.")).toBeVisible();
    await writeOn(user, "Read the change.");
    fireEvent.blur(window);
    await waitFor(() =>
      expect(host.view().notes[0]).toMatchObject({ kind: "prompt", title: "Review" }),
    );
  });
});

describe("where one belongs", () => {
  it("sets a Project and a tag from their menus, by keyboard alone", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1), fixtureNote(2, { tags: ["known"] })]);
    render(<Page host={host} />);
    await row(/^Note 1/);
    act(() => screen.getByRole("button", { name: "Add Project" }).focus());
    await user.keyboard("{Enter}");
    await user.click(await screen.findByRole("menuitemcheckbox", { name: "Storefront" }));
    await user.keyboard("{Escape}");
    expect(await screen.findByRole("button", { name: "Projects: Storefront" })).toBeVisible();
    act(() => screen.getByRole("button", { name: "Add tag" }).focus());
    await user.keyboard("{Enter}");
    const field = await screen.findByRole("combobox", { name: "Find or add a tag" });
    expect(screen.getByRole("option", { name: "known" })).toBeVisible();
    await user.type(field, "#fresh{Enter}");
    await waitFor(() =>
      expect(host.view().notes.find((note) => String(note.id) === noteId(1))).toMatchObject({
        tags: ["fresh"],
        projects: [{ name: "Storefront" }],
      }),
    );
  });

  it("stays where it was put when another device's text is taken", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost();
    host.change.mockImplementationOnce(async (command) => {
      host.apply(command);
      throw new Error("The answer never came.");
    });
    const page = render(<Page host={host} />);
    await user.click(await screen.findByRole("button", { name: "New note" }));
    await user.keyboard("Packing");
    fireEvent.blur(window);
    await screen.findByText("Not saved yet", { selector: ".note-page__state" });
    await putInProject(user);
    await tagIt(user);
    const [{ id, title: named, version: expectedVersion } = fixtureNote(1)] = host.view().notes;
    host.apply({
      kind: "edit-saved-note",
      noteId: String(id),
      expectedVersion,
      title: named,
      text: "From the phone",
    });
    page.rerender(<Page host={host} revision={1} />);
    expect(await screen.findByText("Changed elsewhere.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Tags: trip" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Projects: Storefront" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show it" }));
    await waitFor(() =>
      expect(host.view().notes).toMatchObject([
        { text: "From the phone", tags: ["trip"], projects: [{ name: "Storefront" }] },
      ]),
    );
  });

  /** A tag is picked in a new one whose first save is out until it is let go. */
  async function tagged(user: ReturnType<typeof userEvent.setup>, host = fakeNoteHost()) {
    const answer = Promise.withResolvers<void>();
    host.change.mockImplementationOnce(async (command) => {
      await answer.promise;
      return host.apply(command);
    });
    render(<Page host={host} />);
    await user.click(await screen.findByRole("button", { name: "New note" }));
    await user.keyboard("Packing");
    fireEvent.blur(window);
    await tagIt(user);
    expect(screen.getByRole("button", { name: "Tags: trip" })).toBeVisible();
    return { host, answer: () => act(async () => answer.resolve()) };
  }

  it("says when the tag picked while a new one was being saved could not be set, until it is", async () => {
    const user = userEvent.setup();
    const { host, answer } = await tagged(user, fakeNoteHost([fixtureNote(1)]));
    const tags = () => host.view().notes.map((note) => `${note.title}: ${note.tags.join()}`);
    await user.click(await row(/^Note 1/));
    host.change.mockRejectedValueOnce(new Error("The connection was lost."));
    await answer();
    const said = await screen.findByText("“Packing” was not changed. The connection was lost.");
    expect(tags()).toContain("Packing: ");
    await tagIt(user);
    await waitFor(() => expect(tags()).toContain("Note 1: trip"));
    expect(said).toBeVisible();
    await user.click(await row(/^Packing/));
    expect(screen.getByText("The connection was lost.")).toBeVisible();
    await tagIt(user);
    await waitFor(() => expect(tags()).toContain("Packing: trip"));
    expect(screen.queryByText(/The connection was lost/)).toBeNull();
  });

  it("says so of a Project, though the tag picked with it could be set", async () => {
    const user = userEvent.setup();
    const { host, answer } = await tagged(user);
    await putInProject(user);
    host.change.mockRejectedValueOnce(new Error("The connection was lost."));
    await answer();
    await waitFor(() =>
      expect(host.view().notes).toMatchObject([{ tags: ["trip"], projects: [] }]),
    );
    expect(screen.getByText("The connection was lost.")).toBeVisible();
    expect(screen.getByRole("button", { name: "Add Project" })).toBeVisible();
  });

  it("goes on saying that another was not deleted once its tag is set", async () => {
    const user = userEvent.setup();
    const { host, answer } = await tagged(user, fakeNoteHost([fixtureNote(1)]));
    host.change.mockRejectedValueOnce(new Error("The connection was lost."));
    act(() => screen.getByRole("option", { name: /^Note 1/ }).focus());
    await user.keyboard("{Delete}");
    await user.click(await screen.findByRole("button", { name: "Delete note" }));
    const said = await screen.findByText(/deleted. The connection was lost.$/i);
    await answer();
    await waitFor(() => expect(host.view().notes).toMatchObject([{ tags: ["trip"] }, {}]));
    expect(said).toBeVisible();
  });
});

it.each(["at once", "with another note opened in between"])(
  "keeps each of two tags picked %s before the host has answered",
  async (how) => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1), fixtureNote(2, { tags: ["alpha", "beta"] })]);
    const answer = slow(host);
    render(<Page host={host} />);
    await row(/^Note 1/);
    await user.click(screen.getByRole("button", { name: "Add tag" }));
    await user.click(await screen.findByRole("option", { name: "alpha" }));
    if (how !== "at once") {
      await user.keyboard("{Escape}");
      await user.click(await row(/^Note 2/));
      await user.click(await row(/^Note 1/));
      await user.click(screen.getByRole("button", { name: "Tags: alpha" }));
    }
    expect(await screen.findByRole("option", { name: "alpha" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.click(await screen.findByRole("option", { name: "beta" }));
    await answer();
    await waitFor(() =>
      expect(host.view().notes.find((note) => String(note.id) === noteId(1))?.tags).toEqual([
        "alpha",
        "beta",
      ]),
    );
  },
);

it("keeps the first of two tags when a list without it came before its answer", async () => {
  const user = userEvent.setup();
  const host = fakeNoteHost([fixtureNote(1), fixtureNote(2, { tags: ["alpha", "beta"] })]);
  const page = render(<Page host={host} />);
  await row(/^Note 1/);
  const answer = slow(host);
  await user.click(screen.getByRole("button", { name: "Add tag" }));
  await user.click(await screen.findByRole("option", { name: "alpha" }));
  page.rerender(<Page host={host} revision={1} />);
  await act(async () => undefined);
  // What is read after it takes its time.
  vi.mocked(host.client.read).mockImplementation(() => new Promise(() => undefined));
  await answer();
  await user.click(await screen.findByRole("option", { name: "beta" }));
  await waitFor(() =>
    expect(host.view().notes.find((note) => String(note.id) === noteId(1))?.tags).toEqual([
      "alpha",
      "beta",
    ]),
  );
});

it("closes the tag menu while the host is away, and leaves the person where they write by then", async () => {
  const user = userEvent.setup();
  const host = fakeNoteHost([fixtureNote(1)]);
  const page = render(<Page host={host} />);
  await row(/^Note 1/);
  await openFilterOnce(user);
  await user.click(screen.getByRole("button", { name: "Add tag" }));
  await waitFor(() => expect(screen.getByRole("combobox")).toHaveFocus());
  page.rerender(<Page host={host} unreachable="Studio Mac cannot be reached." />);
  await act(async () => undefined);
  expect(screen.getByRole("article", { name: "Note 1" })).toHaveFocus();
  act(() => text().focus());
  page.rerender(<Page host={host} />);
  expect(await screen.findByRole("button", { name: "Add tag" })).toBeVisible();
  await act(async () => undefined);
  expect(screen.queryByRole("combobox")).toBeNull();
  expect(text()).toHaveFocus();
});

describe("using one", () => {
  it("puts a prompt's text in a new thread, in its one Project", async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    const prompt = fixtureNote(1, { kind: "prompt", title: "Review", projects: inWeb });
    render(<Page host={fakeNoteHost([prompt])} onStart={onStart} view="prompt" />);
    await user.click(await screen.findByRole("button", { name: "Use Review" }));
    expect(onStart).toHaveBeenCalledWith(
      { id: noteId(1), title: "Review", text: "The words of 1" },
      { kind: "project", projectId: String(WEB.id), name: "Storefront" },
    );
  });

  it("asks where a note with no Project starts, and copies title and text", async () => {
    const user = userEvent.setup();
    const onStart = vi.fn();
    render(<Page host={fakeNoteHost([fixtureNote(1)])} onStart={onStart} />);
    await user.click(await screen.findByRole("button", { name: "Copy Note 1" }));
    expect(await navigator.clipboard.readText()).toBe("Note 1\n\nThe words of 1");
    await user.click(screen.getByRole("button", { name: "Start Note 1" }));
    await user.click(await screen.findByRole("menuitem", { name: "No Project" }));
    expect(onStart).toHaveBeenCalledWith(
      { id: noteId(1), title: "Note 1", text: "Note 1\n\nThe words of 1" },
      { kind: "chat" },
    );
  });
});

describe("a pane too narrow for both", () => {
  it("shows the list, then the open one with Back to the row it came from", async () => {
    paneIs(600);
    const user = userEvent.setup();
    render(<Page host={fakeNoteHost([fixtureNote(1), fixtureNote(2)])} />);
    await user.click(await row(/^Note 2/));
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(title()).toHaveValue("Note 2");
    await user.click(screen.getByRole("button", { name: "Back to notes" }));
    expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
    expect(await row(/^Note 2/)).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(await row(/^Note 1/)).toHaveFocus();
    expect(screen.queryByRole("textbox", { name: "Title" })).toBeNull();
    await user.keyboard("{Enter}");
    expect(text()).toHaveFocus();
  });

  it("goes Back to the list when the one it came from is no longer among those searched for", async () => {
    paneIs(600);
    const user = userEvent.setup();
    const trip = { tags: ["trip"] };
    const all = [fixtureNote(1), fixtureNote(2, trip), fixtureNote(3, trip)];
    render(<Page host={fakeNoteHost(all)} />);
    await row(/^Note 1/);
    await user.type(screen.getByRole("searchbox", { name: "Search notes" }), "trip");
    await user.keyboard("{ArrowDown}{Enter}");
    await user.click(screen.getByRole("button", { name: "Tags: trip" }));
    await user.click(await screen.findByRole("option", { name: "trip" }));
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Back to notes" }));
    await act(async () => undefined);
    expect(rows()).toHaveLength(1);
    expect(await row(/^Note 3/)).toHaveFocus();
  });

  it("goes on to the one not saved yet when the list host refuses the others", async () => {
    paneIs(600);
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1)]);
    host.change.mockRejectedValue(new Error("offline"));
    const page = render(<Page host={host} />);
    await row(/^Note 1/);
    await user.click(screen.getByRole("button", { name: "New note" }));
    await user.keyboard("Mine");
    await user.click(screen.getByRole("button", { name: "Back to notes" }));
    const saved = await row(/^Note 1/);
    act(() => saved.focus());
    vi.mocked(host.client.read).mockRejectedValue(new TodoClientFailure("Pair again.", 403));
    page.rerender(<Page host={host} revision={1} />);
    await waitFor(() => expect(saved).not.toBeInTheDocument());
    await act(async () => undefined);
    expect(screen.getByRole("option", { name: /^Mine/ })).toHaveFocus();
  });
});

describe("what the page says", () => {
  it("offers a new one while there is none", async () => {
    const user = userEvent.setup();
    render(<Page host={fakeNoteHost()} view="prompt" />);
    expect(await screen.findByText("No prompts yet")).toBeVisible();
    expect(screen.getByText("Type / in a message to pick a prompt.")).toBeVisible();
    expect(screen.queryByRole("searchbox")).toBeNull();
    await user.click(screen.getByRole("button", { name: "New prompt" }));
    expect(title()).toHaveFocus();
  });

  it("begins the one asked for from elsewhere in the window", async () => {
    render(<Page begin host={fakeNoteHost([fixtureNote(1)])} />);
    await waitFor(() => expect(title()).toHaveFocus());
    expect(title()).toHaveValue("");
  });

  it("names the computer whose Octant is too old", async () => {
    const host = fakeNoteHost();
    vi.mocked(host.client.read).mockRejectedValue(new TodoClientFailure("Not found.", 404));
    render(<Page host={host} />);
    expect(
      await screen.findByText("Notes and prompts need a newer Octant on Studio Mac."),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "New note" })).toBeNull();
  });

  it("keeps the last list to read and what is being written while the host is away", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1), fixtureNote(2)]);
    const page = render(<Page host={host} />);
    await row(/^Note 1/);
    await writeOn(user, " mine");
    const away = "Studio Mac cannot be reached, so nothing can be changed.";
    page.rerender(<Page host={host} unreachable={away} />);
    expect(await screen.findByText(new RegExp(away))).toBeVisible();
    await writeOn(user, " too");
    expect(text()).toHaveValue("The words of 1 mine too");
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    await user.click(await row(/^Note 2/));
    expect(text()).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Add tag" })).toBeNull();
    expect(host.change).not.toHaveBeenCalled();
  });
});
