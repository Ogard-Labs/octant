import type { IconComponent } from "../ui/icons";
import { useMarkedPlace } from "../ui/holds";
import {
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefCallback,
} from "react";

/** An action everyone knows: an icon button with a tooltip. */
export interface DockBarButton extends DockBarPlace {
  readonly kind: "button";
  readonly id: string;
  /** The accessible name and, unless `title` says more, the tooltip. */
  readonly label: string;
  readonly title?: string;
  readonly icon: IconComponent;
  readonly onSelect: () => void;
  readonly disabled?: boolean;
  /** A toggle that is on (Ignore whitespace): the button reads pressed. */
  readonly pressed?: boolean;
  /**
   * A state that must read at a glance (View only) stays in words: the button
   * shows its label rather than an icon. It is still a named control: at the
   * menu step it folds into the More menu before any state cue does.
   */
  readonly words?: boolean;
}

/**
 * Where a control stands among those of a tool with several registrants, low
 * first. The registrants mount in no fixed order, so without it two buttons
 * changed places from one visit to the next. Absent, it is 0.
 */
interface DockBarPlace {
  readonly order?: number;
}

/** An icon button that opens a menu of actions (Terminal's, a device's More). */
export interface DockBarMenu extends DockBarPlace {
  readonly kind: "menu";
  readonly id: string;
  readonly label: string;
  readonly icon: IconComponent;
  readonly items: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly disabled?: boolean;
    /** Every row of a menu of actions carries one, or none does. */
    readonly icon?: ReactNode;
    /** The danger ink, for an action that ends or discards something. */
    readonly destructive?: boolean;
    /** A line above this row, where the menu turns to another kind of action. */
    readonly startsGroup?: boolean;
    /**
     * A row that holds a setting rather than starting an action. `radio` rows
     * that follow one another are one choice; `check` is a switch. Both read
     * `checked` and report a change through `onSelect` with their id.
     */
    readonly choice?: "radio" | "check";
    readonly checked?: boolean;
  }>;
  readonly onSelect: (item: string) => void;
  /**
   * Words for a setting in the menu that is not at its default (Review's
   * layout, whitespace). A menu that hides a setting says so on its button: a
   * dot, and these words as its description.
   */
  readonly active?: string;
  /**
   * The tool's own context menu offers these same entries (the Terminal's
   * does). Only then may a host leave out a bar that would hold this menu and
   * nothing else: for any other tool that bar is the menu's only place.
   */
  readonly alsoInContextMenu?: boolean;
}

/**
 * Navigation between a tool's views or places: words, never icons. Drawn as a
 * small word switch with the pressed option marked; when the words do not fit
 * it becomes one control showing the current option's name, with a menu of the
 * rest. `compact` keeps it that way (a long list of devices is a menu).
 */
export interface DockBarChoice {
  readonly kind: "choice";
  readonly id: string;
  /** Names the group for assistive technology and, folded, the menu. */
  readonly label: string;
  readonly options: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    /** The menu row's second line (a device's system and state). */
    readonly description?: string;
  }>;
  readonly value: string;
  readonly onChange: (option: string) => void;
  readonly compact?: boolean;
}

/**
 * A quiet word or two the tool says about itself: a count, a state. State
 * outranks every named control: the bar folds it only after the actions and
 * view switches are in the More menu, and then into that menu's first rows,
 * with a badge on the More button that reads it.
 */
export interface DockBarText {
  readonly kind: "text";
  readonly id: string;
  readonly text: string;
  /** Announced politely when it changes. */
  readonly live?: boolean;
  /** A status mark before the words (running, busy, lost, idle). */
  readonly dot?: "running" | "busy" | "lost" | "idle";
  /**
   * A cue a person must be able to read (a billed Desktop's provider and
   * place): it is never cut to an ellipsis, and when it folds the More button
   * carries its badge.
   */
  readonly cue?: boolean;
  /**
   * How urgently the folded badge reads. Absent, it follows the dot: lost
   * reads as danger, busy as warning, anything else neutral.
   */
  readonly tone?: "warning" | "danger";
}

/**
 * A control the tool draws itself (a popover trigger with its own panel). It
 * never folds into the More menu and is measured as drawn; `width` is only the
 * room kept for it before it has been. Where the bar cannot hold it even with
 * the tool's name shortened, it moves — without being remounted — to the one
 * secondary row, which nothing else may share.
 */
