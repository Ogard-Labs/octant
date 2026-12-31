import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { lazyOr } from "../lib/lazyOr";
import { OctantToneIcon } from "../ui/base/OctantAlert";
import { OctantIconButton } from "../ui/base/OctantButton";
import { OctantPopover } from "../ui/base/OctantPopover";
import { markHolds } from "../ui/holds";
import { ChevronDown, ChevronUp, X } from "../ui/icons";
import type { ComposerNoticeItem } from "./ComposerNotice";
import type { ComposerNoticeListProps } from "./ComposerNoticeList";
import { isQuietLine, moreSevere, noticeItemId, noticeRole, noticesInOrder } from "./noticeOrder";
import { useKeyboardHome } from "./useKeyboardHome";

// Loaded with the first popover opened: most threads never have one. Until it
// is here, and where it cannot be loaded, the words and the buttons stand bare.
const NoticeList = lazyOr<ComposerNoticeListProps>(
  async () => (await import("./ComposerNoticeList")).ComposerNoticeList,
  ({ notices }) => (
    <>
      {notices.map((notice) => (
        <div key={notice.key}>
          {notice.title} {notice.text} {notice.action} {notice.more}
        </div>
      ))}
    </>
  ),
);

/** The composer width under which the words come before the button beside them. */
const NARROW_COMPOSER = 440;

/**
 * Everything a composer has to say about its thread or about sending, as one
 * line in one place: 8px above the box, or under a start screen's line. It
 * shows the most serious message (why Send is held before any other), counts
 * the ones behind it, and offers at most one safe action. Every message stands
 * in full in its popover, with all it offers; nothing opens in place, so the
 * box never moves for a second message. The slot is empty, and takes no room,
 * when nothing applies.
 */
export function ComposerNoticePill(props: {
  readonly notices: ReadonlyArray<ComposerNoticeItem>;
  /** Makes the id of a message, so the prompt can name it in its description. */
  readonly idPrefix: string;
  /** The pill stands under a start screen's box, with its popover's room below it. */
  readonly start?: boolean;
  /**
   * No composer around it: a thread that is only read says the same in the same
   * place, and draws a passing message as the quiet line itself.
   */
  readonly alone?: boolean;
  /**
   * What has the place for now: a dictation, while it lasts. The message waits
   * behind it, whatever was typed in its popover with it, and is back after.
   */
  readonly inPlace?: ReactNode;
}) {
  const passing = props.alone === true ? props.notices.filter(isQuietLine).at(-1) : undefined;
  const notices =
    props.alone === true ? props.notices.filter((notice) => !isQuietLine(notice)) : props.notices;
  const ordered = noticesInOrder(notices);
  const shown = ordered[0];
  return (
    <div
      className={
        props.alone === true ? "composer-notices composer-notices--alone" : "composer-notices"
      }
      ref={markHolds}
    >
      {props.inPlace}
      {passing === undefined ? null : (
        <div className="composer-progress" role="status">
          <span className="composer-progress__line" title={passing.text}>
            {passing.text}
          </span>
        </div>
      )}
      {shown === undefined ? null : (
        <Pill
          hidden={props.inPlace !== undefined}
          idPrefix={props.idPrefix}
          notices={notices}
          ordered={ordered}
          shown={shown}
          start={props.start === true}
        />
      )}
    </div>
  );
}

