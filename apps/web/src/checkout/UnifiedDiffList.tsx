import type { ContinuationLine } from "@octant/contracts/continue-on-desktop";
import "../styles/unified-diff.css";
import { useVirtualizer, type VirtualItem, type Virtualizer } from "@tanstack/react-virtual";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { CodeReviewLineMark } from "./CodeReviewLineAttribution";
import { diffLineDisplay, useDiffDisplay } from "./diffDisplayMask";
import { useDiffLineColors, type DiffLineRuns } from "./diffLineColors";
import type { DiffHunk, DiffLine, ParsedDiffFile } from "./unifiedDiff";
import { OctantButton } from "../ui/base/OctantButton";
import { ChevronDown, ChevronRight } from "../ui/icons";

export interface UnifiedDiffListProps {
  readonly canDiscardFile?: (file: ParsedDiffFile) => boolean;
  readonly discarding?: boolean;
  readonly files: ReadonlyArray<ParsedDiffFile>;
  /** A hunk picker projects the whole comparison before showing individual hunks. */
  readonly maskedLines?: ReadonlyMap<DiffLine, string> | undefined;
  readonly getScrollElement?: () => HTMLElement | null;
  readonly onDiscardFile?: (path: string) => void;
  readonly onOpenFile?: (path: string) => void;
  readonly onReadProviderFile?: (path: string) => void;
  readonly renderFileAttribution?: (file: ParsedDiffFile) => ReactNode;
  /** The file's own "…" menu, last in its header. */
  readonly renderFileMenu?: (file: ParsedDiffFile) => ReactNode;
  readonly renderAttributionLegend?: (file: ParsedDiffFile) => ReactNode;
  readonly lineAttribution?: {
    readonly fileId: string;
    readonly marks: ReadonlyMap<number, CodeReviewLineMark>;
  };
  readonly onSelectLine?: (input: {
    path: string;
    side: "original" | "modified";
    line: number;
    /** The selected line's own text, for a line note's quoted excerpt. */
    text: string;
  }) => void;
  readonly requestedFile?: { readonly path: string; readonly line?: ContinuationLine };
  /** A comment being written: its line, and the element to hold open under it. */
  readonly comment?: UnifiedDiffComment | undefined;
}

export interface UnifiedDiffComment {
  readonly path: string;
  readonly side: "original" | "modified";
  readonly line: number;
  /** Owned by the caller, so what is typed outlives a row scrolled out of view. */
  readonly host: HTMLElement;
}

/** The change in words: a file header once read "new mode 100644 added", git's own text. */
/** The Git list's words for a file's state, so one state has one name wherever a diff is drawn. */
const CHANGE_LABELS: Readonly<Record<ParsedDiffFile["change"], string | undefined>> = {
  created: "New",
  deleted: "Deleted",
  // A changed file is what a diff is made of: its counts say it, so no word does.
  modified: undefined,
  renamed: "Renamed",
};

/** A git file mode a person would want named; the ordinary 100644 is not news. */
const MODE_WORDS: Readonly<Record<string, string>> = {
  "100755": "Executable",
  "120000": "Symlink",
  "160000": "Submodule",
};

/** A file's mode in words when it matters, or nothing for an ordinary file. */
function modeWords(file: ParsedDiffFile): string | undefined {
  if (file.modeChange !== undefined) {
    const { oldMode, newMode } = file.modeChange;
    if (oldMode === "100644" && newMode === "100755") return "Made executable";
    if (oldMode === "100755" && newMode === "100644") return "No longer executable";
    return `Mode ${oldMode} → ${newMode}`;
  }
  if (file.fileMode === undefined || (file.change !== "created" && file.change !== "deleted"))
    return undefined;
  return MODE_WORDS[file.fileMode];
}

const MARKERS: Readonly<Record<DiffHunk["lines"][number]["kind"], string>> = {
  added: "+",
  removed: "−",
  context: " ",
};

const DIFF_VIRTUALIZATION_THRESHOLD = 60;
const DIFF_OVERSCAN = 12;
const FILE_BORDER_HEIGHT_PX = 2;
const FILE_GAP_ESTIMATE_PX = 16;
const FILE_HEADER_ESTIMATE_PX = 37 + FILE_BORDER_HEIGHT_PX;
const BINARY_NOTICE_ESTIMATE_PX = 34;
const GAP_ROW_ESTIMATE_PX = 26;
const DIFF_LINE_ESTIMATE_PX = 20;
const COMMENT_ROW_ESTIMATE_PX = 150;
/** A line number is text in the row, not a 28px control: the recipe's default size set every row's height. */
const LINE_NUMBER_BUTTON = "h-auto border-0 text-[length:inherit] leading-[inherit] font-normal";

const NONE_FOLDED: ReadonlySet<string> = new Set();

