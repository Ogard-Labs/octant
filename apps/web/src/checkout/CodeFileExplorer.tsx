import { useFileDisplay } from "../privacy/displayMask";
import "../styles/files-viewer.css";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import type {
  CodeFileId,
  CodeFileMetadata,
  CodeRelativePath,
} from "@octant/contracts/checkout-threads";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import { Folder, FolderOpen, RefreshCw, Search, X } from "../ui/icons";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
} from "react";
import { OctantButton, OctantIconButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { FileName, pathBasename, pathParent } from "../lib/fileName";
import { MiddleTruncatedText } from "../lib/MiddleTruncatedText";
import { FileChangeMark } from "./FileChangeMark";
import { FileGlyph } from "./FileGlyph";

export const MAX_CODE_FILE_EXPLORER_ENTRIES = 1_000;
const EXPLORER_VIRTUALIZATION_THRESHOLD = 40;
const EXPLORER_ROW_HEIGHT_PX = 28;
const EXPLORER_OVERSCAN = 10;

export type CodeFileExplorerEntry =
  | {
      readonly kind: "directory";
      readonly path: CodeRelativePath;
    }
  | {
      readonly kind: "file";
      readonly fileId: CodeFileId;
      readonly path: CodeRelativePath;
      /**
       * `metadata` is optional because a bounded directory listing knows a
       * file's size and openability from `stat` alone; a digest would mean
       * reading every file in the tree. The editor fetches metadata when the
       * file is actually opened.
       */
      readonly availability:
        | { readonly status: "available"; readonly metadata?: CodeFileMetadata }
        | {
            readonly status: "read-only";
            readonly metadata?: CodeFileMetadata;
            readonly reason: "binary" | "oversized";
          }
        | { readonly status: "unavailable"; readonly reason: string };
    };

/** How a file differs from the checkout's last commit, for the mark at its row's end. */
export type CodeFileChange = "modified" | "added";

export interface CodeFileExplorerProps {
  /** Files that differ from the last commit, by path. */
  readonly changes?: ReadonlyMap<string, CodeFileChange>;
  /** A double click: the viewer keeps the file open instead of previewing it. */
  readonly onKeepFile?: (entry: Extract<CodeFileExplorerEntry, { readonly kind: "file" }>) => void;
  readonly entries: ReadonlyArray<CodeFileExplorerEntry>;
  readonly loading?: boolean;
  readonly onOpenFile: (entry: Extract<CodeFileExplorerEntry, { readonly kind: "file" }>) => void;
  readonly selectedPath?: CodeRelativePath;
  /** The host's walk stopped early; the tree below is what it managed to describe. */
  readonly truncated?: boolean;
  /** Absent on a surface that does not offer an explicit relist. */
  readonly onRefresh?: () => void;
  readonly refreshing?: boolean;
}

export function CodeFileExplorer(props: CodeFileExplorerProps) {
  const display = useFileDisplay();
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const listedFolders = useMemo(
    () =>
      new Set(
        props.entries.flatMap((entry) => (entry.kind === "directory" ? [String(entry.path)] : [])),
      ),
    [props.entries],
  );
  // An incomplete listing cannot say what a folder holds.
  const lone = useMemo(
    () => (props.truncated === true ? NO_FOLDERS : loneFolders(props.entries)),
    [props.entries, props.truncated],
  );
  /** The folders with a row of their own. */
  const directoryPaths = useMemo(
    () => new Set([...listedFolders].filter((path) => !lone.has(path))),
    [listedFolders, lone],
  );
  const [expandedTree, setExpanded] = useState<ReadonlySet<string>>(
    () => new Set(selectedAncestors(props.selectedPath, listedFolders)),
  );
  const [focusedPath, setFocusedPath] = useState<string | undefined>(() =>
    props.selectedPath === undefined ? undefined : String(props.selectedPath),
  );
  useEffect(() => {
    const ancestors = selectedAncestors(props.selectedPath, listedFolders);
    if (ancestors.length === 0) return;
    setExpanded((current) => new Set([...current, ...ancestors]));
  }, [listedFolders, props.selectedPath]);
  // A folder opened later lists its children after everything already known,
  // so the rows are put in tree order here: each folder's children directly
  // under it, folders before files, each in the order the listing gave them.
  const ordered = useMemo(
    () =>
      treeOrderedEntries(
        props.entries.filter((entry) => !lone.has(entry.path)),
        directoryPaths,
      ),
    [directoryPaths, lone, props.entries],
  );
  const normalized = query.trim();
  // A search opens its matching paths without changing the tree the person
  // returns to. Closing one of these folders lasts only for this query.
  const [collapsedMatches, setCollapsedMatches] = useState<ReadonlySet<string>>(new Set());
  const expanded = useMemo(
    () =>
      normalized === ""
        ? expandedTree
        : new Set([...directoryPaths].filter((path) => !collapsedMatches.has(path))),
    [collapsedMatches, directoryPaths, expandedTree, normalized],
  );
  const filtered = useMemo(() => {
    if (normalized === "") return ordered;
    const needle = normalized.toLocaleLowerCase();
    const paths = new Set<string>();
    for (const entry of ordered) {
      if (!entry.path.toLocaleLowerCase().includes(needle)) continue;
      paths.add(entry.path);
      for (const ancestor of selectedAncestors(entry.path, directoryPaths)) paths.add(ancestor);
    }
    return ordered.filter((entry) => paths.has(entry.path));
  }, [directoryPaths, normalized, ordered]);
  const matches = useMemo(
    () => filtered.filter((entry) => ancestorsExpanded(entry.path, directoryPaths, expanded)),
    [directoryPaths, expanded, filtered],
  );
  const visible = useMemo(() => matches.slice(0, MAX_CODE_FILE_EXPLORER_ENTRIES), [matches]);
  const incomplete = matches.length > MAX_CODE_FILE_EXPLORER_ENTRIES;
  /**
   * A basename that appears more than once among the rows on screen: two
   * files sharing one name are otherwise the same row at 320px, especially
   * when a folder has scrolled out of view.
   * Counted from the visible rows so a hidden duplicate does not name a
   * folder the tree already shows.
   */
  const duplicateBasenames = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of visible) {
      if (entry.kind !== "file") continue;
      const name = pathBasename(entry.path);
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    return new Set(
      Array.from(counts)
        .filter(([, count]) => count > 1)
        .map(([name]) => name),
    );
  }, [visible]);
  const visibleIndexByPath = useMemo(() => {
    const indexes = new Map<string, number>();
    visible.forEach((entry, index) => {
      indexes.set(String(entry.path), index);
    });
    return indexes;
  }, [visible]);
  const siblingPositions = useMemo(() => {
    const groups = new Map<string, number[]>();
    visible.forEach((entry, index) => {
      const parent = rowParent(entry.path, lone);
      const bucket = groups.get(parent);
      if (bucket === undefined) groups.set(parent, [index]);
      else bucket.push(index);
    });
    const positions = Array.from<
      { readonly posInSet: number; readonly setSize: number } | undefined
    >({ length: visible.length });
    for (const bucket of groups.values()) {
      const setSize = bucket.length;
      bucket.forEach((index, offset) => {
        positions[index] = { posInSet: offset + 1, setSize };
      });
    }
    return positions;
  }, [lone, visible]);
  /**
   * One tab stop for the whole tree, moved by the row that last held focus.
   * Every row otherwise stays reachable with Tab first and then the arrow
   * keys, which is what a tree is expected to do at this size. A disabled
   * row cannot hold focus, so it is never the stop.
   */
  const tabbable = useMemo(() => {
    if (focusedPath !== undefined) {
      const focused = visible.find(
        (entry) => String(entry.path) === focusedPath && canReceiveFocus(entry),
      );
      if (focused !== undefined) return focusedPath;
    }
    const first = visible.find(canReceiveFocus);
    return first === undefined ? undefined : String(first.path);
  }, [focusedPath, visible]);
  const virtualized = visible.length > EXPLORER_VIRTUALIZATION_THRESHOLD;
  const pendingFocusPath = useRef<string | undefined>(undefined);
  const virtualizer = useVirtualizer<HTMLDivElement, HTMLElement>({
    count: virtualized ? visible.length : 0,
    getScrollElement: () => tree.current,
    estimateSize: () => EXPLORER_ROW_HEIGHT_PX,
    measureElement: measureExplorerRowElement,
    overscan: EXPLORER_OVERSCAN,
    initialRect: { width: 320, height: 480 },
    getItemKey: (index) => {
      const entry = visible[index];
      if (entry === undefined) return String(index);
      return entry.kind === "directory"
        ? `directory:${entry.path}`
        : `file:${entry.fileId}:${entry.path}`;
    },
    rangeExtractor: (range) => {
      const extracted = defaultRangeExtractor(range);
      const pinned = new Set(extracted);
      for (const pinnedPath of [tabbable, pendingFocusPath.current]) {
        if (pinnedPath === undefined) continue;
        const index = visibleIndexByPath.get(pinnedPath);
        if (index !== undefined && index >= 0 && index < range.count) {
          pinned.add(index);
        }
      }
      if (pinned.size === extracted.length) return extracted;
      return [...pinned].sort((left, right) => left - right);
    },
    ...(!virtualized ? { enabled: false } : {}),
  });
  const virtualItems = virtualized ? virtualizer.getVirtualItems() : [];

  useLayoutEffect(() => {
    const targetPath = pendingFocusPath.current;
    if (targetPath === undefined) return;
    const row = findTreeRowElement(tree.current, visibleIndexByPath.get(targetPath));
    if (row === undefined || row.hasAttribute("disabled")) return;
    pendingFocusPath.current = undefined;
    row.focus();
  }, [virtualItems, visibleIndexByPath]);

  const toggle = (path: string): void => {
    if (normalized !== "") {
      setCollapsedMatches((current) => toggleExpandedDirectory(current, path));
      return;
    }
    setExpanded((current) => {
      const next = toggleExpandedDirectory(current, path);
      // Once one of the folders on this row holds more, each has its own row again.
      return next.has(path) ? new Set([...next, ...selectedAncestors(path, listedFolders)]) : next;
    });
  };

  const focusEntryAt = (targetIndex: number): void => {
    const entry = visible[targetIndex];
    if (entry === undefined || !canReceiveFocus(entry)) return;
    const targetPath = String(entry.path);
    setFocusedPath(targetPath);
    if (virtualized) virtualizer.scrollToIndex(targetIndex, { align: "auto" });
    const mounted = findTreeRowElement(tree.current, visibleIndexByPath.get(targetPath));
    if (mounted !== undefined && !mounted.hasAttribute("disabled")) {
      pendingFocusPath.current = undefined;
      mounted.focus();
      return;
    }
    pendingFocusPath.current = targetPath;
  };

  const onTreeKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.getAttribute("role") !== "treeitem") return;
    const index = Number(target.dataset.index);
    const currentEntry = visible[index];
    if (currentEntry === undefined) return;
    const currentPath = currentEntry.path;
    const level = entryLevel(currentEntry.path, lone);
    switch (event.key) {
      case "ArrowDown": {
        const nextIndex = findFocusableIndex(visible, index + 1, 1);
        if (nextIndex !== undefined) focusEntryAt(nextIndex);
        break;
      }
      case "ArrowUp": {
        const previousIndex = findFocusableIndex(visible, index - 1, -1);
        if (previousIndex !== undefined) focusEntryAt(previousIndex);
        break;
      }
      case "Home": {
        const firstIndex = findFocusableIndex(visible, 0, 1);
        if (firstIndex !== undefined) focusEntryAt(firstIndex);
        break;
      }
      case "End": {
        const lastIndex = findFocusableIndex(visible, visible.length - 1, -1);
        if (lastIndex !== undefined) focusEntryAt(lastIndex);
        break;
      }
      case "ArrowRight": {
        if (currentEntry.kind !== "directory") break;
        if (!expanded.has(currentPath)) {
          toggle(currentPath);
          break;
        }
        const childIndex = findFocusableIndex(visible, index + 1, 1);
        const childEntry = childIndex === undefined ? undefined : visible[childIndex];
        if (
          childIndex !== undefined &&
          childEntry !== undefined &&
          entryLevel(childEntry.path, lone) > level
        ) {
          focusEntryAt(childIndex);
        }
        break;
      }
      case "ArrowLeft": {
        if (currentEntry.kind === "directory" && expanded.has(currentPath)) {
          toggle(currentPath);
          break;
        }
        // A collapsed folder and a file both go back to the folder holding
        // them, which is the row above at the parent's level.
        for (let candidate = index - 1; candidate >= 0; candidate -= 1) {
          const entry = visible[candidate];
          if (
            entry !== undefined &&
            canReceiveFocus(entry) &&
            entryLevel(entry.path, lone) === level - 1
          ) {
            focusEntryAt(candidate);
            break;
          }
        }
        break;
      }
      default:
        return;
    }
    event.preventDefault();
  };

  const renderEntry = (entry: CodeFileExplorerEntry, index: number, virtualStart?: number) => {
    const label = String(entry.path);
    const shown = display.text(label);
    const level = entryLevel(entry.path, lone);
    const selected = props.selectedPath === entry.path;
    const siblingPosition = siblingPositions[index];
    const rowProps = {
      "aria-level": level,
      ...(siblingPosition === undefined
        ? {}
        : {
            "aria-posinset": siblingPosition.posInSet,
            "aria-setsize": siblingPosition.setSize,
          }),
      "data-index": index,
      "data-muted": quietPath(label) ? "true" : undefined,
      "data-path": display.enabled ? undefined : label,
      ref: virtualized ? virtualizer.measureElement : undefined,
      role: "treeitem" as const,
      style: virtualRowStyle(level - 1, virtualStart),
      tabIndex: label === tabbable ? 0 : -1,
    };
    if (entry.kind === "directory") {
      const open = expanded.has(label);
      return (
        <OctantButton
          {...rowProps}
          aria-expanded={open}
          aria-label={shown}
          className="code-file-explorer__entry code-file-explorer__entry--directory"
          key={`directory:${entry.path}`}
          title={shown}
          onClick={() => toggle(label)}
          type="button"
          variant="bare"
        >
          <span aria-hidden="true" className="code-file-explorer__lead">
            {open ? <FolderOpen weight="fill" /> : <Folder weight="fill" />}
          </span>
          <MiddleTruncatedText
            className="code-file-explorer__folder"
            title={shown}
            value={display.text(folderRowName(label, lone))}
          />
        </OctantButton>
      );
    }
    const unavailable = entry.availability.status === "unavailable";
    const availability = availabilityLabel(entry.availability);
    const name = pathBasename(entry.path);
    const parent = pathParent(entry.path);
    // A partial listing can omit the folder above a match. A row
    // that already explains why it cannot open keeps that explanation
    // instead; the whole path stays in the row's accessible name and
    // tooltip either way.
    const parentHint =
      availability === undefined &&
      parent !== "" &&
      ((normalized !== "" && !directoryPaths.has(parent)) || duplicateBasenames.has(name))
        ? pathBasename(pathParent(shown))
        : undefined;
    const change = props.changes?.get(label);
    const title = `${shown}${availability === undefined ? "" : ` ${availability}`}${change === undefined ? "" : ` (${change})`}`;
    return (
      <OctantTooltip key={`file:${entry.fileId}:${entry.path}`} label={title} side="left">
        <OctantButton
          {...rowProps}
          aria-label={title}
          aria-selected={selected}
          data-changed={change === undefined ? undefined : "true"}
          className="code-file-explorer__entry code-file-explorer__entry--file"
          disabled={unavailable}
          onClick={() => props.onOpenFile(entry)}
          onDoubleClick={() => props.onKeepFile?.(entry)}
          title={unavailable ? title : undefined}
          type="button"
          variant="bare"
        >
          <span aria-hidden="true" className="code-file-explorer__lead">
            <FileGlyph name={name} />
          </span>
          <FileName name={pathBasename(shown)} />
          {parentHint === undefined ? null : (
            <span className="code-file-explorer__hint">{parentHint}</span>
          )}
          {availability === undefined ? null : (
            <small className="code-file-explorer__detail">{availability}</small>
          )}
          {change === undefined ? null : (
            <span className="code-file-explorer__mark">
              <FileChangeMark change={change === "added" ? "created" : "modified"} />
            </span>
          )}
        </OctantButton>
      </OctantTooltip>
    );
  };

  return (
    <section aria-label="File explorer" className="code-file-explorer">
      <div className="code-file-explorer__head">
        <label className="code-file-explorer__search">
          <span className="sr-only">Filter files</span>
          <Search aria-hidden="true" size={16} />
          <OctantInput
            aria-label="Filter files"
            unstyled
            onChange={(event) => {
              if (display.enabled) return;
              setCollapsedMatches(new Set());
              setQuery(event.currentTarget.value);
            }}
            readOnly={display.enabled}
            placeholder="Filter files"
            ref={search}
            type="search"
            value={display.text(query)}
          />
          {query === "" ? null : (
            <OctantButton
              aria-label="Clear file search"
              className="code-file-explorer__search-clear"
              onClick={() => {
                setQuery("");
                search.current?.focus();
              }}
              size="icon-sm"
              type="button"
              variant="ghost"
            >
              <X aria-hidden="true" size={16} />
            </OctantButton>
          )}
        </label>

        {/* The tree relists itself when the folder changes, so this waits for the
            pointer or the keyboard. */}
        {props.onRefresh === undefined ? null : (
          <OctantIconButton
            className="code-file-explorer__refresh"
            data-busy={props.refreshing === true ? "true" : undefined}
            disabled={props.refreshing === true}
            label="Refresh files"
            onClick={props.onRefresh}
            type="button"
          >
            <RefreshCw aria-hidden="true" size={16} />
          </OctantIconButton>
        )}
      </div>

      {visible.length === 0 ? (
        props.loading === true && props.entries.length === 0 ? (
          <OctantEmpty state="loading" title="Loading files" />
        ) : (
          <p className="code-file-explorer__empty">
            {normalized === ""
              ? "No files in this folder yet."
              : `No files match “${display.text(normalized)}”.`}
          </p>
        )
      ) : (
        <div
          aria-label="Repository files"
          className="code-file-explorer__tree"
          onFocus={(event) => {
            const target = event.target;
            if (target instanceof HTMLElement && target.dataset.index !== undefined) {
              setFocusedPath(visible[Number(target.dataset.index)]?.path);
            }
          }}
          onKeyDown={onTreeKeyDown}
          ref={tree}
          role="tree"
        >
          {/* Keep one wrapper across the virtualization threshold so expanding
              a folder past EXPLORER_VIRTUALIZATION_THRESHOLD never drops focus. */}
          <div
            className="code-file-explorer__virtual"
            style={virtualized ? { height: virtualizer.getTotalSize() } : undefined}
          >
            {virtualized
              ? virtualItems.map((virtualItem) => {
                  const entry = visible[virtualItem.index];
                  return entry === undefined
                    ? null
                    : renderEntry(entry, virtualItem.index, virtualItem.start);
                })
              : visible.map((entry, index) => renderEntry(entry, index))}
          </div>
          {incomplete ? (
            <div className="code-file-explorer__more" role="status">
              Showing the first {MAX_CODE_FILE_EXPLORER_ENTRIES.toLocaleString("en")} entries
            </div>
          ) : null}
        </div>
      )}
    </section>
  );
}

