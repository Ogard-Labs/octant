import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { WorkspaceSurfaceDragState } from "./useWorkspaceTabDrag";
import type { WorkspaceSurfaceDropDestination } from "./workspaceTabDragGeometry";

export function WorkspaceDropOverlay(props: {
  readonly destination: WorkspaceSurfaceDropDestination | null;
  readonly targetPaneId: string;
}) {
  const destination = props.destination;
  if (
    destination === null ||
    destination.kind === "composer" ||
    destination.kind === "sidebar" ||
    String(destination.targetPaneId) !== props.targetPaneId
  ) {
    return null;
  }
  const label = destination.kind === "edge" ? `Split ${destination.edge}` : "Open in this pane";
  return (
    <div
      aria-hidden="true"
      className="workspace-drop-overlay"
      data-drop-edge={destination.kind === "edge" ? destination.edge : undefined}
      data-drop-kind={destination.kind}
    >
      <span>{label}</span>
    </div>
  );
}

export function WorkspaceDragStatus(props: { readonly drag: WorkspaceSurfaceDragState }) {
  const destination = props.drag.destination;
  const message =
    destination === null
      ? `Dragging ${props.drag.source.title}. Nothing to drop it on here.`
      : destination.kind === "sidebar"
        ? `${destination.label} ${props.drag.source.title}.`
        : destination.kind === "composer"
          ? `Attach ${props.drag.source.title} as context. The draft will not be sent.`
          : destination.kind === "edge"
            ? `Split ${destination.edge} and open ${props.drag.source.title}.`
            : `Open ${props.drag.source.title} in this pane.`;
  const preview = (
    <div
      aria-hidden="true"
      className="workspace-drag-preview"
      style={
        {
          "--workspace-drag-preview-left": `${props.drag.point.x + 12}px`,
          "--workspace-drag-preview-top": `${props.drag.point.y + 12}px`,
        } as CSSProperties
      }
    >
      {/* Over the sidebar the dragged row says what letting go does. */}
      {destination?.kind === "sidebar" ? (
        <strong className="workspace-drag-preview__action">{destination.label}</strong>
      ) : null}
      {props.drag.source.title}
    </div>
  );
  return (
    <>
      <div aria-live="polite" className="sr-only" role="status">
        {message}
      </div>
      {typeof document !== "undefined" ? createPortal(preview, document.body) : preview}
    </>
  );
}
