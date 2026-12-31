import "../styles/page-list.css";
import { useId } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { ArtifactEdited, ArtifactShared, KIND_LABEL } from "./ArtifactCard";
import { ArtifactKindMark } from "./ArtifactKindMark";
import { ArtifactMenu, useAddingTag, type ArtifactActions } from "./ArtifactMenu";
import { ArtifactProject } from "./ArtifactProject";
import { ArtifactSyncStatus } from "./ArtifactSyncStatus";
import { ArtifactTags } from "./ArtifactTags";
import type { ArtifactLibraryEntry } from "@octant/contracts/artifact-library";

/**
 * Which columns a list has. One that no artifact on the page fills is left out
 * for every row alike, so the rest still stand under each other.
 */
export interface ArtifactColumns {
  readonly tags: boolean;
  readonly shared: boolean;
}

export function artifactColumns(entries: ReadonlyArray<ArtifactLibraryEntry>): ArtifactColumns {
  return {
    tags: entries.some((entry) => (entry.tags ?? []).length > 0),
    shared: entries.some((entry) => entry.shared),
  };
}

export interface ArtifactTableRowProps extends ArtifactActions {
  readonly entry: ArtifactLibraryEntry;
  readonly observedAt: string;
  readonly onOpen: (entry: ArtifactLibraryEntry) => void;
  readonly columns: ArtifactColumns;
  /** The row stands where every artifact is of one Project. */
  readonly withoutProject?: boolean;
}

/**
 * One artifact as a row of the library's List view, on the shared list row: its
 * kind's mark, its name, then its facts in columns. The open button is named for
 * the artifact alone, and its description carries the facts.
 */
export function ArtifactTableRow(props: ArtifactTableRowProps) {
  const { columns, entry } = props;
  const rowId = useId();
  const tagging = useAddingTag();
  const tags = entry.tags ?? [];
  return (
    <li className="artifact-row">
      <div className="page-row">
        <OctantButton
          aria-describedby={`${rowId}-place ${rowId}-share ${rowId}-edited`}
          aria-label={entry.title}
          className="page-row__open"
          onClick={() => props.onOpen(entry)}
          type="button"
          variant="bare"
        >
          <ArtifactKindMark kind={entry.kind} />
          <span className="page-row__title artifact-row__name" title={entry.title}>
            {entry.title}
          </span>
          <span className="artifact-row__place" id={`${rowId}-place`}>
            {props.withoutProject === true ? null : (
              <span className="page-row__meta page-row__meta--project">
                <span>
                  <ArtifactProject entry={entry} />
                </span>
              </span>
            )}{" "}
            <span className="page-row__meta artifact-row__kind">
              <span>{KIND_LABEL[entry.kind]}</span>
            </span>
          </span>
        </OctantButton>
        {columns.tags || tagging.adding ? (
          <span className="artifact-row__tags">
            <ArtifactTags
              adding={tagging.adding}
              onAddingChange={tagging.setAdding}
              tags={tags}
              variant="row"
              {...(props.onTagAdd === undefined
                ? {}
                : { onAdd: (tag) => props.onTagAdd?.(entry.canvasId, tag) })}
              {...(props.onTagRemove === undefined
                ? {}
                : { onRemove: (tag) => props.onTagRemove?.(entry.canvasId, tag) })}
            />
          </span>
        ) : null}
        <ArtifactSyncStatus
          {...(entry.syncStatus === undefined ? {} : { status: entry.syncStatus })}
          {...(entry.deletedOn === undefined ? {} : { deletedOn: entry.deletedOn })}
          onChoose={props.onSync === undefined ? undefined : () => props.onSync?.(entry.canvasId)}
          onRestore={
            props.onRestore === undefined ? undefined : () => props.onRestore?.(entry.canvasId)
          }
          title={entry.title}
        />
        {columns.shared ? (
          <span className="artifact-row__share">
            {entry.shared ? <ArtifactShared id={`${rowId}-share`} /> : null}
          </span>
        ) : null}
        <span className="page-row__age" id={`${rowId}-edited`}>
          <ArtifactEdited at={String(entry.updatedAt)} observedAt={props.observedAt} />
        </span>
        <span className="page-row__actions page-row__actions--quiet">
          <ArtifactMenu {...props} className="artifact-row__menu" tagging={tagging} />
        </span>
      </div>
    </li>
  );
}
