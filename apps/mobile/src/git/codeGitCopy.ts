import type {
  MobileCommitChangeKind,
  MobileGitRefusal,
  MobilePushOutcome,
  MobileSwitchOutcome,
} from "@octant/client-runtime";
import { t, tShared } from "../language/translate";

const files = (count: number) => (count === 1 ? t("1 file") : t`${String(count)} files`);

const APPROVAL_UNAVAILABLE = t(
  "This thread asks before each step, and this phone cannot confirm it. Use Octant on the computer.",
);
const READ_ONLY = t("Plan access is read-only, so nothing was changed.");
const NO_ANSWER = t("The connection ended before the computer answered.");

const CHANGE_WORDS: Readonly<Record<MobileCommitChangeKind, string>> = {
  conflict: t("conflict"),
  new: t("new"),
  deleted: t("deleted"),
  changed: t("changed"),
  renamed: t("renamed"),
};

type PushRefusal = Extract<MobilePushOutcome, { readonly status: "refused" }>;
type SwitchRefusal = Extract<MobileSwitchOutcome, { readonly status: "refused" }>;

/** Every word of committing, pushing and switching branch on the phone. */
export const CODE_GIT_COPY = {
  section: t("Git"),
  uncommitted: (count: number) =>
    count === 0
      ? t("Nothing to commit")
      : count === 1
        ? t("1 changed file")
        : t`${String(count)} changed files`,
  /** The count beside Commit, short enough for the narrow column on a tablet. */
  commitCount: (count: number) =>
    count === 0 ? t("No changes") : count === 1 ? t("1 file") : t`${String(count)} files`,

  commitRow: t("Commit…"),
  commitTitle: t("Commit"),
  reading: t("Reading changes"),
  readAgain: t("Read again"),
  nothingToCommit: t("Nothing to commit. The working folder matches the last commit."),
  messageLabel: t("Commit message"),
  messagePlaceholder: t("Describe the change"),
  suggest: t("Suggest"),
  suggestLabel: t("Suggest a commit message"),
  drafting: t("Drafting…"),
  suggestNote: t("Suggest reads the ticked files and stages them first."),
  noDraft: t("No commit message was drafted. Write one yourself."),
  asksFirst: t(
    "This thread asks before each step, so you confirm staging and the commit separately.",
  ),
  branchLabel: t("Branch"),
  onBranch: (branch: string) => t`On ${branch}`,
  detached: t("Not on a branch"),
  onNewBranch: t("On a new branch"),
  onNewBranchDetail: t("Your uncommitted changes come along"),
  newBranchLabel: t("New branch name"),
  newBranchPlaceholder: t("feature/short-name"),
  newBranchInvalid: t(
    "Use letters, numbers, dots, dashes, underscores and slashes, with no spaces.",
  ),
  included: (count: number) => (count === 0 ? t("None included") : t`${String(count)} included`),
  includeAll: t("Include every file"),
  leaveAllOut: t("Leave every file out"),
  showMore: (count: number) => t`Show ${String(count)} more`,
  change: (kind: MobileCommitChangeKind) => CHANGE_WORDS[kind],
  renamedFrom: (path: string) => t`renamed from ${path}`,
  rowLabel: (path: string, change: string) => `${path}, ${change}`,
  openDiff: (path: string) => t`Show changes in ${path}`,
  allFiles: t("All files"),
  diffUpdate: t("Update Octant on the computer to read this file."),
  diffCut: t("This file’s diff was cut at 256 KiB. Later lines are missing."),
  binary: t("Binary file"),
  commitButton: (count: number) => (count === 0 ? t("Commit") : t`Commit ${files(count)}`),
  committing: t("Committing…"),
  needsFiles: t("Tick at least one file."),
  needsMessage: t("Write a commit message."),
  needsBranch: t("Name the new branch."),
  conflictLeftOut: t(
    "Git commits nothing while a conflict is open. Settle it, then tick the file to say it is settled.",
  ),

  changedMeanwhile: t("The files changed since this list was read, so nothing was committed."),
  appeared: (count: number) =>
    count === 1
      ? t("1 new change is listed and left out. Tick it to include it.")
      : t`${String(count)} new changes are listed and left out. Tick them to include them.`,
  lookAgain: t("Look through the list and commit again."),
  branchMade: (branch: string) =>
    t`The branch ${branch} was made and this thread is on it. Your changes are still there, not committed.`,

  committed: (count: number, branch: string | undefined) =>
    branch === undefined
      ? t`Committed ${files(count)}.`
      : t`Committed ${files(count)} to ${branch}.`,
  leftOver: (count: number) =>
    count === 1
      ? t("1 change is still uncommitted.")
      : t`${String(count)} changes are still uncommitted.`,
  notPushedYet: t("The commit is on the computer until you push it."),
  done: t("Done"),
  createPullRequest: t("Create pull request…"),

  push: (remote: string) => t`Push to ${remote}`,
  pushing: t("Pushing…"),
  pushDestination: (branch: string, remote: string) => `${branch} → ${remote}/${branch}`,
  pushed: (branch: string, remote: string) => t`Pushed ${branch} to ${remote}.`,
  ahead: (count: number) => (count === 1 ? t("1 commit") : t`${String(count)} commits`),

  switchRow: t("Switch branch…"),
  switchTitle: t("Switch branch"),
  switchReading: t("Reading local branches"),
  search: t("Search branches"),
  localBranches: t("Local branches"),
  current: t("current"),
  heldElsewhere: t("open in another folder"),
  noOtherBranch: t("No other local branch is free for this checkout."),
  noMatch: t("No branch matches."),
  choose: t("Choose a branch to switch to."),
  switchTo: (branch: string) => t`Switch to ${branch}`,
  switching: t("Switching…"),
  switched: (branch: string) => t`This thread is on ${branch}.`,
  dirtyTitle: t("Uncommitted changes"),
  dirtyBody: t(
    "This checkout has the uncommitted changes listed below. Commit them, or stash them before switching. Nothing is committed or discarded without a choice.",
  ),
  stashNote: t("Stashed changes stay on the computer. Bring them back there with git stash pop."),
  moreChanges: (count: number) => t`and ${String(count)} more`,
  stashAndSwitch: t("Stash and switch"),
  commitFirst: t("Commit first"),
  back: t("Back to branches"),
  checkoutChanged: t("The checkout changed since it was read. Review it again before switching."),

  commitRefusal(refusal: MobileGitRefusal): string {
    switch (refusal.reason) {
      case "read-only":
        return READ_ONLY;
      case "approval-unavailable":
        return APPROVAL_UNAVAILABLE;
      case "cancelled":
        return t("You did not confirm this step, so nothing was committed.");
      case "nothing-chosen":
        return t("Tick at least one file.");
      case "conflict":
        return t(
          "Git commits nothing while a conflict is open. Settle it, then tick the file to say it is settled.",
        );
      case "too-many-files":
        return t("That is too many files for one commit from the phone. Commit on the computer.");
      case "identity-missing":
        return t(
          "Commit needs an identity: set your name and email in Settings → General on the computer, or add user.name and user.email to the checkout.",
        );
      case "index-locked":
        return t("Another Git command is using this checkout. Try again when it has finished.");
      case "branch-exists":
        return t(
          "A branch with that name already exists. Choose another name. Nothing was changed.",
        );
      case "invalid-branch":
        return t("Git does not accept that branch name. Nothing was changed.");
      case "no-commit-yet":
        return t(
          "This checkout has no commit yet, so a branch cannot start from one. Commit here first.",
        );
      case "update-needed":
        return t(
          "Octant on the computer needs an update before the phone can make a branch. Nothing was changed.",
        );
      case "unconfirmed":
        return t`${NO_ANSWER} Check the list below before you commit again.`;
      case "failed":
        return refusal.detail === undefined
          ? t("The commit did not go through.")
          : t`The commit did not go through. ${tShared(refusal.detail)}`;
    }
  },

  pushRefusal(refusal: PushRefusal): string {
    switch (refusal.reason) {
      case "read-only":
        return READ_ONLY;
      case "approval-unavailable":
        return APPROVAL_UNAVAILABLE;
      case "cancelled":
        return t("You did not confirm the push, so nothing was pushed.");
      case "no-branch":
        return t("This checkout is not on a branch, so there is nothing to push.");
      case "no-remote":
        return t("This repository has no remote to push to.");
      case "branch-moved":
        return t("This thread is on another branch now, so nothing was pushed.");
      case "changed":
        return t(
          "Nothing was pushed. Check the updated branch, destination and revision before pushing again.",
        );
      case "unconfirmed":
        return t(
          "The push may have reached the remote: the connection ended before Git confirmed it. Check the remote branch before you push again.",
        );
      case "failed":
        return refusal.detail === undefined
          ? t("The push did not go through.")
          : t`The push did not go through. ${tShared(refusal.detail)}`;
    }
  },

  switchRefusal(refusal: SwitchRefusal): string {
    switch (refusal.reason) {
      case "read-only":
        return READ_ONLY;
      case "approval-unavailable":
        return APPROVAL_UNAVAILABLE;
      case "cancelled":
        return t("You did not confirm the switch, so nothing was changed.");
      case "held-elsewhere":
        return t("Another folder has that branch open, and Git lets only one hold it.");
      case "no-branch":
        return t("That branch is no longer there.");
      case "unconfirmed":
        return t`${NO_ANSWER} The branch may have changed. The list has been read again.`;
      case "failed":
        return refusal.detail === undefined
          ? t("The branch could not be switched.")
          : t`The branch could not be switched. ${tShared(refusal.detail)}`;
    }
  },
} as const;
