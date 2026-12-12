import type {
  CodeTurnReviewCapture,
  CodeTurnReviewPreview,
  ThreadFinishedReceipt,
} from "@octant/contracts";
import { Camera, ChevronRight } from "../ui/icons";
import { CodeTurnChangedFilesCard } from "./CodeTurnChangedFilesCard";

export function CodeTurnReviewPreviewCard(props: {
  readonly proof?: ThreadFinishedReceipt | undefined;
  readonly preview: CodeTurnReviewPreview;
  readonly onReviewFile?: (path: string, capture: CodeTurnReviewCapture) => void;
  readonly onUndo?: () => void;
  readonly undoDisabled?: boolean;
  readonly reviewUnavailable?: string;
  readonly settled: boolean;
}) {
  const capture = props.preview.capture;
  const finalMissing = props.settled && capture?.final !== true;
  const firstFile = capture?.changedFiles.files[0];
  return (
    <section aria-label="Captured turn changes">
      {/* The host's notes about the checkout read as one quiet line under the
          reply, so they are not mistaken for part of the answer. */}
      <details className="turn-activity__disclosure code-turn-capture">
        <summary>
          <ChevronRight aria-hidden="true" className="turn-activity__chevron" size={16} />
          <Camera aria-hidden="true" className="turn-activity__kind-icon" size={16} />
          <span className="turn-activity__name">
            Checkout capture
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
                {capture.final ? "Final" : "Latest"} capture {capture.version} ·{" "}
                <time dateTime={capture.capturedAt}>
                  {new Date(capture.capturedAt).toLocaleTimeString()}
                </time>
                {" · "}since start tree {capture.baseline.slice(0, 8)}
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
      {capture === undefined ? null : (
        <CodeTurnChangedFilesCard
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