type DiffVirtualRow =
  | {
      readonly kind: "file-gap";
      readonly index: number;
      readonly fileIndex: number;
      readonly estimate: number;
    }
  | {
      readonly kind: "header";
      readonly index: number;
      readonly fileIndex: number;
      readonly estimate: number;
    }
  | {
      readonly kind: "binary";
      readonly index: number;
      readonly fileIndex: number;
      readonly estimate: number;
    }
  | {
      readonly kind: "gap";
      readonly index: number;
      readonly fileIndex: number;
      readonly hunkIndex: number;
      readonly unchanged: number;
      readonly estimate: number;
    }
  | {
      readonly kind: "line";
      readonly index: number;
      readonly fileIndex: number;
      readonly hunkIndex: number;
      readonly lineIndex: number;
      readonly line: DiffHunk["lines"][number];
      readonly displayText: string;
      readonly pairedText: string | undefined;
      readonly estimate: number;
    }
  | {
      readonly kind: "no-newline";
      readonly index: number;
      readonly fileIndex: number;
      readonly hunkIndex: number;
      readonly lineIndex: number;
      readonly lineKind: DiffHunk["lines"][number]["kind"];
      readonly estimate: number;
    }
  | {
      readonly kind: "comment";
      readonly index: number;
      readonly fileIndex: number;
      readonly hunkIndex: number;
      readonly lineIndex: number;
      readonly estimate: number;
    };

interface DiffFileRange {
  readonly fileIndex: number;
  readonly gapIndex: number | undefined;
  readonly headerIndex: number;
  readonly firstBodyIndex: number | undefined;
  readonly lastItemIndex: number;
}

interface DiffVirtualModel {
  readonly rows: ReadonlyArray<DiffVirtualRow>;
  readonly ranges: ReadonlyArray<DiffFileRange>;
  readonly headerIndexByPath: ReadonlyMap<string, number>;
}

interface RenderedFileCluster {
  readonly fileIndex: number;
  readonly items: VirtualItem[];
}

/**
 * Every changed file, stacked, each as the unified diff git printed for it:
 * both line numbers, the marker, the line. Reading a change top to bottom
 * needs no selection; the unchanged stretches between hunks are named by
 * length so the reader knows how far apart two hunks sit in the file.
 */
