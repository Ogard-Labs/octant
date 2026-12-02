import type {
  CanvasRestoreConflict,
  CanvasRestoreScope,
  CanvasReviseRequest,
  CanvasVersionHistoryEntry,
} from "@octant/contracts/canvas-revision";
import { useCallback, useState } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantTextarea } from "../ui/base/OctantTextarea";

export interface ReviseCanvasDraftProps {
  readonly expectedSequence: number;
  readonly requestBase: Omit<
    CanvasReviseRequest,
    "schemaVersion" | "kind" | "requestId" | "expectedSequence" | "prompt"
  >;
  readonly onRevise: (request: CanvasReviseRequest) => Promise<boolean>;
}

export function ReviseCanvasDraft(props: ReviseCanvasDraftProps) {
  const [prompt, setPrompt] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = useCallback(async () => {
    if (prompt.trim().length === 0) {
      setMessage("Enter a refinement prompt.");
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
    if (accepted) {
      setPrompt("");
      setMessage("Revision saved.");
      return;
    }
    setMessage("Canvas revision was denied.");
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
      <label className="canvas-revise-form__label" htmlFor="canvas-revise-prompt">
        Refine canvas
      </label>
      <OctantTextarea
        id="canvas-revise-prompt"
        aria-label="Revision prompt"
        className="textarea"
        data-testid="canvas-revise-prompt"
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        rows={3}
      />
      <OctantButton
        type="submit"
        data-testid="canvas-revise-submit"
        disabled={submitting}
        size="sm"
        variant="secondary"
      >
        Revise
      </OctantButton>
      {message ? <div data-testid="canvas-revise-message">{message}</div> : null}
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
  readonly pendingRestore?: {
    readonly targetVersionId: string;
    readonly scope: CanvasRestoreScope;
    readonly message: string;
    readonly conflicts: ReadonlyArray<CanvasRestoreConflict>;
  };
  readonly onCancelRestore?: () => void;
  readonly restoreBusy?: boolean;
}

function checkpointBadge(entry: CanvasVersionHistoryEntry): string | undefined {
  const checkpoint = entry.checkpoint;
  if (checkpoint === undefined) return undefined;
  switch (checkpoint.kind) {
    case "manual-edit":
      return "Manual edit";
    case "agent-turn":
      return "Agent turn";
    case "restore-point":
      return checkpoint.restoredFromSequence === undefined
        ? "Restore point"
        : `Restored from v${String(checkpoint.restoredFromSequence)}`;
  }
}

export function CanvasVersionHistoryPanel(props: CanvasVersionHistoryPanelProps) {
  return (
    <section className="canvas-version-history" aria-label="Canvas version history">
      <h2 className="canvas-version-history__title">Version history</h2>
      {props.pendingRestore === undefined ? null : (
        <OctantAlert
          className="canvas-version-history__conflict"
          role="alert"
          testId="canvas-restore-conflict"
          tone="warning"
        >
          <p>{props.pendingRestore.message}</p>
          <ul>
            {props.pendingRestore.conflicts.map((conflict) => (
              <li
                key={`${String(conflict.blockId)}:${String(conflict.frameId ?? "")}:${String(conflict.modifiedAtSequence)}`}
              >
                {conflict.reason}
              </li>
            ))}
          </ul>
          <div className="canvas-version-history__conflict-actions">
            <OctantButton
              disabled={props.restoreBusy === true}
              onClick={() => props.onCancelRestore?.()}
              size="sm"
              type="button"
              variant="secondary"
            >
              Cancel
            </OctantButton>
            <OctantButton
              disabled={props.restoreBusy === true}
              onClick={() =>
                props.onRestore?.({
                  targetVersionId: props.pendingRestore?.targetVersionId ?? "",
                  scope: props.pendingRestore?.scope ?? { kind: "whole-version" },
                  acknowledgeConflicts: true,
                })
              }
              size="sm"
              type="button"
              variant="destructive"
            >
              Restore anyway
            </OctantButton>
          </div>
        </OctantAlert>
      )}
      <ol className="canvas-version-history__list" data-testid="canvas-version-history">
        {props.entries.map((entry) => {
          const isCurrent = String(entry.versionId) === String(props.currentVersionId);
          const isSelected = String(entry.versionId) === String(props.selectedVersionId);
          const badge = checkpointBadge(entry);
          const agentTurnId =
            entry.checkpoint?.kind === "agent-turn" ? entry.checkpoint.turnId : undefined;
          return (
            <li key={String(entry.versionId)}>
              <div className="canvas-version-history__row">
                <OctantButton
                  type="button"
                  className="canvas-version-history__item"
                  data-testid={`canvas-version-${entry.sequence}`}
                  aria-current={isSelected ? "true" : undefined}
                  onClick={() => props.onSelect(String(entry.versionId))}
                  variant="bare"
                >
                  <span className="canvas-version-history__sequence">v{entry.sequence}</span>
                  <span className="canvas-version-history__label">
                    {entry.title}
                    {isCurrent ? " (current)" : ""}
                  </span>
                  {badge === undefined ? null : (
                    <span className="canvas-version-history__badge">{badge}</span>
                  )}
                  {entry.promptSummary ? (
                    <span className="canvas-version-history__summary">{entry.promptSummary}</span>
                  ) : null}
                </OctantButton>
                <div className="canvas-version-history__actions">
                  {props.onShowChange !== undefined && entry.sequence > 1 ? (
                    <OctantButton
                      onClick={() => props.onShowChange?.(String(entry.versionId))}
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Show change
                    </OctantButton>
                  ) : null}
                  {props.onRestore !== undefined && !isCurrent ? (
                    <OctantButton
                      disabled={props.restoreBusy === true}
                      onClick={() =>
                        props.onRestore?.({
                          targetVersionId: String(entry.versionId),
                          scope: { kind: "whole-version" },
                        })
                      }
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Restore this version
                    </OctantButton>
                  ) : null}
                  {props.onRestore !== undefined &&
                  agentTurnId !== undefined &&
                  entry.sequence > 1 ? (
                    <OctantButton
                      disabled={props.restoreBusy === true}
                      onClick={() =>
                        props.onRestore?.({
                          targetVersionId: String(entry.versionId),
                          scope: { kind: "agent-turn", turnId: agentTurnId },
                        })
                      }
                      size="sm"
                      type="button"
                      variant="ghost"
                    >
                      Undo agent turn
                    </OctantButton>
                  ) : null}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
