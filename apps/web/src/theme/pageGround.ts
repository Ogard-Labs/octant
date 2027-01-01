/**
 * The sheet a page is read on is as large as what is written on the page, and
 * around that the picture behind the window is sharp
 * (docs/design/application-ground.md). The stylesheet draws both. Only the page
 * knows where its words end, so what lays the sheet is told here.
 *
 * It is the ref of the box a page's words stand in. A page a long list fills
 * keeps its whole sheet, and so does one that is not behind the whole window.
 */
export function pageGround(written: HTMLElement | null): (() => void) | undefined {
  const frame = written?.closest<HTMLElement>(".shell-frame");
  const stage = written?.closest<HTMLElement>(".workspace-layer");
  if (!written || !frame || !stage || written.closest(BESIDE) !== null) return undefined;
  // The panes of the stage lay a sheet each.
  const sheet = written.closest<HTMLElement>(".workspace-pane") ?? stage;
  let marked: ReadonlyArray<HTMLElement> = [];
  let frameId = 0;

  const page: Page = {
    sheet,
    clear: () => {
      for (const element of marked) mark(element, undefined);
      marked = [];
    },
    measure: () => {
      cancelAnimationFrame(frameId);
      frameId = 0;
      if (pages.findLast((other) => other.sheet === sheet) !== page) return page.clear();
      const words = frame.classList.contains("shell--app-backdrop")
        ? wordsOf(written, sheet)
        : undefined;
      // The ground lays the sheet that runs on under the rail with the list away.
      const ground = frame.querySelector<HTMLElement>(":scope > .app-backdrop");
      const laid = ground === null ? [sheet] : [sheet, ground];
      for (const element of marked) if (!laid.includes(element)) mark(element, undefined);
      for (const element of laid) mark(element, words);
      marked = laid;
    },
    soon: () => {
      if (frameId === 0) frameId = requestAnimationFrame(page.measure);
    },
  };
  const { soon } = page;
  for (const other of pages) if (other.sheet === sheet) other.clear();
  pages.push(page);
  page.measure();

  const sizes = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(soon);
  sizes?.observe(sheet);
  sizes?.observe(written);
  const parts = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(soon);
  parts?.observe(written, {
    attributeFilter: ["aria-expanded", "data-state", "hidden"],
    childList: true,
    subtree: true,
  });
  parts?.observe(frame, { childList: true });
  if (written.parentElement !== null) parts?.observe(written.parentElement, { childList: true });
  return () => {
    cancelAnimationFrame(frameId);
    sizes?.disconnect();
    parts?.disconnect();
    page.clear();
    pages.splice(pages.indexOf(page), 1);
    // Settings stood over a page that is seen again now.
    pages.findLast((other) => other.sheet === sheet)?.soon();
  };
}

interface Page {
  /** What lays the sheet: the stage, or the page's own pane. */
  readonly sheet: HTMLElement;
  readonly measure: () => void;
  /** The same before the next frame, however often it is asked. */
  readonly soon: () => void;
  readonly clear: () => void;
}

/** Every page there is, the one in front last. */
const pages: Array<Page> = [];

/** The tools beside the stage have a sheet of their own. */
const BESIDE = ".right-utility-dock, .bottom-utility-panel, .navigator-side-panel";

/** The room around the words before the picture begins to come in, in pixels. */
const CLEAR = 24;

/** Where a page is written on, in the window's pixels. */
interface Words {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly end: number;
  /** Where a line at the page's foot begins. */
  readonly foot: number;
  /** A list that stands in the page's margin, beside its column. */
  readonly aside: DOMRect | undefined;
}

function wordsOf(written: HTMLElement, sheet: HTMLElement): Words | undefined {
  const page = sheet.getBoundingClientRect();
  const column = written.getBoundingClientRect();
  if (page.width === 0 || column.width === 0) return undefined;
  const line = written
    .closest(".surface")
    ?.querySelector(":scope > .surface__foot")
    ?.getBoundingClientRect();
  const pages = pagesBeside(written, sheet, column);
  const whole = {
    left: pages?.left ?? column.left,
    right: pages?.right ?? column.right,
    top: page.top,
    end: page.bottom,
    foot: line === undefined ? page.bottom : line.top,
    aside: [...(written.parentElement?.children ?? [])]
      .map((part) => part.getBoundingClientRect())
      .find((box) => box.width > 1 && (box.left >= column.right || box.right <= column.left)),
  };
  const words =
    pages !== undefined || runsOn(written, sheet)
      ? whole
      : { ...whole, ...partsOf(written, whole) };
  const beside = Math.max(words.left - page.left, page.right - words.right);
  return Math.max(beside, page.bottom - words.end) > CLEAR ? words : undefined;
}

