import type { FederatedReadItem } from "@octant/client-runtime/host-federation-merged-reads";
import {
  isEnvironmentSelected,
  type EnvironmentSelection,
} from "@octant/client-runtime/environment-selection";
import type { PairedComputerThreadPayload } from "@octant/client-runtime/paired-computer-reads";
import {
  ASK_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
  type StatusPresentation,
} from "@octant/theme/status-presentation";
import { HostTower } from "../ui/icons";
import { SidebarFoldMarks, SidebarFoldRow } from "../shell/SidebarGroup";
import { computerGroupId, useListFolds } from "../shell/sidebarFolds";
import { StatusMark } from "../ui/StatusMark";
import { OctantButton } from "../ui/base/OctantButton";

const STATE: Readonly<
  Record<PairedComputerThreadPayload["state"], StatusPresentation | undefined>
> = {
  working: THREAD_STATUS_PRESENTATION.working,
  "needs-you": { ...ASK_PRESENTATION["user-input"], label: "Needs you" },
  idle: undefined,
};

/** A thread that needs the person says what it asks for, where its computer names it. */
function stateOf(payload: PairedComputerThreadPayload): StatusPresentation | undefined {
  return payload.state === "needs-you" && payload.awaitingKind !== undefined
    ? ASK_PRESENTATION[payload.awaitingKind]
    : STATE[payload.state];
}

/** What a folded computer still says about its threads, the ones that need the person first. */
const FOLDED_STATES = ["needs-you", "working"] as const;

/**
 * The Code sidebar's threads on the person's other computers, under this
 * computer's Projects (maintainer request, 2026-11-19). Each computer keeps
 * its rows when it stops answering, marked as not connected and not openable,
 * since nothing there can be reached until it is back. The Computer filter
 * decides which computers are shown; it never changes what anything may do.
 */
export function PairedComputersSidebarGroup(props: {
  readonly threads: ReadonlyArray<FederatedReadItem<PairedComputerThreadPayload>>;
  readonly selection: EnvironmentSelection;
  readonly onOpenThread: (hostId: string, threadId: string) => void;
}) {
  const folds = useListFolds();
  const shown = props.threads.filter((item) =>
    isEnvironmentSelected(props.selection, String(item.ref.hostId)),
  );
  if (shown.length === 0) return null;
  const byComputer = new Map<string, Array<FederatedReadItem<PairedComputerThreadPayload>>>();
  for (const item of shown) {
    const hostId = String(item.ref.hostId);
    byComputer.set(hostId, [...(byComputer.get(hostId) ?? []), item]);
  }
  return (
    <section aria-label="On your other computers" className="project-section">
      <div className="project-section__header sidebar-section">
        <h2>On your other computers</h2>
      </div>
      {[...byComputer.entries()].map(([hostId, threads]) => {
        const computer = threads[0]?.hostDisplayName ?? hostId;
        const stale = threads.some((item) => item.readOnly);
        const id = computerGroupId(hostId);
        const folded = folds.folded(id);
        const listId = `project-threads-${id}`;
        return (
          <div className="project-block" key={hostId}>
            <SidebarFoldRow
              controls={listId}
              count={threads.length}
              folded={folded}
              name={computer}
              onFold={(next) => folds.setFolded([id], next)}
              trailing={
                folded ? (
                  <SidebarFoldMarks
                    marks={FOLDED_STATES.flatMap((each) => {
                      const state = STATE[each];
                      const count = threads.filter((item) => item.payload.state === each).length;
                      if (state === undefined || count === 0) return [];
                      const many = count > 1 ? ` (${count} threads)` : "";
                      return [{ state, label: `${computer}: ${state.label}${many}`, count }];
                    })}
                  />
                ) : null
              }
            >
              <HostTower aria-hidden="true" size={16} />
              <span className="project-row__copy">
                <span>
                  {computer}
                  {stale ? <span className="project-row__where"> · not connected</span> : null}
                </span>
              </span>
            </SidebarFoldRow>
            <ul
              aria-label={`Threads on ${computer}`}
              className="project-thread-list"
              hidden={folded}
              id={listId}
            >
              {threads.map((item) => {
                const state = stateOf(item.payload);
                return (
                  <li key={item.payload.threadId}>
                    <OctantButton
                      aria-label={`${item.title} on ${computer}`}
                      className="project-thread-row justify-start window-no-drag"
                      disabled={item.readOnly}
                      onClick={() => props.onOpenThread(hostId, item.payload.threadId)}
                      title={item.readOnly ? `${computer} is not connected` : item.title}
                      type="button"
                      variant="bare"
                    >
                      <span className="project-thread-row__title">{item.title}</span>
                      {state === undefined ? null : (
                        <span className="project-thread-row__meta">
                          <StatusMark state={state} /> {state.label}
                        </span>
                      )}
                    </OctantButton>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
