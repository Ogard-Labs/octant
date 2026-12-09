import { ContextClientFailure } from "@octant/client-runtime/context-client";
import type {
  ThreadExternalContentClearRefusal,
  ThreadExternalContentSource,
  ThreadExternalContentState,
} from "@octant/contracts/content-provenance";
import { describeSource } from "@octant/domain";
import { OutsideContent } from "../ui/icons";
import { useId, useRef, useState } from "react";
import { absoluteTimeFormatter } from "../lib/relativeTime";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import type { OutsideContentThread } from "./OutsideContentNotice";
import { outsideContentSourceIcon } from "./outsideContentSourceIcon";
import "./outside-content-dialog.css";

export function ReviewOutsideContentDialog(
  props: OutsideContentThread & {
    readonly busy: boolean;
    /** Whether the mark asks anything: below Full access. */
    readonly effective: boolean;
    readonly initial: ThreadExternalContentState;
    readonly onClose: () => void;
    readonly onSettled: (state: ThreadExternalContentState) => void;
    readonly restoreFocus: React.RefObject<HTMLElement | null>;
  },
) {
  const { client, mode, threadId } = props;
  // What the person is looking at, and so the version a clear names.
  const [shown, setShown] = useState(props.initial);
  const [pending, setPending] = useState(false);
  const [refusal, setRefusal] = useState<{
    readonly kind: "info" | "warning";
    readonly text: string;
  }>();

  async function clear() {
    if (pending || props.busy) return;
    setPending(true);
    setRefusal(undefined);
    try {
      const outcome = await client.clearExternalContent({
        mode,
        threadId,
        expectedVersion: shown.version,
      });
      if (outcome.kind === "cleared" || outcome.kind === "already-clear") {
        props.onSettled(outcome.state);
        return;
      }
      if (outcome.reason === "stale") {
        const next = outcome.state ?? (await client.readExternalContent({ mode, threadId }));
        if (!next.externalContentIngested) {
          props.onSettled(next);
          return;
        }
        setShown(next);
        setRefusal({ kind: "info", text: REFUSAL_COPY.stale });
        return;
      }
      setRefusal({ kind: "warning", text: REFUSAL_COPY[outcome.reason] });
    } catch (error) {
      setRefusal({
        kind: "warning",
        text:
          error instanceof ContextClientFailure && error.category === "unauthorized"
            ? REFUSAL_COPY.unauthorized
            : "Octant could not reach this computer to clear the mark. Try again.",
      });
    } finally {
      setPending(false);
    }
  }

  const titleId = useId();
  const descriptionId = useId();
  const cancel = useRef<HTMLButtonElement>(null);

  return (
    <OctantDialog
      className="octant-confirmation outside-content-dialog"
      describedBy={descriptionId}
      initialFocus={cancel}
      label="Outside content in this thread"
      labelledBy={titleId}
      onClose={() => {
        if (!pending) props.onClose();
      }}
      open
      restoreFocus={props.restoreFocus}
    >
      <div className="outside-content-dialog__body">
        <div className="outside-content-dialog__head">
          <span aria-hidden="true" className="outside-content-dialog__badge">
            <OutsideContent size={16} />
          </span>
          <div className="outside-content-dialog__heading">
            <h2 className="octant-confirmation__title" id={titleId}>
              Outside content in this thread
            </h2>
            <p className="outside-content-dialog__desc" id={descriptionId}>
              {/* Each claim is the host's rule: below Full access the taint gate
                  (`resolveThreadElevation`) asks before Octant's own irreversible
                  tools run, and only under Strict is the provider's own reviewer
                  withdrawn on a marked thread (`harnessAutoReviewEffective`), so
                  its requests reach the person. A provider's tools that it runs
                  without asking are never gated, so the dialog does not say they
                  all ask. */}
              Content Octant didn&apos;t write can try to steer the agent, for example into running
              a command, pushing code or sending data somewhere. Below Full access, Octant&apos;s
              own tools ask before an action that can&apos;t be undone. Turn on Strict to have the
              provider&apos;s own requests come to you instead of its reviewer.
            </p>
          </div>
        </div>
        <div className="outside-content-review">
          <ul aria-label="Outside content this thread read" className="outside-content-sources">
            {shown.sources.map((source) => {
              const timestamp = describeReadTimes(source);
              const SourceIcon = outsideContentSourceIcon(source.sourceLabel);
              return (
                <li className="outside-content-sources__row" key={source.sourceLabel}>
                  <div className="outside-content-sources__left">
                    <SourceIcon
                      aria-hidden="true"
                      className="outside-content-sources__icon"
                      size={16}
                    />
                    <div className="outside-content-sources__copy">
                      <span className="outside-content-sources__name">
                        {describeSource(source.sourceLabel)}
                      </span>
                      {timestamp === undefined ? null : (
                        <span className="outside-content-sources__meta">{timestamp}</span>
                      )}
                    </div>
                  </div>
                  <span className="outside-content-sources__count">
                    {source.ingestionCount === 1
                      ? "1 read"
                      : `${String(source.ingestionCount)} reads`}
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="outside-content-dialog__note">
            Clearing the mark confirms you&apos;ve reviewed this content. It doesn&apos;t undo what
            the model read, and new outside content will mark the thread again.
          </p>
          {props.busy ? (
            <p className="outside-content-review__reason" role="status">
              A turn is running or messages are queued. Clear the mark once the thread is idle.
            </p>
          ) : null}
          {refusal === undefined ? null : (
            <OctantAlert
              className="outside-content-review__message"
              tone={refusal.kind === "info" ? "neutral" : "warning"}
            >
              {refusal.text}
            </OctantAlert>
          )}
        </div>
      </div>
      <div className="outside-content-dialog__footer">
        <OctantButton
          disabled={pending}
          onClick={props.onClose}
          ref={cancel}
          size="sm"
          type="button"
          variant="outline"
        >
          {/* "Keep asking" is true only while the mark asks something; at Full
              access, reached from the Environment row, the mark asks nothing. */}
          {props.effective ? "Keep asking" : "Cancel"}
        </OctantButton>
        <OctantButton
          disabled={pending || props.busy}
          onClick={() => void clear()}
          size="sm"
          type="button"
          variant="solid"
        >
          Clear mark
        </OctantButton>
      </div>
    </OctantDialog>
  );
}

/** Formats recorded ingestion timestamps for a source card without inventing missing dates. */
function describeReadTimes(source: ThreadExternalContentSource): string | undefined {
  const first = formatTime(source.firstIngestedAt);
  const last = formatTime(source.lastIngestedAt);
  if (first !== undefined && last !== undefined && first !== last) {
    return `First ${first} · last ${last}`;
  }
  const latest = last ?? first;
  return latest === undefined ? undefined : `Last read ${latest}`;
}

function formatTime(at: string | undefined): string | undefined {
  if (at === undefined) return undefined;
  const parsed = new Date(at);
  return Number.isNaN(parsed.getTime()) ? undefined : absoluteTimeFormatter.format(parsed);
}

const REFUSAL_COPY: Record<ThreadExternalContentClearRefusal, string> = {
  stale: "New outside content arrived. Review the updated list, then clear.",
  "turn-active": "This thread is busy. Try again once its turn and queued messages have finished.",
  "turn-unconfirmed": "The last turn did not end cleanly. Check the thread, then try again.",
  unauthorized: "The mark cannot be cleared from this window.",
  "thread-unavailable": "This window cannot reach the thread, so its mark stays.",
};