/**
 * The page's sides with what stands beside it for its whole height, if anything
 * does: Settings keeps its own list there while the sidebar is put away.
 */
function pagesBeside(
  written: HTMLElement,
  sheet: HTMLElement,
  column: DOMRect,
): { readonly left: number; readonly right: number } | undefined {
  let { left, right } = column;
  for (
    let box = written.parentElement;
    box !== null && box !== sheet && sheet.contains(box);
    box = box.parentElement
  )
    for (const part of box.parentElement?.children ?? []) {
      const own = part.getBoundingClientRect();
      if (own.width < 2 || own.height < 2) continue;
      if (own.right <= column.left) left = Math.min(left, own.left);
      else if (own.left >= column.right) right = Math.max(right, own.right);
    }
  return left < column.left || right > column.right ? { left, right } : undefined;
}

/** Whether the page is longer than what shows of it. */
function runsOn(written: HTMLElement, sheet: HTMLElement): boolean {
  for (
    let box: HTMLElement | null = written;
    box !== null && box !== sheet;
    box = box.parentElement
  )
    if (box.clientHeight > 0 && box.scrollHeight > box.clientHeight + 1) return true;
  return false;
}

/** Where the last words of a short page end, and the sides of the only sentence on an empty one. */
function partsOf(written: HTMLElement, whole: Words): Partial<Words> {
  const empty = written.querySelector(".surface-empty");
  let end = written.getBoundingClientRect().top;
  let alone = empty !== null;
  const around = { left: whole.right, right: whole.left, top: whole.end };
  for (const part of written.querySelectorAll<HTMLElement>("*")) {
    const says = part.childElementCount === 0 || hasText(part);
    // A pane that scrolls by itself is written on to its foot.
    if (!says && !(part.scrollHeight > part.clientHeight + 1 && scrolls(part))) continue;
    const box = part.getBoundingClientRect();
    if (box.width < 2 || box.height < 2) continue;
    end = Math.max(end, box.bottom);
    alone &&= empty?.contains(part) === true;
    around.left = Math.min(around.left, box.left);
    around.right = Math.max(around.right, box.right);
    around.top = Math.min(around.top, box.top);
  }
  return {
    end: end + CLEAR,
    ...(alone && around.left < around.right
      ? { left: around.left - CLEAR, right: around.right + CLEAR, top: around.top - CLEAR }
      : {}),
  };
}

function hasText(part: Element): boolean {
  for (const node of part.childNodes)
    if (node.nodeType === Node.TEXT_NODE && node.nodeValue?.trim() !== "") return true;
  return false;
}

const scrolls = (part: Element): boolean => /auto|scroll/.test(getComputedStyle(part).overflowY);

const EDGES = [
  "left",
  "right",
  "top",
  "end",
  "foot",
  "aside-x",
  "aside-y",
  "aside-w",
  "aside-h",
] as const;

/** Says on the element that lays the sheet where the words are, measured from its own corner. */
function mark(element: HTMLElement, words: Words | undefined): void {
  if (words === undefined) {
    delete element.dataset["groundOpen"];
    for (const edge of EDGES) element.style.removeProperty(`--oct-words-${edge}`);
    return;
  }
  const own = element.getBoundingClientRect();
  const { aside } = words;
  const from: Partial<Record<(typeof EDGES)[number], number>> = {
    left: words.left - own.left,
    right: words.right - own.left,
    top: words.top - own.top,
    end: words.end - own.top,
    foot: own.bottom - words.foot,
    ...(aside === undefined
      ? {}
      : {
          "aside-x": aside.left + aside.width / 2 - own.left,
          "aside-y": aside.top + aside.height / 2 - own.top,
          "aside-w": aside.width / 2,
          "aside-h": aside.height / 2,
        }),
  };
  for (const edge of EDGES) {
    const at = from[edge];
    if (at === undefined) element.style.removeProperty(`--oct-words-${edge}`);
    else element.style.setProperty(`--oct-words-${edge}`, `${String(Math.round(at))}px`);
  }
  element.dataset["groundOpen"] = "true";
}
