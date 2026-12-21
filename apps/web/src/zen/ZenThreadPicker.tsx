import type { ZenThreadCatalogEntry, ZenThreadCatalogRef } from "@octant/contracts/zen";
import { thisComputerName, useHostPlatform } from "../platform";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCard } from "../ui/base/OctantCard";
import { OctantInput } from "../ui/base/OctantInput";
import { useContext } from "react";
import { ListedThreadActivityContext, threadAgeAgo } from "../projects/threadRowShortAge";
import { readableModelId } from "../providers/providerModelLabel";

export interface ZenThreadPickerProps {
  readonly entries: ReadonlyArray<ZenThreadCatalogEntry>;
  readonly query: string;
  readonly busy?: boolean;
  readonly message?: string;
  readonly onPin: (catalogRef: ZenThreadCatalogRef) => void;
  readonly onClose: () => void;
  readonly onQueryChange: (query: string) => void;
}

export function ZenThreadPicker(props: ZenThreadPickerProps) {
  const computer = thisComputerName(useHostPlatform());
  const listedAt = useContext(ListedThreadActivityContext);
  return (
    /* ui-boundary-exception: non-modal-panel */
    <OctantCard
      aria-label="Threads"
      className="zen-panel zen-thread-picker px-5"
      role="dialog"
      variant="glass"
    >
      <header className="card-head">
        <div>
          <h2>Threads</h2>
          <p>Authorized work on {computer}. A pinned card keeps its original authority.</p>
        </div>
        <OctantButton onClick={props.onClose} type="button" variant="ghost">
          Close
        </OctantButton>
      </header>
      <OctantInput
        aria-label="Search authorized threads"
        onChange={(event) => props.onQueryChange(event.currentTarget.value)}
        placeholder="Search title, mode, Project, or status"
        type="search"
        value={props.query}
      />
      {props.message === undefined ? null : <p role="status">{props.message}</p>}
      {props.busy ? <p role="status">Searching…</p> : null}
      <div className="zen-thread-picker__results">
        {props.entries.length === 0 && !props.busy ? (
          <p>No authorized threads match this search.</p>
        ) : null}
        {props.entries.map((entry) => {
          // The thread's own last move, as its sidebar row ages it.
          const at = listedAt.get(String(entry.threadId)) ?? entry.recentActivityAt;
          return (
            <article className="zen-thread-picker__entry" key={entry.catalogRef}>
              <div>
                <strong>{entry.title}</strong>
                <p>{identityLabel(entry)}</p>
                <p>
                  <time dateTime={at}>{threadAgeAgo(at)}</time>
                  {" · "}
                  <span title={entry.modelId}>{readableModelId(entry.modelId)}</span>
                </p>
              </div>
              <OctantButton
                aria-label={`Pin ${entry.title}`}
                onClick={() => props.onPin(entry.catalogRef)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Pin
              </OctantButton>
            </article>
          );
        })}
      </div>
    </OctantCard>
  );
}

// The status is the thread's lifecycle. "Active" is every thread the sheet
// lists unless it says otherwise, and beside the sidebar's "Working", which
// means a turn is running, it read as a claim about the turn; only a thread
// that is not active says so.
function identityLabel(entry: ZenThreadCatalogEntry): string {
  const parts = [entry.hostLabel, capitalize(entry.mode), entry.projectLabel];
  if (entry.status !== "active") parts.push(capitalize(entry.status));
  return parts.join(" · ");
}

function capitalize(value: string): string {
  return `${value.slice(0, 1).toUpperCase()}${value.slice(1)}`;
}
