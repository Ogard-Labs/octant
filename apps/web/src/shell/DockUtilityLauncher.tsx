import { useLayoutEffect, useRef, useState, type ReactElement } from "react";
import {
  ChevronLeft,
  ChevronRight,
  GitPullRequest,
  LayoutGrid,
  Monitor,
  Plus,
  Search,
} from "../ui/icons";
import { pullRequestStateMark, type PullRequestStateKind } from "../code/pullRequestState";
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
  readonly trigger?: ReactElement;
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

const RELATED = "Related pull requests";
const SEARCH = "Find a tool or pull request";

export function DockUtilityLauncher(props: DockUtilityLauncherProps) {
  const [open, setOpen] = useState(false);
  const [group, setGroup] = useState("");
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const popup = useRef<HTMLDivElement>(null);
  const returnTo = useRef("");
  const references = props.references ?? [];
  const groups = groupDockTools(props.surfaces);
  const folders = groups.filter(({ label }) => label === "More tools" || label === "Devices");
  const term = query.trim().toLowerCase();
  const tools = groups.flatMap(({ label, surfaces }) => {
    if (term) return surfaces.filter((tool) => tool.label.toLowerCase().includes(term));
    return (group ? group === label : label === "Core tools" || label === "Bots") ? surfaces : [];
  });
  const requests = term
    ? references.filter((ref) =>
        `#${ref.number} ${ref.title} ${ref.detail ?? ""}`.toLowerCase().includes(term),
      )
    : group === RELATED
      ? references
      : [];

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
    setOpen(false);
    props.onOpen(tool.id);
  }

  function folder(label: string) {
    const Icon = label === RELATED ? GitPullRequest : label === "Devices" ? Monitor : LayoutGrid;
    return (
      <OctantMenuItem
        key={label}
        data-folder={label}
        closeOnClick={false}
        label={label}
        onClick={() => {
          returnTo.current = label;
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
            className="side-panel-add max-h-[min(var(--available-height),537px)] w-[290px] min-w-0"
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
            <div className="relative mb-1 flex items-center">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-2 text-muted-foreground"
                size={16}
              />
              {/* Let the menu take initial focus so B/T/F/R/P/S still work on open. */}
              <OctantInput
                aria-label={SEARCH}
                aria-keyshortcuts="/"
                className="pl-8"
                placeholder={SEARCH}
                ref={search}
                tabIndex={-1}
                type="search"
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
            {tools.map((tool) => {
              const key = ADD_KEYS[tool.id];
              return (
                <OctantMenuItem
                  aria-description={
                    tool.disabledReason ?? (tool.open || tool.pressed ? "Open" : undefined)
                  }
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
                  {key === undefined ? null : <OctantKbd decorative>{key}</OctantKbd>}
                </OctantMenuItem>
              );
            })}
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
                {requests.map((ref) => (
                  <OctantMenuItem
                    key={ref.id}
                    onClick={ref.onOpen}
                    title={`#${ref.number} ${ref.title}`}
                  >
                    <DockPullRequestLabel reference={ref} />
                  </OctantMenuItem>
                ))}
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
