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
  readonly initialProject: Choice["projectId"];
  readonly trigger: RefObject<HTMLButtonElement | null>;
  readonly onClose: () => void;
}

const BranchDialog = lazy(() => import("./BoardBranchDialog"));

export function BoardBranchPreview(props: Props) {
  const [openProject, setOpenProject] = useState<Choice["projectId"]>();
  const trigger = useRef<HTMLButtonElement>(null);
  const projects = choices(props.entries);
  const first = projects[0];
  if (!first && !openProject) return null;
  return (
    <>
      <OctantButton
        type="button"
        variant="ghost"
        title="Preview branches"
        aria-label="Preview branches"
        ref={trigger}
        aria-haspopup="dialog"
        disabled={!first || !props.ready}
        onClick={() => setOpenProject(first?.[0])}
      >
        <GitBranch aria-hidden="true" size={16} />
        <span className="board-branch-preview__label">Preview branches</span>
      </OctantButton>
      {openProject && (
        <Suspense fallback={null}>
          <BranchDialog
            {...props}
            projects={projects}
            initialProject={openProject}
            trigger={trigger}
            onClose={() => setOpenProject(undefined)}
          />
        </Suspense>
      )}
    </>
  );
}