export function UnifiedDiffList(props: UnifiedDiffListProps) {
  const container = useRef<HTMLDivElement>(null);
  const resolveScrollElementRef = useRef<() => HTMLElement | null>(() => null);
  resolveScrollElementRef.current = () =>
    props.getScrollElement?.() ?? nearestScrollableAncestor(container.current);
  const display = useDiffDisplay();
  // The files a person has put away, by path: a refreshed comparison names the
  // same file with a new identity and it stays put away.
  const [folded, setFolded] = useState<ReadonlySet<string>>(NONE_FOLDED);
  // The path last folded or opened. It moves nothing but its own lines, so the
  // file the panel was asked for is not scrolled to again.
  const toggled = useRef<string | undefined>(undefined);
  const toggle = (path: string) => {
    toggled.current = path;
    setFolded((current) => {
      const next = new Set(current);
      if (!next.delete(path)) next.add(path);
      return next;
    });
  };
  const commentPath = props.comment?.path;
  const commentSide = props.comment?.side;
  const commentLine = props.comment?.line;
  const model = useMemo(
    () =>
      buildDiffVirtualModel(
        props.files,
        display.enabled ? (props.maskedLines ?? diffLineDisplay(props.files, display)) : undefined,
        folded,
        commentPath === undefined || commentSide === undefined || commentLine === undefined
          ? undefined
          : { path: commentPath, side: commentSide, line: commentLine },
      ),
    [props.files, props.maskedLines, display, folded, commentPath, commentSide, commentLine],
  );
  const virtualized = model.rows.length > DIFF_VIRTUALIZATION_THRESHOLD;
  const [scrollMargin, setScrollMargin] = useState(0);

  const virtualizer = useVirtualizer<HTMLElement, Element>({
    count: virtualized ? model.rows.length : 0,
    estimateSize: (index) => model.rows[index]?.estimate ?? DIFF_LINE_ESTIMATE_PX,
    getScrollElement: () => resolveScrollElementRef.current() ?? container.current,
    overscan: DIFF_OVERSCAN,
    initialRect: { width: 720, height: 480 },
    scrollMargin,
    getItemKey: (index) => diffRowKey(model.rows[index], props.files, index),
    measureElement: measureDiffElement,
    useAnimationFrameWithResizeObserver: true,
    ...(!virtualized ? { enabled: false } : {}),
  });

  useLayoutEffect(() => {
    if (!virtualized) {
      setScrollMargin(0);
      return;
    }
    const list = container.current;
    const scrollElement = resolveScrollElementRef.current();
    if (list === null || scrollElement === null) {
      setScrollMargin(0);
      return;
    }
    let frameId: number | undefined;
    const update = () => {
      const next = scrollMarginFor(list, scrollElement);
      setScrollMargin((current) => (current === next ? current : next));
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
    const observer =
      typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(scheduleUpdate);
    const observeLayout = () => {
      observer?.observe(scrollElement);
      for (const child of scrollElement.children) {
        // Never self-observe `list` or an ancestor wrapping `list`: virtualizer
        // row recycling changes `list`'s height and would loop ResizeObserver.
        if (child instanceof Element && child !== list && !child.contains(list)) {
          observer?.observe(child);
        }
      }
    };
    observeLayout();
    const mutations =
      typeof MutationObserver === "undefined"
        ? undefined
        : new MutationObserver((records) => {
            // Virtualizer row recycling inside this list must not re-measure scrollMargin.
            if (!records.some((record) => !list.contains(record.target))) return;
            observeLayout();
            scheduleUpdate();
          });
    mutations?.observe(scrollElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["open"],
    });
    return () => {
      if (frameId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameId);
      }
      observer?.disconnect();
      mutations?.disconnect();
    };
  }, [props.files.length, virtualized]);

  const requestedIndex = useMemo(() => {
    const request = props.requestedFile;
    const line = request?.line;
    if (!request || !line) return undefined;
    return model.rows.find(
      (row) =>
        row.kind === "line" &&
        props.files[row.fileIndex]?.path === request.path &&
        (line.side === "original"
          ? row.line.kind === "removed" && row.line.oldNumber === line.number
          : row.line.kind === "added" && row.line.newNumber === line.number),
    )?.index;
  }, [props.requestedFile, model, props.files]);
  // A file asked for is opened first; the scroll below follows on its lines.
  useEffect(() => {
    const path = props.requestedFile?.path;
    if (path === undefined) return;
    setFolded((current) => {
      if (!current.has(path)) return current;
      const next = new Set(current);
      next.delete(path);
      return next;
    });
  }, [props.requestedFile]);
  // Folding a long file from its sticky header leaves its place far above the
  // view: the header a person pressed stays under the pointer's reach.
  useLayoutEffect(() => {
    const path = toggled.current;
    if (path === undefined || !folded.has(path)) return;
    const headerIndex = model.headerIndexByPath.get(path);
    if (headerIndex === undefined) return;
    if (virtualized) virtualizer.scrollToIndex(headerIndex, { align: "auto" });
    else {
      const fileIndex = model.rows[headerIndex]?.fileIndex ?? 0;
      container.current
        ?.querySelectorAll<HTMLElement>("[data-diff-path]")
        [fileIndex]?.scrollIntoView?.({ block: "nearest" });
    }
  }, [folded, model, virtualized, virtualizer]);
  // Opening or closing a comment adds a row and must leave the reader in place.
  const placedComment = useRef<string | undefined>(undefined);
  useEffect(() => {
    const comment = `${commentPath}:${commentSide}:${commentLine}`;
    const commentMoved = placedComment.current !== undefined && placedComment.current !== comment;
    placedComment.current = comment;
    if (commentMoved) return;
    if (toggled.current !== undefined) {
      toggled.current = undefined;
      return;
    }
    if (props.requestedFile === undefined) return;
    if (requestedIndex !== undefined) {
      if (virtualized) virtualizer.scrollToIndex(requestedIndex, { align: "center" });
      else
        container.current
          ?.querySelector("tr[aria-current=location]")
          ?.scrollIntoView?.({ block: "center" });
      return;
    }
    // Distinct paths can have the same display text. Resolve against the originals.
    const headerIndex = model.headerIndexByPath.get(props.requestedFile.path);
    if (headerIndex === undefined) return;
    if (virtualized) {
      virtualizer.scrollToIndex(headerIndex, { align: "start" });
      return;
    }
    const fileIndex = model.rows[headerIndex]?.fileIndex;
    if (fileIndex === undefined) return;
    container.current
      ?.querySelectorAll<HTMLElement>("[data-diff-path]")
      [fileIndex]?.scrollIntoView?.({ block: "nearest" });
  }, [
    model,
    props.requestedFile,
    virtualized,
    virtualizer,
    requestedIndex,
    commentPath,
    commentSide,
    commentLine,
  ]);

  const virtualItems = virtualizer.getVirtualItems();
  const clusters = clusterByFile(virtualItems, model.rows);
  const lineColors = useDiffLineColors(
    props.files,
    virtualized ? clusters.flatMap((cluster) => props.files[cluster.fileIndex] ?? []) : props.files,
  );

  if (!virtualized) {
    return (
      <div className="unified-diff" ref={container}>
        {props.files.map((file, fileIndex) => {
          const range = model.ranges[fileIndex];
          const bodyRows =
            range?.firstBodyIndex === undefined
              ? []
              : model.rows.slice(range.firstBodyIndex, range.lastItemIndex + 1);
          return renderFileSection({
            display,
            file,
            bodyRows: bodyRows.map((row) => ({ row, virtualIndex: undefined })),
            headerVirtualIndex: undefined,
            binaryVirtualIndex: undefined,
            topSpacerHeight: 0,
            bottomSpacerHeight: 0,
            folded: folded.has(file.path),
            onToggle: props.files.length > 1 ? toggle : undefined,
            canDiscardFile: props.canDiscardFile,
            discarding: props.discarding,
            onDiscardFile: props.onDiscardFile,
            onOpenFile: props.onOpenFile,
            onReadProviderFile: props.onReadProviderFile,
            attributionControl: props.renderFileAttribution?.(file),
            fileMenu: props.renderFileMenu?.(file),
            attributionLegend: props.renderAttributionLegend?.(file),
            marks:
              props.lineAttribution?.fileId === file.id ? props.lineAttribution.marks : undefined,
            lineRuns: (line) => lineColors(file, line),
            onSelectLine: props.onSelectLine,
            commentHost: props.comment?.host,
            requestedIndex,
            measureRef: undefined,
          });
        })}
      </div>
    );
  }

  const measurements = virtualizer.measurementsCache;
  const totalSize = virtualizer.getTotalSize();
  const firstCluster = clusters[0];
  const lastCluster = clusters.at(-1);
  const firstRange = firstCluster === undefined ? undefined : model.ranges[firstCluster.fileIndex];
  const lastRange = lastCluster === undefined ? undefined : model.ranges[lastCluster.fileIndex];

  const outerTopSpacerHeight =
    firstRange === undefined
      ? 0
      : Math.max(0, (measurements[firstRange.headerIndex]?.start ?? 0) - scrollMargin);
  const outerBottomSpacerHeight =
    lastRange === undefined
      ? totalSize
      : Math.max(0, totalSize - ((measurements[lastRange.lastItemIndex]?.end ?? 0) - scrollMargin));

  return (
    <div className="unified-diff unified-diff--virtualized" ref={container}>
      {outerTopSpacerHeight > 0 ? (
        <div aria-hidden="true" style={{ height: outerTopSpacerHeight }} />
      ) : null}
      {clusters.map((cluster, clusterIndex) => {
        const file = props.files[cluster.fileIndex];
        const range = model.ranges[cluster.fileIndex];
        if (file === undefined || range === undefined) return null;

        const gapElement =
          clusterIndex > 0 && range.gapIndex !== undefined ? (
            <div
              aria-hidden="true"
              className="unified-diff__file-gap"
              data-index={range.gapIndex}
              key={`${file.id}:gap`}
              ref={virtualizer.measureElement}
            />
          ) : null;

        if (file.binary) {
          return (
            <Fragment key={file.id}>
              {gapElement}
              {renderFileSection({
                display,
                file,
                bodyRows: [],
                headerVirtualIndex: range.headerIndex,
                binaryVirtualIndex: range.firstBodyIndex,
                topSpacerHeight: 0,
                bottomSpacerHeight: 0,
                folded: folded.has(file.path),
                onToggle: props.files.length > 1 ? toggle : undefined,
                canDiscardFile: props.canDiscardFile,
                discarding: props.discarding,
                onDiscardFile: props.onDiscardFile,
                onOpenFile: props.onOpenFile,
                onReadProviderFile: props.onReadProviderFile,
                attributionControl: props.renderFileAttribution?.(file),
                fileMenu: props.renderFileMenu?.(file),
                attributionLegend: props.renderAttributionLegend?.(file),
                marks:
                  props.lineAttribution?.fileId === file.id
                    ? props.lineAttribution.marks
                    : undefined,
                lineRuns: (line) => lineColors(file, line),
                onSelectLine: props.onSelectLine,
                commentHost: props.comment?.host,
                requestedIndex,
                measureRef: virtualizer.measureElement,
              })}
            </Fragment>
          );
        }

        const bodyVirtualItems = cluster.items.filter((item) => {
          const kind = model.rows[item.index]?.kind;
          return kind !== "header" && kind !== "file-gap";
        });
        const firstBodyVirtual = bodyVirtualItems[0];
        const lastBodyVirtual = bodyVirtualItems.at(-1);
        const fileFirstBodyStart =
          range.firstBodyIndex === undefined
            ? (measurements[range.headerIndex]?.end ?? 0)
            : (measurements[range.firstBodyIndex]?.start ?? 0);
        const fileEnd = measurements[range.lastItemIndex]?.end ?? fileFirstBodyStart;
        const innerTopSpacer =
          firstBodyVirtual === undefined
            ? 0
            : Math.max(0, firstBodyVirtual.start - fileFirstBodyStart);
        const innerBottomSpacer =
          range.firstBodyIndex === undefined
            ? 0
            : lastBodyVirtual === undefined
              ? Math.max(0, fileEnd - fileFirstBodyStart)
              : Math.max(0, fileEnd - lastBodyVirtual.end);

        const bodyRows = bodyVirtualItems.flatMap((item) => {
          const row = model.rows[item.index];
          return row === undefined ? [] : [{ row, virtualIndex: item.index }];
        });

        return (
          <Fragment key={file.id}>
            {gapElement}
            {renderFileSection({
              display,
              file,
              bodyRows,
              headerVirtualIndex: range.headerIndex,
              binaryVirtualIndex: undefined,
              topSpacerHeight: innerTopSpacer,
              bottomSpacerHeight: innerBottomSpacer,
              folded: folded.has(file.path),
              onToggle: props.files.length > 1 ? toggle : undefined,
              canDiscardFile: props.canDiscardFile,
              discarding: props.discarding,
              onDiscardFile: props.onDiscardFile,
              onOpenFile: props.onOpenFile,
              onReadProviderFile: props.onReadProviderFile,
              attributionControl: props.renderFileAttribution?.(file),
              fileMenu: props.renderFileMenu?.(file),
              attributionLegend: props.renderAttributionLegend?.(file),
              marks:
                props.lineAttribution?.fileId === file.id ? props.lineAttribution.marks : undefined,
              lineRuns: (line) => lineColors(file, line),
              onSelectLine: props.onSelectLine,
              commentHost: props.comment?.host,
              requestedIndex,
              measureRef: virtualizer.measureElement,
            })}
          </Fragment>
        );
      })}
      {outerBottomSpacerHeight > 0 ? (
        <div aria-hidden="true" style={{ height: outerBottomSpacerHeight }} />
      ) : null}
    </div>
  );
}