/** Folders that hold what a checkout generates or tools keep, which a reader rarely opens. */
const QUIET_FOLDERS: ReadonlySet<string> = new Set([
  "node_modules",
  "dist",
  "build",
  "out",
  "target",
  "coverage",
  "vendor",
  "__pycache__",
]);

/**
 * Whether a path is a dotfolder, a dotfile or inside an ignored folder, so its
 * row is drawn in the quiet ink. A hint for reading the tree, never a rule of
 * what may be opened.
 */
function quietPath(path: string): boolean {
  return path.split("/").some((segment) => segment.startsWith(".") || QUIET_FOLDERS.has(segment));
}

const NO_FOLDERS: ReadonlySet<string> = new Set();

/**
 * Folders that hold one folder and nothing else. The folder inside says their
 * names on its own row ("apps/web/src"), so a deep path costs one step of
 * indent and one press.
 */
function loneFolders(entries: ReadonlyArray<CodeFileExplorerEntry>): ReadonlySet<string> {
  const only = new Map<string, CodeFileExplorerEntry | undefined>();
  for (const entry of entries) {
    const parent = pathParent(entry.path);
    only.set(parent, only.has(parent) ? undefined : entry);
  }
  return new Set(
    entries.flatMap((entry) =>
      entry.kind === "directory" && only.get(entry.path)?.kind === "directory"
        ? [String(entry.path)]
        : [],
    ),
  );
}