export interface DockBarNode {
  readonly kind: "node";
  readonly id: string;
  readonly width: number;
  readonly node: ReactNode;
}

export type DockBarItem = DockBarButton | DockBarMenu | DockBarChoice | DockBarText | DockBarNode;

/**
 * Where a tool's controls stand: in its pane's bar in the side panel (`side`,
 * whether the tool is shown alone or on one side of a split) or in the bottom
 * panel's bar (`bottom`).
 */
export type DockBarPlacement = "side" | "bottom";

export interface DockBarHost {
  readonly placement: DockBarPlacement;
  /** One registrant's items, or undefined to clear them. */
  readonly set: (owner: string, items: ReadonlyArray<DockBarItem> | undefined) => void;
  /**
   * The bar's leading slot, where a tool with tabs of its own (Files' open
   * files) draws them in place of its name. Absent where the host has none.
   */
  readonly lead?: HTMLElement | null;
}

/** Provided by a side panel pane (and the bottom panel) around its tool. */
export const DockBarContext = createContext<DockBarHost | undefined>(undefined);

/**
 * What the focused pane's bar offers right now, so the command palette can
 * list the same named commands the bar draws — the palette command and the
 * bar's own control close over the one registered callback.
 */
export interface FocusedDockToolSource {
  readonly toolLabel: string;
  readonly items: ReadonlyArray<DockBarItem>;
}

/**
 * One publication per owner, the last addressed wins: the focused tile or the
 * bottom panel writes its merged items with `set`, and only `focus` — a
 * pointer or focus the person gave that owner — promotes it to the palette's
 * source. Updating controls never re-promotes, so a background tool's fresh
 * items cannot steal the palette from the owner the person is in. An owner
 * clears only its own publication — when the focused owner unmounts, the
 * most recently published one stands back up instead of leaving the palette
 * empty.
 *
 * `get` returns a stable actionable projection of the current source — the
 * same object while its owner and named commands stay the same — whose
 * callbacks dispatch to whatever the owner publishes when the command runs.
 * A command captured earlier runs the owner's latest callback, never a
 * stale one, and nothing once the owner loses the palette or clears.
 */
