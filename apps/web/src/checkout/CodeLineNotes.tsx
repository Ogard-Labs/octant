import "./code-line-notes.css";
import { createPortal } from "react-dom";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useLiveComposerDraft } from "../composer/liveComposerDrafts";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTextarea } from "../ui/base/OctantTextarea";

/** A changed line the person picked in the diff, with the text shown there. */
export interface CodeLineNoteAnchor {
  readonly path: string;
  readonly side: "original" | "modified";
  readonly line: number;
  readonly text: string;
  /**
   * The commit whose diff the line was picked from, where that matters: a
   * GitHub line comment belongs to the head the person read, even when a newer
   * head arrives while the comment is still being written.
   */
  readonly revision?: string;
}

export interface CodeLineNote {
  readonly id: string;
  readonly path: string;
  readonly side: "original" | "modified";
  readonly startLine: number;
  readonly endLine: number;
  readonly excerpt: string;
  readonly text: string;
  readonly revision?: string;
}

export type CodeLineNotesSendResult =
  | { readonly status: "sent" }
  | { readonly status: "refused"; readonly message: string };

/** Long enough to recognise the line, short enough that a minified line cannot flood the message. */
const EXCERPT_LIMIT = 120;

export function lineNoteExcerpt(text: string): string {
  const line = text.trim();
  return line.length <= EXCERPT_LIMIT ? line : `${line.slice(0, EXCERPT_LIMIT - 1)}…`;
}

function singleLineNotePath(path: string): string {
  return path.replace(/\r/g, "\\r").replace(/\n/g, "\\n");
}

function lineNoteAnchorLabel(note: Pick<CodeLineNote, "path" | "side" | "startLine" | "endLine">) {
  const side = note.side === "modified" ? "new" : "old";
  const path = singleLineNotePath(note.path);
  return note.endLine > note.startLine
    ? `${path}, ${side} lines ${note.startLine}–${note.endLine}`
    : `${path}, ${side} line ${note.startLine}`;
}

/**
 * The one follow-up message a set of line notes becomes. It is plain person
 * text: each anchor, the quoted first line, then the note, numbered in the
 * order the person added them.
 */
export function lineNotesMessage(notes: ReadonlyArray<CodeLineNote>): string {
  const items = notes.map((note, index) =>
    [
      `${index + 1}. ${lineNoteAnchorLabel(note)}`,
      ...(note.excerpt.length === 0 ? [] : [`   > ${note.excerpt}`]),
      ...note.text
        .trim()
        .split("\n")
        .map((line) => `   ${line}`),
    ].join("\n"),
  );
  return ["Notes on the changed lines:", ...items].join("\n\n");
}

interface Draft {
  readonly anchor: Omit<CodeLineNote, "id" | "text" | "endLine">;
  readonly editingId?: string;
  readonly text: string;
  readonly through: string;
}

/** The line a note is being written on. */
export type CodeLineNoteDraftLine = Pick<CodeLineNoteAnchor, "path" | "side" | "line">;

/**
 * Notes on a turn's changed lines, held here until the person sends them
 * together. They are unsent drafts of this view: nothing is journaled, and
 * sending goes through the thread's ordinary send path.
 */
