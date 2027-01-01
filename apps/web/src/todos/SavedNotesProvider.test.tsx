import { TodoClientFailure } from "@octant/client-runtime/todo-client";
import { decodeSavedNoteCommand, type SavedNoteCommand } from "@octant/contracts/saved-notes";
import { act, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSavedNotes, type SavedNotes } from "./savedNotes";
import { fakeNoteHost, fixtureNote, noteId, type FixtureNote } from "./savedNotes.test-fixtures";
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

/** What adds one of the fixtures. */
function adding(n: number) {
  const { id, kind: noteKind, title, text, projects, tags } = fixtureNote(n);
  const note = { noteId: id, noteKind, title, text, projects, tags };
  return decodeSavedNoteCommand({ kind: "add-saved-note", ...note });
}

const deleting = (n: number) =>
  decodeSavedNoteCommand({ kind: "delete-saved-note", noteId: noteId(n) });
const tagging = (n: number, tag: string) =>
  decodeSavedNoteCommand({ kind: "set-saved-note-tags", noteId: noteId(n), tags: [tag] });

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
    // The answer is the list, so it is not read once more.
    expect(host.client.read).toHaveBeenCalledTimes(1);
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

  describe("with more than one request under way", () => {
    async function open(active = true, saved = [] as ReadonlyArray<FixtureNote>) {
      const host = fakeNoteHost(saved);
      const window = render(<Window active={active} host={host} />);
      await act(async () => undefined);
      vi.mocked(host.client.read).mockClear();
      /** The host takes a change at once, or late, and answers when the returned is called. */
      const send = (command: SavedNoteCommand, late = false) => {
        const answer = Promise.withResolvers<void>();
        host.change.mockImplementationOnce(async (command) => {
          const list = late ? undefined : host.apply(command);
          await answer.promise;
          return list ?? host.apply(command);
        });
        const sent = notes?.change(command);
        return () =>
          act(async () => {
            answer.resolve();
            await sent;
          });
      };
      const add = (n: number, late = false) => send(adding(n), late);
      /** The next list that is read comes, as it was then, or fails, when the returned is called. */
      const slowRead = () => {
        const read = Promise.withResolvers<void>();
        vi.mocked(host.client.read).mockImplementationOnce(async () => {
          const list = host.view();
          await read.promise;
          return list;
        });
        return (failed?: Error) =>
          act(async () => (failed === undefined ? read.resolve() : read.reject(failed)));
      };
      return { host, window, send, add, slowRead };
    }
    /** To one that is gone: the host refuses it, and the list is read at once. */
    const late = decodeSavedNoteCommand({
      kind: "edit-saved-note",
      noteId: noteId(9),
      expectedVersion: 1,
      title: "Gone",
      text: "mine",
    });

    it("keeps the later list when the earlier answer comes last", async () => {
      const { add, slowRead } = await open();
      const [first, second] = [add(1), add(2)];
      await second();
      slowRead();
      await first();
      expect(screen.getByText("2 read")).toBeVisible();
    });

    it("lets go of one that was deleted before its first save was answered", async () => {
      const { add, send } = await open();
      const [added, deleted] = [add(1), send(deleting(1))];
      await added();
      await deleted();
      expect(await screen.findByText("0 read")).toBeVisible();
    });

    it.each(["a list that was read", "an answer"])(
      "does not bring back one that was seen in %s and deleted since",
      async (seen) => {
        const { host, window, add, send, slowRead } = await open(true, [fixtureNote(2)]);
        const [added, tagged] = [add(1), send(tagging(2, "trip"))];
        if (seen === "an answer") await added();
        else window.rerender(<Window active host={host} revision={1} />);
        expect(await screen.findByText("2 read")).toBeVisible();
        await send(deleting(1))();
        slowRead();
        await (seen === "an answer" ? tagged : added)();
        expect(screen.getByText("1 read")).toBeVisible();
      },
    );

    it("shows each answer as it comes in turn, before it has read again", async () => {
      const { add, slowRead } = await open();
      const [first, second] = [add(1), add(2)];
      slowRead();
      await first();
      expect(screen.getByText("1 read")).toBeVisible();
      await second();
      expect(screen.getByText("2 read")).toBeVisible();
    });

    it.each(["opened", "closed"])(
      "reads again only while something holds the list, which was %s meanwhile",
      async (meanwhile) => {
        const opened = meanwhile === "opened";
        const { host, window, add } = await open(!opened);
        const [first, second] = [add(1, true), add(2, true)];
        window.rerender(<Window active={opened} host={host} />);
        await first();
        vi.mocked(host.client.read).mockClear();
        await second();
        expect(screen.getByText("2 read")).toBeVisible();
        expect(host.client.read).toHaveBeenCalledTimes(opened ? 1 : 0);
      },
    );

    describe.each([
      ["one added", { ...adding(3) }],
      ["a tag", tagging(1, "trip")],
      ["one deleted", deleting(1)],
    ])("the answer to %s", (_, change) => {
      // Another device adds, changes and deletes one meanwhile, and the list is read for it.
      it.each(["after", "before"])(
        "leaves the page with the later list, when the one that was read is from %s it",
        async (read) => {
          const saved = [fixtureNote(1), fixtureNote(4), fixtureNote(5)];
          const { host, window, send, slowRead } = await open(true, saved);
          const answer = send(decodeSavedNoteCommand(change), read === "before");
          host.apply(adding(2));
          host.apply(tagging(4, "home"));
          host.apply(deleting(5));
          window.rerender(<Window active host={host} revision={1} />);
          await waitFor(() => expect(notes?.read).toMatchObject({ view: host.view() }));
          slowRead();
          await answer();
          expect(notes?.read).toEqual({ status: "ready", view: host.view() });
        },
      );
    });

    const ends = [{ how: "comes" }, { how: "fails", failed: new Error("Timed out.") }];
    it.each(ends)(
      "reads again when a change is answered during a read that $how",
      async ({ failed }) => {
        const { host, window, add, slowRead } = await open();
        const answer = add(1);
        host.apply(adding(2));
        const read = slowRead();
        window.rerender(<Window active host={host} revision={1} />);
        await answer();
        expect(screen.getByText("1 read")).toBeVisible();
        await read(failed);
        expect(screen.getByText("2 read")).toBeVisible();
      },
    );

    it.each(ends)(
      "keeps the later list when the one a refusal asked for $how last",
      async ({ failed }) => {
        const { host, window, slowRead } = await open();
        const read = slowRead();
        const outcome = await act(async () => notes?.change(late));
        host.apply(adding(1));
        window.rerender(<Window active host={host} revision={1} />);
        expect(await screen.findByText("1 read")).toBeVisible();
        await read(failed);
        expect(screen.getByText("1 read")).toBeVisible();
        const now = outcome?.status === "refused" ? await outcome.now : undefined;
        expect(now?.notes).toHaveLength(1);
      },
    );

    it.each(["before", "after"])(
      "does not put back a list without a change, asked for %s the change was",
      async (asked) => {
        const { host, window, add, slowRead } = await open();
        const read = slowRead();
        const readNow = () => window.rerender(<Window active host={host} revision={1} />);
        if (asked === "before") readNow();
        const answer = add(1, true);
        if (asked === "after") readNow();
        await answer();
        slowRead();
        await read();
        expect(screen.getByText("1 read")).toBeVisible();
      },
    );
  });

  it("hands on each list it reads, also one that says the same", async () => {
    const host = fakeNoteHost([fixtureNote(1)]);
    const view = render(<Window active host={host} />);
    await screen.findByText("1 read");
    const first = notes?.read;
    view.rerender(<Window active host={host} revision={1} />);
    await waitFor(() => expect(notes?.read).not.toBe(first));
    expect(notes?.read).toEqual(first);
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
