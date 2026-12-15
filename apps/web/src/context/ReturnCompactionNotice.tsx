import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import { OctantToggleGroup, OctantToggleGroupItem } from "../ui/base/OctantToggleGroup";
import type { ComposerReturnCompaction, ReturnCompactionChoice } from "./returnCompaction";

export const RETURN_COMPACTION_TEXT =
  "The cache for this thread has expired. Compacting first makes this message and the ones after it cheaper.";

/**
 * The composer notice that offers to compact before the next message, or says
 * why the last "Compact first" sent it with the full history. A notice, not a
 * card that asks: Compact first is already chosen, so nothing waits on the
 * person, and the choice is theirs to change until they send.
 */
export function returnCompactionNotice(
  offer: ComposerReturnCompaction,
): ComposerNoticeItem | undefined {
  if (offer.sentWithout !== undefined) {
    return {
      key: "return-compaction",
      tone: "warning",
      role: "status",
      text: `${offer.sentWithout} Your message was sent with the full history.`,
    };
  }
  if (!offer.offered) return undefined;
  return {
    key: "return-compaction",
    tone: "neutral",
    role: "status",
    label: "Cache expired",
    text: RETURN_COMPACTION_TEXT,
    action: (
      <OctantToggleGroup<ReturnCompactionChoice>
        aria-label="Before this message"
        onValueChange={(value) => {
          const selected = value[0];
          if (selected !== undefined) offer.choose(selected);
        }}
        value={[offer.choice]}
      >
        <OctantToggleGroupItem value="compact">Compact first</OctantToggleGroupItem>
        <OctantToggleGroupItem value="keep">Keep full history</OctantToggleGroupItem>
      </OctantToggleGroup>
    ),
  };
}
