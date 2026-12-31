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
  const nothingMatches = props.files.kind === "changes" && props.files.threadPaths.length === 0;
  const previewId = props.files.kind === "changes" ? props.files.previewOperationId : undefined;
  useEffect(() => {
    // With no file to put back on its own, the choice that works comes first.
    if (props.open) setScope(nothingMatches ? "conversation" : "both");
    setWholeFolder(false);
  }, [props.open, previewId, nothingMatches]);
  const idPrefix = useId();
  const titleId = `${idPrefix}-title`;
  const detailId = `${idPrefix}-detail`;
  const filesId = `${idPrefix}-files`;
  const reasonId = `${idPrefix}-reason`;
  const ready =
    props.removedTurns !== undefined &&
    props.files.kind !== "loading" &&
    (chosen === "conversation" ||
      wholeFolder ||
      (props.files.kind === "changes" && props.files.threadPaths.length > 0));
  const heldBack =
    !props.busy && chosen !== "conversation" && nothingMatches && !wholeFolder
      ? "Tick Restore the whole folder, or choose Conversation only."
      : undefined;
  const takesConversation = chosen !== "files";
  const takesFiles = chosen !== "conversation";
  // Said of the files as they are listed: each group is marked Goes back or Stays.
  const listsOtherFiles =
    props.files.kind === "changes" && props.files.total > props.files.threadPaths.length;
  const filesOutcome = (point: string) =>
    nothingMatches && !wholeFolder
      ? "The files below stay as they are."
      : listsOtherFiles && !wholeFolder
        ? `The files changed during this thread’s turns go back to how they were before ${point}.`
        : `The files below go back to how they were before ${point}.`;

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
            ? `This removes ${props.removedTurns === 1 ? "this message and its reply" : `this message and the ${props.removedTurns - 1} after it`} from the conversation. They stop reaching the model${props.returnsMessage ? ", and your message comes back to the composer to edit" : ""}.${takesFiles ? ` ${filesOutcome("it")}` : ""}`
            : `Your conversation stays as it is. ${filesOutcome("this message")}`}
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
      {/* A heading and a line only where there are files to read under them. */}
      {props.files.kind === "changes" && takesFiles ? (
        <section aria-labelledby={filesId} className="rewind-dialog__section">
          <h3 className="oct-section-label" id={filesId}>
            Files
          </h3>
          {props.files.threadPaths.length > 0 ? (
            <RewindPaths
              label="Changed during this thread’s turns"
              outcome="Goes back"
              paths={props.files.threadPaths}
            />
          ) : null}
          {props.files.total > props.files.threadPaths.length ? (
            <RewindPaths
              hidden={hidden}
              label="Other edits"
              outcome={wholeFolder ? "Goes back" : "Stays"}
              paths={props.files.otherPaths}
            />
          ) : null}
          <label className="rewind-dialog__folder oct-row-detail">
            <OctantCheckbox
              checked={wholeFolder}
              disabled={props.busy}
              onChange={(event) => setWholeFolder(event.target.checked)}
            />
            Restore the whole folder
          </label>
          {wholeFolder ? (
            <p className="oct-meta">
              This also overwrites your later edits and work from other threads.
            </p>
          ) : null}
        </section>
      ) : (
        <p
          className="oct-row-detail rewind-dialog__detail"
          {...(props.files.kind === "loading" ? { role: "status" } : {})}
        >
          {props.files.kind === "loading"
            ? "Comparing the files with this point…"
            : props.files.kind === "unavailable"
              ? props.files.reason
              : props.files.kind === "unchanged"
                ? "No file differs from this point, so files stay as they are."
                : "Files stay as they are."}
        </p>
      )}
      {/* Said only where it costs something: a provider that goes on from the
          kept turns itself is what everyone expects. */}
      {takesConversation && props.rollback === "handoff" ? (
        <p className="oct-meta rewind-dialog__rollback">
          Your next message starts a fresh session with the kept turns handed over as text.
        </p>
      ) : null}
      {props.message === undefined ? null : (
        <OctantAlert className="rewind-dialog__message" tone="danger">
          {props.message}
        </OctantAlert>
      )}
      <OctantDialogFooter reason={heldBack} reasonId={reasonId}>
        <OctantButton
          disabled={props.busy}
          onClick={props.onClose}
          ref={cancel}
          type="button"
          variant="secondary"
        >
          Cancel
        </OctantButton>
        <OctantButton
          {...(heldBack === undefined ? {} : { "aria-describedby": reasonId })}
          disabled={props.busy || !ready}
          onClick={() => props.onRewind(chosen, wholeFolder ? "folder" : "thread")}
          type="button"
          variant="danger"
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

/** One group of files under its name, with what happens to all of them at the end of that line. */
function RewindPaths(props: {
  readonly label: string;
  readonly outcome: "Goes back" | "Stays";
  readonly paths: ReadonlyArray<string>;
  readonly hidden?: number;
}) {
  return (
    <div className="rewind-dialog__group">
      <p className="oct-row-detail rewind-dialog__group-name">
        <span>{props.label}</span>
        <span>{props.outcome}</span>
      </p>
      <ul aria-label={props.label} className="rewind-dialog__paths">
        {props.paths.map((path) => (
          <li key={path}>{path}</li>
        ))}
      </ul>
      {props.hidden === undefined || props.hidden <= 0 ? null : (
        <p className="oct-meta">and {props.hidden} more</p>
      )}
    </div>
  );
}
