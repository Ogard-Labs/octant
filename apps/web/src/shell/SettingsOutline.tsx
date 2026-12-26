import { useEffect, useState, type MouseEvent } from "react";
import { revealSettingsAncestors, type SettingsOutlineEntry } from "../settings/primitives";

/** Fewer sections than this are all in sight, or one scroll away. */
const LINKED_SECTIONS = 4;

/** A section's top edge counts as reached once it is this far below the page's top. */
const READ_LINE_PX = 96;

function followSection(event: MouseEvent, entry: SettingsOutlineEntry) {
  event.preventDefault();
  // Open a containing disclosure before scrolling or the link lands on nothing.
  const scroll = () => entry.element.scrollIntoView?.({ block: "start" });
  if (revealSettingsAncestors(entry.element)) requestAnimationFrame(scroll);
  else scroll();
}

/** Whether the page runs past its window. A surface with no layout to measure counts as tall. */
function usePageIsTall(scrollRoot: React.RefObject<HTMLElement | null>): boolean {
  const [tall, setTall] = useState(false);
  // After layout effects: the page's own element is this list's parent, whose
  // ref is still empty while its children's layout effects run.
  useEffect(() => {
    const root = scrollRoot.current;
    if (root === null) return;
    const measure = () => setTall(root.clientHeight === 0 || root.scrollHeight > root.clientHeight);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    for (const child of root.children) observer.observe(child);
    return () => observer.disconnect();
  }, [scrollRoot]);
  return tall;
}

/**
 * "On this page": the sections of a long page, listed in the margin beside it
 * and marked as it scrolls. It stands outside the column, so a section that
 * loads late or a taller window never moves the page, and a Settings with no
 * margin to spare has the page and its search instead (settings.css).
 */
export function SettingsOutline(props: {
  readonly entries: ReadonlyArray<SettingsOutlineEntry>;
  readonly scrollRoot: React.RefObject<HTMLElement | null>;
}) {
  const [current, setCurrent] = useState<string>();
  const { entries, scrollRoot } = props;
  const tall = usePageIsTall(scrollRoot);

  useEffect(() => {
    const root = scrollRoot.current;
    if (root === null) return;
    let frameId: number | undefined;
    const update = () => {
      const top = root.getBoundingClientRect().top + READ_LINE_PX;
      let found: string | undefined = entries[0]?.id;
      for (const entry of entries) {
        // A section a page's search hides has no box; it is never "reached".
        if (entry.element.getClientRects().length === 0) continue;
        if (entry.element.getBoundingClientRect().top <= top) found = entry.id;
      }
      setCurrent(found);
    };
    const scheduleUpdate = () => {
      if (typeof requestAnimationFrame !== "function") {
        update();
        return;
      }
      if (frameId !== undefined) return;
      frameId = requestAnimationFrame(() => {
        frameId = undefined;
        update();
      });
    };
    update();
    root.addEventListener("scroll", scheduleUpdate, { passive: true });
    return () => {
      if (frameId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameId);
      }
      root.removeEventListener("scroll", scheduleUpdate);
    };
  }, [entries, scrollRoot]);

  if (!tall || entries.length < LINKED_SECTIONS) return null;
  return (
    <nav aria-labelledby="settings-outline-title" className="settings-view__outline">
      <p className="settings-view__outline-title" id="settings-outline-title">
        On this page
      </p>
      <ul>
        {entries.map((entry) => (
          <li key={entry.id}>
            <a
              aria-current={entry.id === current ? "location" : undefined}
              className="settings-view__outline-link window-no-drag"
              href={`#${entry.id}`}
              onClick={(event) => followSection(event, entry)}
            >
              {entry.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
