import { SAVED_NOTE_TEXT_MAX_CHARACTERS, type SavedNoteKind } from "@octant/contracts/saved-notes";
import { TODO_TITLE_MAX_CHARACTERS } from "@octant/contracts/todos";
import { useId, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import { ComposerInput, type ComposerInputElement } from "../composer/ComposerInput";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { useMinuteTick } from "../polling/useMinuteTick";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantMenu } from "../ui/base/OctantMenu";
import { Ellipsis, Trash2 } from "../ui/icons";
import type { NoteWords } from "./noteDraftModel";
import type { HeldNote } from "./noteDrafts";
import { caretAfter, changedAgo, withText, wordsToUse, type NoteRow } from "./savedNoteModel";

export const NOTE_NAMES: Record<SavedNoteKind, string> = { note: "note", prompt: "prompt" };

const numberFormat = new Intl.NumberFormat("en-US");

/** How many characters stand past what a note can hold. */
const charactersOver = (words: NoteWords) => words.text.length - SAVED_NOTE_TEXT_MAX_CHARACTERS;

/**
 * The open note or prompt, written straight on the page. It saves by itself
 * (`noteDrafts.ts`), so it says something only when that did not work.
 */
export function NoteEditor(props: {
  readonly kind: SavedNoteKind;
  readonly row: NoteRow;
  readonly words: NoteWords;
  readonly held: HeldNote | undefined;
  /** The list cannot be changed now, and nothing here waits to be saved. */
  readonly locked: boolean;
  readonly problem: string | undefined;
  readonly places: ReactNode;
  /** Use or Start. */
  readonly start: ReactNode;
  readonly pageRef: Ref<HTMLElement>;
  readonly titleRef: Ref<HTMLInputElement>;
  readonly textRef: Ref<ComposerInputElement>;
  readonly onWrite: (words: NoteWords) => void;
  readonly onTryAgain: () => void;
  readonly onShowTheirs: () => void;
  readonly onKeepMine: () => void;
  readonly onDelete: () => void;
}) {
  const { kind, words, held, locked } = props;
  const name = NOTE_NAMES[kind];
  const copies = wordsToUse(kind, words);
  const [copied, setCopied] = useState<string>();
  const problem = held?.problem ?? props.problem;
  const deleted = held?.elsewhere === "deleted";
  const stateId = useId();
  return (
    <article aria-label={props.row.title} className="note-page" ref={props.pageRef} tabIndex={-1}>
      <header className="note-page__head">
        <OctantInput
          aria-label="Title"
          autoComplete="off"
          className="note-page__title"
          maxLength={TODO_TITLE_MAX_CHARACTERS}
          onChange={(event) => props.onWrite({ ...words, title: event.target.value })}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.currentTarget
              .closest(".note-page")
              ?.querySelector<HTMLElement>(".note-page__text")
              ?.focus();
          }}
          placeholder="Title"
          readOnly={locked}
          ref={props.titleRef}
          unstyled
          value={words.title}
        />
        <div className="note-page__actions">
          {props.start}
          <OctantButton
            aria-label={`Copy ${props.row.title}`}
            className="note-page__copy"
            disabled={copies.trim() === ""}
            onClick={() =>
              void navigator.clipboard?.writeText(copies).then(
                () => setCopied(copies),
                () => undefined,
              )
            }
            type="button"
            variant="secondary"
          >
            {copied === copies ? "Copied" : "Copy"}
          </OctantButton>
          {locked ? null : (
            <OctantMenu
              align="end"
              items={[
                {
                  description: "Removed from every device",
                  destructive: true,
                  icon: <Trash2 aria-hidden="true" size={16} />,
                  label: "Delete…",
                  value: "delete",
                },
              ]}
              onValueChange={props.onDelete}
              selectionMode="action"
              trigger={<Ellipsis aria-hidden="true" size={16} />}
              triggerClassName="shell-icon-button"
              triggerLabel={`Actions for ${props.row.title}`}
              value=""
            />
          )}
        </div>
      </header>
      <div className="note-page__line">
        {props.places}
        <NoteState {...props} id={stateId} />
      </div>
      {held?.elsewhere === undefined ? null : (
        <OctantAlert
          action={
            <>
              <OctantButton onClick={props.onShowTheirs} size="sm" type="button" variant="ghost">
                {deleted ? "Discard" : "Show it"}
              </OctantButton>
              <OctantButton onClick={props.onKeepMine} size="sm" type="button" variant="secondary">
                Keep mine
              </OctantButton>
            </>
          }
          className="note-page__notice"
          tone="warning"
        >
          {deleted ? "Deleted elsewhere." : "Changed elsewhere."}
        </OctantAlert>
      )}
      {problem === undefined ? null : (
        <OctantAlert className="note-page__notice" tone="warning">
          {problem}
        </OctantAlert>
      )}
      <NoteText
        label="Text"
        {...(charactersOver(words) > 0 ? { tooLong: stateId } : {})}
        locked={locked}
        onType={(text) => props.onWrite(withText(kind, words, text))}
        placeholder={`Write a ${name}`}
        textRef={props.textRef}
        value={words.text}
      />
    </article>
  );
}

