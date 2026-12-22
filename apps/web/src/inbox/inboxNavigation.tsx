import { LOCAL_HOST_ID } from "@octant/contracts/host";
import type { OctantMode } from "@octant/contracts/modes";
import type { WindowWorkspace, WorkspaceTab } from "@octant/contracts/shell";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import { useWindowHistory, type WindowPlace } from "../shell/windowHistory";
import { findWorkspacePane } from "../shell/workspaceTabLifecycle";
import { OctantButton } from "../ui/base/OctantButton";
import { ArrowLeft } from "../ui/icons";
import type { InboxFilter } from "./inboxModel";

/** Keep list position for the return trip, never a copy of a request or its answer. */
interface InboxPosition {
  readonly filter: InboxFilter;
  readonly filtersOpen: boolean;
  readonly current: string | undefined;
  readonly scrollTop: number;
}

interface InboxTarget {
  readonly mode: OctantMode;
  readonly threadId: string;
  readonly pairedHostId?: string;
  readonly position: InboxPosition;
}

interface InboxVisit extends InboxTarget {
  readonly covered: readonly (WorkspaceTab["id"] | undefined)[];
  readonly arrived?: WorkspaceTab["id"];
}

interface PairedThread {
  readonly hostId: string;
  readonly threadId: string;
}

export interface InboxNavigation {
  readonly position: InboxPosition | undefined;
  readonly visit: (target: InboxTarget) => void;
  readonly back: (() => void) | undefined;
  readonly pairedHostId: string | undefined;
  readonly leave: () => void;
}

export const InboxNavigationContext = createContext<InboxNavigation | undefined>(undefined);

function atDestination(
  visit: InboxTarget,
  surface: WorkspaceTab,
  paired: PairedThread | undefined,
) {
  if (visit.pairedHostId !== undefined) {
    return (
      surface.kind === "draft-thread" &&
      paired?.hostId === visit.pairedHostId &&
      paired.threadId === visit.threadId
    );
  }
  return (
    (surface.kind === "chat-thread" ||
      surface.kind === "work-thread" ||
      surface.kind === "code-overview") &&
    String(surface.threadId) === visit.threadId &&
    (!("hostId" in surface) || (surface.hostId ?? LOCAL_HOST_ID) === LOCAL_HOST_ID)
  );
}

function shownTab(workspace: WindowWorkspace, mode: OctantMode) {
  return findWorkspacePane(workspace.layouts[mode], workspace.activePaneIds[mode])?.surface.id;
}

export function useInboxNavigation({
  current,
  surface,
  workspace,
  paired,
  refused,
  restore,
}: {
  readonly current: WindowPlace | undefined;
  readonly surface: WorkspaceTab | undefined;
  readonly workspace: WindowWorkspace | undefined;
  readonly paired: PairedThread | undefined;
  readonly refused: boolean;
  readonly restore: (place: WindowPlace) => Promise<boolean>;
}) {
  const [visit, setVisit] = useState<InboxVisit>();
  const [position, setPosition] = useState<InboxPosition>();
  const inboxOpen = current?.kind === "page" && current.destination === "inbox";
  const origin = inboxOpen ? workspace : undefined;
  const atThread =
    visit !== undefined &&
    current?.kind === "tab" &&
    current.mode === visit.mode &&
    surface !== undefined &&
    atDestination(visit, surface, paired);
  // Closing Inbox exposes the covered tab before a Project or mode switch
  // commits. Only the requested thread belongs after Inbox in window history.
  const opening =
    visit !== undefined &&
    visit.arrived === undefined &&
    !atThread &&
    !refused &&
    surface !== undefined &&
    visit.covered.includes(surface.id);
  useEffect(() => {
    if (!visit || opening) return;
    if (atThread && visit.arrived === undefined) setVisit({ ...visit, arrived: surface.id });
    else if (!atThread || surface.id !== visit.arrived) setVisit(undefined);
  }, [opening, atThread, visit, surface?.id]);
  useEffect(() => {
    if (!inboxOpen) setPosition(undefined);
  }, [inboxOpen]);
  const history = useWindowHistory(opening ? undefined : current, async (place) => {
    const returning = atThread && place.kind === "page" && place.destination === "inbox";
    if (returning) setPosition(visit.position);
    const restored = await restore(place);
    if (!restored && returning) setPosition(undefined);
    return restored;
  });
  const back =
    atThread && visit.arrived === surface.id && history.canGoBack ? history.goBack : undefined;
  const navigation = useMemo<InboxNavigation>(
    () => ({
      position,
      visit(target) {
        if (!origin) return;
        setVisit({
          ...target,
          covered: [shownTab(origin, origin.activeMode), shownTab(origin, target.mode)],
        });
      },
      back,
      pairedHostId: visit?.pairedHostId,
      leave: () => setVisit(undefined),
    }),
    [position, origin, back, visit?.pairedHostId],
  );
  return { history, navigation };
}

export function BackToInbox({ pairedHostId }: { readonly pairedHostId?: string }) {
  const navigation = useContext(InboxNavigationContext);
  if (!navigation?.back || navigation.pairedHostId !== pairedHostId) return null;
  return (
    <OctantButton
      aria-label="Back to Inbox"
      className="inbox-return"
      onClick={navigation.back}
      size="sm"
      title="Back to Inbox"
      type="button"
      variant="ghost"
    >
      <ArrowLeft aria-hidden="true" size={16} />
      <span>Inbox</span>
    </OctantButton>
  );
}
