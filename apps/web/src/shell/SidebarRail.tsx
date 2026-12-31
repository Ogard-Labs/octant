import { NavigatorAvatar } from "../bots/BotAvatar";
import { Folders, House, Settings, type IconComponent } from "../ui/icons";
import type { PointerEvent, ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantContextMenu } from "../ui/base/OctantContextMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { navigationIcon } from "./SidebarNavigation";
import { ProjectMark } from "../projects/ProjectMark";
import type { SidebarNavigationDescriptorId } from "./navigationModel";
import { botAccessibleName, type BotActivity } from "../bots/botStatus";
import { BotStatusMark } from "../bots/BotStatusMark";

/** What a Project's threads come to, for the dot on its mark. */
export type RailProjectState = "asks" | "done" | "working";

const RAIL_STATE_WORDS: Readonly<Record<RailProjectState, string>> = {
  asks: "a thread asks you",
  done: "a thread is done",
  working: "working",
};

/**
 * One state for each Project from its open threads: a thread that asks comes
 * before one that finished unread, and that before one still at work.
 */
export function railProjectStates(
  threads: Iterable<{
    readonly projectId?: string | undefined;
    readonly state: RailProjectState | undefined;
  }>,
): ReadonlyMap<string, RailProjectState> {
  const order: ReadonlyArray<RailProjectState> = ["working", "done", "asks"];
  const states = new Map<string, RailProjectState>();
  for (const { projectId, state } of threads) {
    if (projectId === undefined || state === undefined) continue;
    const held = states.get(projectId);
    if (held === undefined || order.indexOf(state) > order.indexOf(held))
      states.set(projectId, state);
  }
  return states;
}

export interface SidebarRailProject {
  readonly unread?: boolean;
  readonly state?: RailProjectState | undefined;
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
  readonly onOpen: () => void;
}

export interface SidebarRailProps {
  /**
   * `beside` stands next to the open sidebar; `collapsed` is what a hidden one
   * leaves. It is the same rail, so a place never moves when the sidebar is
   * hidden or shown: `collapsed` only adds, at the end, the Projects that the
   * hidden list would have offered.
   */
  readonly placement?: "collapsed" | "beside";
  /**
   * Navigator, the lead bot, anchored in the lower rail directly above the
   * account face and its usage ring. Its icon opens and closes Navigator's
   * workspace conversation, and its badge says what Navigator is doing.
   */
  readonly navigator?: {
    readonly onToggle: () => void;
    readonly open: boolean;
    readonly activity: BotActivity;
  };
  /**
   * The way back to the mode's start screen, first among the places. While
   * the sidebar is hidden, resting the pointer on it shows the list beside the
   * rail (`peek`, shell/useListPeek.ts).
   */
  readonly home?: {
    readonly onOpen: () => void;
    readonly active: boolean;
    readonly peek?: {
      readonly open: boolean;
      readonly onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
      readonly onPointerLeave: () => void;
    };
  };
  /** The places (Inbox, Board, Pull requests, …), with what each counts as a badge. */
  readonly destinations: ReadonlyArray<{
    readonly id: SidebarNavigationDescriptorId;
    readonly label: string;
    readonly onSelect: () => void;
    readonly active: boolean;
    /** What the sidebar row counts (the Inbox's waiting threads, To-dos' open ones). */
    readonly count?: number;
  }>;
  /** The automatic list: the first Projects, drawn only while the sidebar is hidden. */
  readonly projects: ReadonlyArray<SidebarRailProject>;
  /**
   * Projects the person pinned, in the order they pinned them, already
   * resolved against the Projects that exist. They show in both placements.
   */
  readonly pinnedProjects?: ReadonlyArray<SidebarRailProject>;
  /** Unpins a Project from a pinned tile's context menu. */
  readonly onUnpinProject?: (projectId: string) => void;
  readonly onOpenProjects?: () => void;
  /** Whether the Projects page is the one showing. */
  readonly projectsActive?: boolean;
  readonly onOpenSettings: () => void;
  /**
   * The person's face, which opens the account menu (Settings among it).
   * Without it the foot is a plain Settings button.
   */
  readonly account?: ReactNode;
  /** The More menu: destinations the rail does not list, and Customize sidebar. */
  readonly more?: ReactNode;
}

/**
 * Project tiles past this many wait behind the folder button, so a short window
 * does not scroll the rail for Projects the list names anyway. Pins count
 * against it first, and what they leave is the automatic list's.
 */
export const RAIL_PROJECT_LIMIT = 6;

/** Why Pin to rail is held back once the rail holds as many Projects as it draws. */
export const RAIL_FULL_REASON = `The rail holds ${RAIL_PROJECT_LIMIT} Projects`;

