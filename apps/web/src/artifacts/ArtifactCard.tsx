import type { ArtifactLibraryEntry } from "@octant/contracts/artifact-library";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { Link } from "../ui/icons";
import { OctantButton } from "../ui/base/OctantButton";
import { ArtifactMenu, useAddingTag, type ArtifactActions } from "./ArtifactMenu";
import { ArtifactPreview } from "./ArtifactPreview";
import { ArtifactProject } from "./ArtifactProject";
import { ArtifactSyncStatus } from "./ArtifactSyncStatus";
import { ArtifactTags } from "./ArtifactTags";

export interface ArtifactCardProps extends ArtifactActions {
  readonly entry: ArtifactLibraryEntry;
  readonly observedAt: string;
  readonly onOpen: (entry: ArtifactLibraryEntry) => void;
  /** The tile stands where every artifact is of one Project. */
  readonly withoutProject?: boolean;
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
 * When an artifact was last edited, and on which of the person's computers when
 * that is known: "3h ago on MacBook Air".
 */
export function ArtifactEdited(props: {
  readonly at: string;
  readonly observedAt: string;
  readonly on?: string | undefined;
}) {
  return (
    <span>
      <span className="sr-only">Edited</span>{" "}
      <time dateTime={props.at} title={absoluteTimeFormatter.format(new Date(props.at))}>
        {relativeTimeLabel(props.at, Date.parse(props.observedAt))}
      </time>
      {props.on === undefined ? null : ` on ${props.on}`}
    </span>
  );
}

/** Said in words and with its mark as soon as anybody else can open the artifact. */
export function ArtifactShared(props: { readonly id?: string }) {
  return (
    <span className="oct-meta artifact-shared" id={props.id}>
      <Link aria-hidden="true" size={12} />
      Shared
    </span>
  );
}

/**
 * One artifact in the grid: its picture, its name on one line and what it is on
 * the next. The Project's heading names the Project once for every tile under
 * it, and an artifact nobody else can open says nothing about it.
 */
export function ArtifactCard(props: ArtifactCardProps) {
  const { entry } = props;
  const tagging = useAddingTag();
  return (
    <li className="artifact-card">
      <OctantButton
        className="artifact-card__button"
        onClick={() => props.onOpen(entry)}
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
          {entry.shared ? <ArtifactShared /> : null}
        </span>
        <span className="oct-meta artifact-card__meta">
          {props.withoutProject === true ? null : (
            <>
              <ArtifactProject entry={entry} /> ·{" "}
            </>
          )}
          {KIND_LABEL[entry.kind]} ·{" "}
          <ArtifactEdited
            at={String(entry.updatedAt)}
            observedAt={props.observedAt}
            on={entry.writtenOn}
          />
        </span>
      </OctantButton>
      {/* The tags stand beside the open control, not in it: each carries its own
          remove button, and a button cannot hold a button. */}
      <ArtifactTags
        adding={tagging.adding}
        onAddingChange={tagging.setAdding}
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
      <ArtifactMenu {...props} className="artifact-card__menu" tagging={tagging} />
    </li>
  );
}
