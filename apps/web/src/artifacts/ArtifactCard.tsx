import type { ArtifactLibraryEntry } from "@octant/contracts/artifact-library";
import { artifactEditedAgo } from "@octant/domain";
import { useEffect, useRef, useState } from "react";
import { Download, Ellipsis, Hash, History, Link, Lock } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantMenu, type OctantMenuItem } from "../ui/base/OctantMenu";
import { CanvasMiniature, KIND_BLOCKS } from "../canvas/CanvasMiniature";
import { ArtifactProject } from "./ArtifactProject";
import { ArtifactSyncStatus } from "./ArtifactSyncStatus";
import { ArtifactTags } from "./ArtifactTags";

export interface ArtifactCardProps {
  readonly entry: ArtifactLibraryEntry;
  readonly observedAt: string;
  readonly onOpen: (entry: ArtifactLibraryEntry) => void;
  readonly onExport?: (entry: ArtifactLibraryEntry) => void;
  /**
   * Shows which computer wrote each version, and resolves what sync left:
   * two versions to choose between, or a deletion to restore. Absent on a
   * host without artifact sync.
   */
  readonly onSync?: (canvasId: ArtifactLibraryEntry["canvasId"]) => void;
  readonly onRestore?: (canvasId: ArtifactLibraryEntry["canvasId"]) => void;
  /** The card stands where every artifact is of one Project. */
  readonly withoutProject?: boolean;
  readonly onTagAdd?: (canvasId: ArtifactLibraryEntry["canvasId"], tag: string) => void;
  readonly onTagRemove?: (canvasId: ArtifactLibraryEntry["canvasId"], tag: string) => void;
}

/** What each kind is called, on a card, in the filter and where one is started. */
export const KIND_LABEL: Record<ArtifactLibraryEntry["kind"], string> = {
  document: "Document",
  spreadsheet: "Sheet",
  design: "Design",
  prototype: "Prototype",
  deck: "Presentation",
  dashboard: "Dashboard",
  diagram: "Diagram",
  chart: "Chart",
  table: "Table",
  plan: "Plan",
  code: "Code",
  image: "Image",
  video: "Video",
  mixed: "Page",
};

/**
 * One artifact in the gallery.
 *
 * The preview is drawn by the host and arrives as markup, so the card injects
 * it rather than re-deriving a picture the mirror would draw differently. It is
 * a static SVG the contract already refused script in, and it is decorative:
 * the accessible name is the artifact's own title.
 */
export function ArtifactCard(props: ArtifactCardProps) {
  const { entry } = props;
  const [addingTag, setAddingTag] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const wasAddingTag = useRef(false);
  // Focus goes back to the menu that opened the tag field once it closes. It
  // moves after the key that closed the field is done: moved inside Enter's
  // own keydown, the menu took that Enter too and opened again.
  useEffect(() => {
    const closed = wasAddingTag.current && !addingTag;
    wasAddingTag.current = addingTag;
    if (!closed) return;
    const frame = requestAnimationFrame(() => menuTrigger.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [addingTag]);
  const menuItems: ReadonlyArray<OctantMenuItem> = [
    ...(props.onTagAdd === undefined
      ? []
      : [{ icon: <Hash aria-hidden="true" size={16} />, label: "Add tag…", value: "tag" }]),
    ...(props.onExport === undefined
      ? []
      : [{ icon: <Download aria-hidden="true" size={16} />, label: "Export…", value: "export" }]),
    ...(props.onSync === undefined || entry.writtenOn === undefined
      ? []
      : [
          { icon: <History aria-hidden="true" size={16} />, label: "Versions…", value: "versions" },
        ]),
  ];
  return (
    <li className="artifact-card artifact-card--canvas">
      <OctantButton
        className="artifact-card__button"
        onClick={() => props.onOpen(entry)}
        type="button"
        variant="bare"
      >
        <span className="artifact-card__preview" aria-hidden="true">
          {entry.preview === undefined ? (
            // No picture yet: a drawing of its kind, so the card still reads as one.
            <CanvasMiniature blocks={KIND_BLOCKS[entry.kind]} />
          ) : (
            // The markup is the host's own drawing, and the contract refuses
            // script and external references before it can be carried at all.
            <span
              className="artifact-card__preview-svg"
              dangerouslySetInnerHTML={{ __html: entry.preview.markup }}
            />
          )}
        </span>
        <span className="artifact-card__body">
          <span className="artifact-card__title">{entry.title}</span>
          <span className="artifact-card__meta">
            {props.withoutProject === true ? null : (
              <>
                <ArtifactProject entry={entry} /> ·{" "}
              </>
            )}
            {KIND_LABEL[entry.kind]}
          </span>
          {entry.writtenOn === undefined ? null : (
            <span className="artifact-card__meta">Written on {entry.writtenOn}</span>
          )}
          <span className="artifact-card__footer">
            <span className="artifact-card__share">
              {entry.shared ? (
                <>
                  <Link aria-hidden="true" size={12} />
                  Shared
                </>
              ) : (
                <>
                  <Lock aria-hidden="true" size={12} />
                  Private
                </>
              )}
            </span>
            <span className="artifact-card__edited">
              {artifactEditedAgo(String(entry.updatedAt), props.observedAt)}
            </span>
          </span>
        </span>
      </OctantButton>
      {/*
        The person's tags sit under the open control as quiet chips, not
        inside it: a chip carries its own remove button, and a button cannot
        hold a button. Adding one, exporting and versions wait in the card's
        menu; as loose buttons under every card they read as part of the grid.
      */}
      <ArtifactTags
        adding={addingTag}
        onAddingChange={setAddingTag}
        tags={entry.tags ?? []}
        variant="card"
        {...(props.onTagAdd === undefined
          ? {}
          : { onAdd: (tag) => props.onTagAdd?.(entry.canvasId, tag) })}
        {...(props.onTagRemove === undefined
          ? {}
          : { onRemove: (tag) => props.onTagRemove?.(entry.canvasId, tag) })}
      />
      <ArtifactSyncStatus
        {...(entry.syncStatus === undefined ? {} : { status: entry.syncStatus })}
        {...(entry.deletedOn === undefined ? {} : { deletedOn: entry.deletedOn })}
        onChoose={props.onSync === undefined ? undefined : () => props.onSync?.(entry.canvasId)}
        onRestore={
          props.onRestore === undefined ? undefined : () => props.onRestore?.(entry.canvasId)
        }
        title={entry.title}
      />
      {menuItems.length === 0 ? null : (
        <OctantMenu
          align="end"
          items={menuItems}
          onValueChange={(value) => {
            if (value === "tag") setAddingTag(true);
            else if (value === "export") props.onExport?.(entry);
            else if (value === "versions") props.onSync?.(entry.canvasId);
          }}
          selectionMode="action"
          trigger={<Ellipsis aria-hidden="true" size={16} />}
          triggerClassName="artifact-card__menu"
          triggerLabel={`More actions for ${entry.title}`}
          triggerRef={menuTrigger}
          value=""
        />
      )}
    </li>
  );
}
