import type {
  PersonalMoveCommand,
  PersonalMoveResult,
} from "@octant/contracts/thread-move-requests";
import { accessLevelName } from "@octant/domain/access-level-names";
import { useState } from "react";
import { OctantCheckbox } from "../../ui/base/OctantCheckbox";
import { OctantCollapsible } from "../../ui/base/OctantCollapsible";
import { formatBytes } from "../../ui/formatBytes";

type Preview = Extract<PersonalMoveResult, { status: "preview" }>;
type Review = Omit<Extract<PersonalMoveCommand, { kind: "preview" }>, "threadId">;

export function MoveContentReview({
  result,
  foldFiles = false,
  projectInPicker = false,
  disabled,
  onReview,
}: {
  readonly result: Preview;
  readonly foldFiles?: boolean;
  readonly projectInPicker?: boolean;
  readonly disabled: boolean;
  readonly onReview: (review: Review) => void;
}) {
  const {
    projectChoice,
    folder: folderMove,
    checkout: checkoutMove,
    turns,
    bytes,
    sourceSchedules,
  } = result;
  const attachments = result.attachmentReview;
  const changes = checkoutMove && result.workingChanges;
  const commits = checkoutMove?.checkout.commits;
  const [showCommits, setShowCommits] = useState(false);
  const selected = new Set(result.selectedUntracked);
  const excluded = result.excludedUntracked ?? 0;
  function select(path: string, checked: boolean) {
    if (!checkoutMove || !result.untracked) return;
    const { projectId, bindingRevisionId } = checkoutMove.project;
    onReview({
      kind: "preview",
      destination: result.destination,
      projectChoice: { projectId, bindingRevisionId },
      selectedUntracked: result.untracked.filter((name) =>
        name === path ? checked : selected.has(name),
      ),
    });
  }
  const files = (
    <>
      {changes?.length ? (
        <>
          <span>
            Octant copies these tracked changes to {result.name}. The original checkout and ignored
            files stay here.
          </span>
          <ul aria-label="Tracked changes" className="move-thread__list">
            {changes.map(({ path, staged, unstaged, deleted }) => (
              <li key={path}>
                <bdi className="whitespace-pre-wrap">{path}</bdi>
                {staged ? (deleted && !unstaged ? " · Staged deletion" : " · Staged edit") : null}
                {unstaged ? (deleted ? " · Unstaged deletion" : " · Unstaged edit") : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {checkoutMove && result.untracked?.length ? (
        <>
          <span>
            Choose new files to copy to {result.name}. They’ll stay untracked. Unchecked and ignored
            files stay here.
          </span>
          <ul className="move-thread__list" aria-label="New files">
            {result.untracked.map((path) => (
              <li key={path}>
                <label className="move-thread__title">
                  <OctantCheckbox
                    checked={selected.has(path)}
                    disabled={disabled}
                    onChange={(event) => select(path, event.target.checked)}
                  />
                  <bdi className="whitespace-pre-wrap">{path}</bdi>
                </label>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
  return (
    <>
      {sourceSchedules && <SourceSchedules {...sourceSchedules} />}
      {result.sourceProjectTerminal && (
        <span>
          A Project terminal or development server stays here. Restart it on {result.name} if
          needed.
        </span>
      )}
      {projectChoice && !projectInPicker ? (
        <span>
          {folderMove?.source.scratch ? "Folder" : "Project"} ID ·{" "}
          {projectChoice.projectId.slice(0, 8)}
        </span>
      ) : null}
      {result.canvasReview?.length ? (
        <>
          <span>Copy artifact history to {result.name}. Comments and sharing stay here.</span>
          <ul className="move-thread__list" aria-label="Artifacts to copy">
            {result.canvasReview.map(({ title, versions }, index) => (
              <li key={index}>
                {title} · {versions} {versions === 1 ? "version" : "versions"}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {result.researchReview && (
        <span>
          Research history · {result.researchReview.citations}{" "}
          {result.researchReview.citations === 1 ? "citation" : "citations"} ·{" "}
          {result.researchReview.notes}{" "}
          {result.researchReview.notes === 1 ? "research note" : "research notes"}. No new search
          runs.
        </span>
      )}
      {attachments?.length ? (
        <>
          <span>
            Octant copies attachments with their messages to {result.name}. The originals stay here.
            The conversation pauses there.{" "}
            {folderMove || checkoutMove
              ? "Open the files in the earlier conversation. Attach them again to share them with the model."
              : "Octant checks whether the model can use the files when you send your next message."}
          </span>
          <ul aria-label="Attachments to copy" className="move-thread__list">
            {attachments.map(({ turn, name, bytes, image }, index) => (
              <li key={index}>
                Turn {turn} · <bdi className="whitespace-pre-wrap">{name}</bdi> ·{" "}
                {formatBytes(bytes)}
                {image && " · Camera metadata removed"}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {folderMove ? (
        <span>
          {folderMove.source.scratch ? "No Project · New scratch folder" : folderMove.project.name}{" "}
          · Strict on · {accessLevelName(folderMove.source.plan ? "plan" : "ask-first")}.{" "}
          {folderMove.source.scratch
            ? "The original folder stays here."
            : "Project files stay here."}{" "}
          The next message includes up to 12,000 characters of recent history.
        </span>
      ) : null}
      {folderMove?.source.scratch && result.scratchDocuments?.length ? (
        <>
          <span>Copy these documents to the new folder on {result.name}</span>
          <ul className="move-thread__list" aria-label="Documents to copy">
            {result.scratchDocuments.map((file) => (
              <li key={file.path}>
                <bdi className="whitespace-pre-wrap">{file.path}</bdi> · {formatBytes(file.bytes)}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {checkoutMove ? (
        <span>
          {checkoutMove.project.name} · {checkoutMove.checkout.branch} at{" "}
          {checkoutMove.checkout.head.slice(0, 8)}. A new worktree starts there with Strict on and{" "}
          {accessLevelName(checkoutMove.checkout.plan ? "plan" : "ask-first")}.{" "}
          {commits || changes?.length || result.selectedUntracked ? null : "Files stay here. "}
          The next message includes up to 12,000 characters of recent history.
        </span>
      ) : null}
      {checkoutMove && commits && (
        <>
          <span>
            Octant copies author details, full commit messages and committed changes to the new
            worktree on {result.name}. Nothing is pushed or overwritten.
          </span>
          <OctantCollapsible
            summary={`${commits.count} ${commits.count === 1 ? "commit" : "commits"} · ${commits.base.slice(0, 8)} → ${checkoutMove.checkout.head.slice(0, 8)}`}
            onToggle={(event) => setShowCommits(event.currentTarget.open)}
          >
            {showCommits && (
              <ol aria-label="Commits to copy" className="move-thread__list">
                {result.commitReview?.map(({ subject, paths }, index) => (
                  <li key={index}>
                    <strong>
                      <bdi>{subject || "Untitled commit"}</bdi>
                    </strong>
                    {paths.map((path) => (
                      <bdi key={path} className="block whitespace-pre-wrap">
                        {path}
                      </bdi>
                    ))}
                  </li>
                ))}
              </ol>
            )}
          </OctantCollapsible>
        </>
      )}
      {foldFiles && (changes?.length || result.untracked?.length) ? (
        <OctantCollapsible
          className="move-thread__files"
          summary={[
            changes?.length &&
              (changes.length === 1 ? "1 tracked change" : changes.length + " tracked changes"),
            result.untracked?.length &&
              "New files · " + selected.size + " of " + result.untracked.length + " selected",
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          {files}
        </OctantCollapsible>
      ) : (
        files
      )}
      {checkoutMove && excluded > 0 ? (
        <span>
          {excluded} {excluded === 1 ? "other new file stays" : "other new files stay"} here because
          Octant can’t safely copy {excluded === 1 ? "it" : "them"}.
        </span>
      ) : null}
      <span>
        {turns} {turns === 1 ? "turn" : "turns"} ·{" "}
        {bytes >= 1024 * 1024
          ? formatBytes(bytes) + " to transfer"
          : bytes.toLocaleString() +
            (attachments?.length ||
            result.canvasReview?.length ||
            result.scratchDocuments?.length ||
            commits ||
            changes?.length ||
            selected.size
              ? " bytes total"
              : " bytes of text")}
      </span>
      {result.estimatedDestinationBytes !== undefined && (
        <span>
          Estimated space on {result.name} · {formatBytes(result.estimatedDestinationBytes)}
        </span>
      )}
    </>
  );
}

function SourceSchedules({
  routines,
  followUps,
  inThread,
  watching,
}: NonNullable<Preview["sourceSchedules"]>) {
  const labels = [
    routines && (routines === 1 ? "1 routine" : routines + " routines"),
    followUps && (followUps === 1 ? "1 follow-up" : followUps + " follow-ups"),
  ].filter(Boolean);
  return (
    <>
      <span>
        {labels.join(" and ")} {routines + followUps === 1 ? "stays" : "stay"} here.
      </span>
      {inThread > 0 && (
        <span>
          {inThread} scheduled {inThread === 1 ? "action" : "actions"} can’t post to the read-only
          original. Set up any you still need on the other computer.
        </span>
      )}
      {watching > 0 && (
        <span>
          {watching} {watching === 1 ? "automation is" : "automations are"} still watching the
          original for completion.
        </span>
      )}
    </>
  );
}