/** The end of the quiet line: when it last changed, or what keeps it from being saved. */
function NoteState(props: Parameters<typeof NoteEditor>[0] & { readonly id: string }) {
  const now = useMinuteTick();
  const { held, kind, row, words } = props;
  const over = charactersOver(words);
  if (over > 0) {
    return (
      <span className="note-page__state" id={props.id}>
        {over === 1
          ? "Too long to save. Take out 1 character."
          : `Too long to save. Take out ${numberFormat.format(over)} characters.`}
      </span>
    );
  }
  if (kind === "prompt" && words.title.trim() !== "" && words.text.trim() === "") {
    return (
      <span className="note-page__state" role="status">
        Write the prompt's text to save it.
      </span>
    );
  }
  if (held?.unsaved === true && held.elsewhere === undefined) {
    return (
      <span className="note-page__state" role="status">
        Not saved yet
        <OctantButton
          className="note-page__again"
          disabled={held.saving}
          onClick={props.onTryAgain}
          type="button"
          variant="link"
        >
          Try again
        </OctantButton>
      </span>
    );
  }
  // One nobody has saved has no time to tell.
  if (held !== undefined && held.draft.base === undefined) return null;
  return (
    <time
      className="note-page__state"
      dateTime={row.changedAt}
      title={absoluteTimeFormatter.format(row.changedAt)}
    >
      {changedAgo(row.changedAt, now.getTime())}
    </time>
  );
}

/**
 * The text, which fills the page and scrolls in itself. It is the field of every
 * message box, so a list, a box to tick or a heading looks here as it does there.
 * The list host may keep other words than were typed (a secret is replaced), and
 * the caret then stays by the words it stood at.
 */
function NoteText(props: {
  readonly label: string;
  readonly placeholder: string;
  readonly value: string;
  readonly locked: boolean;
  /** What says that it is too long to save, while it is. */
  readonly tooLong?: string;
  readonly textRef: Ref<ComposerInputElement>;
  readonly onType: (text: string) => void;
}) {
  const { value } = props;
  const typed = useRef({ text: value, start: 0, end: 0 });
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const before = typed.current;
    if (before.text === value) return;
    typed.current = {
      text: value,
      start: caretAfter(before.text, value, before.start),
      end: caretAfter(before.text, value, before.end),
    };
    const field = box.current?.querySelector<ComposerInputElement>(".note-page__text");
    if (field === null || field === undefined || field !== document.activeElement) return;
    field.setSelectionRange(typed.current.start, typed.current.end);
  }, [value]);
  const note = (field: ComposerInputElement) => {
    typed.current = { text: field.value, start: field.selectionStart, end: field.selectionEnd };
  };
  return (
    <div className="note-page__writing" ref={box}>
      <ComposerInput
        aria-describedby={props.tooLong}
        aria-invalid={props.tooLong === undefined ? undefined : true}
        aria-label={props.label}
        className="note-page__text"
        onChange={(event) => {
          note(event.target);
          props.onType(event.target.value);
        }}
        onSelect={(event) => note(event.target)}
        placeholder={props.placeholder}
        readOnly={props.locked}
        ref={props.textRef}
        savesItself
        value={value}
      />
    </div>
  );
}