export interface FocusedDockTool {
  readonly get: () => FocusedDockToolSource | undefined;
  readonly set: (owner: string, source: FocusedDockToolSource | undefined) => void;
  readonly focus: (owner: string) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

/**
 * What a reader may act on: named commands alone, without the callbacks or
 * the tool-drawn nodes and text cues that never reach the palette. A change
 * invisible here must not wake subscribers — a control that only swapped its
 * callback or repainted a node still answers through the stored latest
 * publication.
 */
function describeActionable(source: FocusedDockToolSource | undefined): string {
  if (source === undefined) return "";
  return JSON.stringify({
    toolLabel: source.toolLabel,
    items: source.items.flatMap((item): unknown[] => {
      switch (item.kind) {
        case "button":
          return [[item.id, item.label, item.disabled === true]];
        case "menu":
          return [
            [
              item.id,
              item.label,
              item.items.map((entry) => [entry.id, entry.label, entry.disabled === true]),
            ],
          ];
        case "choice":
          return [
            [
              item.id,
              item.label,
              item.value,
              item.options.map((option) => [option.id, option.label]),
            ],
          ];
        default:
          return [];
      }
    }),
  });
}

export function createFocusedDockTool(): FocusedDockTool {
  const sources = new Map<string, FocusedDockToolSource>();
  const listeners = new Set<() => void>();
  let focused: string | undefined;
  const top = ():
    | { readonly owner: string; readonly source: FocusedDockToolSource }
    | undefined => {
    if (focused !== undefined) {
      const source = sources.get(focused);
      if (source !== undefined) return { owner: focused, source };
    }
    const last = [...sources.entries()].at(-1);
    return last === undefined ? undefined : { owner: last[0], source: last[1] };
  };
  // What readers hold is a projection, not the publication itself: its
  // callbacks resolve the latest matching control at invocation time, so a
  // command the palette captured keeps running the owner's newest callback —
  // and runs nothing once another owner is the palette's source or this one
  // cleared its publication.
  const project = (owner: string, source: FocusedDockToolSource): FocusedDockToolSource => {
    const current = (id: string, kind: "button" | "menu" | "choice") => {
      const entry = top();
      if (entry === undefined || entry.owner !== owner) return undefined;
      return entry.source.items.find((item) => item.id === id && item.kind === kind);
    };
    return {
      toolLabel: source.toolLabel,
      items: source.items.map((item): DockBarItem => {
        switch (item.kind) {
          case "button":
            return {
              ...item,
              onSelect: () => {
                const match = current(item.id, "button");
                if (match?.kind === "button" && match.disabled !== true) match.onSelect();
              },
            };
          case "menu":
            return {
              ...item,
              onSelect: (entryId) => {
                const match = current(item.id, "menu");
                if (
                  match?.kind === "menu" &&
                  match.items.some((entry) => entry.id === entryId && entry.disabled !== true)
                )
                  match.onSelect(entryId);
              },
            };
          case "choice":
            return {
              ...item,
              onChange: (option) => {
                const match = current(item.id, "choice");
                if (match?.kind === "choice" && match.options.some((entry) => entry.id === option))
                  match.onChange(option);
              },
            };
          default:
            return item;
        }
      }),
    };
  };
  // The projection stays referentially stable while its owner and actionable
  // description do, so `get` can serve `useSyncExternalStore` directly: a
  // callback- or node-only update changes nothing a reader can act on, and
  // emits exactly nothing.
  const snapshotKey = (entry: { owner: string; source: FocusedDockToolSource } | undefined) =>
    entry === undefined ? "" : `${entry.owner}${describeActionable(entry.source)}`;
  let published: { readonly key: string; readonly snapshot: FocusedDockToolSource } | undefined;
  const get = (): FocusedDockToolSource | undefined => {
    const entry = top();
    if (entry === undefined) {
      published = undefined;
      return undefined;
    }
    const key = snapshotKey(entry);
    if (published?.key === key) return published.snapshot;
    published = { key, snapshot: project(entry.owner, entry.source) };
    return published.snapshot;
  };
  const emitWhenSnapshotChanged = (before: string) => {
    if (snapshotKey(top()) === before) return;
    for (const listener of listeners) listener();
  };
  return {
    get,
    set: (owner, source) => {
      const before = snapshotKey(top());
      if (source === undefined) {
        if (!sources.delete(owner)) return;
        if (focused === owner) focused = undefined;
      } else {
        // Insert in place: a refresh keeps its owner's rank, and a first
        // registration does not promote over whoever is focused.
        sources.set(owner, source);
      }
      emitWhenSnapshotChanged(before);
    },
    focus: (owner) => {
      if (focused === owner) return;
      const before = snapshotKey(top());
      focused = owner;
      emitWhenSnapshotChanged(before);
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Mounted once above the shell's side panel so focused panes can publish to the palette. */
export const FocusedDockToolContext = createContext<FocusedDockTool | undefined>(undefined);

/**
 * The element a tool portals its own tabs into, so they stand in the pane's
 * bar where the Browser's pages do. Null where the host has no such slot (the
 * bottom panel, a central tab): the tool then draws its tab row itself.
 */
export function useDockBarLead(): HTMLElement | null {
  return useContext(DockBarContext)?.lead ?? null;
}

/** Where the tool's controls would stand, or undefined where nothing hosts them. */
export function useDockBarPlacement(): DockBarPlacement | undefined {
  return useContext(DockBarContext)?.placement;
}

/**
 * Passes a tool's bar controls up to whatever shows it. The host lays them out
 * and folds them; a tool shown where nothing hosts them (a central tab) keeps
 * drawing its own header, which `undefined` tells it. Items are matched by `id`,
 * so a callback that changes between renders never re-registers them.
 */
export function useDockBarControls(
  items: ReadonlyArray<DockBarItem>,
): DockBarPlacement | undefined {
  const host = useContext(DockBarContext);
  const owner = useId();
  const latest = useRef(items);
  latest.current = items;
  const hasNode = items.some((item) => item.kind === "node");
  const shape = JSON.stringify(
    items.map((item) => {
      switch (item.kind) {
        case "button":
          return [
            item.id,
            item.label,
            item.title,
            item.disabled === true,
            item.words === true,
            item.pressed,
          ];
        case "menu":
          // A row's drawing is a rendered element, which cannot be written out.
          return [
            item.id,
            item.label,
            item.items.map(({ icon: _icon, ...row }) => row),
            item.active,
          ];
        case "choice":
          return [item.id, item.label, item.value, item.options, item.compact === true];
        case "text":
          return [item.id, item.text, item.live === true, item.dot, item.cue === true, item.tone];
        case "node":
          return [item.id, item.width];
      }
    }),
  );
  useLayoutEffect(
    () => {
      if (host === undefined) return;
      const current = (id: string) => latest.current.find((item) => item.id === id);
      host.set(
        owner,
        latest.current.map((item): DockBarItem => {
          if (item.kind === "button")
            return {
              ...item,
              onSelect: () => {
                const live = current(item.id);
                if (live?.kind === "button") live.onSelect();
              },
            };
          if (item.kind === "menu")
            return {
              ...item,
              onSelect: (id) => {
                const live = current(item.id);
                if (live?.kind === "menu") live.onSelect(id);
              },
            };
          if (item.kind === "choice")
            return {
              ...item,
              onChange: (option) => {
                const live = current(item.id);
                if (live?.kind === "choice") live.onChange(option);
              },
            };
          return item;
        }),
      );
      // A node is the tool's own element and changes with its state, so it is
      // handed up again after every render that holds one; the host re-renders,
      // the tool does not, so this settles.
      return hasNode ? undefined : () => host.set(owner, undefined);
    },
    hasNode ? undefined : [host, owner, shape],
  );
  // A tool that unmounts while holding nodes still clears its controls.
  useLayoutEffect(() => () => host?.set(owner, undefined), [host, owner]);
  return host?.placement;
}

const reported = new Set<string>();

/**
 * Every registrant's items in the order they registered. Two registrants that
 * hand up the same id would have drawn one control that acts for the wrong one
 * (a Refresh that refreshed only the last tree), so the later one is refused
 * and said so, once, in the console.
 */
export function mergeDockBarItems(
  byOwner: ReadonlyMap<string, ReadonlyArray<DockBarItem>>,
): ReadonlyArray<DockBarItem> | undefined {
  if (byOwner.size === 0) return undefined;
  const seen = new Set<string>();
  const merged: DockBarItem[] = [];
  for (const items of byOwner.values()) {
    for (const item of items) {
      if (seen.has(item.id)) {
        if (!reported.has(item.id)) {
          reported.add(item.id);
          console.error(
            `Two tools handed the dock bar a control with the id "${item.id}"; the later one was refused.`,
          );
        }
        continue;
      }
      seen.add(item.id);
      merged.push(item);
    }
  }
  // The sort is stable: controls that name no place keep the order they came in.
  return merged.sort((left, right) => placeOf(left) - placeOf(right));
}

function placeOf(item: DockBarItem): number {
  return item.kind === "button" || item.kind === "menu" ? (item.order ?? 0) : 0;
}

/**
 * What a host of bar controls keeps: each registrant's items apart, so one
 * unmounting clears only its own, and the merged list to draw.
 */
export function useDockBarSlot(placement: DockBarPlacement): {
  readonly host: DockBarHost;
  readonly items: ReadonlyArray<DockBarItem> | undefined;
  /** Give this to the bar's leading slot element to let a tool draw its tabs there. */
  readonly leadRef: RefCallback<HTMLElement>;
} {
  const [lead, setLead] = useState<HTMLElement | null>(null);
  const [byOwner, setByOwner] = useState<ReadonlyMap<string, ReadonlyArray<DockBarItem>>>(
    new Map(),
  );
  const set = useCallback((owner: string, items: ReadonlyArray<DockBarItem> | undefined) => {
    setByOwner((current) => {
      const next = new Map(current);
      if (items === undefined) next.delete(owner);
      else next.set(owner, items);
      return next;
    });
  }, []);
  const host = useMemo(() => ({ placement, set, lead }), [placement, set, lead]);
  const items = useMemo(() => mergeDockBarItems(byOwner), [byOwner]);
  const leadRef = useMarkedPlace<HTMLElement>(setLead);
  return { host, items, leadRef };
}
