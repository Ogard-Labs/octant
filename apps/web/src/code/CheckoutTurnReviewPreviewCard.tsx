import type {
  CheckoutTurnReviewCapture,
  CheckoutTurnReviewPreview,
  ThreadFinishedReceipt,
} from "@octant/contracts";
import { Camera, ChevronRight } from "../ui/icons";
import { CheckoutTurnChangedFilesCard } from "./CheckoutTurnChangedFilesCard";

export function CheckoutTurnReviewPreviewCard(props: {
  readonly proof?: ThreadFinishedReceipt | undefined;
  readonly preview: CheckoutTurnReviewPreview;
  readonly onReviewFile?: (path: string, capture: CheckoutTurnReviewCapture) => void;
  readonly onUndo?: () => void;
  readonly undoDisabled?: boolean;
  readonly reviewUnavailable?: string;
  readonly settled: boolean;
  /** The turn's own tools edited files. */
  readonly editedFiles: boolean;
}) {
  const capture = props.preview.capture;
  const finalMissing = props.settled && capture?.final !== true;
  const firstFile = capture?.changedFiles.files[0];
  // A complete snapshot says nothing the changed files below do not: every
  // answer carried this row, and on most it only said "No files changed". A
  // missing one matters where the turn edited files, whose changes it would
  // have shown: a folder without Git has none, and every reply of a plain chat
  // carried a line about it.
  const notable =
    capture === undefined
      ? props.editedFiles
      : props.preview.status !== "ready" || finalMissing || capture.diff.truncated === true;
  return (
    <section aria-label="Captured turn changes">
      {/* The host's notes about the checkout read as one quiet line under the
          reply, so they are not mistaken for part of the answer. */}
      {notable ? (
        <details className="turn-activity__disclosure code-turn-capture">
          <summary>
            <ChevronRight aria-hidden="true" className="turn-activity__chevron" size={16} />
            <Camera aria-hidden="true" className="turn-activity__kind-icon" size={16} />
            <span className="turn-activity__name">
              {capture === undefined
                ? "No snapshot of the folder"
                : "Saved a snapshot of the folder"}
              {capture === undefined ? null : (
                <>
                  {" · "}
                  <time dateTime={capture.capturedAt}>
                    {new Date(capture.capturedAt).toLocaleTimeString([], {
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                </>
              )}
            </span>
          </summary>
          <div className="turn-activity__notes">
            {capture === undefined ? null : (
              <>
                {/* One line of facts, then only what applies. Three sentences
                  once stood here for a turn that changed nothing, two of them
                  repeating the host's own note below. */}
                <p>
                  {capture.final ? "Final" : "Latest"} snapshot ·{" "}
                  <time dateTime={capture.capturedAt} title={capture.baseline}>
                    {new Date(capture.capturedAt).toLocaleTimeString()}
                  </time>
                </p>
                {capture.changedFiles.total === 0 ? (
                  <p>No files changed.</p>
                ) : (
                  <p>Other people or agents may have changed these files.</p>
                )}
                {capture.diff.truncated === true ? (
                  <p role="status">Only part of this captured comparison is retained.</p>
                ) : null}
              </>
            )}
            <p role="status">
              {finalMissing
                ? "A final comparison was not captured. The last valid version remains available; later edits may be missing."
                : props.preview.explanation}
            </p>
          </div>
        </details>
      ) : null}
      {capture === undefined ? null : (
        <CheckoutTurnChangedFilesCard
          changedFiles={capture.changedFiles}
          proof={props.proof}
          comparison="captured-turn"
          {...(props.onReviewFile === undefined
            ? {}
            : {
                onReviewFile: (path) => props.onReviewFile?.(path, capture),
                ...(firstFile === undefined
                  ? {}
                  : { onReviewAll: () => props.onReviewFile?.(firstFile.path, capture) }),
              })}
          {...(props.onUndo === undefined ? {} : { onUndo: props.onUndo })}
          {...(props.undoDisabled === undefined ? {} : { undoDisabled: props.undoDisabled })}
          {...(props.reviewUnavailable === undefined
            ? {}
            : { reviewUnavailable: props.reviewUnavailable })}
        />
      )}
    </section>
  );
}
