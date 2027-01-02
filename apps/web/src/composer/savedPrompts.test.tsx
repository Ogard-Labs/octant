import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  decodeSavedNoteListView,
  SAVED_NOTE_TEXT_MAX_CHARACTERS,
  type SavedNoteCommand,
  type SavedNoteListView,
} from "@octant/contracts/saved-notes";
import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { OctantCommand } from "../palette/commandModel";
import {
  SavedNotesContext,
  type SavedNoteChangeOutcome,
  type SavedNotesRead,
  type SavedNotesSource,
} from "../todos/savedNotes";
import { savedNotesSource } from "../todos/savedNotes.test-support";
import { ComposerAttachButton } from "./ComposerAttachButton";
import { ComposerMenuActionProvider } from "./ComposerMenuActions";
import type { ComposerStashDraft } from "./composerStashDraft";
import { savedPromptCommands } from "./savedPromptCommands";
import { useSavePromptAction } from "./SavePromptAction";
import {
  ComposerSlashTypeahead,
  slashCommandRows,
  useComposerSlashCommands,
} from "./useComposerSlashCommands";
import { useComposerAtMenu } from "./useComposerAtMenu";

interface Saved {
  readonly title: string;
  readonly text: string;
  readonly kind?: "note" | "prompt";
  readonly tags?: ReadonlyArray<string>;
}

function list(notes: ReadonlyArray<Saved>): SavedNoteListView {
  return decodeSavedNoteListView({
    kind: "saved-note-list",
    hostId: "00000000-0000-4000-8000-000000000001",
    notes: notes.map((note, index) => ({
      kind: "prompt",
      tags: [],
      ...note,
      id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      projects: [],
      version: 1,
      createdAt: "2026-08-18T08:12:00.000Z",
      updatedAt: "2026-08-18T08:12:00.000Z",
    })),
  });
}

const run = { kind: "run", run: () => undefined } as const;
const THREAD: ReadonlyArray<OctantCommand> = [
  { id: "a", title: "Archive", group: "Actions", action: run },
  { id: "b", title: "Rename the thread", group: "Actions", action: run },
];

function Box() {
  const [draft, setDraft] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const slash = useComposerSlashCommands({
    draft,
    onDraftChange: setDraft,
    textarea: () => input.current as never,
    threadCommands: THREAD,
  });
  const at = useComposerAtMenu({
    draft,
    onDraftChange: setDraft,
    textarea: () => input.current as never,
  });
  const sync = (element: HTMLTextAreaElement) => {
    slash.sync(element.value, element.selectionStart);
    at.sync(element.value, element.selectionStart);
  };
  return (
    <>
      <textarea
        aria-label="Message"
        onChange={(event) => {
          setDraft(event.currentTarget.value);
          sync(event.currentTarget);
        }}
        onKeyDown={(event) => slash.handleKeyDown(event as never)}
        onSelect={(event) => sync(event.currentTarget)}
        ref={input}
        value={draft}
      />
      <ComposerSlashTypeahead controller={slash} />
      {at.open ? <p>The @ list is open</p> : null}
    </>
  );
}

const box = (notes: SavedNotesSource | undefined) => (
  <SavedNotesContext value={notes}>
    <Box />
  </SavedNotesContext>
);
const options = () => screen.queryAllByRole("option").map(({ textContent }) => textContent);
const chosen = () =>
  screen.getAllByRole("option").find((row) => row.getAttribute("aria-selected") === "true")
    ?.textContent;

