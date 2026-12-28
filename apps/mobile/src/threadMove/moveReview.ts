import { accessLevelName } from "@octant/domain/access-level-names";
import { MOVE_COPY } from "./moveCopy";
import type { MovePreview } from "./moveState";
import { t, tShared } from "../language/translate";

export interface MoveReviewItem {
  readonly label: string;
  readonly detail?: string;
}

/** A line of the review, with the things it covers under it. */
export interface MoveReviewEntry {
  readonly id: string;
  readonly text: string;
  /** What the line means, in view whether or not the line is folded. */
  readonly note?: string;
  readonly items?: ReadonlyArray<MoveReviewItem>;
  /** Folded under its line until the person opens it. */
  readonly folded?: boolean;
}

export interface MoveReview {
  readonly moves: ReadonlyArray<MoveReviewEntry>;
  readonly stays: ReadonlyArray<MoveReviewEntry>;
}

/** A size in English figures whatever the locale, as every Octant size reads. */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return t`${bytes} B`;
  if (bytes < 1024 * 1024) return t`${(bytes / 1024).toFixed(0)} KB`;
  return t`${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * What the computer said moves and what it said stays, in two lists. Nothing
 * the preview names is left out: the person confirms exactly this.
 */
export function moveReview(preview: MovePreview, host: string): MoveReview {
  const { work, code, sourceSchedules: schedules, name } = preview;
  const moves: MoveReviewEntry[] = [];
  const stays: MoveReviewEntry[] = [];
  const project = work !== undefined || code !== undefined;
  const attachments = preview.attachmentReview ?? [];
  const canvases = preview.canvasReview ?? [];
  const documents = work?.source.scratch ? (preview.scratchDocuments ?? []) : [];
  const commits = code?.checkout.commits;
  const changes = code === undefined ? [] : (preview.workingChanges ?? []);
  const chosen = preview.selectedUntracked ?? [];

  moves.push({
    id: "size",
    text: MOVE_COPY.size(
      preview.turns,
      formatBytes(preview.bytes),
      attachments.length + canvases.length + documents.length + changes.length + chosen.length >
        0 || commits !== undefined,
    ),
  });
  if (work !== undefined) {
    const access = tShared(accessLevelName(work.source.plan ? "plan" : "ask-first"));
    moves.push({
      id: "work",
      text: work.source.scratch
        ? MOVE_COPY.workScratch(access)
        : MOVE_COPY.folderProject(work.project.name, access),
    });
    stays.push({
      id: "work-files",
      text: work.source.scratch ? MOVE_COPY.scratchFolderStays : MOVE_COPY.projectFilesStay,
    });
  }
  if (code !== undefined) {
    moves.push({
      id: "code",
      text: MOVE_COPY.codeProject(
        code.project.name,
        code.checkout.branch,
        code.checkout.head.slice(0, 8),
      ),
      items: [
        {
          label: MOVE_COPY.worktree(
            tShared(accessLevelName(code.checkout.plan ? "plan" : "ask-first")),
          ),
        },
      ],
    });
    if (commits === undefined && changes.length === 0 && preview.selectedUntracked === undefined)
      stays.push({ id: "code-files", text: MOVE_COPY.filesStay });
  }
  if (project) moves.push({ id: "history", text: MOVE_COPY.recentHistory });
  if (documents.length > 0)
    moves.push({
      id: "documents",
      text: MOVE_COPY.documents,
      items: documents.map((file) => ({ label: file.path, detail: formatBytes(file.bytes) })),
    });
  if (attachments.length > 0)
    moves.push({
      id: "attachments",
      text: MOVE_COPY.attachments(project),
      items: attachments.map((file) => ({
        label: file.name,
        detail: MOVE_COPY.attachment(file.turn, formatBytes(file.bytes), file.image === true),
      })),
    });
  if (canvases.length > 0)
    moves.push({
      id: "artifacts",
      text: MOVE_COPY.artifacts,
      items: canvases.map((canvas) => ({
        label: canvas.title,
        detail: MOVE_COPY.versions(canvas.versions),
      })),
    });
  if (preview.researchReview !== undefined)
    moves.push({
      id: "research",
      text: MOVE_COPY.research(preview.researchReview.citations, preview.researchReview.notes),
    });
  if (code !== undefined && commits !== undefined)
    moves.push({
      id: "commits",
      text: MOVE_COPY.commits(
        commits.count,
        commits.base.slice(0, 8),
        code.checkout.head.slice(0, 8),
      ),
      note: MOVE_COPY.commitsExplained,
      folded: true,
      items: (preview.commitReview ?? []).map((commit) => ({
        label: commit.subject || MOVE_COPY.untitledCommit,
        detail: commit.paths.join("\n"),
      })),
    });
  if (changes.length > 0)
    moves.push({
      id: "changes",
      text: MOVE_COPY.changes,
      items: changes.map((change) => ({
        label: change.path,
        detail: MOVE_COPY.changeState(change),
      })),
    });
  if (preview.estimatedDestinationBytes !== undefined)
    moves.push({
      id: "space",
      text: MOVE_COPY.estimatedSpace(name, formatBytes(preview.estimatedDestinationBytes)),
    });

  if (schedules !== undefined) {
    if (schedules.routines + schedules.followUps > 0)
      stays.push({
        id: "schedules",
        text: MOVE_COPY.schedules(schedules.routines, schedules.followUps),
      });
    if (schedules.inThread > 0)
      stays.push({ id: "in-thread", text: MOVE_COPY.schedulesInThread(schedules.inThread) });
    if (schedules.watching > 0)
      stays.push({ id: "watching", text: MOVE_COPY.schedulesWatching(schedules.watching) });
  }
  if (preview.sourceProjectTerminal === true)
    stays.push({ id: "terminal", text: MOVE_COPY.terminal(name) });
  if (code !== undefined && (preview.excludedUntracked ?? 0) > 0)
    stays.push({
      id: "excluded",
      text: MOVE_COPY.excludedFiles(preview.excludedUntracked ?? 0),
    });
  stays.push({ id: "always", text: MOVE_COPY.staysAlways(host) });
  return { moves, stays };
}