function Pill(props: {
  readonly notices: ReadonlyArray<ComposerNoticeItem>;
  readonly ordered: ReadonlyArray<ComposerNoticeItem>;
  readonly shown: ComposerNoticeItem;
  readonly idPrefix: string;
  readonly start: boolean;
  readonly hidden: boolean;
}) {
  const { ordered, shown } = props;
  const [open, setOpen] = useState(false);
  // Once opened it stays in the page, so a half-pasted sign-in address is
  // still there when the person opens it again.
  const [opened, setOpened] = useState(false);
  const keyboard = useKeyboardHome(":scope > button:last-of-type:enabled");
  const words = useRef<HTMLDivElement>(null);
  const { cut, crowded } = useCutWords(words, shown.key, shown.action !== undefined, open);
  const behind = ordered.length - 1;
  const worse = ordered.find((notice) => moreSevere(notice.tone, shown.tone));
  const more = behind > 0 || shown.more !== undefined || cut || crowded || open;
  // Towards where the messages open, and back while they stand there.
  const Chevron = props.start === open ? ChevronUp : ChevronDown;
  const showAll =
    behind > 0 ? `Show all ${String(ordered.length)} messages` : "Show the whole message";
  return (
    <div
      className="thread-pill composer-notice"
      data-tone={shown.tone}
      hidden={props.hidden}
      {...keyboard}
    >
      <OctantToneIcon tone={shown.tone} />
      {/* The open list says every message whole, with its buttons, so the pill
          under it only counts them. */}
      {open ? (
        <span aria-hidden="true" className="thread-pill__words">
          <span className="thread-pill__title">
            {behind > 0 ? `${String(ordered.length)} messages` : "1 message"}
          </span>
        </span>
      ) : null}
      {/* Each message is announced once, as it comes. One waiting behind the
          count stays in the page for assistive technology, in the order the
          surface gave, so taking the pill's place says nothing again. */}
      {props.notices.map((notice) => (
        <div
          className={notice === shown && !open ? "thread-pill__words" : "sr-only"}
          id={noticeItemId(props.idPrefix, notice)}
          key={notice.key}
          {...(notice === shown ? { ref: words } : {})}
          {...(notice.label === undefined ? {} : { "aria-label": notice.label })}
          role={noticeRole(notice)}
        >
          {notice.title === undefined ? null : (
            <span className="thread-pill__title">
              {notice.text === undefined ? notice.title : asSentence(notice.title)}
            </span>
          )}{" "}
          {notice.title === undefined || notice.text === undefined ? (
            notice.text
          ) : (
            <span className="thread-pill__detail">{notice.text}</span>
          )}
        </div>
      ))}
      {crowded || open ? null : shown.action}
      {more ? (
        <OctantPopover
          align="end"
          anchor={() => words.current?.closest(".thread-pill") ?? null}
          className="foot-list composer-notice-popup"
          initialFocus="popup"
          keepMounted={opened}
          onOpenChange={(next) => {
            setOpen(next);
            if (next) setOpened(true);
          }}
          open={open && !props.hidden}
          side={props.start ? "bottom" : "top"}
          sideOffset={-1}
          title="Messages"
          trigger={
            <>
              {open || shown.moreLabel === undefined ? null : <span>{shown.moreLabel}</span>}
              {open || worse === undefined ? null : (
                <OctantToneIcon className="composer-notice__worse" tone={worse.tone} />
              )}
              {open || behind === 0 ? null : <span>{`+${String(behind)}`}</span>}
              <Chevron aria-hidden="true" size={16} />
            </>
          }
          triggerClassName="composer-notice__more"
          triggerLabel={shown.moreLabel === undefined ? showAll : `${shown.moreLabel}. ${showAll}`}
          triggerVariant="ghost"
        >
          <NoticeList notices={ordered} />
        </OctantPopover>
      ) : null}
      {open || shown.onDismiss === undefined ? null : (
        <OctantIconButton
          label={shown.dismissLabel ?? "Dismiss"}
          onClick={() => shown.onDismiss?.()}
          size="icon-sm"
          type="button"
        >
          <X aria-hidden="true" size={16} />
        </OctantIconButton>
      )}
    </div>
  );
}

/** The leading words end like a sentence where more words follow them on the line. */
function asSentence(title: string): string {
  return /[.?!…]$/.test(title) ? title : `${title}.`;
}

/**
 * Whether the pill's one line hides the end of its words. On a phone the button
 * beside them left room for sixteen letters: where the composer is narrow and
 * the words are cut, the button gives them its room and waits in the popover,
 * for as long as the message stands and the composer is no wider. While the
 * popover is open the words are not drawn, and what was measured stands.
 */
function useCutWords(
  words: RefObject<HTMLElement | null>,
  shown: string,
  hasAction: boolean,
  open: boolean,
): { readonly cut: boolean; readonly crowded: boolean } {
  const [cut, setCut] = useState(false);
  const [crowdedBy, setCrowdedBy] = useState<string>();
  useLayoutEffect(() => {
    const element = words.current;
    const slot = element?.closest(".composer-notices");
    if (open || element === null || slot === null || slot === undefined) return;
    const measure = () => {
      const over = element.scrollWidth > element.clientWidth;
      setCut(over);
      if (slot.clientWidth >= NARROW_COMPOSER) setCrowdedBy(undefined);
      else if (over && hasAction) setCrowdedBy(shown);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(slot);
    return () => observer.disconnect();
  }, [words, shown, hasAction, open]);
  return { cut, crowded: hasAction && crowdedBy === shown };
}