export function CodeLineNotes(props: {
  readonly anchor?: CodeLineNoteAnchor;
  /** Where the note being written is drawn: under its own line, in the diff. */
  readonly formHost?: HTMLElement | undefined;
  /** The line a note is being written on, and nothing once it is closed. */
  readonly onDraftLine?: (line: CodeLineNoteDraftLine | undefined) => void;
  readonly onSend?: (message: string) => Promise<CodeLineNotesSendResult>;
  /** Why sending is not possible right now; the notes stay either way. */
  readonly sendUnavailable?: string;
  /**
   * False where a note can never go to a thread (a GitLab merge request), so
   * the hint beside the forge comment does not offer one.
   */
  readonly notesReachThreads?: false;
  /** Optional compact control rendered directly under the Send notes button. */
  readonly sendFooter?: ReactNode;
  /**
   * A second, explicit destination for the note being written: a comment the
   * person drafts for GitHub instead of a note for a thread. It leaves this
   * list at once, so "Send notes" never carries it.
   */
  readonly onCommentOnGitHub?: (note: Omit<CodeLineNote, "id">) => void;
  /**
   * The last line a GitHub comment starting at this anchor may run through (the
   * end of its hunk). A "through" line past it is refused before drafting,
   * because GitHub would refuse the whole review for one such comment.
   */
  readonly githubThroughLimit?: (anchor: Draft["anchor"]) => number | undefined;
  /** Why drafting for GitHub is not possible right now, shown beside the button. */
  readonly commentOnGitHubUnavailable?: string;
  /** Where the drafted comment goes; a GitLab merge request's says GitLab. */
  readonly forgeName?: "GitHub" | "GitLab";
}) {
  const forgeName = props.forgeName ?? "GitHub";
  const [notes, setNotes] = useState<ReadonlyArray<CodeLineNote>>([]);
  const [draft, setDraft] = useState<Draft>();
  useLiveComposerDraft(notes.length > 0 || (draft?.text ?? "").trim() !== "");
  const [pendingAnchor, setPendingAnchor] = useState<CodeLineNoteAnchor>();
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string>();
  const noteFieldId = useId();
  const throughFieldId = useId();
  const noteFieldRef = useRef<HTMLTextAreaElement>(null);
  const draftTextRef = useRef("");
  draftTextRef.current = draft?.text ?? "";

  const openDraftForAnchor = (nextAnchor: CodeLineNoteAnchor) => {
    setNotice(undefined);
    setPendingAnchor(undefined);
    setDraft({
      anchor: {
        path: nextAnchor.path,
        side: nextAnchor.side,
        startLine: nextAnchor.line,
        excerpt: lineNoteExcerpt(nextAnchor.text),
        ...(nextAnchor.revision === undefined ? {} : { revision: nextAnchor.revision }),
      },
      text: "",
      through: "",
    });
  };

  // The diff opens the row the form stands in after it hears which line it is.
  const openedFrom = useRef<Element | null>(null);
  const formRef = useRef<HTMLDivElement>(null);
  const { path, side, startLine } = draft?.anchor ?? {};
  const onDraftLine = useRef(props.onDraftLine);
  onDraftLine.current = props.onDraftLine;
  useEffect(() => {
    onDraftLine.current?.(
      path === undefined || side === undefined || startLine === undefined
        ? undefined
        : { path, side, line: startLine },
    );
  }, [path, side, startLine]);
  useEffect(() => {
    if (path === undefined || noteFieldRef.current === null) return;
    // Moving the form under its line drops the keyboard to the page for a moment.
    const from = document.activeElement;
    if (from !== document.body && formRef.current?.contains(from) !== true)
      openedFrom.current = from;
    noteFieldRef.current.focus({ preventScroll: true });
    // On its way to a row of the diff, or its line would scroll out of sight.
    if (props.formHost === undefined && onDraftLine.current !== undefined) return;
    // The whole form, not only the field the keyboard is in.
    formRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [path, side, startLine, props.formHost]);

  function closeDraft() {
    setDraft(undefined);
    setPendingAnchor(undefined);
    // The keyboard goes back to the line it came from.
    const opener = openedFrom.current;
    openedFrom.current = null;
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
  }

  const anchor = props.anchor;
  useEffect(() => {
    if (anchor === undefined) return;
    if (draftTextRef.current.trim().length > 0) {
      setPendingAnchor(anchor);
      return;
    }
    openDraftForAnchor(anchor);
  }, [anchor]);

  const through = draft === undefined ? undefined : Number(draft.through);
  const throughValid =
    draft !== undefined &&
    (draft.through.trim().length === 0 ||
      (through !== undefined && Number.isInteger(through) && through >= draft.anchor.startLine));

  const githubLimit =
    draft === undefined || through === undefined || draft.through.trim().length === 0
      ? undefined
      : props.githubThroughLimit?.(draft.anchor);
  const throughOutsideHunk =
    githubLimit !== undefined && through !== undefined && through > githubLimit;

  function saveDraft() {
    if (draft === undefined || draft.text.trim().length === 0 || !throughValid) return;
    const endLine =
      draft.through.trim().length === 0 ? draft.anchor.startLine : Number(draft.through);
    const note: CodeLineNote = {
      ...draft.anchor,
      id: draft.editingId ?? globalThis.crypto.randomUUID(),
      endLine,
      text: draft.text.trim(),
    };
    setNotes((current) =>
      draft.editingId === undefined
        ? [...current, note]
        : current.map((entry) => (entry.id === draft.editingId ? note : entry)),
    );
    closeDraft();
  }

  function commentOnGitHub() {
    if (draft === undefined || draft.text.trim().length === 0 || !throughValid) return;
    if (throughOutsideHunk) return;
    props.onCommentOnGitHub?.({
      ...draft.anchor,
      endLine: draft.through.trim().length === 0 ? draft.anchor.startLine : Number(draft.through),
      text: draft.text.trim(),
    });
    closeDraft();
    setNotice(`Drafted for ${forgeName}. Submit your review comments from the Timeline tab.`);
  }

  async function send() {
    if (props.onSend === undefined || notes.length === 0 || sending || editing) return;
    const sent = notes;
    setSending(true);
    setNotice(undefined);
    try {
      const result = await props.onSend(lineNotesMessage(sent));
      if (result.status === "sent") {
        setNotes((current) => current.filter((note) => !sent.includes(note)));
        setNotice(
          sent.length === 1
            ? "Sent 1 note to this thread."
            : `Sent ${sent.length} notes to this thread.`,
        );
      } else setNotice(`${result.message} Your notes are kept.`);
    } catch {
      setNotice("The notes could not be sent. Your notes are kept.");
    } finally {
      setSending(false);
    }
  }

  // Sending mid-edit would send the note's old text and then let Save write
  // the edit into a note that is already gone.
  const editing = draft?.editingId !== undefined;
  const sendHeld = editing
    ? "Save or cancel the note you are editing before sending."
    : props.sendUnavailable;
  const pendingLabel = notes.length === 1 ? "Send 1 note" : `Send ${notes.length} notes`;
  const form =
    draft === undefined ? null : (
      <div aria-label="New note" className="code-line-notes__form" ref={formRef} role="group">
        <p className="code-line-notes__anchor">
          {lineNoteAnchorLabel({ ...draft.anchor, endLine: draft.anchor.startLine })}
        </p>
        {draft.anchor.excerpt.length === 0 || props.formHost !== undefined ? null : (
          <code className="code-line-notes__excerpt">{draft.anchor.excerpt}</code>
        )}
        <label className="code-delivery-pane__field" htmlFor={throughFieldId}>
          Through line (optional)
        </label>
        <OctantInput
          id={throughFieldId}
          inputMode="numeric"
          aria-invalid={!throughValid}
          value={draft.through}
          onChange={(event) => setDraft({ ...draft, through: event.target.value })}
        />
        {throughValid ? null : (
          <p className="code-line-notes__hint" role="status">
            {`Enter a line on the same side, ${draft.anchor.startLine} or later.`}
          </p>
        )}
        <label className="code-delivery-pane__field" htmlFor={noteFieldId}>
          Note
        </label>
        <OctantTextarea
          id={noteFieldId}
          ref={noteFieldRef}
          value={draft.text}
          onChange={(event) => setDraft({ ...draft, text: event.target.value })}
        />
        {pendingAnchor === undefined ? null : (
          <OctantAlert layout="row" tone="warning">
            <span>
              You have an unsaved note. Switch to{" "}
              {lineNoteAnchorLabel({
                path: pendingAnchor.path,
                side: pendingAnchor.side,
                startLine: pendingAnchor.line,
                endLine: pendingAnchor.line,
              })}
              ?
            </span>
            <div className="code-line-notes__actions">
              <OctantButton
                onClick={() => openDraftForAnchor(pendingAnchor)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Discard draft and switch
              </OctantButton>
              <OctantButton
                onClick={() => setPendingAnchor(undefined)}
                size="sm"
                type="button"
                variant="ghost"
              >
                Keep editing
              </OctantButton>
            </div>
          </OctantAlert>
        )}
        <div className="code-line-notes__actions">
          <OctantButton
            type="button"
            size="sm"
            variant="secondary"
            disabled={draft.text.trim().length === 0 || !throughValid}
            onClick={saveDraft}
          >
            {draft.editingId === undefined ? "Add note" : "Save note"}
          </OctantButton>
          <OctantButton type="button" size="sm" variant="ghost" onClick={closeDraft}>
            Cancel
          </OctantButton>
          {props.onCommentOnGitHub === undefined || draft.editingId !== undefined ? null : (
            <OctantButton
              type="button"
              size="sm"
              variant="secondary"
              disabled={
                draft.text.trim().length === 0 ||
                !throughValid ||
                throughOutsideHunk ||
                props.commentOnGitHubUnavailable !== undefined
              }
              onClick={commentOnGitHub}
            >
              {`Comment on ${forgeName}`}
            </OctantButton>
          )}
        </div>
        {props.onCommentOnGitHub === undefined || draft.editingId !== undefined ? null : (
          <p className="code-line-notes__hint" role="status">
            {props.commentOnGitHubUnavailable ??
              (throughOutsideHunk
                ? `${forgeName} only takes lines inside this hunk, up to ${String(githubLimit)}.${
                    props.notesReachThreads === false
                      ? ""
                      : " Add note still keeps it for a thread."
                  }`
                : null) ??
              (props.notesReachThreads === false
                ? `Comment on ${forgeName} drafts it for your review.`
                : `Add note keeps it for a thread. Comment on ${forgeName} drafts it for your review.`)}
          </p>
        )}
      </div>
    );
  return (
    <section aria-label="Line notes" className="code-line-notes">
      <h3 className="code-line-notes__title">Line notes</h3>
      {form === null ? (
        notes.length === 0 ? (
          <p className="code-line-notes__hint">
            Select a line number in the diff to leave a note. Notes stay here until you send them
            together as one message.
          </p>
        ) : null
      ) : props.formHost === undefined ? (
        form
      ) : (
        createPortal(form, props.formHost)
      )}
      {notes.length === 0 ? null : (
        <>
          <ul aria-label="Pending notes" className="code-line-notes__list">
            {notes.map((note) => {
              const label = lineNoteAnchorLabel(note);
              return (
                <li key={note.id}>
                  <span className="code-line-notes__anchor">{label}</span>
                  {note.excerpt.length === 0 ? null : (
                    <code className="code-line-notes__excerpt">{note.excerpt}</code>
                  )}
                  <p>{note.text}</p>
                  <div className="code-line-notes__actions">
                    <OctantButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Edit note on ${label}`}
                      disabled={sending}
                      onClick={() =>
                        setDraft({
                          anchor: {
                            path: note.path,
                            side: note.side,
                            startLine: note.startLine,
                            excerpt: note.excerpt,
                          },
                          editingId: note.id,
                          text: note.text,
                          through: note.endLine > note.startLine ? String(note.endLine) : "",
                        })
                      }
                    >
                      Edit
                    </OctantButton>
                    <OctantButton
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove note on ${label}`}
                      disabled={sending}
                      onClick={() => {
                        setNotes((current) => current.filter((entry) => entry.id !== note.id));
                        if (draft?.editingId === note.id) setDraft(undefined);
                      }}
                    >
                      Remove
                    </OctantButton>
                  </div>
                </li>
              );
            })}
          </ul>
          <OctantButton
            type="button"
            size="sm"
            variant="default"
            disabled={sending || props.onSend === undefined || sendHeld !== undefined}
            onClick={() => void send()}
          >
            {sending ? "Sending…" : pendingLabel}
          </OctantButton>
          {props.sendFooter === undefined ? null : props.sendFooter}
          {sendHeld === undefined ? null : (
            <p className="code-line-notes__hint" role="status">
              {sendHeld}
            </p>
          )}
        </>
      )}
      {notice === undefined ? null : <OctantAlert tone="neutral">{notice}</OctantAlert>}
    </section>
  );
}
