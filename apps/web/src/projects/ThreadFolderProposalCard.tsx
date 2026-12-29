import { useState } from "react";
import {
  DEFAULT_THREAD_FOLDER_COLOUR,
  DEFAULT_THREAD_FOLDER_ICON,
  MAX_THREAD_FOLDER_NAME_LENGTH,
  type ThreadFolderProposal,
  type ThreadFolderProposalGroup,
} from "@octant/contracts/thread-folders";
import { onFirstPress } from "../ui/base/AskAnswer";
import { OctantApprovalCard } from "../ui/base/OctantApprovalCard";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantCheckbox } from "../ui/base/OctantCheckbox";
import { OctantInput } from "../ui/base/OctantInput";
import { OctantSelectField } from "../ui/base/OctantSelect";
import { ThreadFolderMark } from "./threadFolderIcons";
import "../styles/thread-folders.css";

export interface ThreadFolderProposalCardProps {
  readonly proposal: ThreadFolderProposal;
  readonly titleOf: (threadId: string) => string | undefined;
  readonly busy?: boolean;
  readonly error?: string;
  readonly onApprove: (groups: ReadonlyArray<ThreadFolderProposalGroup>) => void;
  readonly onDismiss: () => void;
}

export function ThreadFolderProposalCard(props: ThreadFolderProposalCardProps) {
  const [editing, setEditing] = useState(false);
  const [groups, setGroups] = useState<ReadonlyArray<ThreadFolderProposalGroup>>(() =>
    props.proposal.groups.map((group) => ({ ...group, threadIds: [...group.threadIds] })),
  );
  const [includedThreads, setIncludedThreads] = useState<ReadonlySet<string>>(
    () => new Set(props.proposal.groups.flatMap((group) => group.threadIds)),
  );

  const activeGroups: ReadonlyArray<ThreadFolderProposalGroup> = groups
    .map((group) => ({
      ...group,
      folderName: group.folderName.trim(),
      threadIds: group.threadIds.filter((threadId) => includedThreads.has(threadId)),
    }))
    .filter((group) => group.folderName.length > 0 && group.threadIds.length > 0);

  const selectedThreadCount = activeGroups.reduce(
    (total, group) => total + group.threadIds.length,
    0,
  );

  const renameGroup = (groupId: string, folderName: string) => {
    setGroups((current) =>
      current.map((group) => (group.groupId === groupId ? { ...group, folderName } : group)),
    );
  };

  const toggleThread = (threadId: string, checked: boolean) => {
    setIncludedThreads((current) => {
      const next = new Set(current);
      if (checked) next.add(threadId);
      else next.delete(threadId);
      return next;
    });
  };

  const moveThread = (threadId: string, fromGroupId: string, toGroupId: string) => {
    if (fromGroupId === toGroupId) return;
    setGroups((current) =>
      current.map((group) => {
        if (group.groupId === fromGroupId) {
          return {
            ...group,
            threadIds: group.threadIds.filter((candidate) => candidate !== threadId),
          };
        }
        if (group.groupId === toGroupId) {
          return {
            ...group,
            threadIds: group.threadIds.includes(threadId)
              ? group.threadIds
              : [...group.threadIds, threadId],
          };
        }
        return group;
      }),
    );
    setIncludedThreads((current) => {
      const next = new Set(current);
      next.add(threadId);
      return next;
    });
  };

  return (
    <OctantApprovalCard
      actions={
        <>
          <OctantButton
            disabled={props.busy === true}
            onClick={onFirstPress(props.onDismiss)}
            size="sm"
            type="button"
            variant="ghost"
          >
            Dismiss
          </OctantButton>
          <OctantButton
            disabled={props.busy === true}
            onClick={() => setEditing((current) => !current)}
            size="sm"
            type="button"
            variant="secondary"
          >
            {editing ? "Done editing" : "Edit groups"}
          </OctantButton>
          <OctantButton
            disabled={props.busy === true || selectedThreadCount === 0}
            onClick={onFirstPress(() => props.onApprove(activeGroups))}
            size="sm"
            type="button"
            variant="solid"
          >
            Approve
          </OctantButton>
        </>
      }
      className="thread-folder-proposal"
      detail={props.proposal.summary}
      error={props.error}
      kind="proposal"
      label="Organize into groups"
      summary="Organize into groups"
    >
      <div className="thread-folder-proposal__groups">
        {groups.map((group) => (
          <div className="thread-folder-proposal__group" key={group.groupId}>
            <div className="thread-folder-proposal__group-head">
              <ThreadFolderMark
                colour={group.colour ?? DEFAULT_THREAD_FOLDER_COLOUR}
                icon={group.icon ?? DEFAULT_THREAD_FOLDER_ICON}
              />
              {editing ? (
                <OctantInput
                  aria-label={`Group name for ${group.folderName}`}
                  maxLength={MAX_THREAD_FOLDER_NAME_LENGTH}
                  onChange={(event) => renameGroup(group.groupId, event.target.value)}
                  value={group.folderName}
                />
              ) : (
                <span className="thread-folder-proposal__group-name">{group.folderName}</span>
              )}
              <span className="thread-folder__count">
                {String(group.threadIds.filter((id) => includedThreads.has(id)).length)}
              </span>
            </div>
            {group.rationale === undefined ? null : (
              <p className="thread-folder-proposal__rationale">{group.rationale}</p>
            )}
            <div className="thread-folder-proposal__threads">
              {group.threadIds.map((threadId) => {
                const title = props.titleOf(threadId) ?? threadId;
                const checked = includedThreads.has(threadId);
                return (
                  <div className="thread-folder-proposal__thread-row" key={threadId}>
                    {editing ? (
                      <OctantCheckbox
                        aria-label={`Include ${title}`}
                        checked={checked}
                        onChange={(event) => toggleThread(threadId, event.target.checked)}
                      />
                    ) : null}
                    <span className="thread-folder-proposal__thread-title">{title}</span>
                    {editing && groups.length > 1 ? (
                      <div className="thread-folder-proposal__move-select">
                        <OctantSelectField
                          aria-label={`Move ${title} to group`}
                          onValueChange={(targetGroupId) =>
                            moveThread(threadId, group.groupId, targetGroupId)
                          }
                          options={groups.map((target) => ({
                            id: target.groupId,
                            label: target.folderName || "Untitled group",
                          }))}
                          value={group.groupId}
                        />
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </OctantApprovalCard>
  );
}
