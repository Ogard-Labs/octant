import "../styles/project-conversation.css";
import { OctantButton } from "../ui/base/OctantButton";
import type { CodeProjectDestination } from "./codeProjectDestination";

const VIEWS: ReadonlyArray<{ readonly id: CodeProjectDestination; readonly label: string }> = [
  { id: "conversation", label: "Conversation" },
  { id: "overview", label: "Overview" },
];

/**
 * The switch between a Code Project's two views. It stands in the pane's
 * header after the Project's name, where a thread's title is, so the name
 * keeps its place whichever of the Project's views or threads is open. It is a
 * tray: 24px segments in a 28px well.
 */
export function ProjectViewsSwitch(props: {
  readonly current: CodeProjectDestination;
  readonly onSelect: (destination: CodeProjectDestination) => void;
}) {
  return (
    <nav
      aria-label="Project views"
      className="project-destinations window-no-drag"
      // The header's title run is the pane's drag handle; a press on the
      // switch chooses a view and must not pick the pane up.
      onPointerDown={(event) => event.stopPropagation()}
      // An empty title ends the handle's "Drag to move or split" here, which
      // every element inside the handle otherwise shows.
      title=""
    >
      {VIEWS.map((view) => (
        <OctantButton
          aria-current={view.id === props.current ? "page" : undefined}
          key={view.id}
          onClick={() => props.onSelect(view.id)}
          size="sm"
          type="button"
          variant={view.id === props.current ? "secondary" : "ghost"}
        >
          {view.label}
        </OctantButton>
      ))}
    </nav>
  );
}