// Git groups removals before additions. Pair only within that run, before
// virtualization can cut a replacement across the visible range.
function replacementLines(
  lines: DiffHunk["lines"],
  maskedLines: UnifiedDiffListProps["maskedLines"],
) {
  const pairs = new Map<number, string>();
  let index = 0;
  while (index < lines.length) {
    if (lines[index]?.kind !== "removed") {
      index++;
      continue;
    }
    let old = index;
    while (lines[index]?.kind === "removed") index++;
    const firstAdded = index;
    while (old < firstAdded && lines[index]?.kind === "added") {
      const before = lines[old];
      const after = lines[index];
      if (before && after) {
        pairs.set(old, maskedLines?.get(after) ?? after.text);
        pairs.set(index, maskedLines?.get(before) ?? before.text);
      }
      old++;
      index++;
    }
  }
  return pairs;
}

interface DiffTextPart {
  readonly text: string;
  readonly changed: boolean;
}

// Compare whole identifiers, keeping punctuation and whitespace verbatim.
// Only tokenize painted pairs. No edit matrix for long generated lines.
function replacementParts(
  text: string,
  pairedText: string | undefined,
): ReadonlyArray<DiffTextPart> {
  const plain = [{ text, changed: false }];
  if (pairedText === undefined || pairedText === text) return plain;
  const tokens = /[\p{ID_Continue}$]+|\s+|./gu;
  const here = text.match(tokens) ?? [];
  const there = pairedText.match(tokens) ?? [];
  if (here.length === there.length) {
    const parts: DiffTextPart[] = [];
    let cursor = 0;
    while (cursor < here.length) {
      const start = cursor;
      const same = here[start] === there[start];
      while (cursor < here.length && (here[cursor] === there[cursor]) === same) cursor++;
      const part = here.slice(start, cursor).join("");
      parts.push({ text: part, changed: !same && part !== text });
    }
    return parts;
  }
  let start = 0;
  while (start < here.length && here[start] === there[start]) start++;
  let end = here.length;
  let otherEnd = there.length;
  while (end > start && otherEnd > start && here[end - 1] === there[otherEnd - 1]) {
    end--;
    otherEnd--;
  }
  if (start === end || (start === 0 && end === here.length)) return plain;
  return [
    { text: here.slice(0, start).join(""), changed: false },
    { text: here.slice(start, end).join(""), changed: true },
    { text: here.slice(end).join(""), changed: false },
  ];
}

