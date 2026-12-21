import "../styles/worktree-launch.css";
import { useContext, useEffect, useState, type Dispatch, type SetStateAction } from "react";
import type {
  WorktreeDependencyClone,
  WorktreeDependencyCloneSkipReason,
  WorktreePreparation,
} from "@octant/contracts/project-terminals";
import { OctantAlert } from "../ui/base/OctantAlert";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCollapsible } from "../ui/base/OctantCollapsible";
import { Check, Circle, LoaderCircle, Minus, Worktree, X, type IconComponent } from "../ui/icons";
import { WorktreeLaunchContext, type WorktreeLaunch } from "./worktreeLaunchContext";

export function trackWorktreeLaunch(
  initial: WorktreeLaunch,
  publish: Dispatch<SetStateAction<ReadonlyMap<WorktreeLaunch["threadId"], WorktreeLaunch>>>,
) {
  let launch = initial;
  const update = (changes: Partial<WorktreeLaunch>) => {
    const next = { ...launch, ...changes };
    launch = next;
    publish((current) => {
      const launches = new Map(current);
      for (const [id, previous] of launches) {
        if (
          previous.composerId === next.composerId &&
          previous.target === undefined &&
          String(id) !== String(next.threadId)
        ) {
          launches.delete(id);
        }
      }
      return launches.set(next.threadId, next);
    });
  };
  update({});
  return {
    update,
    finish: () => {
      if (launch.turn !== "started") update({ blocked: true });
    },
  };
}

type StepStatus =
  | "Pending"
  | "Running"
  | "Done"
  | "Skipped"
  | "Cancelled"
  | "Interrupted"
  | "Failed"
  | "Unavailable";

const STEP_ICON = {
  Pending: Circle,
  Running: LoaderCircle,
  Done: Check,
  Skipped: Minus,
  Cancelled: Minus,
  Interrupted: X,
  Failed: X,
  Unavailable: Minus,
} satisfies Record<StepStatus, IconComponent<16>>;

function Step(props: {
  readonly label: string;
  readonly status: StepStatus;
  readonly ms?: number;
  readonly detail?: string | undefined;
}) {
  const Icon = STEP_ICON[props.status];
  return (
    <li className="worktree-launch__step" data-state={props.status.toLowerCase()}>
      <Icon size={16} aria-hidden="true" />
      <span>{props.label}</span>
      <span className="worktree-launch__state">
        {props.ms === undefined
          ? props.status
          : `${props.status} · ${props.ms < 1000 ? `${props.ms} ms` : `${(props.ms / 1000).toFixed(1)} s`}`}
      </span>
      {props.detail === undefined ? null : (
        <span className="worktree-launch__detail">{props.detail}</span>
      )}
    </li>
  );
}

type SetupRead =
  | { readonly kind: "unavailable" }
  | {
      readonly kind: "observed";
      readonly preparation: WorktreePreparation | undefined;
      readonly dependencyClone: WorktreeDependencyClone | undefined;
    };

const CLONE_SKIP_DETAILS = {
  "turned-off": "Turned off for this Project",
  "not-macos": "Only on a Mac",
  "not-apfs": "Needs an APFS volume",
  "other-volume": "The worktree is on another volume than the Project folder",
  "nothing-to-clone": "Nothing to clone",
} satisfies Record<WorktreeDependencyCloneSkipReason, string>;

function cloneStatus(read: SetupRead | undefined): StepStatus {
  if (read === undefined) return "Pending";
  if (read.kind === "unavailable") return "Unavailable";
  switch (read.dependencyClone?.state) {
    case "cloned":
      return "Done";
    case "failed":
      return "Failed";
    case "skipped":
    case undefined:
      return "Skipped";
  }
}

function cloneDetail(clone: WorktreeDependencyClone | undefined): string | undefined {
  if (clone === undefined) return undefined;
  if (clone.state === "failed") return "Could not clone; setup continues without it";
  if (clone.state === "skipped") {
    return clone.reason === undefined ? undefined : CLONE_SKIP_DETAILS[clone.reason];
  }
  const names = clone.folders.slice(0, 3);
  const more = clone.folders.length - names.length + (clone.omitted ?? 0);
  const details: string[] = [];
  if (names.length > 0) details.push(names.join(", ") + (more > 0 ? ` +${more} more` : ""));
  if (clone.envFiles.length > 0) details.push(`.env files: ${clone.envFiles.length}`);
  return details.join(" · ");
}

function setupStatus(read: SetupRead | undefined): StepStatus {
  if (read === undefined) return "Pending";
  if (read.kind === "unavailable") return "Unavailable";
  switch (read.preparation?.state) {
    case undefined:
    case "skipped":
      return "Skipped";
    case "pending":
      return "Pending";
    case "running":
      return "Running";
    case "succeeded":
      return "Done";
    case "cancelled":
      return "Cancelled";
    case "interrupted":
      return "Interrupted";
    case "cleanup-uncertain":
      return "Unavailable";
    case "failed":
      return "Failed";
  }
}

