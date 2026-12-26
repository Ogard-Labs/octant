import type {
  MobileCommitChangeKind,
  MobileGitRefusal,
  MobilePushOutcome,
  MobileSwitchOutcome,
} from "@octant/client-runtime";

const files = (count: number) => (count === 1 ? "1 file" : `${String(count)} files`);

const APPROVAL_UNAVAILABLE =
  "This thread asks before each step, and this phone cannot confirm it. Use Octant on the computer.";
const READ_ONLY = "Plan access is read-only, so nothing was changed.";
const NO_ANSWER = "The connection ended before the computer answered.";

const CHANGE_WORDS: Readonly<Record<MobileCommitChangeKind, string>> = {
  conflict: "conflict",
  new: "new",
  deleted: "deleted",
  changed: "changed",
  renamed: "renamed",
};

type PushRefusal = Extract<MobilePushOutcome, { readonly status: "refused" }>;
type SwitchRefusal = Extract<MobileSwitchOutcome, { readonly status: "refused" }>;

/** Every word of committing, pushing and switching branch on the phone. */
export const CODE_GIT_COPY = {
  section: "Git",
  uncommitted: (count: number) =>
    count === 0
      ? "Nothing to commit"
      : count === 1
        ? "1 changed file"
        : `${String(count)} changed files`,
  /** The count beside Commit, short enough for the narrow column on a tablet. */
  commitCount: (count: number) =>
    count === 0 ? "No changes" : count === 1 ? "1 file" : `${String(count)} files`,

  commitRow: "Commit…",
  commitTitle: "Commit",
  reading: "Reading changes",
  readAgain: "Read again",
  nothingToCommit: "Nothing to commit. The working folder matches the last commit.",
  messageLabel: "Commit message",
  messagePlaceholder: "Describe the change",
  suggest: "Suggest",
  suggestLabel: "Suggest a commit message",
  drafting: "Drafting…",
  suggestNote: "Suggest reads the ticked files and stages them first.",
  noDraft: "No commit message was drafted. Write one yourself.",
  asksFirst: "This thread asks before each step, so you confirm staging and the commit separately.",
  branchLabel: "Branch",
  onBranch: (branch: string) => `On ${branch}`,
  detached: "Not on a branch",
  onNewBranch: "On a new branch",
  onNewBranchDetail: "Your uncommitted changes come along",
  newBranchLabel: "New branch name",
  newBranchPlaceholder: "feature/short-name",
  newBranchInvalid: "Use letters, numbers, dots, dashes, underscores and slashes, with no spaces.",
  included: (count: number) => (count === 0 ? "None included" : `${String(count)} included`),
  includeAll: "Include every file",
  leaveAllOut: "Leave every file out",
  showMore: (count: number) => `Show ${String(count)} more`,
  change: (kind: MobileCommitChangeKind) => CHANGE_WORDS[kind],
  renamedFrom: (path: string) => `renamed from ${path}`,
  rowLabel: (path: string, change: string) => `${path}, ${change}`,
  openDiff: (path: string) => `Show changes in ${path}`,
  allFiles: "All files",
  diffUpdate: "Update Octant on the computer to read this file.",
  diffCut: "This file’s diff was cut at 256 KiB. Later lines are missing.",
  binary: "Binary file",
  commitButton: (count: number) => (count === 0 ? "Commit" : `Commit ${files(count)}`),
  committing: "Committing…",
  needsFiles: "Tick at least one file.",
  needsMessage: "Write a commit message.",
  needsBranch: "Name the new branch.",
  conflictLeftOut:
    "Git commits nothing while a conflict is open. Settle it, then tick the file to say it is settled.",

  changedMeanwhile: "The files changed since this list was read, so nothing was committed.",
  appeared: (count: number) =>
    count === 1
      ? "1 new change is listed and left out. Tick it to include it."
      : `${String(count)} new changes are listed and left out. Tick them to include them.`,
  lookAgain: "Look through the list and commit again.",
  branchMade: (branch: string) =>
    `The branch ${branch} was made and this thread is on it. Your changes are still there, not committed.`,

  committed: (count: number, branch: string | undefined) =>
    branch === undefined ? `Committed ${files(count)}.` : `Committed ${files(count)} to ${branch}.`,
  leftOver: (count: number) =>
    count === 1
      ? "1 change is still uncommitted."
      : `${String(count)} changes are still uncommitted.`,
  notPushedYet: "The commit is on the computer until you push it.",
  done: "Done",
  createPullRequest: "Create pull request…",

  push: (remote: string) => `Push to ${remote}`,
  pushing: "Pushing…",
  pushDestination: (branch: string, remote: string) => `${branch} → ${remote}/${branch}`,
  pushed: (branch: string, remote: string) => `Pushed ${branch} to ${remote}.`,
  ahead: (count: number) => (count === 1 ? "1 commit" : `${String(count)} commits`),

  switchRow: "Switch branch…",
  switchTitle: "Switch branch",
  switchReading: "Reading local branches",
  search: "Search branches",
  localBranches: "Local branches",
  current: "current",
  heldElsewhere: "open in another folder",
  noOtherBranch: "No other local branch is free for this checkout.",
  noMatch: "No branch matches.",
  choose: "Choose a branch to switch to.",
  switchTo: (branch: string) => `Switch to ${branch}`,
  switching: "Switching…",
  switched: (branch: string) => `This thread is on ${branch}.`,
  dirtyTitle: "Uncommitted changes",
  dirtyBody:
    "This checkout has the uncommitted changes listed below. Commit them, or stash them before switching. Nothing is committed or discarded without a choice.",
  stashNote: "Stashed changes stay on the computer. Bring them back there with git stash pop.",
  moreChanges: (count: number) => `and ${String(count)} more`,
  stashAndSwitch: "Stash and switch",
  commitFirst: "Commit first",
  back: "Back to branches",
  checkoutChanged: "The checkout changed since it was read. Review it again before switching.",

  commitRefusal(refusal: MobileGitRefusal): string {
    switch (refusal.reason) {
      case "read-only":
        return READ_ONLY;
      case "approval-unavailable":
        return APPROVAL_UNAVAILABLE;
      case "cancelled":
        return "You did not confirm this step, so nothing was committed.";
      case "nothing-chosen":
        return "Tick at least one file.";
      case "conflict":
        return "Git commits nothing while a conflict is open. Settle it, then tick the file to say it is settled.";
      case "too-many-files":
        return "That is too many files for one commit from the phone. Commit on the computer.";
      case "identity-missing":
        return "Commit needs an identity: set your name and email in Settings → General on the computer, or add user.name and user.email to the checkout.";
      case "index-locked":
        return "Another Git command is using this checkout. Try again when it has finished.";
      case "branch-exists":
        return "A branch with that name already exists. Choose another name. Nothing was changed.";
      case "invalid-branch":
        return "Git does not accept that branch name. Nothing was changed.";
      case "no-commit-yet":
        return "This checkout has no commit yet, so a branch cannot start from one. Commit here first.";
      case "update-needed":
        return "Octant on the computer needs an update before the phone can make a branch. Nothing was changed.";
      case "unconfirmed":
        return `${NO_ANSWER} Check the list below before you commit again.`;
      case "failed":
        return refusal.detail === undefined
          ? "The commit did not go through."
          : `The commit did not go through. ${refusal.detail}`;
    }
  },

  pushRefusal(refusal: PushRefusal): string {
    switch (refusal.reason) {
      case "read-only":
        return READ_ONLY;
      case "approval-unavailable":
        return APPROVAL_UNAVAILABLE;
      case "cancelled":
        return "You did not confirm the push, so nothing was pushed.";
      case "no-branch":
        return "This checkout is not on a branch, so there is nothing to push.";
      case "no-remote":
        return "This repository has no remote to push to.";
      case "branch-moved":
        return "This thread is on another branch now, so nothing was pushed.";
      case "changed":
        return "The checkout changed while pushing, so nothing was pushed. Try again.";
      case "unconfirmed":
        return "The push may have reached the remote: the connection ended before Git confirmed it. Check the remote branch before you push again.";
      case "failed":
        return refusal.detail === undefined
          ? "The push did not go through."
          : `The push did not go through. ${refusal.detail}`;
    }
  },

  switchRefusal(refusal: SwitchRefusal): string {
    switch (refusal.reason) {
      case "read-only":
        return READ_ONLY;
      case "approval-unavailable":
        return APPROVAL_UNAVAILABLE;
      case "cancelled":
        return "You did not confirm the switch, so nothing was changed.";
      case "held-elsewhere":
        return "Another folder has that branch open, and Git lets only one hold it.";
      case "no-branch":
        return "That branch is no longer there.";
      case "unconfirmed":
        return `${NO_ANSWER} The branch may have changed. The list has been read again.`;
      case "failed":
        return refusal.detail === undefined
          ? "The branch could not be switched."
          : `The branch could not be switched. ${refusal.detail}`;
    }
  },
} as const;
