import type { TurnLoopNotice, TurnStallNotice } from "@octant/contracts";
import { turnLoopNoticeSentence, turnStallNoticeSentence } from "@octant/domain";
import { OctantButton } from "../ui/base/OctantButton";

export interface TurnLoopStallNoticeProps {
  readonly loopNotice?: TurnLoopNotice;
  readonly stallNotice?: TurnStallNotice;
  readonly running: boolean;
  readonly stopping?: boolean;
  readonly onStop?: () => void;
}

/**
 * Quiet thread lines for loop notices (or Strict loop stops) and silent-turn
 * stall notices outside Strict. Offers an inline Stop button while the turn
 * is still running and omits it once the turn settles.
 */
export function TurnLoopStallNotice(props: TurnLoopStallNoticeProps) {
  const { loopNotice, stallNotice, running, stopping, onStop } = props;
  if (loopNotice === undefined && stallNotice === undefined) return null;

  return (
    <>
      {loopNotice === undefined ? null : (
        <p className="reply-note" role="note">
          <span>{turnLoopNoticeSentence(loopNotice)}</span>
          {running && loopNotice.kind === "turn-loop-noticed" && onStop !== undefined ? (
            <OctantButton
              disabled={stopping === true}
              onClick={onStop}
              size="sm"
              type="button"
              variant="secondary"
            >
              Stop
            </OctantButton>
          ) : null}
        </p>
      )}
      {stallNotice === undefined ? null : (
        <p className="reply-note" role="note">
          <span>{turnStallNoticeSentence(stallNotice)}</span>
          {running && onStop !== undefined ? (
            <OctantButton
              disabled={stopping === true}
              onClick={onStop}
              size="sm"
              type="button"
              variant="secondary"
            >
              Stop
            </OctantButton>
          ) : null}
        </p>
      )}
    </>
  );
}
