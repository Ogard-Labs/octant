import type { CodeBoardCard } from "@octant/contracts";
import type {
  CodeBranchPreview,
  CodeBranchPreviewQuery,
} from "@octant/contracts/code-branch-preview";
import { lazy, Suspense, useRef, useState, type RefObject } from "react";
import type { BoardEntry } from "../threadBoard/readThreadBoard";
import { OctantButton } from "../ui/base/OctantButton";
import { GitBranch } from "../ui/icons";
import type { CodeThreadOpenTarget } from "./CodeThreadBoard";
import {
  BoardBranchConflicts,
  type ConflictPair,
  type ConflictScope,
} from "./BoardBranchConflicts";
import "./board-branch-preview.css";

export type PreviewBranches = (
  query: CodeBranchPreviewQuery,
  signal: AbortSignal,
) => Promise<CodeBranchPreview>;

export interface Choice extends CodeThreadOpenTarget {
  readonly checkoutId: CodeBoardCard["checkoutId"];
  readonly title: string;
  readonly branch: string;
  readonly worktree: string;
  readonly head: string;
  readonly idle: boolean;
  readonly kind: CodeBoardCard["checkoutKind"];
}

interface Props {
  readonly entries: ReadonlyArray<BoardEntry>;
  readonly ready: boolean;
  readonly projectNames: ReadonlyMap<string, string>;
  readonly preview: PreviewBranches;
  readonly onOpenThread: ((target: CodeThreadOpenTarget) => void) | undefined;
}

function choices(entries: Props["entries"]) {
  const projects = new Map<Choice["projectId"], Choice[]>();
  for (const { card } of entries) {
    if (
      "binding" in card ||
      card.executing ||
      card.recovery.kind !== "ok" ||
      card.checkoutKind === "remote-root" ||
      card.checkoutKind === "plain-folder" ||
      card.worktree.kind !== "available" ||
      card.worktree.head.kind !== "branch" ||
      card.worktree.checkoutId !== card.checkoutId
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
        card.statusReason !== "awaiting-input" &&
        card.statusReason !== "decision-pending" &&
        !card.childAgents.active &&
        !(
          card.changedFiles.kind === "observed" &&
          card.changedFiles.freshness === "fresh" &&
          !card.changedFiles.workingTreeClean
        ),
      branch: card.worktree.head.name,
      worktree: card.worktree.path,
      head: card.worktree.head.oid,
      kind: card.checkoutKind,
    });
    projects.set(projectId, rows);
  }
  return [...projects].filter(([, rows]) => new Set(rows.map((row) => row.branch)).size >= 2);
}

export interface BranchDialogProps extends Omit<Props, "entries"> {
  readonly projects: ReturnType<typeof choices>;
  readonly initialPair?: ConflictPair;
  readonly initialProject: Choice["projectId"];
  readonly trigger: RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
}

const BranchDialog = lazy(() => import("./BoardBranchDialog"));

export function useBoardBranchPreview(props: Props | undefined, conflicts?: ConflictScope) {
  const [open, setOpen] = useState<{
    readonly projectId: Choice["projectId"];
    readonly pair?: ConflictPair;
  }>();
  const trigger = useRef<HTMLButtonElement>(null);
  if (!props) return {};
  const projects = choices(props.entries);
  const first = projects[0];
  if (!first && !open) return {};
  const rows = projects.find(([id]) => id === conflicts?.projectId)?.[1];
  return {
    warnings: props.ready && conflicts && rows && (
      <BoardBranchConflicts
        scope={conflicts}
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
          type="button"
          variant="ghost"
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
              onClose={() => setOpen(undefined)}
            />
          </Suspense>
        )}
      </>
    ),
  };
}
