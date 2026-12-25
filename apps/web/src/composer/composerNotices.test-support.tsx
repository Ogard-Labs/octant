import { screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { useCallback, useState, type ReactNode } from "react";
import { ComposerNoticeSinkProvider, type ComposerNoticeItem } from "./ComposerNotice";
import { ComposerNoticePill } from "./ComposerNoticePill";
// Loaded up front: the first load of the lazy half can outlast a findBy wait.
import "./ComposerNoticeList";

/** The pill on screen, or a failure that says none is. */
export function noticePill(): HTMLElement {
  const pill = document.querySelector<HTMLElement>(".composer-notices > .thread-pill");
  if (pill === null) throw new Error("No composer is saying anything.");
  return pill;
}

/**
 * The message the pill draws. The ones behind it stay in the pill for assistive
 * technology, so only this says which comes first.
 */
export function shownNotice(): HTMLElement | null {
  return noticePill().querySelector<HTMLElement>(".thread-pill__words");
}

/** Opens the pill's popover and returns it, with every message and all they offer. */
export async function openNotices(user: UserEvent): Promise<HTMLElement> {
  const more = noticePill().querySelector<HTMLElement>(".composer-notice__more");
  if (more === null) throw new Error("The pill has nothing more to open.");
  await user.click(more);
  return screen.findByRole("dialog", { name: "Messages" });
}

/**
 * The pill and the quiet line as a composer draws them, for a test of a part
 * that hands its messages to one: `notices` are what the surface says, and
 * whatever the children publish joins them.
 */
export function ComposerNotices(props: {
  readonly notices?: ReadonlyArray<ComposerNoticeItem>;
  readonly children?: ReactNode;
}) {
  const [published, setPublished] = useState<ReadonlyMap<string, ComposerNoticeItem>>(new Map());
  const publish = useCallback((item: ComposerNoticeItem | undefined, key: string) => {
    setPublished((current) => {
      const next = new Map(current);
      if (item === undefined) next.delete(key);
      else next.set(key, item);
      return next;
    });
  }, []);
  const all = [...(props.notices ?? []), ...published.values()];
  return (
    <ComposerNoticeSinkProvider set={publish}>
      {all
        .filter((notice) => notice.transient === true)
        .map((notice) => (
          <p className="composer-progress__line" key={notice.key}>
            {notice.text}
          </p>
        ))}
      <ComposerNoticePill
        idPrefix="composer"
        notices={all.filter((notice) => notice.transient !== true)}
      />
      {props.children}
    </ComposerNoticeSinkProvider>
  );
}
