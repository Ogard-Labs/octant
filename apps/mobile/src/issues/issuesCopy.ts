import type { IssueActionRefusal } from "@octant/contracts/issue-actions";
import type { GithubCatalogueUnavailableReason } from "@octant/contracts";

type Tracker = "github" | "linear";

/** Every word of the Issues list, an open issue and its answers, on one page. */
export const ISSUES_COPY = {
  // The list
  switchLabel: "Pull requests or issues",
  pullRequests: "Pull requests",
  issues: "Issues",
  search: "Search issues",
  tracker: "Issues from",
  github: "GitHub",
  linear: "Linear",
  computer: "Computers",
  state: "State",
  open: "Open",
  closed: "Closed",
  all: "All",
  repository: "Repository",
  allRepositories: "All repositories",
  workspace: "Workspace",
  team: "Team",
  allTeams: "All teams",
  clearSearch: (query: string): string => `Clear search ${query}`,
  loadMore: "Load more",
  loadingMore: "Loading more…",
  tryAgain: "Try again",
  none: "No issues match.",
  noHosts: "Pair a computer to see issues.",
  needsRepository: "Choose a repository to see its issues.",
  chooseRepository: "Choose a repository",
  offline: "This computer is out of reach. Issues are read through it.",
  offlineKept: "This computer is out of reach. This is what was read last.",
  needsFullAccess:
    "This phone cannot read issues through this computer. Pair it again with Full access on that computer.",
  stale: "GitHub could not be read just now. This is what was read last.",
  newestOnly: (repositories: number): string =>
    repositories === 1
      ? "One repository has more issues. Choose it to see them all."
      : `${repositories} repositories have more issues. Choose one to see them all.`,
  repositoryRefused: (repository: string, reason: string): string => `${repository}: ${reason}`,
  moreFailed: "Could not load more issues.",
  linearOff:
    "Linear is not connected on this computer. Connect it in Settings › Integrations on the computer.",
  linearUnavailable: "Linear issues are unavailable on this computer.",
  githubUnavailable: {
    unauthorized: "GitHub is not connected on this computer.",
    "scope-limited": "The GitHub account is missing a required scope.",
    "rate-limited": "GitHub reported a rate limit. Try again later.",
    "insecure-storage": "This computer's GitHub credential storage is insecure.",
    "external-token": "An ambient GitHub token blocks this capability.",
    "invalid-cursor": "The issue page reference expired. Refresh the list.",
    unavailable: "GitHub issues are unavailable on this computer.",
  } satisfies Readonly<Record<GithubCatalogueUnavailableReason, string>>,

  // Choosing a repository
  recentRepositories: "Recent repositories",
  repositories: "Repositories",
  searchRepositories: "Search repositories",
  noRepositories: "No repositories match.",
  moreRepositories: "Search to find more repositories.",

  // An open issue
  selectTitle: "Select an issue to read it",
  selectBody: "Its text, comments and your answers open here.",
  refresh: "Refresh issue",
  openedBy: (author: string, when: string): string => `${author} · opened ${when}`,
  noAssignee: "No assignee",
  closedAs: {
    completed: "Closed as completed",
    "not-planned": "Closed as not planned",
    duplicate: "Closed as duplicate",
  },
  startThread: "Start a thread",
  openOn: (tracker: Tracker): string =>
    tracker === "github" ? "Open on GitHub" : "Open in Linear",
  copyLink: "Copy link",
  linkCopied: "Link copied",
  description: "Description",
  noDescription: "No description.",
  descriptionCut: (tracker: Tracker): string =>
    tracker === "github"
      ? "Body truncated. Open on GitHub for the rest."
      : "Description truncated. Open in Linear for the rest.",
  comments: "Comments",
  noComments: "No comments.",
  commentCut: "Comment truncated.",
  olderComments: (count: number, tracker: Tracker): string =>
    `${count} older ${count === 1 ? "comment" : "comments"} on ${tracker === "github" ? "GitHub" : "Linear"}.`,
  unread: "This issue could not be read.",

  // Answers
  yourAnswer: "Your answer",
  postsAs: (account: string): string => `Posts as ${account}`,
  postsAsYou: "Posts as your Linear account",
  commentPlaceholder: "Leave a comment",
  postComment: "Post comment",
  commentTooLong: (tracker: Tracker): string =>
    `A comment on ${tracker === "github" ? "GitHub" : "Linear"} can be at most ${tracker === "github" ? 16 : 4} KB.`,
  close: "Close issue",
  closeTitle: "Close as",
  closeReasons: { completed: "Completed", "not-planned": "Not planned" },
  closeHelp: {
    completed: "The work is done.",
    "not-planned": "It will not be worked on.",
  },
  reopen: "Reopen issue",
  status: "Status",
  labels: "Labels",
  assignees: "Assignees",
  assignee: "Assignee",
  noLabels: "None",
  noOffered: {
    labels: "There are no labels to choose from.",
    people: "There is nobody to assign.",
  },
  searchLabels: "Search labels",
  searchPeople: "Search people",
  noMatch: "Nothing matches.",
  nobody: "Nobody",
  save: "Save",
  tooManyChanges: (most: number): string => `Change at most ${most} at a time.`,

  // A new issue
  create: "New issue",
  title: "Title",
  body: "Description",
  bodyPlaceholder: "What is it about? Markdown works.",
  createSend: "Create issue",
  descriptionTooLong: "A description can be at most 16 KB.",
  chooseTeam: "Choose a team",
  discardTitle: "Discard this issue?",
  discardBody: "What you wrote is not saved.",
  discard: "Discard",
  keepWriting: "Keep writing",

  // What came of an answer
  sending: "Sending…",
  done: {
    comment: "Comment posted.",
    close: "Issue closed.",
    reopen: "Issue reopened.",
    "set-state": "Status changed.",
    labels: "Labels changed.",
    assignees: "Assignees changed.",
    assign: "Assignee changed.",
    create: "Issue created.",
  },
  unconfirmed:
    "Octant could not tell whether this went through. Look at the issue before you try again.",
  createUnconfirmed:
    "Octant could not tell whether the issue was created. Look in the list before you try again.",
  noAnswer: "No answer from the computer. Try again: it will not be sent twice.",
  needsUpdate:
    "Octant on that computer is too old to answer issues from here. Update it there first.",
  actionsNeedFullAccess:
    "This phone may not answer issues on this computer. Pair it again with Full access on that computer.",
  actionsUnread: "What you can do here could not be read.",
  actionsPaused: (tracker: Tracker): string =>
    `${tracker === "github" ? "GitHub" : "Linear"} asks for a pause. Try again later.`,
  rateLimited: (tracker: Tracker): string =>
    `${tracker === "github" ? "GitHub" : "Linear"} asks for a pause. Nothing was changed. Try again later.`,
  unavailable: (tracker: Tracker): string =>
    `${tracker === "github" ? "GitHub" : "Linear"} did not answer. Nothing was changed.`,
  archived: "This repository is archived, so nothing can be changed.",
  locked: "This conversation is locked. Only people with write access can comment.",
  mayNotTriage: "This account may not change labels or assignees here.",
  linearReadOnly:
    "Linear lets Octant read only. Reconnect Linear in Settings › Integrations on the computer to allow updates.",
  refusal: (reason: IssueActionRefusal, tracker: Tracker): string => {
    switch (reason) {
      case "not-authorized":
        return ISSUES_COPY.actionsNeedFullAccess;
      case "not-connected":
        return tracker === "github"
          ? "GitHub is not signed in on this computer. Sign in there with gh auth login."
          : ISSUES_COPY.linearOff;
      case "missing-scope":
        return ISSUES_COPY.linearReadOnly;
      case "missing-permission":
        return `The ${tracker === "github" ? "GitHub" : "Linear"} account on this computer may not do this here.`;
      case "not-found":
        return "The issue or repository could not be found with the account on this computer.";
      case "archived":
        return tracker === "github"
          ? ISSUES_COPY.archived
          : "This issue is archived, so nothing can be changed.";
      case "locked":
        return ISSUES_COPY.locked;
      case "issues-disabled":
        return "This repository has issues turned off.";
      case "pull-request":
        return "That number is a pull request, not an issue.";
      case "not-open":
        return "The issue is already closed.";
      case "not-closed":
        return "The issue is already open.";
      case "label-not-found":
        return "A chosen label no longer exists.";
      case "assignee-not-found":
        return "That person cannot be assigned here.";
      case "state-not-found":
        return "That status no longer exists for this team.";
      case "request-reused":
        return "This answer was already used for something else. Try again.";
    }
  },

  /** On the New thread page, and removed there. */
  sourceLabel: (reference: string): string => `Issue ${reference}`,
} as const;
