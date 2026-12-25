import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { OctantButton } from "../ui/base/OctantButton";
import type { ComposerReturnCompaction } from "./returnCompaction";

/**
 * The composer notice that offers to compact before the next message, or says
 * why the last "Compact first" sent it with the full history. A notice, not a
 * card that asks: Compact first is already chosen, so nothing waits on the
 * person. The line says what the next message will do, and its one button is
 * the other choice, until they send.
 */
export function returnCompactionNotice(
  offer: ComposerReturnCompaction,
): ComposerNoticeItem | undefined {
  if (offer.sentWithout !== undefined) {
    return {
      key: "return-compaction",
      tone: "warning",
      role: "status",
      title: "Not compacted",
      text: `${offer.sentWithout} Your message was sent with the full history.`,
    };
  }
  if (!offer.offered) return undefined;
  const compacts = offer.choice === "compact";
  return {
    key: "return-compaction",
    tone: "neutral",
    role: "status",
    label: "Cache expired",
    title: "Cache expired",
    text: compacts
      ? "Your next message compacts the thread first, which makes it and the ones after it cheaper."
      : "Your next message is sent with the full history. Compacting first makes it and the ones after it cheaper.",
    action: (
      <OctantButton
        onClick={() => offer.choose(compacts ? "keep" : "compact")}
        size="sm"
        type="button"
        variant="secondary"
      >
        {compacts ? "Keep full history" : "Compact first"}
      </OctantButton>
    ),
  };
}
