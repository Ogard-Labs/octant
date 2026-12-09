import type { OctantMode } from "@octant/contracts/modes";
import { Compass, Folders, House, Settings, type IconComponent } from "../ui/icons";
import type { ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantContextMenu } from "../ui/base/OctantContextMenu";
import { OctantTooltip } from "../ui/base/OctantTooltip";
import { iconForVisibleMode, modeLabels } from "./ModeSwitcher";
import { visibleModeOf, visibleModes, type VisibleMode } from "./workKind";
import { TILE_ICONS, type SidebarTile, type SidebarTileId } from "./SidebarCountTiles";
import { navigationIcon } from "./SidebarNavigation";
import { ProjectIcon } from "../projects/ProjectIcon";
import type { SidebarNavigationDescriptorId } from "./navigationModel";
import { botAccessibleName, type BotActivity } from "../bots/botStatus";
import { BotStatusMark } from "../bots/BotStatusMark";

export interface SidebarRailProject {
  readonly unread?: boolean;
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
  readonly onOpen: () => void;
}

export interface SidebarRailProps {
  /**
   * `beside` stands next to the open sidebar; `collapsed` is what a hidden one
   * leaves. It is the same rail, so a place never moves when the sidebar is
   * hidden or shown: `collapsed` only adds, at the end, the mode switch and the
   * Projects that the hidden list would have offered.
   */
  readonly placement?: "collapsed" | "beside";
  readonly activeMode: OctantMode;
  readonly modes: ReadonlyArray<OctantMode>;
  readonly onSelectMode: (mode: VisibleMode) => void;
  /**
   * Navigator, the lead bot, anchored in the lower rail directly above the
   * usage rings and account control. Its icon opens and closes Navigator's
   * workspace conversation, and its badge says what Navigator is doing.
   */
  readonly navigator?: {
    readonly onToggle: () => void;
    readonly open: boolean;
    readonly activity: BotActivity;
  };
  /** The way back to the mode's start screen, first among the places. */
  readonly home?: { readonly onOpen: () => void; readonly active: boolean };
  /** The count tiles, drawn as icons with their counts as badges. */
  readonly tiles: ReadonlyArray<SidebarTile>;
  /** Destination rows still shown beside the tiles (Board, Pull requests, …). */
  readonly destinations: ReadonlyArray<{
    readonly id: SidebarNavigationDescriptorId;
    readonly label: string;
    readonly onSelect: () => void;
    readonly active: boolean;
    /** What the sidebar row counts (To-dos' open ones), drawn as the tiles' badge. */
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
  /** What is left of each account's plan, above the person's face. */
  readonly usage?: ReactNode;
  /**
   * The person's face, which opens the account menu (Settings among it).
   * Without it the foot is a plain Settings button.
   */
  readonly account?: ReactNode;
  /** The More menu: destinations the rail does not list, and Customize sidebar. */
  readonly more?: ReactNode;
}

const TILE_RAIL: Readonly<
  Record<SidebarTileId, { readonly label: string; readonly icon: IconComponent<16 | 20 | 24> }>
> = {
  inbox: { label: "Inbox", icon: TILE_ICONS.inbox },
  running: { label: "Running", icon: TILE_ICONS.running },
  review: { label: "To review", icon: TILE_ICONS.review },
  done: { label: "Done today", icon: TILE_ICONS.done },
};

/**
 * Project tiles past this many wait behind the folder button, so a short window
 * does not scroll the rail for Projects the list names anyway. Pins count
 * against it first, and what they leave is the automatic list's.
 */
export const RAIL_PROJECT_LIMIT = 6;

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
 * future pinned bots) above the usage rings and account control. It is one
 * rail in both sidebar states. With a rail of its own for each, every icon
 * stood at two heights, and the eye had to find it again each time the sidebar
 * was hidden.
 *
 * What a hidden sidebar takes with it comes after More: the mode switch and the
 * first Projects. Search and New thread are the list's, and the window draws
 * them beside its own controls while the list is hidden.
 */