/** A line with its changed words marked, in the editor's colours once they are read. */
function paintLine(
  text: string,
  pairedText: string | undefined,
  runs: DiffLineRuns | undefined,
): ReactNode {
  const parts = replacementParts(text, pairedText);
  // A masked line is not the text the colours were read from: it stays plain.
  const colored =
    runs !== undefined && runs.map((run) => run.text).join("") === text ? runs : undefined;
  let run = 0;
  let used = 0;
  return parts.map((part, index) => {
    let content: ReactNode = part.text;
    if (colored !== undefined) {
      const pieces: ReactNode[] = [];
      let left = part.text.length;
      while (left > 0) {
        const current = colored[run];
        if (current === undefined) break;
        const piece = current.text.slice(used, used + left);
        pieces.push(
          <span className={current.className} key={pieces.length}>
            {piece}
          </span>,
        );
        left -= piece.length;
        used += piece.length;
        if (used === current.text.length) {
          run++;
          used = 0;
        }
      }
      content = pieces;
    }
    return part.changed ? (
      <mark key={index}>{content}</mark>
    ) : (
      <Fragment key={index}>{content}</Fragment>
    );
  });
}

function buildDiffVirtualModel(
  files: ReadonlyArray<ParsedDiffFile>,
  maskedLines: UnifiedDiffListProps["maskedLines"],
  folded: ReadonlySet<string>,
  comment: Omit<UnifiedDiffComment, "host"> | undefined,
): DiffVirtualModel {
  const rows: DiffVirtualRow[] = [];
  const ranges: DiffFileRange[] = [];
  const headerIndexByPath = new Map<string, number>();

  files.forEach((file, fileIndex) => {
    let gapIndex: number | undefined;
    if (fileIndex > 0) {
      gapIndex = rows.length;
      rows.push({
        kind: "file-gap",
        index: gapIndex,
        fileIndex,
        estimate: FILE_GAP_ESTIMATE_PX,
      });
    }
    const headerIndex = rows.length;
    headerIndexByPath.set(file.path, headerIndex);
    rows.push({
      kind: "header",
      index: headerIndex,
      fileIndex,
      estimate: FILE_HEADER_ESTIMATE_PX,
    });

    if (folded.has(file.path)) {
      ranges.push({
        fileIndex,
        gapIndex,
        headerIndex,
        firstBodyIndex: undefined,
        lastItemIndex: headerIndex,
      });
      return;
    }

    if (file.binary) {
      const binaryIndex = rows.length;
      rows.push({
        kind: "binary",
        index: binaryIndex,
        fileIndex,
        estimate: BINARY_NOTICE_ESTIMATE_PX,
      });
      ranges.push({
        fileIndex,
        gapIndex,
        headerIndex,
        firstBodyIndex: binaryIndex,
        lastItemIndex: binaryIndex,
      });
      return;
    }

    let firstBodyIndex: number | undefined;
    let previousEnd = 1;
    file.hunks.forEach((hunk, hunkIndex) => {
      const unchanged = hunk.oldStart - previousEnd;
      if (unchanged > 0) {
        const gapIndex = rows.length;
        if (firstBodyIndex === undefined) firstBodyIndex = gapIndex;
        rows.push({
          kind: "gap",
          index: gapIndex,
          fileIndex,
          hunkIndex,
          unchanged,
          estimate: GAP_ROW_ESTIMATE_PX,
        });
      }
      const pairs = replacementLines(hunk.lines, maskedLines);
      hunk.lines.forEach((line, lineIndex) => {
        const lineRowIndex = rows.length;
        if (firstBodyIndex === undefined) firstBodyIndex = lineRowIndex;
        rows.push({
          kind: "line",
          index: lineRowIndex,
          fileIndex,
          hunkIndex,
          lineIndex,
          line,
          displayText: maskedLines?.get(line) ?? line.text,
          pairedText: pairs.get(lineIndex),
          estimate: DIFF_LINE_ESTIMATE_PX,
        });
        if (line.noNewlineAtEndOfFile === true) {
          rows.push({
            kind: "no-newline",
            index: rows.length,
            fileIndex,
            hunkIndex,
            lineIndex,
            lineKind: line.kind,
            estimate: DIFF_LINE_ESTIMATE_PX,
          });
        }
        if (
          comment?.path === file.path &&
          comment.line === (comment.side === "original" ? line.oldNumber : line.newNumber)
        ) {
          rows.push({
            kind: "comment",
            index: rows.length,
            fileIndex,
            hunkIndex,
            lineIndex,
            estimate: COMMENT_ROW_ESTIMATE_PX,
          });
        }
      });
      previousEnd = hunk.oldStart + hunk.oldLines;
    });

    ranges.push({
      fileIndex,
      gapIndex,
      headerIndex,
      firstBodyIndex,
      lastItemIndex: rows.length - 1,
    });
  });

  return { rows, ranges, headerIndexByPath };
}

