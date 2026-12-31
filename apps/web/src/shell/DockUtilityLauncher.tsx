import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  GitPullRequest,
  LayoutGrid,
  Monitor,
  Plus,
  Search,
} from "../ui/icons";
import { pullRequestStateMark, type PullRequestStateKind } from "../checkout/pullRequestState";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantKbd } from "../ui/base/OctantKbd";
import {
  OctantMenuRoot,
  OctantMenuTrigger,
  OctantMenuPortal,
  OctantMenuPositioner,
  OctantMenuPopup,
  OctantMenuItem,
  OctantMenuGroupLabel,
  OctantMenuGroup,
  OctantMenuSeparator,
} from "../ui/base/OctantMenu";
import { DockToolIcon } from "./dockToolIcons";
import { groupDockTools } from "./dockToolGroups";
import type { RightUtilityDockSurfaceId } from "./rightUtilityDockModel";
import type { DockToolStates } from "./useDockToolStates";

export const ADD_KEYS: Readonly<Partial<Record<RightUtilityDockSurfaceId, string>>> = {
  browser: "B",
  terminal: "T",
  files: "F",
  review: "R",
  "pull-requests": "P",
  "side-chat": "S",
};

export interface DockUtilityLauncherSurface {
  readonly id: RightUtilityDockSurfaceId;
  readonly label: string;
  readonly disabledReason?: string;
  readonly pressed?: boolean;
  readonly open?: boolean;
}

export interface DockUtilityLauncherReference {
  readonly id: string;
  readonly number: number;
  readonly title: string;
  readonly state: PullRequestStateKind;
  readonly detail?: string;
  readonly onOpen: () => void;
}

export interface DockUtilityLauncherProps {
  readonly onOpen: (surface: RightUtilityDockSurfaceId) => void;
  readonly surfaces: ReadonlyArray<DockUtilityLauncherSurface>;
  readonly references?: ReadonlyArray<DockUtilityLauncherReference> | undefined;
  /** What is going on in a tool now ("3 open", "Running"), said in its row. */
  readonly states?: DockToolStates;
  readonly trigger?: ReactElement;
  /** The side panel's tabs' tools, first to last: they lead the menu in that order. */
  readonly stripOrder?: ReadonlyArray<RightUtilityDockSurfaceId>;
}

export function DockPullRequestLabel({
  reference,
}: {
  readonly reference: DockUtilityLauncherReference;
}) {
  const { Icon } = pullRequestStateMark(reference.state);
  return (
    <>
      <Icon aria-hidden="true" data-forge-state={reference.state} size={16} />
      <span className="truncate text-left">
        <span data-forge-state={reference.state}>#{reference.number}</span> {reference.title}
      </span>
    </>
  );
}

export const INITIAL_RELATED_REQUESTS = 5;
const RELATED = "Related pull requests";
const SEARCH = "Find a tool or pull request";