export function SidebarRail(props: SidebarRailProps) {
  const modes = visibleModes(props.modes);
  const activeMode = visibleModeOf(props.activeMode);
  const beside = props.placement === "beside";
  const { pins, others } = railProjectTiles(
    beside ? "beside" : "collapsed",
    props.pinnedProjects ?? [],
    props.projects,
  );
  const switchesModes = !beside && modes.length > 1;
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
        <div className="sidebar-rail__scroll">
          {props.home === undefined ? null : (
            <RailButton
              active={props.home.active}
              icon={House}
              label="Home"
              onSelect={props.home.onOpen}
            />
          )}
          {props.tiles.map((tile) => {
            const rail = TILE_RAIL[tile.id];
            return (
              <RailButton
                active={tile.active === true}
                badge={tile.count}
                icon={rail.icon}
                key={tile.id}
                label={`${rail.label}, ${tile.count}`}
                tile={tile.id}
                {...(tile.onSelect === undefined ? {} : { onSelect: tile.onSelect })}
              />
            );
          })}
          {props.destinations.map((destination) => {
            const Icon = navigationIcon(destination.id);
            return Icon === undefined ? null : (
              <RailButton
                active={destination.active}
                {...(destination.count === undefined ? {} : { badge: destination.count })}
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
          {props.onOpenProjects === undefined && props.more === undefined ? null : <RailDivider />}
          {props.onOpenProjects === undefined ? null : (
            <RailButton
              active={props.projectsActive === true}
              icon={Folders}
              label="Projects"
              onSelect={props.onOpenProjects}
            />
          )}
          {props.more}
          {pins.length === 0 && others.length === 0 && !switchesModes ? null : <RailDivider />}
          {/* The pins lead what follows More, because they alone stand in both
              sidebar states: after the mode switch they would move 60px each
              time the sidebar was hidden. */}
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
          {switchesModes ? (
            // A tray, as the sidebar's own switch is: which mode is on stands
            // apart from which place is showing, and needs no dividers.
            <div aria-label="Workspace mode" className="sidebar-rail__modes" role="group">
              {modes.map((mode) => (
                <RailButton
                  active={mode === activeMode}
                  icon={iconForVisibleMode(mode, false)}
                  inTray
                  key={mode}
                  label={modeLabels[mode]}
                  onSelect={() => {
                    if (mode !== activeMode) props.onSelectMode(mode);
                  }}
                />
              ))}
            </div>
          ) : null}
          {others.map((project) => (
            <RailProject key={project.id} project={project} />
          ))}
        </div>
        <div className="sidebar-rail__foot">
          {/* Anchored bots zone above the usage rings and account control, so
              Home leads the top of the rail while Navigator stays one click away. */}
          {props.navigator === undefined ? null : (
            <>
              <RailButton
                active={props.navigator.open}
                badge={props.navigator.activity.asks}
                icon={Compass}
                item="navigator"
                label={botAccessibleName("Navigator", props.navigator.activity)}
                onSelect={props.navigator.onToggle}
              >
                <BotStatusMark activity={props.navigator.activity} />
              </RailButton>
              <RailDivider />
            </>
          )}
          {props.usage}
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
  return (
    <RailButton
      active={project.active}
      label={project.unread ? `${project.name}, unread` : project.name}
      onSelect={project.onOpen}
    >
      <ProjectIcon
        fallback={
          <span aria-hidden="true" className="sidebar-rail__project">
            {projectInitial(project.name)}
          </span>
        }
        projectId={String(project.id)}
        size={16}
      />
      {project.unread && (
        <span className="project-rail-unread" aria-hidden="true">
          ●
        </span>
      )}
    </RailButton>
  );
}

function projectInitial(name: string): string {
  const letter = name.trim().match(/[\p{L}\p{N}]/u)?.[0];
  return letter === undefined ? "·" : letter.toLocaleUpperCase();
}

function RailDivider() {
  return <span aria-hidden="true" className="sidebar-rail__divider" />;
}

/**
 * One rail control. The link recipe paints nothing; the face inside carries
 * the hover and current fills, as the count tiles do, so the shared button
 * recipe is never repainted. The name also shows as a label beside the rail
 * on hover and keyboard focus, because an icon alone names nothing for a
 * sighted reader, and the native title tooltip was slow and easy to miss.
 */
function RailButton(props: {
  readonly label: string;
  readonly icon?: IconComponent<16 | 24>;
  /**
   * A segment of the mode tray, whose 24px face draws the 16px glyph; the
   * tray's own fill says which mode is on.
   */
  readonly inTray?: boolean;
  readonly badge?: number;
  readonly active?: boolean;
  /** For a control that opens and closes a panel: whether it is open. */
  readonly expanded?: boolean;
  readonly onSelect?: () => void;
  /** The key that does the same, drawn as a key cap in the label. */
  readonly shortcut?: string | undefined;
  /** Which count this is; the Colour style gives its icon the tile's hue. */
  readonly tile?: SidebarTileId;
  /** Names the button for code that must find it again, such as a focus return. */
  readonly item?: string;
  readonly children?: ReactNode;
}) {
  const Icon = props.icon;
  return (
    <OctantTooltip
      align="center"
      compact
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
        data-tile={props.tile}
        disabled={props.onSelect === undefined}
        onClick={() => props.onSelect?.()}
        type="button"
        variant="rail"
      >
        <span aria-hidden="true" className="sidebar-rail__face">
          {/* Rail glyphs are the family's 24px drawings, shown 1:1 in the
              36px face: Regular at rest, Filled for the current or open
              destination, so the place you are on reads as a solid shape. */}
          {Icon === undefined ? null : props.inTray === true ? (
            <Icon size={16} />
          ) : (
            <Icon
              size={24}
              weight={props.active === true || props.expanded === true ? "fill" : "regular"}
            />
          )}
          {props.children}
          {props.badge === undefined || props.badge === 0 ? null : (
            <span className="sidebar-rail__badge">{props.badge > 99 ? "99+" : props.badge}</span>
          )}
        </span>
      </OctantButton>
    </OctantTooltip>
  );
}