function clusterByFile(
  virtualItems: ReadonlyArray<VirtualItem>,
  rows: ReadonlyArray<DiffVirtualRow>,
): RenderedFileCluster[] {
  const clusters: RenderedFileCluster[] = [];
  for (const item of virtualItems) {
    const row = rows[item.index];
    if (row === undefined) continue;
    const current = clusters.at(-1);
    if (current !== undefined && current.fileIndex === row.fileIndex) {
      current.items.push(item);
      continue;
    }
    clusters.push({ fileIndex: row.fileIndex, items: [item] });
  }
  return clusters;
}

/** Cut the folder first, then the start of a long name. Isolate each
 * left-to-right run so a leading dot stays with its folder or filename. */
export function DiffPath({ path }: { readonly path: string }) {
  const slash = path.lastIndexOf("/");
  return (
    <span className="code-diff-pane__file-path">
      {slash < 0 ? null : (
        <span className="code-diff-pane__file-folder">
          <bdi className="code-diff-pane__file-run">{path.slice(0, slash + 1)}</bdi>
        </span>
      )}
      <span className="code-diff-pane__file-name">
        <bdi className="code-diff-pane__file-run">{path.slice(slash + 1)}</bdi>
      </span>
    </span>
  );
}

function renderFileSection(input: {
  readonly display: ReturnType<typeof useDiffDisplay>;
  readonly file: ParsedDiffFile;
  readonly bodyRows: ReadonlyArray<{
    readonly row: DiffVirtualRow;
    readonly virtualIndex: number | undefined;
  }>;
  readonly headerVirtualIndex: number | undefined;
  readonly binaryVirtualIndex: number | undefined;
  readonly topSpacerHeight: number;
  readonly bottomSpacerHeight: number;
  readonly folded: boolean;
  /** Absent with one file: there is nothing to put it away for. */
  readonly onToggle: ((path: string) => void) | undefined;
  readonly canDiscardFile: UnifiedDiffListProps["canDiscardFile"];
  readonly discarding: UnifiedDiffListProps["discarding"];
  readonly onDiscardFile: UnifiedDiffListProps["onDiscardFile"];
  readonly onOpenFile: UnifiedDiffListProps["onOpenFile"];
  readonly onReadProviderFile: UnifiedDiffListProps["onReadProviderFile"];
  readonly attributionControl: ReactNode;
  readonly fileMenu: ReactNode;
  readonly attributionLegend: ReactNode;
  readonly marks: ReadonlyMap<number, CodeReviewLineMark> | undefined;
  readonly lineRuns: (line: DiffLine) => DiffLineRuns | undefined;
  readonly onSelectLine: UnifiedDiffListProps["onSelectLine"];
  readonly commentHost: HTMLElement | undefined;
  readonly requestedIndex: number | undefined;
  readonly measureRef: ((element: Element | null) => void) | undefined;
}): ReactNode {
  const { file, display } = input;
  const path = display.text(file.path);
  const previousPath =
    file.previousPath === undefined ? undefined : display.text(file.previousPath);
  return (
    <section data-diff-path={path} aria-label={path} className="unified-diff__file" key={file.id}>
      <header
        className="unified-diff__file-header"
        data-index={input.headerVirtualIndex}
        ref={input.headerVirtualIndex === undefined ? undefined : input.measureRef}
      >
        {input.onToggle === undefined ? null : (
          <OctantButton
            aria-expanded={!input.folded}
            aria-label={`Lines of ${path}`}
            className="unified-diff__fold"
            onClick={() => input.onToggle?.(file.path)}
            type="button"
            variant="bare"
          >
            {input.folded ? (
              <ChevronRight aria-hidden="true" size={16} />
            ) : (
              <ChevronDown aria-hidden="true" size={16} />
            )}
          </OctantButton>
        )}
        <h2 className="unified-diff__path" title={path} aria-label={path}>
          <DiffPath path={path} />
        </h2>
        {previousPath === undefined ? null : (
          <span className="unified-diff__renamed" title={previousPath}>
            from <DiffPath path={previousPath} />
          </span>
        )}
        {modeWords(file) === undefined ? null : (
          <span className="unified-diff__mode">{modeWords(file)}</span>
        )}
        <span className="unified-diff__actions">
          {input.onReadProviderFile === undefined || file.nonUtf8Path === true ? null : (
            <OctantButton
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => input.onReadProviderFile?.(file.path)}
            >
              Provider checkpoint
            </OctantButton>
          )}
          {input.attributionControl}
          {input.onDiscardFile === undefined || input.canDiscardFile?.(file) !== true ? null : (
            <OctantButton
              aria-label={`Discard changes to ${path}`}
              disabled={input.discarding === true}
              onClick={() => input.onDiscardFile?.(file.path)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Discard
            </OctantButton>
          )}
          {input.onOpenFile === undefined ||
          file.change === "deleted" ||
          file.nonUtf8Path === true ? null : (
            <OctantButton
              onClick={() => input.onOpenFile?.(file.path)}
              size="sm"
              type="button"
              variant="ghost"
            >
              Open
            </OctantButton>
          )}
          {input.fileMenu}
        </span>
        {CHANGE_LABELS[file.change] === undefined ? null : (
          <span className="unified-diff__change">{CHANGE_LABELS[file.change]}</span>
        )}
        {file.binary ? null : (
          <span className="unified-diff__counts">
            {/* A side with no lines is left out, never "−0". */}
            {file.additions === 0 ? null : (
              <span className="unified-diff__additions">
                +{file.additions.toLocaleString("en")}
              </span>
            )}
            {file.deletions === 0 ? null : (
              <span className="unified-diff__deletions">
                −{file.deletions.toLocaleString("en")}
              </span>
            )}
          </span>
        )}
        {input.attributionLegend}
      </header>
      {input.folded ? null : file.binary ? (
        <p
          className="unified-diff__binary"
          data-index={input.binaryVirtualIndex}
          ref={input.binaryVirtualIndex === undefined ? undefined : input.measureRef}
        >
          {file.modeOnly === true && file.modeChange !== undefined
            ? `File mode changed from ${file.modeChange.oldMode} to ${file.modeChange.newMode} with no content changes.`
            : file.emptyFile === true && file.change === "created"
              ? "Empty file added."
              : file.emptyFile === true && file.change === "deleted"
                ? "Empty file deleted."
                : "This file changed without a textual diff, so there is nothing to compare."}
        </p>
      ) : (
        <table aria-label={`Diff for ${path}`} className="unified-diff__table">
          {/* A virtualized table takes its widths from its first row, which may
              span them all; these give each column its own. */}
          <colgroup>
            <col />
            <col />
            <col />
            <col />
          </colgroup>
          <tbody>
            {input.topSpacerHeight > 0 ? (
              <tr aria-hidden="true">
                <td
                  className="unified-diff__spacer"
                  colSpan={4}
                  style={{ height: input.topSpacerHeight }}
                />
              </tr>
            ) : null}
            {input.bodyRows.map(({ row, virtualIndex }) =>
              renderBodyRow({
                row,
                virtualIndex,
                path: file.path,
                displayPath: path,
                onSelectLine: input.onSelectLine,
                commentHost: input.commentHost,
                requestedIndex: input.requestedIndex,
                marks: input.marks,
                lineRuns: input.lineRuns,
                measureRef: input.measureRef,
              }),
            )}
            {input.bottomSpacerHeight > 0 ? (
              <tr aria-hidden="true">
                <td
                  className="unified-diff__spacer"
                  colSpan={4}
                  style={{ height: input.bottomSpacerHeight }}
                />
              </tr>
            ) : null}
          </tbody>
        </table>
      )}
    </section>
  );
}

