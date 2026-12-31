import type {
  CanvasRestoreScope,
  CanvasReviseRequest,
  CanvasVersionHistoryEntry,
} from "@octant/contracts/canvas-revision";
import type { CanvasReviseSuggested } from "@octant/contracts/canvas-suggestion";
import { useCallback, useState } from "react";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantDialogFooter, OctantDialogHeader } from "../ui/base/OctantDialogParts";
import { OctantFieldError } from "../ui/base/OctantField";
import { OctantTextarea } from "../ui/base/OctantTextarea";
import { History, ReviewDiff, Undo2 } from "../ui/icons";

/** The dialog that holds the form names itself by its title and its sentence. */
export const CANVAS_REFINE_TITLE_ID = "canvas-refine-title";
export const CANVAS_REFINE_DESCRIPTION_ID = "canvas-refine-description";

export interface ReviseCanvasDraftProps {
  readonly expectedSequence: number;
  readonly requestBase: Omit<
    CanvasReviseRequest,
    "schemaVersion" | "kind" | "requestId" | "expectedSequence" | "prompt"
  >;
  /**
   * True when the revision was saved. When the Canvas has its agent suggest,
   * what became of the suggestion instead: held for the person to review, or,
   * when it changes nothing, none left waiting.
   */
  readonly onRevise: (request: CanvasReviseRequest) => Promise<boolean | CanvasReviseSuggested>;
  /** Closes the dialog without revising; absent, the form offers no Cancel. */
  readonly onCancel?: () => void;
}

/** What Refine says when the Canvas held the agent's revision rather than saving it. */
export function suggestedMessage(suggested: CanvasReviseSuggested): string {
  if (suggested.changes > 0)
    return "The agent's revision is held for your review above the artifact.";
  return suggested.replaced
    ? "The revision changed nothing, so the agent's earlier suggestion was withdrawn."
    : "The revision changed nothing, so nothing waits for your review.";
}

export function ReviseCanvasDraft(props: ReviseCanvasDraftProps) {
  const [prompt, setPrompt] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  // The field's own fault: nothing to send. It goes as soon as there is.
  const [missing, setMissing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = useCallback(async () => {
    if (prompt.trim().length === 0) {
      setMissing(true);
      setMessage(null);
      return;
    }
    setSubmitting(true);
    setMessage(null);
    const request: CanvasReviseRequest = {
      schemaVersion: 1,
      kind: "canvas-revise",
      requestId: crypto.randomUUID() as CanvasReviseRequest["requestId"],
      expectedSequence: props.expectedSequence,
      prompt: prompt.trim(),
      ...props.requestBase,
    };
    const accepted = await props.onRevise(request);
    setSubmitting(false);
    if (typeof accepted === "object") {
      setPrompt("");
      setMessage(suggestedMessage(accepted));
      return;
    }
    if (accepted) {
      setPrompt("");
      setMessage("Revision saved.");
      return;
    }
    setMessage("Artifact revision was denied.");
  }, [prompt, props]);

  return (
    <form
      className="canvas-revise-form"
      data-testid="canvas-revise-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void handleSubmit();
      }}
    >
      {/* The title names the field, so the field carries no second label
          that says the same two words in the body's type. The line under it
          says what the empty box is for. */}
      <OctantDialogHeader
        description="Say what to change in this artifact."
        descriptionId={CANVAS_REFINE_DESCRIPTION_ID}
        title="Refine artifact"
        titleId={CANVAS_REFINE_TITLE_ID}
      />
      <OctantTextarea
        id="canvas-revise-prompt"
        aria-describedby={missing ? "canvas-revise-missing" : undefined}
        aria-invalid={missing ? true : undefined}
        aria-label="Revision prompt"
        className="textarea"
        data-testid="canvas-revise-prompt"
        value={prompt}
        onChange={(event) => {
          setPrompt(event.target.value);
          if (event.target.value.trim().length > 0) setMissing(false);
        }}
        rows={3}
      />
      {missing ? (
        <OctantFieldError data-testid="canvas-revise-message" id="canvas-revise-missing">
          Enter a refinement prompt.
        </OctantFieldError>
      ) : null}
      <OctantDialogFooter
        {...(message === null
          ? {}
          : {
              leading: (
                <span data-testid="canvas-revise-message" role="status">
                  {message}
                </span>
              ),
            })}
      >
        {props.onCancel === undefined ? null : (
          <OctantButton onClick={props.onCancel} type="button" variant="secondary">
            Cancel
          </OctantButton>
        )}
        <OctantButton data-testid="canvas-revise-submit" disabled={submitting} type="submit">
          Revise
        </OctantButton>
      </OctantDialogFooter>
    </form>
  );
}

