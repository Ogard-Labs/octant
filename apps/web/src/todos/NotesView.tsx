import { shortAge } from "@octant/domain/short-age";
import type { StableHostId } from "@octant/contracts/remote-access";
import {
  decodeSavedNoteCommand,
  type SavedNote,
  type SavedNoteCommand,
  type SavedNoteKind,
} from "@octant/contracts/saved-notes";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type { ComposerInputElement } from "../composer/ComposerInput";
import { useNarrowerThan } from "../lib/useElementWidth";
import { useMinuteTick } from "../polling/useMinuteTick";
import { Surface, SurfaceHeader, SurfaceTools } from "../surface/SurfaceHeader";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantListbox, OctantListboxOption } from "../ui/base/OctantListbox";
import { Search } from "../ui/icons";
import { NoteEditor } from "./NoteEditor";
import { NoteProjects, NoteTags } from "./NotePlaces";
import { PlacesFilterMenu } from "./PlacesFilterMenu";
import { mostRecentRow, noteRows, searchNotes, wordsToUse, type NoteRow } from "./savedNoteModel";
import { isEmpty, mayBeOnHost, type NotePlaces } from "./noteDraftModel";
import { noteDraftsFor, type HeldNote, type NoteDrafts } from "./noteDrafts";
import { useSavedNotes, type SavedNotes } from "./savedNotes";
import { StartControl, type StartProject } from "./StartControl";
import {
  DEFAULT_TODO_FILTER,
  inPlaces,
  tagsInList,
  todoListIsReadOnly,
  todoProjectChoices,
  type TodoProjectSource,
} from "./todoListModel";
import type { TodoStartTarget } from "./todoThreadModel";
import "../styles/todos.css";