/** The folder a row stands under, past those it names itself. */
function rowParent(path: string, lone: ReadonlySet<string>): string {
  let parent = pathParent(path);
  while (lone.has(parent)) parent = pathParent(parent);
  return parent;
}

function folderRowName(path: string, lone: ReadonlySet<string>): string {
  const parent = rowParent(path, lone);
  return parent === "" ? path : path.slice(parent.length + 1);
}

function entryLevel(path: string, lone: ReadonlySet<string>): number {
  return path.split("/").length - selectedAncestors(path, lone).length;
}

function measureExplorerRowElement(element: Element): number {
  if (element instanceof HTMLElement) {
    const height = element.getBoundingClientRect().height;
    if (height > 0) return height;
  }
  return EXPLORER_ROW_HEIGHT_PX;
}

function findFocusableIndex(
  entries: ReadonlyArray<CodeFileExplorerEntry>,
  startIndex: number,
  step: 1 | -1,
): number | undefined {
  for (let index = startIndex; index >= 0 && index < entries.length; index += step) {
    const entry = entries[index];
    if (entry !== undefined && canReceiveFocus(entry)) return index;
  }
  return undefined;
}

function findTreeRowElement(
  container: HTMLElement | null,
  index: number | undefined,
): HTMLElement | undefined {
  if (container === null || index === undefined) return undefined;
  for (const row of container.querySelectorAll<HTMLElement>('[role="treeitem"]')) {
    if (row.dataset.index === String(index)) return row;
  }
  return undefined;
}

