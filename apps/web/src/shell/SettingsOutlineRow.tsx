import { useEffect, useState, type MouseEvent } from "react";
import { revealSettingsAncestors, type SettingsOutlineEntry } from "../settings/primitives";

/**
 * The pages that carry an "On this page" row: one rule, every page of four
 * sections or more. The row keeps at least one line's height on exactly these
 * pages, so the chips arriving as sections mount (some load late) do not move
 * the page down; every other page has no row and no slot. Worktrees with six
 * sections and no row beside This computer with eight and a row read as two
 * rules. A page whose sections change with a sub-tab or a first step (Skills
 * & Extensions, Sync, Octant Connect) is not on the list: its row would change with them.
 */
export const SETTINGS_OUTLINE_PAGES: ReadonlySet<string> = new Set([
  "general",
  "notifications",
  "appearance",
  "keybindings",
  "chat-work",
  "code",
  "worktrees",
  "providers",
  "orchestration",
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
  "diagnostics",
  "experimental",
]);

/** A section's top edge counts as reached once it is this far below the page's top. */
const READ_LINE_PX = 96;

function followSection(event: MouseEvent, entry: SettingsOutlineEntry) {
  event.preventDefault();
  // Open a containing disclosure before scrolling or the link lands on nothing.
  const scroll = () => entry.element.scrollIntoView?.({ block: "start" });
  if (revealSettingsAncestors(entry.element)) requestAnimationFrame(scroll);
  else scroll();
}

export function SettingsOutlineRow(props: {
  readonly entries: ReadonlyArray<SettingsOutlineEntry>;
  readonly scrollRoot: React.RefObject<HTMLElement | null>;
}) {
  const [current, setCurrent] = useState<string>();
  const { entries, scrollRoot } = props;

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
    <nav aria-label="On this page" className="settings-view__outline">
      {entries.length < 2 ? null : (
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
      )}
    </nav>
  );
}