/** A note or prompt on its way into a new thread's message box. */
export interface NoteToUse {
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

export interface NotesPageProps {
  /** Names the list host; what is not saved yet is kept per list host, never shared. */
  readonly listKey: string;
  /** Whether the list lives on another computer, and why it cannot be reached. */
  readonly source: { readonly remote: boolean; readonly unreachable?: string };
  /** This host's own id, which names its Projects; defaults to the list's host. */
  readonly thisHostId?: StableHostId;
  readonly projects: ReadonlyArray<TodoProjectSource>;
  readonly otherProjects?: ReadonlyArray<StartProject>;
  /** Absent where this window cannot start threads. */
  readonly onStart?: (note: NoteToUse, target: TodoStartTarget) => void;
}

interface KindWords {
  readonly title: string;
  readonly make: string;
  readonly search: string;
  readonly reading: string;
  readonly none: string;
  readonly noneDetail: string;
  readonly noMatch: string;
  readonly back: string;
  readonly start: string;
}

const WORDS: Record<SavedNoteKind, KindWords> = {
  note: {
    title: "Notes",
    make: "New note",
    search: "Search notes",
    reading: "Reading your notes…",
    none: "No notes yet",
    noneDetail: "Keep a text here, and Start puts it in a new message.",
    noMatch: "No note matches.",
    back: "Back to notes",
    start: "Start",
  },
  prompt: {
    title: "Prompts",
    make: "New prompt",
    search: "Search prompts",
    reading: "Reading your prompts…",
    none: "No prompts yet",
    noneDetail: "Keep a text you send often. Type / in any message to pick it.",
    noMatch: "No prompt matches.",
    back: "Back to prompts",
    start: "Use",
  },
};

/** Under this the list and the open one take turns. */
const BOTH_FROM = 720;

/** Where the focus goes. */
interface FocusGoal {
  readonly on: "title" | "text" | "page" | "make" | "row";
  readonly id: string;
}

const NO_NOTES: ReadonlyArray<SavedNote> = [];
const NONE_DELETED: ReadonlySet<string> = new Set();
const UNAVAILABLE: SavedNotes = {
  read: { status: "failed", message: "Notes and prompts are not available." },
  change: async () => ({ status: "failed", message: "Notes and prompts are not available." }),
};

const rowId = (id: string) => `note-row-${id}`;

/** Notes, or prompts: the list beside the open one (docs/design/todos.md). */
export function NotesView(
  props: NotesPageProps & {
    readonly kind: SavedNoteKind;
    /** The switch to the page's other views. */
    readonly views: ReactNode;
    /** New was asked for from elsewhere in the window. */
    readonly begin: boolean;
    readonly onBegun: () => void;
  },
) {
  const { kind, onBegun, source } = props;
  const words = WORDS[kind];
  const { read, change } = useSavedNotes(true) ?? UNAVAILABLE;
  const view = read.status === "loading" ? undefined : read.view;
  /** Deleted here. The host may hold them a moment longer, the page does not show them. */
  const [deleted, setDeleted] = useState(NONE_DELETED);
  const notes = useMemo(() => {
    const all = view?.notes ?? NO_NOTES;
    return deleted.size === 0 ? all : all.filter((note) => !deleted.has(String(note.id)));
  }, [view, deleted]);
  const readOnly = todoListIsReadOnly(source, read.status);
  const canSend = view !== undefined && !readOnly;
  const drafts = noteDraftsFor(props.listKey);
  const held = useSyncExternalStore(drafts.subscribe, drafts.held);

  /** Why the last change asked for was not made, and to which of them. */
  const [problem, setProblem] = useState<{
    readonly id: string;
    readonly asked: SavedNoteCommand["kind"];
    readonly message: string;
  }>();
  const send = useCallback(
    async (id: string, command: SavedNoteCommand): Promise<boolean> => {
      const outcome = await change(command);
      const { kind: asked } = command;
      // One deleted elsewhere already is as gone as it was asked to be.
      const gone =
        asked === "delete-saved-note" &&
        outcome.status === "refused" &&
        outcome.refusal.reason === "not-found";
      const message =
        gone || outcome.status === "saved"
          ? undefined
          : outcome.status === "refused"
            ? outcome.refusal.message
            : outcome.message;
      setProblem((said) => {
        if (message !== undefined) return { id, asked, message };
        // What went well takes back only what was said of the same.
        return said?.id === id && said.asked === asked ? undefined : said;
      });
      return message === undefined;
    },
    [change],
  );
  const placeOnHost = useCallback(
    async (noteId: string, { projects, tags }: Partial<NotePlaces>): Promise<void> => {
      if (projects !== undefined)
        await send(
          noteId,
          decodeSavedNoteCommand({ kind: "set-saved-note-projects", noteId, projects }),
        );
      if (tags !== undefined)
        await send(noteId, decodeSavedNoteCommand({ kind: "set-saved-note-tags", noteId, tags }));
    },
    [send],
  );
  useLayoutEffect(
    () => drafts.connect(change, canSend, placeOnHost),
    [drafts, change, canSend, placeOnHost],
  );
  useLayoutEffect(() => {
    if (view !== undefined) drafts.reconcile(view);
  }, [drafts, view]);

  const body = useRef<HTMLDivElement>(null);
  const narrow = useNarrowerThan(body, BOTH_FROM);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(DEFAULT_TODO_FILTER);
  const rows = useMemo(() => noteRows(kind, notes, held), [kind, notes, held]);
  const found = useMemo(() => searchNotes(search, notes, held), [search, notes, held]);
  const shown = useMemo(
    () => rows.filter((row) => (found?.has(row.id) ?? true) && inPlaces(row, filter)),
    [rows, found, filter],
  );

  // The page opens on the most recent one. Only one the person chose takes the
  // list's place where there is room for one of them.
  const [chosen, setChosen] = useState<{ readonly id: string; readonly byPerson: boolean }>();
  const recent = mostRecentRow(rows);
  const chosenRow = rows.find((row) => row.id === chosen?.id);
  if (chosenRow === undefined && recent !== undefined && (view !== undefined || held.size > 0))
    setChosen({ id: recent.id, byPerson: false });
  const alone = narrow && chosen?.byPerson === true && chosenRow !== undefined;
  const open = narrow && !alone ? undefined : chosenRow;
  const openId = open?.id;

  // Going anywhere else saves what was written: another row, view or page.
  useEffect(() => {
    if (openId === undefined) return undefined;
    const rest = () => drafts.settle(openId);
    globalThis.addEventListener("blur", rest);
    globalThis.addEventListener("pagehide", rest);
    return () => {
      globalThis.removeEventListener("blur", rest);
      globalThis.removeEventListener("pagehide", rest);
      drafts.leave(openId);
    };
  }, [drafts, openId]);

  const title = useRef<HTMLInputElement>(null);
  const text = useRef<ComposerInputElement>(null);
  const page = useRef<HTMLElement>(null);
  const make = useRef<HTMLButtonElement>(null);
  const give = useCallback(({ on, id }: FocusGoal) => {
    if (on === "row") document.getElementById(rowId(id))?.focus();
    else ({ title, text, page, make })[on].current?.focus();
  }, []);
  /** Where the focus goes once what was asked for is drawn. */
  const [focus, setFocus] = useState<FocusGoal>();
  // A menu or dialog that closes hands the focus back just after the page is
  // drawn: to its own button or, where that is gone, to that of a menu used
  // earlier. So it is given once more after that.
  useLayoutEffect(() => {
    if (focus === undefined) return;
    give(focus);
    queueMicrotask(() => give(focus));
  }, [focus, give]);
  const [deleting, setDeleting] = useState<NoteRow>();
  /** The last thing focused in the list or the open one. */
  const focused = useRef<Element | null>(null);
  useLayoutEffect(() => {
    if (focused.current?.isConnected !== false) return;
    const at = document.activeElement;
    const [first] = shown;
    // Deleted elsewhere, and the focus went with it. The page that takes its
    // place has it as a whole: a key meant for the lost one writes in no other.
    let next: FocusGoal | undefined;
    if (openId !== undefined) next = { on: "page", id: openId };
    else if (first !== undefined) next = { on: "row", id: first.id };
    else if (make.current !== null) next = { on: "make", id: "" };
    // Not yet while there is nothing to have it, or a dialog over the page has it.
    if (next === undefined || at?.closest('[role="dialog"]')) return;
    // It is looked for once: whoever has gone on since is not called back.
    focused.current = null;
    if (at !== document.body) return;
    queueMicrotask(() => {
      // Handed back to something in the notes, it stays there.
      if (focused.current === null) give(next);
    });
  }, [canSend, deleting, give, openId, shown]);
  /** What the person pressed goes away with the press, so the hands go to the text. */
  const writeOn = (id: string) => setFocus({ on: "text", id });

  const choose = useCallback((id: string) => {
    // What is said of this one is read in it, and what was said of another is over.
    setProblem((said) => (said?.id === id ? said : undefined));
    setChosen({ id, byPerson: true });
  }, []);
  /** Writing on in the open one leaves what is said of another where it is. */
  const writeIn = (id: string) => {
    setProblem((said) => (said?.id === id ? undefined : said));
    setChosen({ id, byPerson: true });
  };

  const begin = useCallback(() => {
    // What narrows the list would hide the one now being written.
    setSearch("");
    setFilter(DEFAULT_TODO_FILTER);
    const id = drafts.begin(kind);
    choose(id);
    setFocus({ on: "title", id });
  }, [choose, drafts, kind]);

  const asked = props.begin;
  const settled = read.status !== "loading";
  const canBegin = view !== undefined;
  useEffect(() => {
    if (!asked || !settled) return;
    if (canBegin) begin();
    onBegun();
  }, [asked, begin, canBegin, onBegun, settled]);

  const backToList = () => {
    if (chosen === undefined) return;
    setChosen({ ...chosen, byPerson: false });
    setFocus({ on: "row", id: chosen.id });
  };

  /**
   * The one beside it takes its place, so the hands stay where they were. The
   * answer says later whether they still are.
   */
  const moveOff = (id: string): (() => boolean) => {
    const at = shown.findIndex((row) => row.id === id);
    const next = shown[at + 1] ?? shown[at - 1];
    if (next !== undefined) setChosen({ id: next.id, byPerson: false });
    setFocus(next === undefined ? { on: "make", id } : { on: "row", id: next.id });
    return () =>
      document.activeElement ===
      (next === undefined ? make.current : document.getElementById(rowId(next.id)));
  };

  const askDelete = (row: NoteRow) => {
    const note = notes.find((each) => String(each.id) === row.id);
    if (note !== undefined && !canSend) return;
    const draft = drafts.held().get(row.id)?.draft;
    if (note === undefined && draft !== undefined && isEmpty(draft) && !mayBeOnHost(draft)) {
      moveOff(row.id);
      drafts.leave(row.id);
      return;
    }
    setDeleting(row);
  };

  const remove = async (row: NoteRow) => {
    const now = drafts.held().get(row.id);
    const note = notes.find((each) => String(each.id) === row.id);
    const stayed = moveOff(row.id);
    drafts.drop(row.id);
    const sent = note !== undefined || (now !== undefined && mayBeOnHost(now.draft));
    setDeleted((ids) => new Set(ids).add(row.id));
    const command = decodeSavedNoteCommand({ kind: "delete-saved-note", noteId: row.id });
    // Another window may have sent it a moment ago, which is not known here yet.
    if (!sent) return void change(command);
    if (await send(row.id, command)) return;
    // Still there: what was being written in it is, too.
    setDeleted((ids) => new Set([...ids].filter((id) => id !== row.id)));
    if (now !== undefined && !now.kept) drafts.putBack(now);
    // Opened again only if the person waits where the deletion left them.
    if (!stayed()) return;
    setChosen({ id: row.id, byPerson: true });
    setFocus({ on: "row", id: row.id });
  };

  const onRowKey = (event: KeyboardEvent<HTMLElement>) => {
    const id = (event.target as HTMLElement).id;
    const row = shown.find((each) => rowId(each.id) === id);
    if (row === undefined) return;
    if (event.key === "Enter") {
      event.preventDefault();
      choose(row.id);
      setFocus({ on: "text", id: row.id });
    } else if (event.key === "Delete" || event.key === "Backspace") {
      event.preventDefault();
      askDelete(row);
    }
  };

  const localHostId = props.thisHostId ?? view?.hostId;
  const choices = useMemo(
    () => todoProjectChoices(localHostId, props.projects),
    [localHostId, props.projects],
  );
  const known = useMemo(() => tagsInList(notes), [notes]);
  const tags = useMemo(() => tagsInList(rows), [rows]);
  const saved = useMemo(() => notes.filter((note) => note.kind === kind).length, [notes, kind]);
  const nothing = rows.length === 0;
  const notDeleted = problem?.asked === "delete-saved-note";
  /** The open one says its own. */
  const problemRow =
    problem?.id === openId ? undefined : rows.find((row) => row.id === problem?.id);
  const press = useCallback(
    (id: string) => {
      choose(id);
      if (narrow) setFocus({ on: "page", id });
    },
    [choose, narrow],
  );

  const newButton =
    view === undefined || nothing ? null : (
      <OctantButton
        className="notes-page__new"
        onClick={begin}
        ref={make}
        type="button"
        variant="secondary"
      >
        {words.make}
      </OctantButton>
    );

  return (
    <Surface
      ariaLabel={words.title}
      bodyRef={body}
      className="notes-page"
      header={
        <SurfaceHeader
          title="Notebook"
          {...(alone ? { onBack: backToList, backLabel: words.back } : {})}
          {...(alone || saved === 0
            ? {}
            : { detail: `${String(saved)} ${saved === 1 ? kind : `${kind}s`}` })}
          {...(newButton === null ? {} : { actions: newButton })}
        />
      }
      measure="wide"
    >
      <SurfaceTools label={`${words.title} controls`}>
        {nothing || alone ? null : (
          <>
            <label className="surface-toolbar__search">
              <span className="sr-only">{words.search}</span>
              <Search aria-hidden="true" size={16} />
              <OctantInput
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  const [first] = shown;
                  if (event.key !== "ArrowDown" || first === undefined) return;
                  event.preventDefault();
                  setFocus({ on: "row", id: first.id });
                }}
                placeholder={words.search}
                type="search"
                value={search}
              />
            </label>
            <PlacesFilterMenu
              choices={choices}
              filter={filter}
              onChange={(places) => setFilter({ ...filter, ...places })}
              onReset={() => setFilter(DEFAULT_TODO_FILTER)}
              tags={tags}
            />
          </>
        )}
        {props.views}
      </SurfaceTools>
      {nothing ? (
        read.status === "loading" ? (
          <p className="oct-row-detail todos-page__note notes-page__reading" role="status">
            {words.reading}
          </p>
        ) : (
          <div className="surface-page-empty">
            {read.status === "failed" ? (
              <OctantEmpty layout="line" title={read.message} />
            ) : (
              <OctantEmpty
                action={
                  <OctantButton onClick={begin} ref={make} type="button" variant="secondary">
                    {words.make}
                  </OctantButton>
                }
                detail={words.noneDetail}
                layout="line"
                title={words.none}
              />
            )}
          </div>
        )
      ) : (
        <div
          className="notes-split"
          data-alone={alone ? "true" : undefined}
          onFocus={(event) => {
            focused.current = event.target;
          }}
        >
          {alone ? null : (
            <div
              className="notes-split__list oct-under-bar"
              // Moving through the list opens what it moves to, where both have room.
              onFocus={(event) => {
                if (narrow) return;
                const row = shown.find((each) => rowId(each.id) === event.target.id);
                if (row !== undefined && row.id !== openId) choose(row.id);
              }}
            >
              {read.status === "failed" ? (
                <p className="oct-row-detail todos-page__note" role="status">
                  {view === undefined
                    ? read.message
                    : `${read.message} The list below is the last one read.`}
                </p>
              ) : null}
              {problemRow === undefined || problem === undefined ? null : (
                <p className="oct-row-detail todos-page__note" role="status">
                  {`“${problemRow.title}” was not ${notDeleted ? "deleted" : "changed"}. ${problem.message}`}
                </p>
              )}
              {shown.length === 0 ? (
                <p className="oct-row-detail todos-page__note" role="status">
                  {words.noMatch}
                </p>
              ) : (
                <NoteList
                  label={words.title}
                  onKeyDown={onRowKey}
                  onPress={press}
                  open={narrow ? undefined : openId}
                  rows={shown}
                />
              )}
            </div>
          )}
          {open === undefined ? null : (
            <OpenNote
              askDelete={() => askDelete(open)}
              canSend={canSend}
              choices={choices}
              held={held.get(open.id)}
              hostId={localHostId}
              key={open.id}
              kind={kind}
              known={known}
              note={notes.find((note) => String(note.id) === open.id)}
              onWriteIn={writeIn}
              onLeft={moveOff}
              onStart={props.onStart}
              otherProjects={props.otherProjects}
              pageRef={page}
              problem={
                problem?.id === open.id
                  ? `${notDeleted ? "Not deleted. " : ""}${problem.message}`
                  : undefined
              }
              projects={props.projects}
              row={open}
              placeOnHost={placeOnHost}
              startWord={words.start}
              drafts={drafts}
              textRef={text}
              titleRef={title}
              writeOn={writeOn}
            />
          )}
        </div>
      )}
      {deleting === undefined ? null : (
        <OctantConfirmDialog
          confirmLabel={`Delete ${kind}`}
          destructive
          onCancel={() => setDeleting(undefined)}
          onConfirm={() => {
            setDeleting(undefined);
            void remove(deleting);
          }}
          title={`Delete this ${kind}?`}
        >
          “{deleting.title}” is removed from every device.
        </OctantConfirmDialog>
      )}
    </Surface>
  );
}