function virtualRowStyle(depth: number, start?: number): CSSProperties {
  if (start === undefined) {
    return { "--oct-file-depth": String(depth) } as CSSProperties;
  }
  return {
    "--oct-file-depth": String(depth),
    left: 0,
    position: "absolute",
    top: 0,
    transform: `translateY(${String(start)}px)`,
    width: "100%",
  } as CSSProperties;
}

/**
 * Native disabled buttons cannot receive focus, so a file the host reports
 * as unavailable is never the tree's tab stop or an arrow-key destination.
 * Directories always can: the explorer never renders them disabled.
 */
function canReceiveFocus(entry: CodeFileExplorerEntry): boolean {
  return entry.kind === "directory" || entry.availability.status !== "unavailable";
}

function availabilityLabel(
  availability: Extract<CodeFileExplorerEntry, { readonly kind: "file" }>["availability"],
): string | undefined {
  if (availability.status === "available") return undefined;
  if (availability.status === "unavailable") return "Unavailable";
  return availability.reason === "binary" ? "Binary · read-only" : "Oversized · read-only";
}

/**
 * The entries in the order the tree draws them: every folder's children
 * directly under it, depth first, its folders before its files and each of the
 * two in the order they were given. An entry whose folder is not listed (a
 * partial listing) hangs from its nearest listed ancestor, or from the top.
 */
