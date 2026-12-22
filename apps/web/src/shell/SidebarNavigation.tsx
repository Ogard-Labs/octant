import {
  Bot,
  CalendarClock,
  Folders,
  GitPullRequest,
  Images,
  Inbox,
  CircleHelp,
  Issue,
  Layers,
  Puzzle,
  SquareCheck,
  SquareKanban,
  SquarePen,
  Ticket,
  type IconComponent,
} from "../ui/icons";
import type { ReactNode } from "react";
import {
  buildSidebarNavigation,
  sidebarNavigationDescriptor,
  type SidebarNavigationDescriptorId,
  type SidebarNavigationInput,
} from "./navigationModel";
import { OctantButton } from "../ui/base/OctantButton";

export interface SidebarNavigationProps {
  readonly activeDestination?: SidebarNavigationDescriptorId;
  readonly actions: Partial<Readonly<Record<SidebarNavigationDescriptorId, () => void>>>;
  /** Row counts (e.g. threads waiting in the Inbox); zero and absent render nothing. */
  readonly counts?: Partial<Readonly<Record<SidebarNavigationDescriptorId, number>>>;
  readonly input: SidebarNavigationInput;
  /**
   * The More row that reveals the menu-only destinations, placed as the last
   * destination row, before the Project and thread lists.
   */
  readonly more?: ReactNode;
  readonly projectAction?: ReactNode;
  readonly projectSection?: ReactNode;
  /**
   * The rail beside the sidebar holds the Projects place, so the row is left
   * out and only the Project list it heads stays here.
   */
  readonly projectsRowInRail?: boolean;
  /**
   * Resolved row order from the person's destination customization. Absent
   * falls back to the mode's default ordering.
   */
  readonly rows?: ReadonlyArray<SidebarNavigationDescriptorId>;
  /** The thread list's header, placed over the threads after every destination row. */
  readonly scope?: ReactNode;
}

export function SidebarNavigation(props: SidebarNavigationProps) {
  const descriptors =
    props.rows === undefined
      ? buildSidebarNavigation(props.input)
      : props.rows.map((id) => sidebarNavigationDescriptor(id));

  // Thread content follows all static destinations, including More, even when
  // the Projects destination is reordered within the navigation group.
  const rows: ReactNode[] = [];
  let projectContent: ReactNode;
  for (const descriptor of descriptors) {
    if (descriptor.id === "projects") {
      const action = props.actions.projects;
      if (action !== undefined) {
        if (props.projectsRowInRail !== true)
          rows.push(
            <OctantButton
              aria-current={props.activeDestination === "projects" ? "page" : undefined}
              aria-label={descriptor.label}
              className="sidebar-item window-no-drag justify-start"
              data-navigation-id={descriptor.id}
              key={descriptor.id}
              onClick={() => action()}
              type="button"
              variant="bare"
            >
              <Folders aria-hidden="true" className="icon" size={16} />
              <span className="sidebar-label">{descriptor.label}</span>
            </OctantButton>,
          );
        if (props.projectSection !== undefined && props.projectSection !== null) {
          projectContent = (
            <div className="sidebar-navigation__project-threads">{props.projectSection}</div>
          );
        }
      } else if (props.projectSection !== undefined && props.projectSection !== null) {
        projectContent = (
          <div className="sidebar-navigation__projects">
            {props.projectAction}
            {props.projectSection}
          </div>
        );
      }
      continue;
    }
    const action = props.actions[descriptor.id];
    if (action === undefined) continue;
    const Icon = navigationIcon(descriptor.id);
    if (Icon === undefined) continue;
    const count = props.counts?.[descriptor.id] ?? 0;
    rows.push(
      <OctantButton
        // The name is stated outright rather than computed from the label
        // span: the compact sidebar clips that span to one pixel, and the
        // shell's accessibility tree has reported these rows as unnamed
        // buttons. The name always starts with the visible label.
        aria-label={
          count > 0
            ? `${descriptor.label}, ${count} ${descriptor.id === "todos" ? "open" : "waiting"}`
            : descriptor.label
        }
        aria-current={props.activeDestination === descriptor.id ? "page" : undefined}
        className="sidebar-item window-no-drag justify-start"
        data-navigation-id={descriptor.id}
        key={descriptor.id}
        // Invoked without arguments: some handlers take an optional payload
        // (New chat's prompt) and must not receive the click event as one.
        onClick={() => action()}
        type="button"
        variant="bare"
      >
        <Icon aria-hidden="true" className="icon" size={16} />
        <span className="sidebar-label">{descriptor.label}</span>
        {count <= 0 ? null : descriptor.id === "inbox" ? (
          // The rail's dot, so the Inbox says it holds something new one way at
          // every width; the number stays in the row's name.
          <span aria-hidden="true" className="sidebar-rail__badge sidebar-item__dot" />
        ) : (
          <span aria-hidden="true" className="count">
            {count}
          </span>
        )}
      </OctantButton>,
    );
  }
  return (
    <div className="sidebar-navigation">
      {rows}
      {props.more}
      {props.scope}
      {projectContent}
    </div>
  );
}

/**
 * A destination's glyph. The rail draws it at 24 (Filled when selected) and a
 * sidebar row at 16, so every destination is registered at both.
 */
export function navigationIcon(
  id: SidebarNavigationDescriptorId,
): IconComponent<16 | 20 | 24> | undefined {
  switch (id) {
    case "new-chat":
    case "new-code-thread":
    case "new-work-thread":
      return SquarePen;
    case "automations":
      return CalendarClock;
    case "agents":
      return Bot;
    case "plugins":
      return Puzzle;
    case "inbox":
      return Inbox;
    case "decisions":
      return CircleHelp;
    case "todos":
      // A checked box, so it does not read as the ticked circle of a finished state.
      return SquareCheck;
    case "artifact-library":
      return Layers;
    case "image-library":
      return Images;
    case "thread-board":
      return SquareKanban;
    case "pull-requests":
      return GitPullRequest;
    // Two trackers sat side by side in the rail under one ticket, and a
    // person could tell them apart only by hovering. GitHub's issues take its
    // ring-and-dot issue mark; Linear keeps the ticket.
    case "github-issues":
      return Issue;
    case "linear-issues":
      return Ticket;
    case "projects":
      return Folders;
    default:
      return undefined;
  }
}