/**
 * The pinned Projects that still exist, in pin order. A pin for a Project that
 * is gone draws nothing.
 */
export function resolveRailPins<P extends { readonly id: string }>(
  pinnedIds: ReadonlyArray<string>,
  existing: ReadonlyArray<P>,
): ReadonlyArray<P> {
  const byId = new Map(existing.map((project) => [String(project.id), project] as const));
  return pinnedIds.flatMap((id) => {
    const project = byId.get(id);
    return project === undefined ? [] : [project];
  });
}

/**
 * The pin list to save after pinning or unpinning one Project. Pins for
 * Projects that no longer exist are dropped here, the next time pins are saved,
 * but only when `existingIds` is the complete, loaded Project list. Without it
 * (still loading, or refused) every other pin is kept: an empty list is not
 * evidence that a Project is gone.
 */
export function savedRailPins<Id extends string>(
  saved: ReadonlyArray<Id>,
  existingIds: ReadonlySet<string> | undefined,
  projectId: Id,
  pinned: boolean,
): ReadonlyArray<Id> {
  const kept = saved.filter(
    (id) => id !== projectId && (existingIds === undefined || existingIds.has(id)),
  );
  return pinned ? [...kept, projectId] : kept;
}

/**
 * Which Projects the rail draws: the pinned ones in both sidebar states, and
 * while the sidebar is hidden the first of the others, up to what is left.
 */
function railProjectTiles(
  placement: "collapsed" | "beside",
  pinned: ReadonlyArray<SidebarRailProject>,
  automatic: ReadonlyArray<SidebarRailProject>,
): {
  readonly pins: ReadonlyArray<SidebarRailProject>;
  readonly others: ReadonlyArray<SidebarRailProject>;
} {
  const pins = pinned.slice(0, RAIL_PROJECT_LIMIT);
  const pinnedIds = new Set(pins.map((project) => String(project.id)));
  return {
    pins,
    others:
      placement === "beside"
        ? []
        : automatic
            .filter((project) => !pinnedIds.has(String(project.id)))
            .slice(0, RAIL_PROJECT_LIMIT - pins.length),
  };
}

/**
 * The window's places, as one column of icons at its left edge: Home and the
 * places at the top, then Projects and More, and in the foot Navigator (and
 * future pinned bots) above the account face, which carries the one usage ring. It is one
 * rail in both sidebar states. With a rail of its own for each, every icon
 * stood at two heights, and the eye had to find it again each time the sidebar
 * was hidden.
 *
 * What a hidden sidebar takes with it comes after More: the first Projects.
 * Search and New thread are the list's, and the window draws them beside its
 * own controls while the list is hidden.
 */
export function SidebarRail(props: SidebarRailProps) {
  const beside = props.placement === "beside";
  const { pins, others } = railProjectTiles(
    beside ? "beside" : "collapsed",
    props.pinnedProjects ?? [],
    props.projects,
  );
  return (
    <aside
      aria-label={beside ? "Destinations" : "Octant sidebar, collapsed"}
      className={beside ? "sidebar-rail sidebar-rail--beside" : "sidebar-rail"}
      data-octant-sidebar-rail
    >
      <nav
        aria-label={beside ? "Destinations" : "Collapsed sidebar"}
        className="sidebar-rail__column"
      >
        <div className="sidebar-rail__places">
          <div className="sidebar-rail__scroll">
            {props.home === undefined ? null : (
              <RailButton
                active={props.home.active}
                icon={House}
                item="home"
                label="Home"
                onSelect={props.home.onOpen}
                {...(props.home.peek === undefined
                  ? {}
                  : {
                      covered: props.home.peek.open,
                      pointer: {
                        onPointerEnter: props.home.peek.onPointerEnter,
                        onPointerLeave: props.home.peek.onPointerLeave,
                      },
                    })}
              />
            )}
            {props.destinations.map((destination) => {
              const Icon = navigationIcon(destination.id);
              return Icon === undefined ? null : (
                <RailButton
                  active={destination.active}
                  {...(destination.id === "inbox" && destination.count !== undefined
                    ? { badge: destination.count }
                    : {})}
                  icon={Icon}
                  key={destination.id}
                  label={
                    destination.count === undefined || destination.count === 0
                      ? destination.label
                      : `${destination.label}, ${String(destination.count)} ${destination.id === "todos" ? "open" : "waiting"}`
                  }
                  onSelect={destination.onSelect}
                />
              );
            })}
            {props.onOpenProjects === undefined && props.more === undefined ? null : (
              <RailDivider />
            )}
            {props.onOpenProjects === undefined ? null : (
              <RailButton
                // One place is marked: a Project's page is its tile where the
                // rail draws one, and Projects where it does not.
                active={
                  props.projectsActive === true &&
                  ![...pins, ...others].some((project) => project.active)
                }
                icon={Folders}
                label="Projects"
                onSelect={props.onOpenProjects}
              />
            )}
            {props.more}
            {pins.length === 0 && others.length === 0 ? null : <RailDivider />}
            {/* The pins lead what follows More, because they alone stand in both
              sidebar states. */}
            {pins.map((project) =>
              props.onUnpinProject === undefined ? (
                <RailProject key={project.id} project={project} />
              ) : (
                <OctantContextMenu
                  items={[{ label: "Unpin from rail", value: "unpin" }]}
                  key={project.id}
                  onValueChange={() => props.onUnpinProject?.(String(project.id))}
                  triggerClassName="sidebar-rail__tile"
                >
                  <RailProject project={project} />
                </OctantContextMenu>
              ),
            )}
            {others.map((project) => (
              <RailProject key={project.id} project={project} />
            ))}
          </div>
        </div>
        <div className="sidebar-rail__foot">
          {/* Anchored bots zone above the account face and its ring, so
              Home leads the top of the rail while Navigator stays one click away. */}
          {props.navigator === undefined ? null : (
            <>
              <RailButton
                expanded={props.navigator.open}
                icon={NavigatorAvatar}
                item="navigator"
                label={botAccessibleName("Navigator", props.navigator.activity)}
                onSelect={props.navigator.onToggle}
              >
                <BotStatusMark activity={props.navigator.activity} />
              </RailButton>
              <RailDivider />
            </>
          )}
          {props.account ?? (
            <RailButton icon={Settings} label="Settings" onSelect={props.onOpenSettings} />
          )}
        </div>
      </nav>
    </aside>
  );
}

