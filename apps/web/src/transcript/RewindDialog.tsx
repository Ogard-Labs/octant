import { useEffect, useId, useRef, useState } from "react";
import type { RewindFileChanges, RewindFileScope } from "@octant/client-runtime/rewind-files";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import "./rewind-dialog.css";

export type RewindScope = "conversation" | "files" | "both";

/**
 * The composer after a rewind: the removed message comes back to edit, and a
 * draft the person was already writing stays below it rather than being lost.
 */
export function composerAfterRewind(returned: string, draft: string): string {
  return draft.trim().length === 0 ? returned : `${returned}\n\n${draft}`;
}

/** What putting the files back would change, as the host previewed it. */
export type RewindFilesPreview =
  | { readonly kind: "loading" }
  | RewindFileChanges
  | { readonly kind: "unchanged" }
  /** The sentence says why; the conversation can still be rewound. */
  | { readonly kind: "unavailable"; readonly reason: string };

export interface RewindDialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  /** Turns the rewind removes; undefined while the preview is read. */
  readonly removedTurns: number | undefined;
  /** Whether the first message it removes is the person's, and so comes back to edit. */
  readonly returnsMessage: boolean;
  readonly files: RewindFilesPreview;
  /** How the conversation continues after it, when the host said. */
  readonly rollback?: "native" | "handoff";
  readonly busy: boolean;
  /** Why the preview or the rewind did not go through. */
  readonly message?: string;
  readonly onRewind: (scope: RewindScope, fileScope: RewindFileScope) => void;
}

const SCOPE_LABEL: Readonly<Record<RewindScope, string>> = {
  both: "Conversation and files",
  conversation: "Conversation only",
  files: "Files only",
};

/**
 * The one question before a rewind. It says what leaves the conversation and
 * which files would be overwritten before anything happens, and offers only
 * the parts that can be taken back: files that cannot come back leave the
 * conversation as the only choice, with the reason beside it.
 */