describe("saved prompts in the / list", () => {
  const eight = list([
    ...Array.from({ length: 8 }, (_, index) => ({
      title: `Prompt ${String(index)}`,
      text: `Words ${String(index)}`,
    })),
    { title: "A note", text: "Not a prompt", kind: "note" },
  ]);

  it("stand last at rest, six of them, in the order the list has them", () => {
    const rows = slashCommandRows(
      {
        thread: THREAD,
        window: [],
        artifacts: [],
        provider: [{ id: "p", title: "/review", group: "Provider commands", action: run }],
        prompts: savedPromptCommands(eight),
      },
      "",
    );
    expect(rows.map(({ group }) => group)).toEqual(["This thread", "Provider commands", "Prompts"]);
    expect(rows[2]?.commands.map(({ title }) => title)).toEqual(
      [0, 1, 2, 3, 4, 5].map((index) => `Prompt ${String(index)}`),
    );
  });

  it("are found by name or tag, ranked with the rest, and not by their text", () => {
    const prompts = savedPromptCommands(
      list([
        { title: "Weekly summary", text: "Archive nothing" },
        { title: "Archive notes", text: "Go", tags: ["release"] },
      ]),
    );
    const found = (query: string) =>
      slashCommandRows(
        { thread: THREAD, window: [], artifacts: [], provider: [], prompts },
        query,
      ).flatMap(({ commands }) => commands.map(({ title }) => title));
    expect(found("arch")).toEqual(["Archive", "Archive notes"]);
    expect(found("summ")).toEqual(["Weekly summary"]);
    expect(found("release")).toEqual(["Archive notes"]);
    expect(found("nothing")).toEqual([]);
  });

  it("say their first words, and not the name again where the text starts with it", () => {
    const words = savedPromptCommands(
      list([
        { title: "Weekly", text: "Summarize the week.\nIn five lines." },
        { title: "Review this branch", text: "Review this branch. Name\neach fault." },
        { title: "Tidy", text: "Tidy" },
        { title: "Fix", text: "Fixing takes care." },
      ]),
    ).map(({ preview }) => preview);
    expect(words).toEqual([
      "Summarize the week. In five lines.",
      "Name each fault.",
      "",
      "Fixing takes care.",
    ]);
  });

  it("makes the rows once for a list, whatever its size", () => {
    expect(savedPromptCommands(eight)).toBe(savedPromptCommands(eight));
  });

  it("writes the whole text where the command stood and sends nothing", async () => {
    const user = userEvent.setup();
    render(
      box(
        savedNotesSource({
          status: "ready",
          view: list([{ title: "Two lines", text: "First line\nSecond line" }]),
        }),
      ),
    );
    const message = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
    await user.type(message, "/two{Enter}");
    expect(message).toHaveValue("First line\nSecond line");
    await waitFor(() => expect(message.selectionStart).toBe(message.value.length));
    expect(options()).toEqual([]);
  });

  it.each(["/archive", "Ask @Ada", "See #12"])(
    "leaves %s as ordinary text, with no list open over it",
    async (text) => {
      const user = userEvent.setup();
      render(box(savedNotesSource({ status: "ready", view: list([{ title: "Mine", text }]) })));
      const message = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
      await user.type(message, "/mine{Enter}");
      expect(message).toHaveValue(`${text} `);
      await waitFor(() => expect(message.selectionStart).toBe(message.value.length));
      expect(options()).toEqual([]);
      expect(screen.queryByText("The @ list is open")).not.toBeInTheDocument();
    },
  );

  it("asks for the list when a / list opens and lets go when it closes", async () => {
    const user = userEvent.setup();
    const release = vi.fn();
    const hold = vi.fn(() => release);
    render(box(savedNotesSource({ status: "loading" }, { hold })));
    const message = screen.getByRole("textbox", { name: "Message" });
    await user.type(message, "Hello");
    expect(hold).not.toHaveBeenCalled();
    await user.clear(message);
    await user.type(message, "/a");
    expect(hold).toHaveBeenCalledTimes(1);
    expect(release).not.toHaveBeenCalled();
    await user.type(message, " b");
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("joins an open list last and keeps the person's row", async () => {
    const user = userEvent.setup();
    const view = render(box(savedNotesSource({ status: "loading" })));
    await user.type(screen.getByRole("textbox", { name: "Message" }), "/r{ArrowDown}");
    // "Rename the thread" starts with it, "Archive" only holds it.
    expect(options()).toEqual(["Rename the thread", "Archive"]);
    expect(chosen()).toBe("Archive");
    act(() =>
      view.rerender(
        box(savedNotesSource({ status: "ready", view: list([{ title: "Review", text: "Look" }]) })),
      ),
    );
    expect(options()).toEqual(["Rename the thread", "Archive", "ReviewLook"]);
    expect(chosen()).toBe("Archive");
  });

  it("lists the commands alone where the window has no list", async () => {
    const user = userEvent.setup();
    render(box(undefined));
    await user.type(screen.getByRole("textbox", { name: "Message" }), "/");
    expect(options()).toEqual(["Archive", "Rename the thread"]);
  });
});

function SaveMenu(props: { readonly draft: ComposerStashDraft }) {
  const said = useSavePromptAction(props.draft);
  return (
    <>
      <ComposerAttachButton />
      {said}
    </>
  );
}

const words = (text: string, more: Partial<ComposerStashDraft> = {}): ComposerStashDraft => ({
  text,
  caret: 0,
  files: [],
  context: [],
  ...more,
});
const saveMenu = (draft: ComposerStashDraft, notes: SavedNotesSource | undefined) => (
  <SavedNotesContext value={notes}>
    <ComposerMenuActionProvider offered>
      <SaveMenu draft={draft} />
    </ComposerMenuActionProvider>
  </SavedNotesContext>
);

describe("Save as prompt in the message box", () => {
  const ready: SavedNotesRead = { status: "ready", view: list([]) };
  async function openMenu() {
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Draft actions" }));
    return { user, row: await screen.findByRole("menuitem", { name: /Save as prompt/ }) };
  }

  it("keeps the words under their first line and says so in one line", async () => {
    const change = vi.fn(async (_command: SavedNoteCommand): Promise<SavedNoteChangeOutcome> => ({
      status: "saved",
    }));
    render(saveMenu(words("\nReview this\nin full"), savedNotesSource(ready, { change })));
    const { user, row } = await openMenu();
    await user.click(row);
    expect(await screen.findByText("Saved to your prompts.")).toBeVisible();
    expect(change.mock.calls[0]?.[0]).toMatchObject({
      kind: "add-saved-note",
      noteKind: "prompt",
      title: "Review this",
      text: "\nReview this\nin full",
    });
  });

  it("says that only the words are kept where the message holds more", async () => {
    const file = new File(["x"], "x.txt");
    render(saveMenu(words("Read this", { files: [file] }), savedNotesSource(ready)));
    const { user, row } = await openMenu();
    await user.click(row);
    expect(
      await screen.findByText(/^Saved to your prompts\. Only the words are kept/),
    ).toBeVisible();
  });

  it.each([
    ["  ", ready, "Write a message first."],
    ["x".repeat(SAVED_NOTE_TEXT_MAX_CHARACTERS + 1), ready, "Too long to save"],
    [
      "Words",
      { status: "failed", message: "Studio cannot be reached." } as const,
      "Studio cannot be reached.",
    ],
  ])("is off with the reason", async (text, read, reason) => {
    render(saveMenu(words(text), savedNotesSource(read)));
    const { row } = await openMenu();
    expect(row).toHaveAttribute("aria-disabled", "true");
    expect(row).toHaveAccessibleDescription(reason);
  });

  it("reads the list again only while the last read failed", () => {
    const hold = vi.fn(() => () => undefined);
    const view = render(saveMenu(words("Words"), savedNotesSource(ready, { hold })));
    expect(hold).not.toHaveBeenCalled();
    view.rerender(
      saveMenu(words("Words"), savedNotesSource({ status: "failed", message: "Gone." }, { hold })),
    );
    expect(hold).toHaveBeenCalledTimes(1);
  });

  it("gives the host's own words when it refuses", async () => {
    render(
      saveMenu(
        words("Words"),
        savedNotesSource(ready, {
          change: async () => ({
            status: "refused",
            refusal: { kind: "todo-refused", reason: "list-full", message: "The list is full." },
          }),
        }),
      ),
    );
    const { user, row } = await openMenu();
    await user.click(row);
    expect(await screen.findByText("The list is full.")).toBeVisible();
  });

  it("is left out where the window has no list", () => {
    render(saveMenu(words("Words"), undefined));
    expect(screen.queryByRole("button", { name: "Draft actions" })).not.toBeInTheDocument();
  });
});
