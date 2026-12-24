import { useEffect, useRef, useState, type MouseEvent } from "react";
import { revealSettingsAncestors, type SettingsOutlineEntry } from "../settings/primitives";

/**
 * The pages that can carry an "On this page" row: the ones that reach four
 * sections. They keep the row's one-line slot from the first paint, and
 * `SettingsOutlineRow` draws links in it only while the page has four sections
 * and is taller than the window, so neither a section that loads late nor a
 * taller window moves the page. Every other page has no row and no slot. A
 * page whose sections change with a sub-tab (Skills & Extensions) is not on
 * the list: its row would change with them.
 */
export const SETTINGS_OUTLINE_PAGES: ReadonlySet<string> = new Set([
  "general",
  "appearance",
  "keybindings",
  "code",
  "coordinators",
  "worktrees",
  "editor",
  "providers",
  "harness",
  "compaction",
  "voice",
  "computer-use",
  "integrations",
  "permissions",
  "limits",
  "memory",
  "secret-stores",
  "browser",
  "remote-access",
  "host",
  "data",
  "diagnostics",
  "experimental",
]);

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

/**
 * Whether the page runs past its window without the height the links' own
 * second line adds, so drawing them can never be what makes the page tall.
 * A surface with no layout to measure counts as tall.
 */
function usePageIsTall(
  scrollRoot: React.RefObject<HTMLElement | null>,
  slot: React.RefObject<HTMLElement | null>,
): boolean {
  const [tall, setTall] = useState(false);
  // After layout effects: the page's own element is this row's parent, whose
  // ref is still empty while its children's layout effects run.
  useEffect(() => {
    const root = scrollRoot.current;
    if (root === null) return;
    const links = slot.current;
    const measure = () => {
      const height = links === null ? 0 : links.offsetHeight;
      const extraLines = Math.max(0, height - 28);
      setTall(root.clientHeight === 0 || root.scrollHeight - extraLines > root.clientHeight);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    if (root.firstElementChild !== null) observer.observe(root.firstElementChild);
    return () => observer.disconnect();
  }, [scrollRoot, slot]);
  return tall;
}

export function SettingsOutlineRow(props: {
  readonly entries: ReadonlyArray<SettingsOutlineEntry>;
  readonly scrollRoot: React.RefObject<HTMLElement | null>;
}) {
  const [current, setCurrent] = useState<string>();
  const { entries, scrollRoot } = props;
  const slot = useRef<HTMLDivElement>(null);
  const tall = usePageIsTall(scrollRoot, slot);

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

  // Every section's link shows: a row that runs past the column wraps to a
  // second line instead of hiding links behind a menu or scrolling sideways.
  return (
    <div className="settings-view__outline" ref={slot}>
      {!tall || entries.length < LINKED_SECTIONS ? null : (
        <nav aria-label="On this page">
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
      )}
    </div>
  );
}