function RailProject(props: { readonly project: SidebarRailProject }) {
  const { project } = props;
  // A Project's own conversation with news in it is news like any other.
  const state = project.state ?? (project.unread === true ? "done" : undefined);
  return (
    <RailButton
      active={project.active}
      label={
        project.state !== undefined
          ? `${project.name}, ${RAIL_STATE_WORDS[project.state]}`
          : project.unread
            ? `${project.name}, unread`
            : project.name
      }
      onSelect={project.onOpen}
    >
      <ProjectMark name={project.name} projectId={String(project.id)} size={20} />
      {state === undefined ? null : <span className="sidebar-rail__state" data-state={state} />}
    </RailButton>
  );
}

function RailDivider() {
  return <span aria-hidden="true" className="sidebar-rail__divider" />;
}

/**
 * One rail control. The link recipe paints nothing; the face inside carries
 * the hover and current fills, as a sidebar row does, so the shared button
 * recipe is never repainted. The name also shows as a label beside the rail
 * on hover and keyboard focus, because an icon alone names nothing for a
 * sighted reader, and the native title tooltip was slow and easy to miss.
 */
function RailButton(props: {
  readonly label: string;
  readonly icon?: IconComponent;
  readonly badge?: number;
  readonly active?: boolean;
  /** For a control that opens and closes a panel: whether it is open. */
  readonly expanded?: boolean;
  readonly onSelect?: () => void;
  /** The key that does the same, drawn as a key cap in the label. */
  readonly shortcut?: string | undefined;
  /** Names the button for code that must find it again, such as a focus return. */
  readonly item?: string;
  readonly pointer?: {
    readonly onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
    readonly onPointerLeave: () => void;
  };
  /** What the button shows stands where its label would, so the label stays away. */
  readonly covered?: boolean;
  readonly children?: ReactNode;
}) {
  const Icon = props.icon;
  return (
    <OctantTooltip
      align="center"
      compact
      disabled={props.covered === true}
      label={props.label}
      shortcut={props.shortcut}
      side="right"
    >
      <OctantButton
        aria-current={props.active === true ? "page" : undefined}
        aria-expanded={props.expanded}
        aria-label={props.label}
        className="sidebar-rail__button window-no-drag hover:no-underline"
        data-rail-item={props.item}
        disabled={props.onSelect === undefined}
        onClick={() => props.onSelect?.()}
        {...props.pointer}
        type="button"
        variant="rail"
      >
        <span aria-hidden="true" className="sidebar-rail__face">
          {/* The current destination is told by its face and strong ink; the
              drawing stays the same, so no glyph jumps when a place opens. */}
          {Icon === undefined ? null : <Icon size={16} />}
          {props.children}
          {props.badge === undefined || props.badge === 0 ? null : (
            <span className="sidebar-rail__badge" data-over={props.badge > 99 ? "" : undefined}>
              {props.badge > 99 ? "99+" : props.badge}
            </span>
          )}
        </span>
      </OctantButton>
    </OctantTooltip>
  );
}