function renderBodyRow(input: {
  readonly row: DiffVirtualRow;
  readonly virtualIndex: number | undefined;
  readonly path: string;
  readonly displayPath: string;
  readonly onSelectLine: UnifiedDiffListProps["onSelectLine"];
  readonly commentHost: HTMLElement | undefined;
  readonly requestedIndex: number | undefined;
  readonly marks: ReadonlyMap<number, CodeReviewLineMark> | undefined;
  readonly lineRuns: (line: DiffLine) => DiffLineRuns | undefined;
  readonly measureRef: ((element: Element | null) => void) | undefined;
}): ReactNode {
  const { row, virtualIndex, path, onSelectLine, measureRef } = input;
  if (row.kind === "gap") {
    return (
      <tr
        className="unified-diff__gap"
        data-index={virtualIndex}
        key={`gap-${String(row.hunkIndex)}`}
        ref={measureRef}
      >
        <td colSpan={4}>
          {row.unchanged.toLocaleString("en")} unchanged {row.unchanged === 1 ? "line" : "lines"}
        </td>
      </tr>
    );
  }
  if (row.kind === "no-newline") {
    return (
      <tr
        className="unified-diff__meta"
        data-index={virtualIndex}
        data-kind={row.lineKind}
        key={`${String(row.hunkIndex)}-${String(row.lineIndex)}-no-newline`}
        ref={measureRef}
      >
        <td className="unified-diff__number" data-side="old" aria-hidden="true" />
        <td className="unified-diff__number" data-side="new" aria-hidden="true" />
        <td className="unified-diff__marker" aria-hidden="true">
          \
        </td>
        <td className="unified-diff__code">No newline at end of file</td>
      </tr>
    );
  }
  if (row.kind === "comment") {
    const host = input.commentHost;
    if (host === undefined) return null;
    return (
      <tr
        className="unified-diff__comment"
        data-index={virtualIndex}
        key={`${String(row.hunkIndex)}-${String(row.lineIndex)}-comment`}
        ref={measureRef}
      >
        <td
          colSpan={4}
          ref={(cell) => {
            // Moving a node drops the keyboard from it, so it moves only when it must.
            if (cell !== null && host.parentElement !== cell) cell.append(host);
          }}
        />
      </tr>
    );
  }
  if (row.kind !== "line") return null;

  const { line } = row;
  const oldNumber = line.oldNumber;
  const newNumber = line.newNumber;
  const mark = newNumber === undefined ? undefined : input.marks?.get(newNumber);
  return (
    <tr
      className="unified-diff__line"
      aria-current={input.requestedIndex === row.index ? "location" : undefined}
      data-index={virtualIndex}
      data-kind={line.kind}
      key={`${String(row.hunkIndex)}-${String(row.lineIndex)}`}
      ref={measureRef}
    >
      <td className="unified-diff__number" data-side="old">
        {line.oldNumber === undefined ? (
          ""
        ) : onSelectLine === undefined ? (
          line.oldNumber
        ) : (
          <OctantButton
            type="button"
            variant="bare"
            className={LINE_NUMBER_BUTTON}
            aria-label={`Comment on ${input.displayPath} original line ${line.oldNumber}`}
            onClick={() => {
              if (oldNumber !== undefined)
                onSelectLine({ path, side: "original", line: oldNumber, text: line.text });
            }}
          >
            {line.oldNumber}
          </OctantButton>
        )}
      </td>
      <td
        className={
          mark === undefined
            ? "unified-diff__number"
            : `unified-diff__number code-line-attribution-mark ${mark.className}`
        }
        data-side="new"
        title={mark?.label}
      >
        {line.newNumber === undefined ? (
          ""
        ) : onSelectLine === undefined ? (
          line.newNumber
        ) : (
          <OctantButton
            type="button"
            variant="bare"
            className={LINE_NUMBER_BUTTON}
            aria-label={`Comment on ${input.displayPath} modified line ${line.newNumber}${mark === undefined ? "" : `, ${mark.label}`}`}
            onClick={() => {
              if (newNumber !== undefined)
                onSelectLine({ path, side: "modified", line: newNumber, text: line.text });
            }}
          >
            {line.newNumber}
          </OctantButton>
        )}
      </td>
      <td className="unified-diff__marker">{MARKERS[line.kind]}</td>
      <td className="unified-diff__code">
        {paintLine(row.displayText, row.pairedText, input.lineRuns(line))}
      </td>
    </tr>
  );
}

