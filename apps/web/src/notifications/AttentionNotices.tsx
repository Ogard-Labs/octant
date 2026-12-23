import { displayLabelText, type DisplayMaskOptions } from "@octant/domain/display-masking-policy";
import { OctantToast } from "../ui/base/OctantToast";
import { ATTENTION_BANNER_TITLES } from "./browserAttentionNotification";
import type { ThreadAnnouncement } from "./threadAttention";
import type { AttentionNotice } from "./useThreadAttentionNotifications";

/** A finished turn only reports something done, so its notice leaves by itself. */
export const FINISHED_NOTICE_LEAVES_AFTER_MS = 8_000;

/**
 * The tone of a notice. A failure reads as danger and a finished turn as
 * success; everything else is neutral, never the warning tone, whose amber
 * the product keeps off status.
 */
function noticeTone(reason: ThreadAnnouncement["reason"]): "success" | "danger" | "neutral" {
  if (reason === "turn-finished") return "success";
  if (reason === "turn-failed") return "danger";
  return "neutral";
}

function noticeDetail(item: ThreadAnnouncement, mask?: DisplayMaskOptions): string {
  // A quoted value in one field must never consume a match in the other.
  const title = displayLabelText(item.title, mask);
  return item.detail === undefined ? title : `${title} — ${displayLabelText(item.detail, mask)}`;
}

/**
 * The in-app notices the person turned on: one per event announced while the
 * window is in front, in the same fixed words as a banner, with Open thread.
 */
export function AttentionNotices(props: {
  readonly notices: ReadonlyArray<AttentionNotice>;
  readonly displayMask?: Pick<DisplayMaskOptions, "enabled" | "identities">;
  readonly onDismiss: (id: string) => void;
  readonly onOpenThread: (item: ThreadAnnouncement) => void;
}) {
  return (
    <>
      {props.notices.map(({ id, item }) => (
        <OctantToast
          key={id}
          action={{
            label: "Open thread",
            onSelect: () => {
              props.onDismiss(id);
              props.onOpenThread(item);
            },
          }}
          detail={noticeDetail(item, props.displayMask)}
          onDismiss={() => props.onDismiss(id)}
          title={ATTENTION_BANNER_TITLES[item.reason]}
          tone={noticeTone(item.reason)}
          {...(item.reason === "turn-finished"
            ? { leavesAfterMs: FINISHED_NOTICE_LEAVES_AFTER_MS }
            : {})}
        />
      ))}
    </>
  );
}