export function RewindDialog(props: RewindDialogProps) {
  const filesAvailable = props.files.kind === "changes";
  const scopes: ReadonlyArray<RewindScope> = filesAvailable
    ? ["both", "conversation", "files"]
    : ["conversation"];
  const [scope, setScope] = useState<RewindScope>("both");
  const [wholeFolder, setWholeFolder] = useState(false);
  const hidden =
    props.files.kind === "changes"
      ? props.files.total - props.files.threadPaths.length - props.files.otherPaths.length
      : 0;
  const chosen = scopes.includes(scope) ? scope : "conversation";
  const cancel = useRef<HTMLButtonElement>(null);
  const previewId = props.files.kind === "changes" ? props.files.previewOperationId : undefined;
  useEffect(() => {
    if (props.open) setScope("both");
    setWholeFolder(false);
  }, [props.open, previewId]);
  const idPrefix = useId();
  const titleId = `${idPrefix}-title`;
  const detailId = `${idPrefix}-detail`;
  const filesId = `${idPrefix}-files`;
  const ready =
    props.removedTurns !== undefined &&
    props.files.kind !== "loading" &&
    (chosen === "conversation" ||
      wholeFolder ||
      (props.files.kind === "changes" && props.files.threadPaths.length > 0));
  const takesConversation = chosen !== "files";
  const takesFiles = chosen !== "conversation";

  return (
    <OctantDialog
      className="rewind-dialog"
      describedBy={detailId}
      initialFocus={cancel}
      label="Rewind to here"
      labelledBy={titleId}
      onClose={props.onClose}
      open={props.open}
    >
      <OctantDialogHeader
        title={takesConversation ? "Rewind to here" : "Restore files to here"}
        titleId={titleId}
      />
      <p className="oct-row-detail rewind-dialog__detail" id={detailId}>
        {props.removedTurns === undefined
          ? "Reading what this would change…"
          : takesConversation
            ? `This removes ${props.removedTurns === 1 ? "this message and its reply" : `this message and the ${props.removedTurns - 1} after it`} from the conversation. They stop reaching the model${props.returnsMessage ? ", and your message comes back to the composer to edit" : ""}.`
            : "Your conversation stays as it is. Selected files go back to how they were before this message."}
      </p>
      {scopes.length > 1 ? (
        <OctantToggleGroup<RewindScope>
          aria-label="What to rewind"
          className="segmented rewind-dialog__scope"
          onValueChange={(value) => {
            const selected = value[0];
            if (selected !== undefined) {
              setScope(selected);
              setWholeFolder(false);
            }
          }}
          value={[chosen]}
        >
          {scopes.map((candidate) => (
            <OctantToggleGroupItem className="segment" key={candidate} value={candidate}>
              {SCOPE_LABEL[candidate]}
            </OctantToggleGroupItem>
          ))}
        </OctantToggleGroup>
      ) : null}
      <section aria-labelledby={filesId} className="rewind-dialog__section">
        <h3 className="oct-section-label" id={filesId}>
          Files
        </h3>
        {props.files.kind === "loading" ? (
          <p className="oct-row-detail" role="status">
            Comparing the files with this point…
          </p>
        ) : props.files.kind === "unchanged" ? (
          <p className="oct-row-detail">
            No file differs from this point, so files stay as they are.
          </p>
        ) : props.files.kind === "unavailable" ? (
          <p className="oct-row-detail">{props.files.reason}</p>
        ) : takesFiles ? (
          <>
            <p className="oct-row-detail">
              {props.files.threadPaths.length === 0
                ? "No files can be matched to this thread’s turns."
                : "Changed during this thread’s turns · Restore"}
            </p>
            {props.files.threadPaths.length > 0 ? (
              <ul aria-label="Changed during this thread’s turns" className="rewind-dialog__paths">
                {props.files.threadPaths.map((path) => (
                  <li key={path}>{path}</li>
                ))}
              </ul>
            ) : null}
            {props.files.total > props.files.threadPaths.length ? (
              <>
                <p className="oct-row-detail">
                  {wholeFolder ? "Other edits · Restore" : "Other edits · Keep"}
                </p>
                <ul aria-label="Other edits" className="rewind-dialog__paths">
                  {props.files.otherPaths.map((path) => (
                    <li key={path}>{path}</li>
                  ))}
                </ul>
                {hidden > 0 ? <p className="oct-meta">and {hidden} more</p> : null}
              </>
            ) : null}
            <label className="rewind-dialog__folder oct-row-detail">
              <OctantCheckbox
                checked={wholeFolder}
                disabled={props.busy}
                onChange={(event) => setWholeFolder(event.target.checked)}
              />
              Restore the whole folder
            </label>
            <p className="oct-meta">
              {wholeFolder
                ? "This also overwrites your edits and work from other threads."
                : "Your later edits, other threads’ work and files Octant can’t verify stay as they are."}
            </p>
            <p className="oct-meta">Undo restore stays offered afterwards.</p>
          </>
        ) : (
          <p className="oct-row-detail">Files stay as they are.</p>
        )}
      </section>
      {takesConversation && props.rollback !== undefined ? (
        <p className="oct-meta rewind-dialog__rollback">
          {props.rollback === "native"
            ? "The provider continues its own session from the turns you keep."
            : "This provider cannot cut its own session back, so your next message starts a fresh session with the kept turns handed over as text."}
        </p>
      ) : null}
      {props.message === undefined ? null : (
        <OctantAlert className="rewind-dialog__message" tone="danger">
          {props.message}
        </OctantAlert>
      )}
      <OctantDialogFooter>
        <OctantButton
          disabled={props.busy}
          onClick={props.onClose}
          ref={cancel}
          type="button"
          variant="outline"
        >
          Cancel
        </OctantButton>
        <OctantButton
          disabled={props.busy || !ready}
          onClick={() => props.onRewind(chosen, wholeFolder ? "folder" : "thread")}
          type="button"
          variant="destructive"
        >
          {props.busy
            ? takesConversation
              ? "Rewinding…"
              : "Restoring…"
            : takesConversation
              ? takesFiles
                ? "Rewind and restore files"
                : "Rewind"
              : "Restore files"}
        </OctantButton>
      </OctantDialogFooter>
    </OctantDialog>
  );
}
