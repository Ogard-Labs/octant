import "../styles/surface-table.css";
import { artifactEditedAgo } from "@octant/domain";
import { useId } from "react";
import { Link, Lock } from "../ui/icons";
import { AgeCell, EmptyCell } from "../surface/SurfaceTableCells";
import { OctantButton } from "../ui/base/OctantButton";
import { ArtifactSyncStatus } from "./ArtifactSyncStatus";
import { KIND_LABEL } from "./ArtifactCard";
import { ArtifactKindMark } from "./ArtifactKindMark";
import { ArtifactProject } from "./ArtifactProject";
import { ArtifactTags } from "./ArtifactTags";
import type { ArtifactLibraryEntry } from "@octant/contracts/artifact-library";

export interface ArtifactTableRowProps {
  readonly entry: ArtifactLibraryEntry;
  readonly observedAt: string;
  readonly onOpen: (entry: ArtifactLibraryEntry) => void;
  readonly onExport?: (entry: ArtifactLibraryEntry) => void;
  readonly onSync?: (canvasId: ArtifactLibraryEntry["canvasId"]) => void;
  readonly onRestore?: (canvasId: ArtifactLibraryEntry["canvasId"]) => void;
  /** The row stands where every artifact is of one Project, and says when it changed instead. */
  readonly withoutProject?: boolean;
  readonly onTagAdd?: (canvasId: ArtifactLibraryEntry["canvasId"], tag: string) => void;
  readonly onTagRemove?: (canvasId: ArtifactLibraryEntry["canvasId"], tag: string) => void;
}

/** The column names, drawn once over each list; every row says the same in its own words. */
export function ArtifactTableHead() {
  return (
    <div aria-hidden="true" className="surface-table__head artifact-table__head">
      <span>Name</span>
      <span>Tags</span>
      <span>Shared</span>
      <span>Edited</span>
      <span />
    </div>
  );
}

/**
 * One artifact as a row of the library's List view. The open button is the
 * name column alone: the tags, the sync state and the export controls are real
 * buttons of their own, and a button cannot hold a button, so they sit beside
 * it in the row's grid and the open button's description carries the facts.
 */
export function ArtifactTableRow(props: ArtifactTableRowProps) {
  const { entry } = props;
  const rowId = useId();
  return (
    <li className="surface-table__row artifact-table-row">
      <OctantButton
        // Named for the artifact alone; where it lives, whether it is shared
        // and when it changed are its description.
        aria-describedby={`${rowId}-meta ${rowId}-share ${rowId}-edited`}
        aria-label={entry.title}
        className="surface-table__open artifact-table-row__open"
        onClick={() => props.onOpen(entry)}
        type="button"
        variant="bare"
      >
        <ArtifactKindMark kind={entry.kind} />
        <span className="artifact-table-row__name">
          <span className="oct-row-label surface-table__label">{entry.title}</span>
          <span className="oct-meta surface-table__meta" id={`${rowId}-meta`}>
            {props.withoutProject === true ? (
              `${KIND_LABEL[entry.kind]} · ${artifactEditedAgo(String(entry.updatedAt), props.observedAt)}`
            ) : (
              <>
                <ArtifactProject entry={entry} /> · {KIND_LABEL[entry.kind]}
              </>
            )}
          </span>
        </span>
      </OctantButton>
      {/* Always drawn, so a row with no tags and no tag editing keeps its
          cells under their heads instead of sliding one column left. */}
      <span className="artifact-table-row__tags">
        {(entry.tags ?? []).length > 0 ? null : (
          <span className="artifact-table-row__no-tags">
            <EmptyCell spoken="No tags" />
          </span>
        )}
        <ArtifactTags
          tags={entry.tags ?? []}
          variant="row"
          {...(props.onTagAdd === undefined
            ? {}
            : { onAdd: (tag) => props.onTagAdd?.(entry.canvasId, tag) })}
          {...(props.onTagRemove === undefined
            ? {}
            : { onRemove: (tag) => props.onTagRemove?.(entry.canvasId, tag) })}
        />
      </span>
      <span className="artifact-table-row__share" id={`${rowId}-share`}>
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
      <AgeCell
        at={String(entry.updatedAt)}
        className="artifact-table-row__edited"
        id={`${rowId}-edited`}
        now={Date.parse(props.observedAt)}
        // The column head says Edited; a screen reader hears the cell as the
        // row's description, so it hears the word there.
        spoken="Edited"
      />
      <span className="artifact-table-row__aside">
        <ArtifactSyncStatus
          {...(entry.syncStatus === undefined ? {} : { status: entry.syncStatus })}
          {...(entry.deletedOn === undefined ? {} : { deletedOn: entry.deletedOn })}
          onChoose={props.onSync === undefined ? undefined : () => props.onSync?.(entry.canvasId)}
          onRestore={
            props.onRestore === undefined ? undefined : () => props.onRestore?.(entry.canvasId)
          }
          title={entry.title}
        />
        {props.onExport === undefined ? null : (
          <OctantButton
            className="artifact-table-row__action"
            onClick={() => props.onExport?.(entry)}
            type="button"
            variant="ghost"
          >
            Export…
          </OctantButton>
        )}
        {props.onSync === undefined || entry.writtenOn === undefined ? null : (
          <OctantButton
            aria-label={`Versions of ${entry.title}`}
            className="artifact-table-row__action"
            onClick={() => props.onSync?.(entry.canvasId)}
            type="button"
            variant="ghost"
          >
            Versions…
          </OctantButton>
        )}
      </span>
    </li>
  );
}