function diffRowKey(
  row: DiffVirtualRow | undefined,
  files: ReadonlyArray<ParsedDiffFile>,
  index: number,
): string {
  if (row === undefined) return String(index);
  const fileKey = files[row.fileIndex]?.id ?? String(row.fileIndex);
  if (row.kind === "file-gap") return `${fileKey}:gap`;
  if (row.kind === "header") return `${fileKey}:header`;
  if (row.kind === "binary") return `${fileKey}:binary`;
  if (row.kind === "gap") return `${fileKey}:gap:${String(row.hunkIndex)}`;
  if (row.kind === "comment") return `${fileKey}:comment`;
  if (row.kind === "no-newline") {
    return `${fileKey}:${String(row.hunkIndex)}-${String(row.lineIndex)}:no-newline`;
  }
  return `${fileKey}:${String(row.hunkIndex)}-${String(row.lineIndex)}`;
}

function measureDiffElement(
  element: Element,
  entry: ResizeObserverEntry | undefined,
  instance: Virtualizer<HTMLElement, Element>,
): number {
  const index = instance.indexFromElement(element);
  const blockSize = entry?.borderBoxSize?.[0]?.blockSize;
  const measured =
    blockSize !== undefined && blockSize > 0
      ? Math.round(blockSize)
      : element instanceof HTMLElement
        ? element.offsetHeight
        : 0;
  if (measured <= 0) return instance.options.estimateSize(index);
  // The enclosing section carries 1px top and bottom borders outside its
  // sticky header, so attribute that 2px frame to the header's virtual slot.
  const borderFrame = element.classList.contains("unified-diff__file-header")
    ? FILE_BORDER_HEIGHT_PX
    : 0;
  return measured + borderFrame;
}

function nearestScrollableAncestor(element: HTMLElement | null): HTMLElement | null {
  let ancestor = element?.parentElement ?? null;
  while (ancestor !== null) {
    const style = getComputedStyle(ancestor);
    if (/^(auto|overlay|scroll)$/.test(style.overflowY)) {
      return ancestor;
    }
    ancestor = ancestor.parentElement;
  }
  return null;
}

function scrollMarginFor(list: HTMLElement, scrollElement: HTMLElement): number {
  const listRect = list.getBoundingClientRect();
  const scrollRect = scrollElement.getBoundingClientRect();
  return listRect.top - scrollRect.top + scrollElement.scrollTop;
}
