import type { CodeBoardCard } from "@octant/contracts";
import type {
  CodeBranchPreview,
  CodeBranchPreviewQuery,
} from "@octant/contracts/code-branch-preview";
import type { WorkerPresentationState } from "@octant/theme/work-presentation";
import { lazy, Suspense, useRef, useState, type RefObject } from "react";
import type { BoardEntry } from "../threadBoard/readThreadBoard";
import { OctantButton } from "../ui/base/OctantButton";
import { GitBranch } from "../ui/icons";
import type { CheckoutThreadOpenTarget } from "./CheckoutBoard";
import {
  BoardBranchConflicts,
  boardBranchActivity,
  type ConflictPair,
  type ConflictScope,
} from "./BoardBranchConflicts";
import "./board-branch-preview.css";

export type PreviewBranches = (
  query: CodeBranchPreviewQuery,
  signal: AbortSignal,
) => Promise<CodeBranchPreview>;

export interface Choice extends CheckoutThreadOpenTarget {
  readonly checkoutId: CodeBoardCard["checkoutId"];
  readonly title: string;
  readonly branch: string;
  readonly worktree: string;
  readonly head: string;
  readonly idle: boolean;
  /** Where a coordinator's worker stands; the Board's own rows leave it out. */
  readonly standing?: WorkerPresentationState;
  readonly activityVersion?: number;
  readonly checkoutRevision?: string;
  readonly kind: CodeBoardCard["checkoutKind"];
}

interface Props {
  readonly entries: ReadonlyArray<BoardEntry>;
  readonly ready: boolean;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly preview: PreviewBranches;
  readonly onOpenThread: ((target: CheckoutThreadOpenTarget) => void) | undefined;
}

function choices(entries: Props["entries"], scope?: ConflictScope) {
  const activity = boardBranchActivity(scope);
  const projects = new Map<Choice["projectId"], Choice[]>();
  for (const { card } of entries) {
    if ("binding" in card) continue;
    const current = card.projectId === scope?.projectId ? activity : undefined;
    const live = current?.get(card.threadId);
    if (
      (card.executing && !live?.idle) ||
      card.recovery.kind !== "ok" ||
      card.checkoutKind === "remote-root" ||
      card.checkoutKind === "plain-folder" ||
      card.worktree.kind !== "available" ||
      card.worktree.head.kind !== "branch" ||
      card.worktree.checkoutId !== card.checkoutId
    )
      continue;
    // Never attach a warning or a preview selection to a different source.
    if (
      current &&
      (!live ||
        live.checkoutId !== card.checkoutId ||
        live.kind !== card.checkoutKind ||
        live.branch !== card.worktree.head.name)
    )
      continue;
    const { threadId, projectId, checkoutId, title } = card;
    const rows = projects.get(projectId) ?? [];
    rows.push({
      threadId,
      projectId,
      checkoutId,
      title,
      idle:
        card.status !== "done" &&
        (live?.idle ??
          (card.statusReason !== "awaiting-input" &&
            card.statusReason !== "decision-pending" &&
            !card.childAgents.active)) &&
        !(
          card.changedFiles.kind === "observed" &&
          card.changedFiles.freshness === "fresh" &&
          !card.changedFiles.workingTreeClean
        ),
      branch: card.worktree.head.name,
      worktree: card.worktree.path,
      head: card.worktree.head.oid,
      ...(live ? { activityVersion: live.version, checkoutRevision: live.checkoutRevision } : {}),
      kind: card.checkoutKind,
    });
    projects.set(projectId, rows);
  }
  return [...projects].filter(([, rows]) => new Set(rows.map((row) => row.branch)).size >= 2);
}

export interface BranchIntegrationPlan {
  readonly baseBranch: string;
  readonly baseCommit: string;
  readonly acceptanceCriteria: string;
  readonly sources: ReadonlyArray<{
    readonly branch: string;
    readonly title: string;
    readonly commit: string;
  }>;
}

export interface BranchDialogProps extends Omit<Props, "entries"> {
  readonly projects: ReturnType<typeof choices>;
  readonly initialPair?: ConflictPair;
  readonly initialBaseBranch?: string;
  readonly initialSources?: ReadonlyArray<Choice>;
  readonly initialProject: Choice["projectId"];
  readonly trigger: RefObject<HTMLButtonElement | null>;
  readonly onChecked: (projectId: Choice["projectId"]) => void;
  readonly onClose: () => void;
  /** Sends a verified branch-combination plan into the coordinator for authorized integration. */
  readonly onIntegrateWithCoordinator?: (plan: BranchIntegrationPlan) => Promise<void> | void;
}

const BranchDialog = lazy(() => import("./BoardBranchDialog"));

export function useBoardBranchPreview(props: Props | undefined, conflicts?: ConflictScope) {
  const [open, setOpen] = useState<{
    readonly projectId: Choice["projectId"];
    readonly pair?: ConflictPair;
  }>();
  const trigger = useRef<HTMLButtonElement>(null);
  const previewButton = useRef<HTMLButtonElement>(null);
  const [manualCheck, setManualCheck] = useState(0);
  if (!props) return {};
  const projects = choices(props.entries, conflicts);
  const first = projects[0];
  if (!first && !open) return {};
  const rows = projects.find(([id]) => id === conflicts?.projectId)?.[1];
  return {
    warnings: props.ready && conflicts && rows && (
      <BoardBranchConflicts
        scope={conflicts}
        manualCheck={manualCheck}
        rows={rows}
        onPreview={(pair, button) => {
          trigger.current = button;
          setOpen({
            projectId: conflicts.projectId,
            pair: { baseBranch: pair.baseBranch, sources: pair.sources },
          });
        }}
      />
    ),
    button: (
      <>
        <OctantButton
          ref={previewButton}
          type="button"
          variant="secondary"
          title="Preview branches"
          aria-label="Preview branches"
          aria-haspopup="dialog"
          disabled={!first || !props.ready}
          onClick={(event) => {
            trigger.current = event.currentTarget;
            if (first) setOpen({ projectId: first[0] });
          }}
        >
          <GitBranch aria-hidden="true" size={16} />
          <span className="board-branch-preview__label">Preview branches</span>
        </OctantButton>
        {open && (
          <Suspense fallback={null}>
            <BranchDialog
              {...props}
              projects={projects}
              initialProject={open.projectId}
              {...(open.pair ? { initialPair: open.pair } : {})}
              trigger={trigger}
              onChecked={(projectId) => {
                if (projectId !== conflicts?.projectId) return;
                trigger.current = previewButton.current;
                setManualCheck((check) => check + 1);
              }}
              onClose={() => setOpen(undefined)}
            />
          </Suspense>
        )}
      </>
    ),
  };
}
