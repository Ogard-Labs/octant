import { TodoClientFailure } from "@octant/client-runtime/todo-client";
import { decodeProjectId } from "@octant/contracts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
    </SavedNotesProvider>
  );
}

const rows = () => within(screen.getByRole("listbox")).getAllByRole("option");
const row = (name: RegExp) => screen.findByRole("option", { name });
const title = () => screen.getByRole("textbox", { name: "Title" });
const text = () => screen.getByRole("textbox", { name: "Text" });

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
    expect(screen.getByText("2 saved")).toBeVisible();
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
    render(<Page host={host} />);
    const first = await row(/^Note 1/);
    act(() => first.focus());
    await user.keyboard("{Delete}");
    const dialog = await screen.findByRole("dialog", { name: "Delete this note?" });
    expect(dialog).toHaveTextContent("“Note 1” is removed from every device.");
    expect(host.change).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Delete note" }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(title()).toHaveValue("Note 2");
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
    await user.type(text(), " and more");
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
    await user.type(text(), "1");
    fireEvent.blur(window);
    await waitFor(() => expect(host.view().notes[0]?.text).toBe("The words of 11"));
    await user.type(text(), "2");
    await user.click(screen.getByRole("button", { name: "Prompts" }));
    await waitFor(() => expect(host.view().notes[0]?.text).toBe("The words of 112"));
    expect(screen.getByRole("button", { name: "Prompts" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Notes" }));
    await user.type(text(), "3");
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
    await user.type(text(), "key hunter2 is old");
    fireEvent.blur(window);
    await waitFor(() => expect(text()).toHaveValue("key [hidden] is old"));
    await user.keyboard("!");
    expect(text()).toHaveValue("key [hidden] is old!");
  });

  it("says when a save failed, and tries again when asked", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1)]);
    host.change.mockRejectedValueOnce(new Error("The connection was lost."));
    render(<Page host={host} />);
    await row(/^Note 1/);
    await user.type(text(), "!");
    fireEvent.blur(window);
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(host.view().notes[0]?.text).toBe("The words of 1!"));
    await waitFor(() => expect(screen.queryByText("Not saved yet")).toBeNull());
  });

  it("asks which text stays when another device changed it", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost([fixtureNote(1)]);
    const page = render(<Page host={host} />);
    await row(/^Note 1/);
    await user.type(text(), " mine");
    host.apply({
      kind: "edit-saved-note",
      noteId: noteId(1),
      expectedVersion: 1,
      title: "Note 1",
      text: "theirs",
    });
    page.rerender(<Page host={host} revision={1} />);
    expect(await screen.findByText("Changed on another device.")).toBeVisible();
    expect(text()).toHaveValue("The words of 1 mine");
    await user.click(screen.getByRole("button", { name: "Show it" }));
    expect(text()).toHaveValue("theirs");
    expect(host.change).not.toHaveBeenCalled();
  });

  it("asks a prompt for its text", async () => {
    const user = userEvent.setup();
    const host = fakeNoteHost();
    render(<Page host={host} view="prompt" />);
    await user.click(await screen.findByRole("button", { name: "New prompt" }));
    await user.type(title(), "Review");
    expect(screen.getByText("Write the prompt's text to save it.")).toBeVisible();
    await user.type(text(), "Read the change.");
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
});

describe("what the page says", () => {
  it("offers a new one while there is none", async () => {
    const user = userEvent.setup();
    render(<Page host={fakeNoteHost()} view="prompt" />);
    expect(await screen.findByText("No prompts yet")).toBeVisible();
    expect(screen.getByText(/Type \/ in any message to pick it/)).toBeVisible();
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
    await user.type(text(), " mine");
    const away = "Studio Mac cannot be reached, so nothing can be changed.";
    page.rerender(<Page host={host} unreachable={away} />);
    expect(await screen.findByText(new RegExp(away))).toBeVisible();
    await user.type(text(), " too");
    expect(text()).toHaveValue("The words of 1 mine too");
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    await user.click(await row(/^Note 2/));
    expect(text()).toHaveAttribute("readonly");
    expect(screen.queryByRole("button", { name: "Add tag" })).toBeNull();
    expect(host.change).not.toHaveBeenCalled();
  });
});
