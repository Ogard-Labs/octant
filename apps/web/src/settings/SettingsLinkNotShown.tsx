import { useEffect, useState, type RefObject } from "react";
import { OctantAlert } from "../ui/base/OctantAlert";

/** How long a page may take to draw a linked row before it is said to be missing. */
export const SETTINGS_ROW_WAIT_MS = 2_500;

export interface SettingsLinkNotShownProps {
  /** The row a link or a search result named, if it named one. */
  readonly settingId: string | undefined;
  /** The row's name, as the search result showed it. */
  readonly label: string | undefined;
  /** The page's column, where the row would be. */
  readonly page: RefObject<HTMLElement | null>;
  /** Whether this window is a browser, which draws fewer rows than the app. */
  readonly inBrowser: boolean;
}

/**
 * Says so when a link names a row this page does not have here: some rows are
 * drawn only in the desktop app, and some only once there is something to show.
 * Without it the page opened, nothing took focus and no word was said.
 */
export function SettingsLinkNotShown(props: SettingsLinkNotShownProps) {
  const { settingId, page } = props;
  const [missing, setMissing] = useState<string>();

  useEffect(() => {
    setMissing(undefined);
    const column = page.current;
    if (settingId === undefined || column === null) return;
    const found = () =>
      [...column.querySelectorAll("[data-setting-id]")].some(
        (row) => row.getAttribute("data-setting-id") === settingId,
      ) ||
      // Something else took the link: a panel, or the row it is a part of. The
      // page's title takes focus too, and stands in for nothing.
      (column.contains(document.activeElement) &&
        document.activeElement?.closest("[data-setting-id]") != null);
    let observer: MutationObserver | undefined;
    const timer = window.setTimeout(() => {
      if (found()) return;
      setMissing(settingId);
      observer = new MutationObserver(() => {
        if (found()) setMissing(undefined);
      });
      observer.observe(column, { childList: true, subtree: true });
    }, SETTINGS_ROW_WAIT_MS);
    return () => {
      window.clearTimeout(timer);
      observer?.disconnect();
    };
  }, [settingId, page]);

  if (missing === undefined || missing !== settingId || props.label === undefined) return null;
  return (
    <OctantAlert className="settings-link-missing" role="status" tone="neutral">
      “{props.label}” is not on this page right now.{" "}
      {props.inBrowser
        ? "Some settings are only in the Octant app on the computer that runs your threads."
        : "It appears once there is something for it to change."}
    </OctantAlert>
  );
}
