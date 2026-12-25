import { useRef } from "react";
import { OctantToneIcon } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import type { ComposerNoticeItem } from "./ComposerNotice";
import "./composer-notice-list.css";

export interface ComposerNoticeListProps {
  readonly notices: ReadonlyArray<ComposerNoticeItem>;
}

/**
 * Every message the composer has, in full and with everything it offers: the
 * inside of the pill's popover. An answer that grants access stands here only,
 * under the words that say what it grants.
 */
export function ComposerNoticeList({ notices }: ComposerNoticeListProps) {
  const list = useRef<HTMLDivElement>(null);
  return (
    <div className="composer-notice-list" ref={list} tabIndex={-1}>
      {notices.map((notice) => {
        const name = notice.label ?? notice.title;
        return (
          <div
            className="composer-notice-list__item"
            data-tone={notice.tone}
            key={notice.key}
            role="group"
            {...(name === undefined ? {} : { "aria-label": name })}
          >
            <OctantToneIcon tone={notice.tone} />
            {notice.title === undefined ? null : (
              <p className="composer-notice-list__title">{notice.title}</p>
            )}
            {notice.text === undefined ? null : (
              <div className="composer-notice-list__text">{notice.text}</div>
            )}
            <div className="composer-notice-list__actions">
              {notice.onDismiss === undefined ? null : (
                <OctantButton
                  onClick={() => {
                    // The button leaves with its message; the keyboard stays
                    // in the popover, on what is left.
                    list.current?.focus();
                    notice.onDismiss?.();
                  }}
                  size="sm"
                  type="button"
                  variant="ghost"
                >
                  {notice.dismissLabel ?? "Dismiss"}
                </OctantButton>
              )}
              {notice.action}
              {notice.more}
            </div>
          </div>
        );
      })}
    </div>
  );
}