export interface CanvasVersionHistoryPanelProps {
  readonly entries: ReadonlyArray<CanvasVersionHistoryEntry>;
  readonly selectedVersionId: string;
  readonly currentVersionId: string;
  readonly onSelect: (versionId: string) => void;
  /** Opens a non-disruptive change summary comparing this version against its predecessor. */
  readonly onShowChange?: (versionId: string) => void;
  /** Restores an older version or undoes an agent turn as a new immutable version. */
  readonly onRestore?: (input: {
    readonly targetVersionId: string;
    readonly scope: CanvasRestoreScope;
    readonly acknowledgeConflicts?: boolean;
  }) => void;
  readonly restoreBusy?: boolean;
}

/** What made a version, in the reader's words. */
function versionStory(entry: CanvasVersionHistoryEntry): string {
  const checkpoint = entry.checkpoint;
  if (checkpoint?.kind === "restore-point") {
    return checkpoint.restoredFromSequence === undefined
      ? "Went back to an earlier version"
      : `Went back to version ${String(checkpoint.restoredFromSequence)}`;
  }
  const byAgent = checkpoint?.kind === "agent-turn" || entry.createdBy.kind === "agent";
  if (entry.sequence === 1) return byAgent ? "The agent made it" : "Created";
  return byAgent ? "The agent changed it" : "You changed it";
}

export function CanvasVersionHistoryPanel(props: CanvasVersionHistoryPanelProps) {
  // The one to go back to is most often the last but one.
  const newestFirst = [...props.entries].sort((left, right) => right.sequence - left.sequence);
  return (
    <section className="canvas-version-history" aria-label="Artifact version history">
      <h2 className="canvas-version-history__title">Version history</h2>
      <ol className="canvas-version-history__list" data-testid="canvas-version-history">
        {newestFirst.map((entry, index) => {
          const isCurrent = String(entry.versionId) === String(props.currentVersionId);
          const isSelected = String(entry.versionId) === String(props.selectedVersionId);
          const agentTurnId =
            entry.checkpoint?.kind === "agent-turn" ? entry.checkpoint.turnId : undefined;
          const before = newestFirst[index + 1];
          const writtenAt = absoluteTimeFormatter.format(new Date(entry.createdAt));
          return (
            <li className="canvas-version-history__row" key={String(entry.versionId)}>
              <OctantButton
                type="button"
                className="canvas-version-history__item"
                data-testid={`canvas-version-${entry.sequence}`}
                aria-current={isSelected ? "true" : undefined}
                onClick={() => props.onSelect(String(entry.versionId))}
                variant="bare"
              >
                <span className="canvas-version-history__label">{versionStory(entry)}</span>
                <span className="oct-menu-detail">
                  <time dateTime={entry.createdAt} title={writtenAt}>
                    {relativeTimeLabel(entry.createdAt)}
                  </time>
                  {` · Version ${String(entry.sequence)}${isCurrent ? " · Current" : ""}`}
                </span>
                {before !== undefined && before.title !== entry.title ? (
                  <span className="oct-menu-detail">{`Renamed to ${entry.title}`}</span>
                ) : null}
                {entry.promptSummary ? (
                  <span className="oct-menu-detail">{entry.promptSummary}</span>
                ) : null}
              </OctantButton>
              <div className="canvas-version-history__actions">
                {props.onShowChange !== undefined && entry.sequence > 1 ? (
                  <OctantIconButton
                    label={`Show what changed in version ${String(entry.sequence)}`}
                    onClick={() => props.onShowChange?.(String(entry.versionId))}
                    size="icon-sm"
                  >
                    <ReviewDiff aria-hidden="true" size={16} />
                  </OctantIconButton>
                ) : null}
                {props.onRestore !== undefined &&
                agentTurnId !== undefined &&
                entry.sequence > 1 ? (
                  <OctantIconButton
                    disabled={props.restoreBusy === true}
                    label={`Undo the agent's change in version ${String(entry.sequence)}`}
                    onClick={() =>
                      props.onRestore?.({
                        targetVersionId: String(entry.versionId),
                        scope: { kind: "agent-turn", turnId: agentTurnId },
                      })
                    }
                    size="icon-sm"
                  >
                    <Undo2 aria-hidden="true" size={16} />
                  </OctantIconButton>
                ) : null}
                {props.onRestore !== undefined && !isCurrent ? (
                  <OctantIconButton
                    disabled={props.restoreBusy === true}
                    label={`Go back to version ${String(entry.sequence)}`}
                    onClick={() =>
                      props.onRestore?.({
                        targetVersionId: String(entry.versionId),
                        scope: { kind: "whole-version" },
                      })
                    }
                    size="icon-sm"
                  >
                    <History aria-hidden="true" size={16} />
                  </OctantIconButton>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