export function treeOrderedEntries(
  entries: ReadonlyArray<CodeFileExplorerEntry>,
  directories: ReadonlySet<string>,
): ReadonlyArray<CodeFileExplorerEntry> {
  const children = new Map<string, CodeFileExplorerEntry[]>();
  for (const entry of entries) {
    const parent = nearestListedAncestor(String(entry.path), directories);
    const bucket = children.get(parent);
    if (bucket === undefined) children.set(parent, [entry]);
    else bucket.push(entry);
  }
  const ordered: CodeFileExplorerEntry[] = [];
  const opened = new Set<string>();
  const visit = (parent: string): void => {
    const siblings = children.get(parent) ?? [];
    for (const entry of [
      ...siblings.filter((sibling) => sibling.kind === "directory"),
      ...siblings.filter((sibling) => sibling.kind !== "directory"),
    ]) {
      ordered.push(entry);
      const path = String(entry.path);
      if (entry.kind !== "directory" || opened.has(path)) continue;
      opened.add(path);
      visit(path);
    }
  };
  visit("");
  return ordered;
}

function nearestListedAncestor(path: string, directories: ReadonlySet<string>): string {
  const segments = path.split("/");
  for (let length = segments.length - 1; length > 0; length -= 1) {
    const ancestor = segments.slice(0, length).join("/");
    if (directories.has(ancestor)) return ancestor;
  }
  return "";
}

function selectedAncestors(
  selectedPath: string | undefined,
  directories: ReadonlySet<string>,
): ReadonlyArray<string> {
  if (selectedPath === undefined) return [];
  const segments = selectedPath.split("/");
  return segments
    .slice(0, -1)
    .map((_, index) => segments.slice(0, index + 1).join("/"))
    .filter((path) => directories.has(path));
}

function ancestorsExpanded(
  path: CodeRelativePath,
  directories: ReadonlySet<string>,
  expanded: ReadonlySet<string>,
): boolean {
  const segments = String(path).split("/");
  for (let index = 1; index < segments.length; index += 1) {
    const ancestor = segments.slice(0, index).join("/");
    if (directories.has(ancestor) && !expanded.has(ancestor)) return false;
  }
  return true;
}

function toggleExpandedDirectory(current: ReadonlySet<string>, path: string): ReadonlySet<string> {
  const next = new Set(current);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  return next;
}