/** The rows, each two lines: its title, then its age and first words. */
const NoteList = memo(function NoteList(props: {
  readonly label: string;
  readonly rows: ReadonlyArray<NoteRow>;
  readonly open: string | undefined;
  readonly onPress: (id: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
}) {
  const now = useMinuteTick().getTime();
  return (
    <OctantListbox
      aria-label={props.label}
      className="note-list"
      loop={false}
      navigation="roving"
      onKeyDown={props.onKeyDown}
    >
      {props.rows.map((row) => (
        <NoteListRow
          age={shortAge(row.changedAt, now) ?? ""}
          key={row.id}
          onPress={props.onPress}
          open={row.id === props.open}
          row={row}
        />
      ))}
    </OctantListbox>
  );
});

const NoteListRow = memo(function NoteListRow(props: {
  readonly row: NoteRow;
  readonly age: string;
  readonly open: boolean;
  readonly onPress: (id: string) => void;
}) {
  const { row } = props;
  return (
    <OctantListboxOption
      className="note-list__row"
      id={rowId(row.id)}
      onClick={() => props.onPress(row.id)}
      selected={props.open}
    >
      <span className="note-list__title">{row.title}</span>
      <span className="note-list__line">
        <span className="note-list__age">{row.unsaved ? "Not saved yet" : props.age}</span>
        {row.words === "" ? null : <span className="note-list__words">{row.words}</span>}
      </span>
    </OctantListboxOption>
  );
});

/** What the open one shows and where each change to it goes. */
function OpenNote(props: {
  readonly kind: SavedNoteKind;
  readonly row: NoteRow;
  readonly note: SavedNote | undefined;
  readonly held: HeldNote | undefined;
  readonly drafts: NoteDrafts;
  readonly canSend: boolean;
  readonly problem: string | undefined;
  readonly choices: Parameters<typeof NoteProjects>[0]["choices"];
  readonly projects: ReadonlyArray<TodoProjectSource>;
  readonly otherProjects: ReadonlyArray<StartProject> | undefined;
  readonly hostId: StableHostId | undefined;
  readonly known: ReadonlyArray<string>;
  readonly startWord: string;
  readonly onStart: NotesPageProps["onStart"];
  readonly onWriteIn: (id: string) => void;
  /** The open one goes; the one beside it takes its place. */
  readonly onLeft: (id: string) => void;
  readonly writeOn: (id: string) => void;
  readonly placeOnHost: (id: string, places: Partial<NotePlaces>) => Promise<void>;
  readonly askDelete: () => void;
  readonly pageRef: Parameters<typeof NoteEditor>[0]["pageRef"];
  readonly titleRef: Parameters<typeof NoteEditor>[0]["titleRef"];
  readonly textRef: Parameters<typeof NoteEditor>[0]["textRef"];
}) {
  const { canSend, drafts, held, hostId, kind, note, onStart, row } = props;
  const words = held?.draft ?? note ?? { title: "", text: "" };
  const { placing } = drafts;
  const asked = useSyncExternalStore(placing.subscribe, placing.asked).get(row.id);
  const { projects, tags } = { ...row, ...asked };
  // One the host is known to have is placed there at once, a new one takes its places along.
  const tell = async (places: Partial<NotePlaces>) => {
    if (!drafts.place(row.id, places)) await props.placeOnHost(row.id, places);
  };
  const place = (places: Partial<NotePlaces>) => placing.place(row.id, places, tell);
  const placeable = note === undefined || canSend;
  const uses = wordsToUse(kind, words);
  return (
    <NoteEditor
      held={held}
      kind={kind}
      // With no way to save, a text nobody is writing in stays as it was read.
      locked={!canSend && held === undefined}
      onDelete={props.askDelete}
      onKeepMine={() => {
        const id = drafts.keepMine(row.id);
        props.onWriteIn(id);
        props.writeOn(id);
      }}
      onShowTheirs={() => {
        if (held?.elsewhere === "deleted") props.onLeft(row.id);
        else props.writeOn(row.id);
        drafts.takeTheirs(row.id);
      }}
      onTryAgain={() => {
        void drafts.save(row.id);
        props.writeOn(row.id);
      }}
      onWrite={(next) => {
        props.onWriteIn(row.id);
        drafts.write(row.id, next, note);
      }}
      pageRef={props.pageRef}
      places={
        hostId === undefined ? null : (
          <>
            <NoteProjects
              choices={props.choices}
              hostId={hostId}
              links={projects}
              onChange={placeable ? (links) => place({ projects: links }) : undefined}
              projects={props.projects}
            />
            <NoteTags
              known={props.known}
              onChange={placeable ? (next) => place({ tags: next }) : undefined}
              tags={tags}
            />
          </>
        )
      }
      problem={props.problem}
      row={row}
      start={
        onStart === undefined || hostId === undefined ? null : (
          <StartControl
            disabled={uses.trim() === ""}
            hostId={hostId}
            links={projects}
            name={row.title}
            onStart={(target) => onStart({ id: row.id, title: row.title, text: uses }, target)}
            otherProjects={props.otherProjects}
            projects={props.projects}
            variant={kind === "prompt" ? "default" : "secondary"}
            verb={props.startWord}
            words={props.startWord}
          />
        )
      }
      textRef={props.textRef}
      titleRef={props.titleRef}
      words={words}
    />
  );
}