export function DockUtilityLauncher(props: DockUtilityLauncherProps) {
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState("");
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<ReadonlyArray<RightUtilityDockSurfaceId>>([]);
  const [showAll, setShowAll] = useState(false);
  const search = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const returnTo = useRef("");
  const firstExtra = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (showAll) firstExtra.current?.focus();
  }, [showAll]);
  const references = props.references ?? [];
  const groups = groupDockTools(props.surfaces, props.stripOrder);
  const folders = groups.filter(({ label }) => label === "More tools" || label === "Devices");
  const term = query.trim().toLowerCase();
  const tools = groups.flatMap(({ label, surfaces }) => {
    if (term) return surfaces.filter((tool) => tool.label.toLowerCase().includes(term));
    return (group ? group === label : label === "Core tools") ? surfaces : [];
  });
  const recentTools =
    !term && !group ? recent.flatMap((id) => props.surfaces.filter((tool) => tool.id === id)) : [];
  const requests = term
    ? references.filter((ref) =>
        `#${ref.number} ${ref.title} ${ref.detail ?? ""}`.toLowerCase().includes(term),
      )
    : group === RELATED
      ? showAll
        ? references
        : references.slice(0, INITIAL_RELATED_REQUESTS)
      : [];
  const remaining = references.length - requests.length;
  // A check tells an open tool from the others; on a list where every tool is
  // open, a check on each row says nothing, so none is drawn.
  const shown = [...tools, ...recentTools];
  const marksOpen = shown.some((tool) => !(tool.open === true || tool.pressed === true));

  // A group replaces the current items in place. Keep the keyboard on Back,
  // then return it to the very item that opened the group.
  useLayoutEffect(() => {
    if (!open || !returnTo.current) return;
    popup.current
      ?.querySelector<HTMLElement>(`[data-folder="${group ? "back" : returnTo.current}"]`)
      ?.focus();
    if (!group) returnTo.current = "";
  }, [group, open]);

  if (groups.length === 0 && references.length === 0) return null;

  function choose(tool: DockUtilityLauncherSurface) {
    if (tool.disabledReason !== undefined) return;
    if (folders.some((folder) => folder.surfaces.includes(tool))) {
      setRecent((previous) => [tool.id, ...previous.filter((id) => id !== tool.id)].slice(0, 2));
    }
    setOpen(false);
    props.onOpen(tool.id);
  }

  function toolItem(tool: DockUtilityLauncherSurface) {
    const key = ADD_KEYS[tool.id];
    const state = props.states?.[tool.id];
    return (
      <OctantMenuItem
        aria-description={tool.disabledReason ?? (tool.open || tool.pressed ? "Open" : undefined)}
        aria-keyshortcuts={key}
        className="data-disabled:pointer-events-auto"
        disabled={tool.disabledReason !== undefined}
        title={tool.disabledReason}
        key={tool.id}
        label={tool.label}
        onClick={() => choose(tool)}
      >
        <DockToolIcon surface={tool.id} />
        <span className="side-panel-add__label">{tool.label}</span>
        {/* The space keeps the two apart in the row's spoken name. */}
        {state === undefined ? null : (
          <>
            {" "}
            <span className="oct-meta">{state}</span>
          </>
        )}
        {/* A check, not the word: with every tool open each row said "Open". The
            row's description still says so to a screen reader. Its slot is kept
            on every row, so the checks line up. */}
        <Check
          aria-hidden="true"
          className={marksOpen && (tool.open || tool.pressed) ? "oct-meta" : "oct-meta invisible"}
          size={16}
        />
        {/* The letter ends the row as a menu's shortcut does: plain text in a
            slot every row keeps, not a boxed key beside the check. */}
        <span aria-hidden="true" className="side-panel-add__key">
          {key === undefined ? null : (
            <OctantKbd decorative form="bare">
              {key}
            </OctantKbd>
          )}
        </span>
      </OctantMenuItem>
    );
  }

  function folder(label: string) {
    const Icon = label === RELATED ? GitPullRequest : label === "Devices" ? Monitor : LayoutGrid;
    return (
      <OctantMenuItem
        key={label}
        data-folder={label}
        aria-label={label === RELATED ? `${label} ${references.length}` : undefined}
        closeOnClick={false}
        label={label}
        onClick={() => {
          returnTo.current = label;
          setShowAll(false);
          setGroup(label);
        }}
      >
        <Icon aria-hidden="true" size={16} />
        <span className="side-panel-add__label">{label}</span>
        {label === RELATED ? <span className="oct-meta">{references.length}</span> : null}
        <ChevronRight aria-hidden="true" size={16} />
      </OctantMenuItem>
    );
  }

  return (
    <OctantMenuRoot
      open={open}
      // The cursor waits in the find field once the menu is up, so typed
      // letters search: with the menu holding focus, "ter" fired the letter
      // shortcuts and opened Review.
      onOpenChangeComplete={(next) => {
        if (next) search.current?.focus();
      }}
      onOpenChange={(next, details) => {
        if (!next && details.reason === "escape-key" && (term || group)) {
          details.cancel();
          if (term) {
            setQuery("");
            search.current?.focus();
          } else setGroup("");
          return;
        }
        if (next) {
          setGroup("");
          setQuery("");
          returnTo.current = "";
        }
        setOpen(next);
      }}
    >
      {props.trigger ?? (
        <span className="dock-utility-launcher">
          <OctantMenuTrigger
            aria-label="Add tool"
            title="Add tool"
            className="shell-icon-button dock-tile__control window-no-drag"
          >
            <Plus aria-hidden="true" size={16} />
          </OctantMenuTrigger>
        </span>
      )}
      <OctantMenuPortal>
        <OctantMenuPositioner align="start" collisionAvoidance={{ align: "shift" }}>
          <OctantMenuPopup
            aria-label="Add tool"
            ref={popup}
            className="side-panel-add max-h-(--available-height) w-[290px] min-w-0"
            onKeyDown={(event) => {
              if (event.target === search.current || event.metaKey || event.ctrlKey || event.altKey)
                return;
              const find = event.key === "/" || (event.key === "Tab" && !event.shiftKey);
              const tool = props.surfaces.find(
                ({ id }) => ADD_KEYS[id] === event.key.toUpperCase(),
              );
              if (!find && !tool) return;
              // Also suppress type-to-find for an unavailable shortcut. Otherwise
              // pressing T still moves to Tests when Terminal cannot be opened.
              event.preventDefault();
              event.preventBaseUIHandler();
              if (tool) choose(tool);
              else search.current?.focus();
            }}
          >
            <div className="relative -mx-1 mb-1 flex items-center border-b border-(--oct-hairline) px-1 pb-1">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-3 text-muted-foreground"
                size={16}
              />
              <OctantInput
                aria-label={SEARCH}
                aria-keyshortcuts="/"
                className="h-7 pl-8 pr-2"
                placeholder={SEARCH}
                ref={search}
                tabIndex={-1}
                type="search"
                unstyled
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape") return;
                  event.stopPropagation();
                  if (
                    event.nativeEvent.isComposing ||
                    (event.key !== "ArrowDown" && event.key !== "Enter")
                  )
                    return;
                  event.preventDefault();
                  const first = popup.current?.querySelector<HTMLElement>(
                    '[role="menuitem"]:not([aria-disabled="true"])',
                  );
                  if (event.key === "Enter") first?.click();
                  else first?.focus();
                }}
              />
            </div>
            {group && !term ? (
              <>
                <OctantMenuItem
                  data-folder="back"
                  aria-label={`Back from ${group}`}
                  closeOnClick={false}
                  onClick={() => setGroup("")}
                >
                  <ChevronLeft aria-hidden="true" size={16} />
                  {group}
                </OctantMenuItem>
                <OctantMenuSeparator />
              </>
            ) : null}
            {tools.map(toolItem)}
            {recentTools.length > 0 ? (
              <OctantMenuGroup>
                <OctantMenuGroupLabel>Recent</OctantMenuGroupLabel>
                {recentTools.map(toolItem)}
              </OctantMenuGroup>
            ) : null}
            {!term && !group ? (
              <>
                {tools.length > 0 && (folders.length > 0 || references.length > 0) ? (
                  <OctantMenuSeparator />
                ) : null}
                {folders.map(({ label }) => folder(label))}
                {references.length > 0 ? folder(RELATED) : null}
              </>
            ) : null}
            {requests.length > 0 ? (
              <OctantMenuGroup>
                {requests[0]?.detail ? (
                  <OctantMenuGroupLabel>
                    <span className="truncate">{requests[0].detail}</span>
                  </OctantMenuGroupLabel>
                ) : null}
                {requests.map((ref, index) => (
                  <OctantMenuItem
                    key={ref.id}
                    ref={!term && index === INITIAL_RELATED_REQUESTS ? firstExtra : undefined}
                    onClick={ref.onOpen}
                    title={`#${ref.number} ${ref.title}`}
                  >
                    <DockPullRequestLabel reference={ref} />
                  </OctantMenuItem>
                ))}
                {!term && remaining > 0 ? (
                  <OctantMenuItem closeOnClick={false} onClick={() => setShowAll(true)}>
                    Show {remaining} more
                  </OctantMenuItem>
                ) : null}
              </OctantMenuGroup>
            ) : null}
            {term && tools.length === 0 && requests.length === 0 ? (
              <div className="oct-meta p-2" role="status">
                No tools or pull requests found
              </div>
            ) : null}
          </OctantMenuPopup>
        </OctantMenuPositioner>
      </OctantMenuPortal>
    </OctantMenuRoot>
  );
}
