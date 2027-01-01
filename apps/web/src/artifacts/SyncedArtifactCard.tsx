import type { ArtifactLibrarySyncedEntry } from "@octant/contracts/artifact-library";
import { OctantButton } from "../ui/base/OctantButton";
import { ArtifactEdited, KIND_LABEL } from "./ArtifactCard";
import { ArtifactPreview } from "./ArtifactPreview";
import { ArtifactSyncStatus } from "./ArtifactSyncStatus";

export interface SyncedArtifactCardProps {
  readonly entry: ArtifactLibrarySyncedEntry;
  readonly observedAt: string;
  /** Opens its versions, and the threads here it can be opened in. */
  readonly onSelect: (canvasId: ArtifactLibrarySyncedEntry["canvasId"]) => void;
  readonly onRestore: (canvasId: ArtifactLibrarySyncedEntry["canvasId"]) => void;
}

/**
 * An artifact another of this person's computers made, not open in a thread
 * here yet. It names the computer that wrote the version shown and the
 * Project it was filed under there, because neither is a Project or a
 * computer this one can open.
 */
export function SyncedArtifactCard(props: SyncedArtifactCardProps) {
  const { entry } = props;
  return (
    <li className="artifact-card">
      <OctantButton
        aria-label={`${entry.title}, from ${entry.computerName}`}
        className="artifact-card__button"
        onClick={() => props.onSelect(entry.canvasId)}
        type="button"
        variant="bare"
      >
        <span className="artifact-card__picture" aria-hidden="true">
          <ArtifactPreview kind={entry.kind} markup={entry.preview?.markup} />
        </span>
        <span className="artifact-card__line">
          <span className="artifact-card__title" title={entry.title}>
            {entry.title}
          </span>
        </span>
        <span className="oct-meta artifact-card__meta">
          {entry.projectName} · {KIND_LABEL[entry.kind]} ·{" "}
          <ArtifactEdited
            at={String(entry.updatedAt)}
            observedAt={props.observedAt}
            on={entry.computerName}
          />
        </span>
      </OctantButton>
      <ArtifactSyncStatus
        status={entry.status}
        {...(entry.deletedOn === undefined ? {} : { deletedOn: entry.deletedOn })}
        onChoose={() => props.onSelect(entry.canvasId)}
        onRestore={() => props.onRestore(entry.canvasId)}
        title={entry.title}
      />
    </li>
  );
}
