import { useMinuteNow } from "../polling/useMinuteTick";
import type { CodeClient } from "@octant/client-runtime/code-client";
import type { AutomationClient } from "@octant/client-runtime";
import type { AutomationSummary } from "@octant/contracts";
import type { CodeProjectPullRequestView } from "@octant/contracts";
import { CircleX } from "../ui/icons";
import { useEffect, useMemo, useState } from "react";
import { absoluteTimeFormatter, relativeTimeLabel } from "../lib/relativeTime";
import { OctantButton } from "../ui/base/OctantButton";
import {
  buildCiFailureCard,
  CI_FAILURES_CARD_ID,
  type CiFailureCardRow,
  type CodeProjectCurrentBranch,
} from "./ciFailures";
import type { HomeCardContent, HomeGridCardDefinition } from "./homeCards";

export interface CiFailuresCardSource {
  readonly routines?: AutomationClient;
  readonly onOpenRoutine?: (automationId: string) => void;
  readonly available: boolean;
  readonly viewerLogin: string;
  /** Branches the window already holds. The card does not look them up. */
  readonly currentBranches: ReadonlyArray<CodeProjectCurrentBranch>;
  /**
   * The one cached read the Pull requests workspace already uses. The card
   * calls it once when it mounts and does not poll.
   */
  readonly load: CodeClient["queryProjectPullRequests"];
  /** The clock the age labels read, advanced once a minute by the shell. */
  readonly now: number;
  /**
   * Opens a Code task draft in the failure's Project and branch, with the
   * prompt already written. The card never starts the turn.
   */
  readonly onStartFix: (row: CiFailureCardRow) => void;
}

/**
 * Failing checks on the person's open pull requests and the current branches
 * of Code Projects. Hidden unless the same read the Pull requests card uses
 * is allowed, and hidden when it has nothing to show.
 */
export function createCiFailuresCard(source: CiFailuresCardSource): HomeGridCardDefinition {
  return {
    id: CI_FAILURES_CARD_ID,
    title: "CI failures",
    icon: CircleX,
    defaultOn: true,
    available: source.available,
    hideWhenEmpty: true,
    emptyLabel: "Nothing is failing.",
    useContent: () => useCiFailuresContent(source),
  };
}

type FailureRead =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly view: CodeProjectPullRequestView }
  | { readonly status: "unavailable" };

function useCiFailuresContent(source: CiFailuresCardSource): HomeCardContent {
  const now = useMinuteNow(source.now);
  const read = useFailureRead(source.load);
  const [routines, setRoutines] = useState<ReadonlyArray<AutomationSummary>>([]);
  useEffect(() => {
    const controller = new AbortController();
    void source.routines
      ?.list({ limit: 100 }, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setRoutines(value.items);
      })
      .catch(() => {
        if (!controller.signal.aborted) setRoutines([]);
      });
    return () => controller.abort();
  }, [source.routines]);
  const { currentBranches, viewerLogin } = source;
  const model = useMemo(
    () =>
      read.status === "ready"
        ? buildCiFailureCard({ rows: read.view.rows, viewerLogin, currentBranches })
        : undefined,
    [currentBranches, read, viewerLogin],
  );
  if (read.status === "loading") return { status: "loading" };
  if (read.status === "unavailable" || model === undefined) {
    return { status: "ready", count: 0, body: null };
  }
  return {
    status: "ready",
    count: model.rows.length,
    body: (
      <FailureRows
        now={now}
        onStartFix={source.onStartFix}
        rows={model.rows}
        routines={routines}
        {...(source.onOpenRoutine === undefined ? {} : { onOpenRoutine: source.onOpenRoutine })}
      />
    ),
  };
}

/** One cached read when the card mounts. A later identity change reads again; nothing else does. */
function useFailureRead(load: CiFailuresCardSource["load"]): FailureRead {
  const [read, setRead] = useState<FailureRead>({ status: "loading" });
  useEffect(() => {
    let active = true;
    setRead({ status: "loading" });
    load({ version: 1 }).then(
      (view) => {
        if (active) setRead({ status: "ready", view });
      },
      () => {
        if (active) setRead({ status: "unavailable" });
      },
    );
    return () => {
      active = false;
    };
  }, [load]);
  return read;
}

function FailureRows(props: {
  readonly routines: ReadonlyArray<AutomationSummary>;
  readonly onOpenRoutine?: (automationId: string) => void;
  readonly rows: ReadonlyArray<CiFailureCardRow>;
  readonly now: number;
  readonly onStartFix: (row: CiFailureCardRow) => void;
}) {
  return (
    <ul className="ci-failures-card__list">
      {props.rows.map((row) => (
        <li key={row.key}>
          {/* The start list's row: a state glyph, the name over one meta line,
              and the row's one action at the trailing edge. Stacked as three
              lines with the action as a link under them, five failures were
              a column of fifteen lines beside lists of two-line rows. */}
          <div className="ci-failures-card__row">
            <CircleX aria-hidden="true" className="ci-failures-card__glyph" size={16} />
            <span className="ci-failures-card__name">{row.checkName}</span>
            <span className="ci-failures-card__facts">
              <span className="ci-failures-card__place">{row.place}</span>
              {row.failedAt === undefined ? null : (
                <span
                  className="ci-failures-card__age"
                  title={absoluteTimeFormatter.format(new Date(row.failedAt))}
                >
                  {relativeTimeLabel(row.failedAt, props.now)}
                </span>
              )}
            </span>
            {row.branch === undefined ? null : (
              <OctantButton
                aria-label={`Start a fix for ${row.checkName} on ${row.place}`}
                className="ci-failures-card__fix window-no-drag"
                onClick={() => props.onStartFix(row)}
                size="sm"
                type="button"
                variant="secondary"
              >
                Start a fix
              </OctantButton>
            )}
          </div>
          {props.routines
            .filter(
              (routine) =>
                routine.projectId === row.projectId && routine.latestEventRun !== undefined,
            )
            .filter((routine) => {
              try {
                const data: unknown = JSON.parse(routine.latestEventRun?.event.data ?? "{}");
                return (
                  typeof data === "object" &&
                  data !== null &&
                  "repository" in data &&
                  "branch" in data &&
                  data.repository === `${row.repositoryOwner}/${row.repositoryName}` &&
                  data.branch === row.branch
                );
              } catch {
                return false;
              }
            })
            .slice(0, 3)
            .map((routine) => (
              <p className="oct-meta" key={String(routine.id)}>
                Routine work exists for CI on this branch. Review it before starting another fix:{" "}
                {props.onOpenRoutine === undefined ? (
                  routine.displayName
                ) : (
                  <OctantButton
                    type="button"
                    variant="link"
                    size="sm"
                    onClick={() => props.onOpenRoutine?.(String(routine.id))}
                  >
                    {routine.displayName}
                  </OctantButton>
                )}
                .
                {routine.latestEventRun?.event.url === undefined ? null : (
                  <a href={routine.latestEventRun.event.url} target="_blank" rel="noreferrer">
                    View CI event
                  </a>
                )}
              </p>
            ))}
        </li>
      ))}
    </ul>
  );
}
