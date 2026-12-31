import type { FederatedReadItem } from "@octant/client-runtime/host-federation-merged-reads";
import {
  isEnvironmentSelected,
  type EnvironmentSelection,
} from "@octant/client-runtime/environment-selection";
import type { PairedComputerThreadPayload } from "@octant/client-runtime/paired-computer-reads";
import { DEFAULT_SIDEBAR_ROW_LAYOUTS } from "@octant/contracts";
import {
  NEEDS_YOU_PRESENTATION,
  THREAD_STATUS_PRESENTATION,
  type StatusPresentation,
} from "@octant/theme/status-presentation";
import { Monitor } from "../ui/icons";
import { SidebarFoldMarks, SidebarFoldRow } from "../shell/SidebarGroup";
import { computerGroupId, useListFolds } from "../shell/sidebarFolds";
import { useSidebarRowLayout } from "../shell/sidebarRowProperties";
import { useTimestampFormat } from "../theme/ThemeSettingsProvider";
import { OctantButton } from "../ui/base/OctantButton";
import { useMinuteClock } from "./minuteClock";
import { threadRowAgeFact } from "./ProjectThreadList";
import { sidebarThreadRowLabel, SidebarThreadRowContent } from "./SidebarThreadRowContent";
import { threadRowState, threadRowTime } from "./threadRowState";

const STATE: Readonly<
  Record<PairedComputerThreadPayload["state"], StatusPresentation | undefined>
> = {
  working: THREAD_STATUS_PRESENTATION.working,
  "needs-you": NEEDS_YOU_PRESENTATION,
  idle: undefined,
};

/** What a folded computer still says about its threads, the ones that need the person first. */
const FOLDED_STATES = ["needs-you", "working"] as const;

const ROW_ACTIVITY = { working: "working", "needs-you": "attention", idle: "idle" } as const;

/** A thread on another computer: the tree's own row, without what can only be done there. */
function PairedComputerThreadRow(props: {
  readonly computer: string;
  readonly item: FederatedReadItem<PairedComputerThreadPayload>;
  readonly onOpen: () => void;
}) {
  const now = useMinuteClock();
  const clockFormat = useTimestampFormat();
  const layout = useSidebarRowLayout() ?? DEFAULT_SIDEBAR_ROW_LAYOUTS.projects;
  const { payload, readOnly, title } = props.item;
  const { label, state } = threadRowState({
    activity: ROW_ACTIVITY[payload.state],
    unread: false,
    woke: false,
    awaitingKind: payload.awaitingKind,
    updatedAt: payload.updatedAt,
    now,
  });
  const age = threadRowAgeFact(payload, true, now, clockFormat);
  const time = threadRowTime(state, age, true);
  return (
    <li className="sidebar-navigation__thread-row">
      <OctantButton
        aria-label={sidebarThreadRowLabel({
          title,
          host: props.computer,
          state: label,
          age: age?.title,
        })}
        className="sidebar-navigation__thread project-threads__thread justify-start window-no-drag"
        data-idle={state === undefined ? "true" : undefined}
        disabled={readOnly}
        onClick={props.onOpen}
        title={readOnly ? `${props.computer} is not connected` : title}
        type="button"
        variant="bare"
      >
        <SidebarThreadRowContent
          layout={layout}
          title={title}
          {...(state === undefined ? {} : { state })}
          {...(time === undefined ? {} : { age: time })}
        />
      </OctantButton>
    </li>
  );
}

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
          <div className="project-block" data-folded={folded ? "true" : undefined} key={hostId}>
            <SidebarFoldRow
              controls={folded ? undefined : listId}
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
              <Monitor aria-hidden="true" size={16} />
              <span className="project-row__copy">
                <span>
                  {computer}
                  {stale ? <span className="project-row__where"> · not connected</span> : null}
                </span>
              </span>
            </SidebarFoldRow>
            {folded ? null : (
              <ul aria-label={`Threads on ${computer}`} className="project-threads" id={listId}>
                {threads.map((item) => (
                  <PairedComputerThreadRow
                    computer={computer}
                    item={item}
                    key={item.payload.threadId}
                    onOpen={() => props.onOpenThread(hostId, item.payload.threadId)}
                  />
                ))}
              </ul>
            )}
          </div>
        );
      })}
    </section>
  );
}
