import type {
  ZenElementPayload,
  ZenThreadCatalogEntry,
  ZenThreadCatalogRef,
} from "@octant/contracts/zen";
import { useContext } from "react";
import { thisComputerName, useHostPlatform } from "../platform";
import { ProjectMark } from "../projects/ProjectMark";
import {
  ListedThreadActivityContext,
  threadAgeAgo,
  threadRowShortAge,
} from "../projects/threadRowShortAge";
import { readableModelId } from "../providers/providerModelLabel";
import { PageSection } from "../surface/PageSection";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantInput } from "../ui/base/OctantInput";
import { ZenSheet } from "./ZenSheet";

export interface ZenThreadPickerProps {
  readonly entries: ReadonlyArray<ZenThreadCatalogEntry>;
  readonly query: string;
  readonly busy?: boolean;
  readonly message?: string;
  readonly onPin: (catalogRef: ZenThreadCatalogRef) => void;
  /** The cards already on this space, by their thread's mode and id. */
  readonly onDesk?: ReadonlyMap<string, ZenElementPayload>;
  /** A thread that already stands here is shown rather than pinned again. */
  readonly onShowOnDesk?: (element: ZenElementPayload) => void;
  readonly onClose: () => void;
  readonly onQueryChange: (query: string) => void;
}

/** The threads that can stand on the desk, in the rows every list page uses. */
export function ZenThreadPicker(props: ZenThreadPickerProps) {
  const computer = thisComputerName(useHostPlatform());
  const listedAt = useContext(ListedThreadActivityContext);
  return (
    <ZenSheet onClose={props.onClose} title="Pin a thread">
      <OctantInput
        aria-label="Search threads"
        onChange={(event) => props.onQueryChange(event.currentTarget.value)}
        placeholder="Search threads and Projects"
        type="search"
        value={props.query}
      />
      {props.message === undefined ? null : (
        <p className="zen-sheet__lead" role="status">
          {props.message}
        </p>
      )}
      <PageSection
        label={`On ${computer}`}
        {...(props.entries.length === 0 ? {} : { count: props.entries.length })}
      >
        {props.entries.length > 0 ? null : (
          <p className="page-list__empty" role="status">
            {props.busy ? "Looking for threads…" : "No thread matches this search."}
          </p>
        )}
        <ul aria-busy={props.busy === true} className="page-list zen-threads">
          {props.entries.map((entry) => {
            // The thread's own last move, as its sidebar row ages it.
            const at = listedAt.get(String(entry.threadId)) ?? entry.recentActivityAt;
            const card = props.onDesk?.get(`${entry.mode}:${String(entry.threadId)}`);
            return (
              <li key={entry.catalogRef}>
                <div className="page-row">
                  <OctantButton
                    aria-label={
                      card === undefined ? `Pin ${entry.title}` : `Show ${entry.title} on the desk`
                    }
                    className="page-row__open"
                    onClick={() =>
                      card === undefined
                        ? props.onPin(entry.catalogRef)
                        : props.onShowOnDesk?.(card)
                    }
                    type="button"
                    variant="bare"
                  >
                    <ProjectMark
                      name={entry.projectLabel}
                      projectId={entry.projectId === null ? undefined : String(entry.projectId)}
                      size={20}
                    />
                    <span className="page-row__title" title={entry.title}>
                      <span className="zen-threads__name">{entry.title}</span>
                      <span className="oct-meta">
                        {identityLabel(entry)}
                        {" · "}
                        <span title={entry.modelId}>{readableModelId(entry.modelId)}</span>
                      </span>
                    </span>
                    {card === undefined ? (
                      <time className="page-row__age" dateTime={at} title={threadAgeAgo(at)}>
                        {threadRowShortAge(at)}
                      </time>
                    ) : (
                      <span className="page-row__age zen-threads__on-desk">On desk</span>
                    )}
                  </OctantButton>
                </div>
              </li>
            );
          })}
        </ul>
      </PageSection>
    </ZenSheet>
  );
}

// The status is the thread's lifecycle. "Active" is every thread the sheet
// lists unless it says otherwise, and beside the sidebar's "Working", which
// means a turn is running, it read as a claim about the turn; only a thread
// that is not active says so.
function identityLabel(entry: ZenThreadCatalogEntry): string {
  const parts = [entry.projectLabel];

  if (entry.status !== "active") parts.push(capitalize(entry.status));
  return parts.join(" · ");
}

function capitalize(value: string): string {
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}
