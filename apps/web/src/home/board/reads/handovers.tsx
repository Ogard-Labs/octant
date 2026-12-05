import type { ReceivedHandoverView } from "@octant/contracts";
import { useCallback, useEffect, useState } from "react";
import { scheduleVisibleInterval } from "../../../polling/documentVisibility";
import { OctantButton } from "../../../ui/base/OctantButton";
import { OctantMenu } from "../../../ui/base/OctantMenu";
import type { ThreadMoveClient } from "../../../environment/threadMove/threadMoveClient";
import { LOADING, readyReading, type HomeWidgetReading } from "../reading";
import type { HomeBoardSources, HomeSharedReads } from "./sources";

/**
 * A notice only changes the host's state, and nothing tells an open Home, so
 * the read looks again now and then and whenever the window comes back to
 * the front.
 */
const HANDOVERS_REFRESH_MS = 30_000;

type HandoverList =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly handovers: ReadonlyArray<ReceivedHandoverView> }
  | { readonly status: "failed" };

/**
 * Handovers other computers told this one about, each continued from its row
 * into a Code thread on the branch. A notice reaches no open page, so the
 * list is read again now and then, when the window comes to the front, and
 * on Refresh. Canonical: docs/design/hub-and-spokes.md "Handover".
 */
export function useHandoversReading(
  sources: HomeBoardSources,
  shared: HomeSharedReads,
): HomeWidgetReading {
  const { client, onOpenThread } = sources.handovers;
  const [list, setList] = useState<HandoverList>({ status: "loading" });
  const load = useCallback(() => {
    if (client === undefined) return;
    client
      .handoversList()
      .then((listed) => setList({ status: "ready", handovers: listed.handovers }))
      .catch(() => setList({ status: "failed" }));
  }, [client]);
  const { generation } = shared;
  useEffect(() => {
    load();
    const stopRefresh = scheduleVisibleInterval(load, HANDOVERS_REFRESH_MS);
    window.addEventListener("focus", load);
    return () => {
      stopRefresh();
      window.removeEventListener("focus", load);
    };
  }, [load, generation]);
  if (client === undefined) {
    return { status: "unavailable", sentence: "Handovers continue in the desktop app." };
  }
  if (list.status === "loading") return LOADING;
  if (list.status === "failed") {
    return { status: "failed", sentence: "Octant could not read handovers." };
  }
  return readyReading(
    list.handovers.map((handover) => ({
      id: `handover:${String(handover.handoverId)}`,
      glyph: "handover" as const,
      tone: "neutral" as const,
      label: "Handover",
      title: handover.title,
      meta: [],
      custom: () => (
        <HandoverSlotRow
          client={client}
          handover={handover}
          onContinued={(threadId) => {
            load();
            onOpenThread(threadId);
          }}
        />
      ),
    })),
  );
}

const REFUSALS: Readonly<Record<string, string>> = {
  refused: "This handover is no longer here.",
  "no-eligible-project": "No Code Project here is bound to that repository.",
  "no-matching-provider": "This computer has no matching provider.",
  "transfer-failed": "The branch or its note couldn't be fetched.",
};

/**
 * One handover in its slot: the title over where it came from, and Continue
 * at its end. With more than one eligible Project, Continue opens a menu of
 * them, so choosing one never adds a line to the row; a refusal takes the
 * line under the title.
 */
function HandoverSlotRow(props: {
  readonly handover: ReceivedHandoverView;
  readonly client: ThreadMoveClient;
  readonly onContinued: (threadId: string) => void;
}) {
  const { handover } = props;
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [working, setWorking] = useState(false);
  const continueIn = async (projectId: string) => {
    setWorking(true);
    setProblem(undefined);
    try {
      const answer = await props.client.handoversContinue({
        handoverId: handover.handoverId,
        projectId,
      });
      if (answer.status === "continued") props.onContinued(answer.thread.threadId);
      else setProblem(REFUSALS[answer.reason] ?? "This handover couldn't be continued.");
    } catch {
      setProblem("This computer could not continue the handover.");
    } finally {
      setWorking(false);
    }
  };
  const [only] = handover.projects;
  const line =
    problem ??
    (handover.projects.length === 0
      ? REFUSALS["no-eligible-project"]
      : `From ${handover.originName} · ${handover.branch}`);
  return (
    <div className="home-slot-row">
      <span className="home-slot-row__text">
        <span className="home-slot-row__title" title={handover.title}>
          {handover.title}
        </span>
        <span
          className="oct-meta home-slot-row__meta"
          {...(problem === undefined ? {} : { role: "status" })}
          title={line}
        >
          {line}
        </span>
      </span>
      <span className="home-slot-row__controls">
        {handover.projects.length > 1 ? (
          <OctantMenu
            items={handover.projects.map((choice) => ({
              label: choice.title,
              value: String(choice.projectId),
            }))}
            onValueChange={(projectId) => void continueIn(projectId)}
            selectionMode="action"
            trigger="Continue…"
            triggerDisabled={working}
            triggerLabel={`Continue ${handover.title} in a Project`}
            value=""
          />
        ) : (
          <OctantButton
            aria-label={`Continue handover ${handover.title}`}
            className="window-no-drag"
            disabled={only === undefined || working}
            onClick={() => {
              if (only !== undefined) void continueIn(String(only.projectId));
            }}
            size="sm"
            type="button"
            variant="outline"
          >
            Continue
          </OctantButton>
        )}
      </span>
    </div>
  );
}
