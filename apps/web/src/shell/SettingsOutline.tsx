import { useEffect, useRef, useState } from "react";
import { revealSettingsAncestors, type SettingsOutlineEntry } from "../settings/primitives";

/** Fewer sections than this are all in sight, or one scroll away. */
const LINKED_SECTIONS = 4;

/** At the top of the page a section counts as reached this far below the page's top. */
const READ_LINE_PX = 96;

/**
 * Further down it counts from this share of the window: with the line near the
 * very top, the last rows of the section above kept the mark while the next one
 * filled the view.
 */
const READ_LINE_SHARE = 1 / 3;

function followSection(entry: SettingsOutlineEntry, onLanded: () => void) {
  // Open a containing disclosure before scrolling or the link lands on nothing.
  const scroll = () => {
    entry.element.scrollIntoView?.({ block: "start" });
    onLanded();
  };
  if (revealSettingsAncestors(entry.element)) requestAnimationFrame(scroll);
  else scroll();
}

/**
 * How far the page scrolls before each section is the one being read. A section
 * near the foot can never reach the reading line, so those share what is left of
 * the scroll in proportion, and the last is reached exactly at the bottom.
 */
function readingPoints(
  root: HTMLElement,
  entries: ReadonlyArray<SettingsOutlineEntry>,
): ReadonlyArray<{ readonly id: string; readonly at: number }> {
  const end = root.scrollHeight - root.clientHeight;
  const origin = root.getBoundingClientRect().top + READ_LINE_PX - root.scrollTop;
  // The line comes down a pixel for each pixel scrolled, so the first section is
  // still the one marked before the page has moved.
  const lowered = Math.max(0, root.clientHeight * READ_LINE_SHARE - READ_LINE_PX);
  const reachedAt = (top: number) => Math.max(top / 2, top - lowered);
  const points = entries
    // A section a page's search hides has no box; it is never "reached".
    .filter((entry) => entry.element.getClientRects().length > 0)
    .map((entry) => ({
      id: entry.id,
      at: reachedAt(entry.element.getBoundingClientRect().top - origin),
    }));
  const last = points.at(-1)?.at ?? 0;
  if (last <= end) return points;
  const from = Math.max(0, ...points.filter(({ at }) => at < end).map(({ at }) => at));
  return points.map(({ id, at }) => ({
    id,
    at: at < end ? at : from + ((at - from) * (end - from)) / (last - from),
  }));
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
  /**
   * The section a link led to, marked while the page stands where that landed:
   * near the foot several sections stop at the same place.
   */
  const followed = useRef<{ readonly id: string; readonly at: number }>(undefined);

  useEffect(() => {
    const root = scrollRoot.current;
    if (root === null) return;
    let frameId: number | undefined;
    const update = () => {
      const link = followed.current;
      if (link !== undefined && Math.abs(root.scrollTop - link.at) <= 1) {
        setCurrent(link.id);
        return;
      }
      followed.current = undefined;
      let found: string | undefined = entries[0]?.id;
      for (const point of readingPoints(root, entries)) {
        // A pixel's slack: a zoomed page rounds where it stops.
        if (point.at <= root.scrollTop + 1) found = point.id;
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
              onClick={(event) => {
                event.preventDefault();
                followSection(entry, () => {
                  followed.current = { id: entry.id, at: scrollRoot.current?.scrollTop ?? 0 };
                  setCurrent(entry.id);
                });
              }}
            >
              {entry.title}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
