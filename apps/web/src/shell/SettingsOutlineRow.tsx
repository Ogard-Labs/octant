import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import {
  OctantMenuItem,
  OctantMenuPopup,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuRoot,
  OctantMenuTrigger,
} from "../ui/base/OctantMenu";
import { Check, ChevronDown } from "../ui/icons";
import { revealSettingsAncestors, type SettingsOutlineEntry } from "../settings/primitives";

/**
 * The pages that carry an "On this page" row. The row's slot is a fixed height
 * on exactly these pages, so the chips arriving as sections mount (some load
 * late) move nothing; every other page has no row and no slot. A page with
 * sub-tabs of its own (Skills & Extensions) is not on the list: its sections
 * change with the tab, so a row would change with it.
 */
export const SETTINGS_OUTLINE_PAGES: ReadonlySet<string> = new Set([
  "general",
  "appearance",
  "keybindings",
  "providers",
  "harness",
  "compaction",
  "code",
  "computer-use",
  "integrations",
  "permissions",
  "limits",
  "data",
  "browser",
  "remote-access",
  "host",
  "diagnostics",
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

function fittingLinks(list: HTMLUListElement, links: ReadonlyArray<Element>, more: Element) {
  const width = list.getBoundingClientRect().width;
  if (width === 0) return links.length;
  const gap = Number.parseFloat(getComputedStyle(list).columnGap) || 0;
  const reserve = more.getBoundingClientRect().width + gap;
  let used = 0;
  let withMore = 0;
  for (const link of links) {
    used += link.getBoundingClientRect().width + (used === 0 ? 0 : gap);
    if (used + reserve <= width) withMore++;
  }
  return used <= width ? links.length : withMore;
}

export function SettingsOutlineRow(props: {
  readonly entries: ReadonlyArray<SettingsOutlineEntry>;
  readonly scrollRoot: React.RefObject<HTMLElement | null>;
}) {
  const strip = useRef<HTMLUListElement>(null);
  const [current, setCurrent] = useState<string>();
  const { entries, scrollRoot } = props;
  const [visible, setVisible] = useState(entries.length);
  const overflow = entries.slice(visible);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const focusAfterResize = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const root = scrollRoot.current;
    if (root === null) return;
    let frameId: number | undefined;
    const update = () => {
      const top = root.getBoundingClientRect().top + READ_LINE_PX;
      let found: string | undefined = entries[0]?.id;
      for (const entry of entries) {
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

  useLayoutEffect(() => {
    const list = strip.current;
    if (list === null || entries.length < 2) return;
    // Hidden chips keep their natural width. Observe them too, so a font
    // change or a late section can change what fits without a window resize.
    const links = Array.from(list.children);
    const more = links.pop();
    if (!more) return;
    const measure = () => {
      const count = fittingLinks(list, links, more);
      if (count === visible) return;
      const active = document.activeElement;
      if (links.slice(count).some((link) => link.contains(active))) {
        focusAfterResize.current = trigger.current;
      } else if (open || active === trigger.current) {
        // Keep a highlighted menu destination focused when it rejoins the row.
        const href = active?.getAttribute("href");
        const index = entries.findIndex((entry) => `#${entry.id}` === href);
        if (index >= 0 && index < count) {
          focusAfterResize.current = links[index]?.querySelector("a") ?? null;
        } else if (count === entries.length) {
          focusAfterResize.current = links[visible]?.querySelector("a") ?? null;
        }
      }
      setOpen(false);
      setVisible(count);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    for (const item of list.children) observer.observe(item);
    return () => observer.disconnect();
  }, [entries, visible, open]);

  useLayoutEffect(() => {
    focusAfterResize.current?.focus({ preventScroll: true });
    focusAfterResize.current = null;
  }, [visible]);

  return (
    <nav aria-label="On this page" className="settings-view__outline">
      <ul ref={strip}>
        {entries.length < 2 ? null : (
          <>
            {entries.map((entry, index) => (
              <li
                aria-hidden={index >= visible || undefined}
                inert={index >= visible}
                key={entry.id}
              >
                <a
                  aria-current={index < visible && entry.id === current ? "location" : undefined}
                  className="settings-view__outline-link window-no-drag"
                  href={`#${entry.id}`}
                  onClick={(event) => followSection(event, entry)}
                >
                  {entry.title}
                </a>
              </li>
            ))}
            <li aria-hidden={overflow.length === 0 || undefined} inert={overflow.length === 0}>
              <OctantMenuRoot open={open} onOpenChange={setOpen}>
                <OctantMenuTrigger
                  aria-current={
                    overflow.some((entry) => entry.id === current) ? "location" : undefined
                  }
                  aria-label="More sections"
                  className="settings-view__outline-link window-no-drag"
                  ref={trigger}
                >
                  More
                  <ChevronDown aria-hidden="true" size={12} />
                </OctantMenuTrigger>
                <OctantMenuPortal>
                  <OctantMenuPositioner align="end">
                    <OctantMenuPopup aria-label="More sections">
                      {overflow.map((entry) => (
                        <OctantMenuItem
                          aria-current={entry.id === current ? "location" : undefined}
                          key={entry.id}
                          onClick={(event) => followSection(event, entry)}
                          render={<a href={`#${entry.id}`} />}
                        >
                          {entry.title}
                          {entry.id === current ? (
                            <Check aria-hidden="true" className="ms-auto" size={16} />
                          ) : null}
                        </OctantMenuItem>
                      ))}
                    </OctantMenuPopup>
                  </OctantMenuPositioner>
                </OctantMenuPortal>
              </OctantMenuRoot>
            </li>
          </>
        )}
      </ul>
    </nav>
  );
}