export function WorktreeLaunchProgress(props: {
  readonly launch: WorktreeLaunch;
  readonly firstMessageSent?: boolean;
}) {
  const context = useContext(WorktreeLaunchContext);
  const { launch } = props;
  const { target } = launch;
  const client = context?.client;
  const detailsThreadId = context?.detailsThreadId;
  const detailsOpen =
    detailsThreadId !== undefined && String(detailsThreadId) === String(launch.threadId);
  const [setup, setSetup] = useState<SetupRead>();
  const [cancelling, setCancelling] = useState(false);
  const [cancelFailure, setCancelFailure] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const started = launch.turn === "started" || props.firstMessageSent === true;
  const blocked = launch.blocked === true && !started;
  const waiting = launch.turn === "starting" && !started && !blocked;
  useEffect(() => {
    if (client === undefined || target === undefined || detailsOpen || cancelling) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const inspect = async () => {
      try {
        const result = await client.execute(
          { kind: "worktree-preparation", ...target, action: "inspect" },
          abort.signal,
        );
        if (abort.signal.aborted) return;
        if (result.kind === "worktree-preparation") {
          const preparation = result.preparation;
          setSetup({ kind: "observed", preparation, dependencyClone: result.dependencyClone });
          if (preparation?.state === "running" || (waiting && preparation?.state === "pending")) {
            timer = setTimeout(() => void inspect(), 1000);
          }
        } else {
          setSetup({ kind: "unavailable" });
          if (waiting) timer = setTimeout(() => void inspect(), 1000);
        }
      } catch {
        if (abort.signal.aborted) return;
        setSetup({ kind: "unavailable" });
        if (waiting) timer = setTimeout(() => void inspect(), 1000);
      }
    };
    void inspect();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [cancelling, client, detailsOpen, refresh, target, waiting]);

  const cancel = async () => {
    if (client === undefined || target === undefined || cancelling) return;
    setCancelling(true);
    setCancelFailure(false);
    try {
      const result = await client.execute({
        kind: "worktree-preparation",
        ...target,
        action: "cancel",
      });
      if (result.kind !== "worktree-preparation" || result.preparation === undefined) {
        setCancelFailure(true);
      } else {
        setSetup({
          kind: "observed",
          preparation: result.preparation,
          dependencyClone: result.dependencyClone,
        });
      }
    } catch {
      setCancelFailure(true);
    } finally {
      setCancelling(false);
      setRefresh((value) => value + 1);
    }
  };

  const ready = launch.phase === "ready";
  const source: StepStatus =
    ready || launch.phase === "checkout"
      ? "Done"
      : launch.phase === "source"
        ? blocked
          ? "Failed"
          : "Running"
        : "Pending";
  const checkout: StepStatus = ready
    ? "Done"
    : launch.phase === "checkout"
      ? blocked
        ? "Failed"
        : "Running"
      : "Pending";
  const clone = setup?.kind === "observed" ? setup.dependencyClone : undefined;
  const cloneMs =
    clone === undefined
      ? undefined
      : Math.max(0, Date.parse(clone.completedAt) - Date.parse(clone.startedAt));
  const recipe = setup?.kind === "observed" ? setup.preparation : undefined;
  const recipeStatus = setupStatus(setup);
  const recipeMs =
    recipe?.startedAt !== undefined && recipe.completedAt !== undefined
      ? Math.max(0, Date.parse(recipe.completedAt) - Date.parse(recipe.startedAt))
      : undefined;
  const agent: StepStatus = started
    ? "Done"
    : blocked
      ? ready && (recipeStatus === "Done" || recipeStatus === "Skipped")
        ? "Failed"
        : "Pending"
      : waiting && (recipeStatus === "Done" || recipeStatus === "Skipped")
        ? "Running"
        : "Pending";
  const recipeHeading =
    recipeStatus === "Cancelled"
      ? "Worktree setup cancelled"
      : recipeStatus === "Failed"
        ? "Worktree setup failed"
        : recipeStatus === "Interrupted"
          ? "Worktree setup interrupted"
          : undefined;
  const heading = started
    ? "Worktree ready"
    : (recipeHeading ??
      (blocked && recipeStatus !== "Running"
        ? ready
          ? "Agent startup paused"
          : "Worktree setup incomplete"
        : "Setting up worktree"));
  return (
    <OctantCollapsible
      className="worktree-launch"
      chevron="end"
      open={!started}
      summaryClassName="worktree-launch__summary"
      summary={
        <>
          <Worktree aria-hidden="true" size={16} />
          <span role="status">{heading}</span>
        </>
      }
    >
      <ol aria-label="Worktree setup stages">
        <Step
          label={launch.startFromOrigin ? "Fetch base branch" : "Resolve local base"}
          status={source}
          {...(launch.sourceMs === undefined ? {} : { ms: launch.sourceMs })}
        />
        <Step
          label="Check out files"
          status={checkout}
          {...(launch.checkoutMs === undefined
            ? {}
            : { ms: Math.max(0, launch.checkoutMs - (cloneMs ?? 0)) })}
        />
        <Step
          label="Clone dependencies"
          status={cloneStatus(setup)}
          detail={cloneDetail(clone)}
          {...(cloneMs === undefined ? {} : { ms: cloneMs })}
        />
        <Step
          label="Run project setup"
          status={recipeStatus}
          {...(recipeMs === undefined ? {} : { ms: recipeMs })}
        />
        <Step label="Start agent" status={agent} />
      </ol>
      {target === undefined || context === undefined ? null : (
        <div className="worktree-launch__actions">
          <OctantButton
            size="sm"
            type="button"
            variant="ghost"
            onClick={() => context.onDetails(target)}
          >
            Setup details
          </OctantButton>
          {recipeStatus === "Running" ? (
            <OctantButton
              size="sm"
              type="button"
              variant="ghost"
              disabled={cancelling}
              onClick={() => void cancel()}
            >
              Cancel setup
            </OctantButton>
          ) : null}
        </div>
      )}
      {cancelFailure ? (
        <OctantAlert tone="warning">
          Could not confirm cancellation. Open Setup details to check.
        </OctantAlert>
      ) : null}
    </OctantCollapsible>
  );
}
