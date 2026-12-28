import type { IssueActionRefusal } from "@octant/contracts/issue-actions";
import type { GithubCatalogueUnavailableReason } from "@octant/contracts";
import { t, tSense } from "../language/translate";

type Tracker = "github" | "linear";

/** Every word of the Issues list, an open issue and its answers, on one page. */
export const ISSUES_COPY = {
  // The list
  switchLabel: t("Switch between pull requests and issues"),
  pullRequests: t("Pull requests"),
  issues: t("Issues"),
  search: t("Search issues"),
  tracker: t("Issues from"),
  github: t("GitHub"),
  linear: t("Linear"),
  computer: t("Computers"),
  state: t("State"),
  open: tSense("Open", "state"),
  closed: t("Closed"),
  all: t("All"),
  repository: t("Repository"),
  allRepositories: t("All repositories"),
  workspace: t("Workspace"),
  team: t("Team"),
  allTeams: t("All teams"),
  clearSearch: (query: string): string => t`Clear search ${query}`,
  loadMore: t("Load more"),
  loadingMore: t("Loading more…"),
  tryAgain: t("Try again"),
  none: t("No issues match."),
  noHosts: t("Pair a computer to see issues."),
  needsRepository: t("Choose a repository to see its issues."),
  chooseRepository: t("Choose a repository"),
  offline: t("This computer is out of reach. Issues are read through it."),
  offlineKept: t("This computer is out of reach. This is what was read last."),
  needsFullAccess: t(
    "This phone cannot read issues through this computer. Pair it again with Full access on that computer.",
  ),
  stale: t("GitHub could not be read just now. This is what was read last."),
  newestOnly: (repositories: number): string =>
    repositories === 1
      ? t("One repository has more issues. Choose it to see them all.")
      : t`${repositories} repositories have more issues. Choose one to see them all.`,
  repositoryRefused: (repository: string, reason: string): string => `${repository}: ${reason}`,
  moreFailed: t("Could not load more issues."),
  linearOff: t(
    "Linear is not connected on this computer. Connect it in Settings › Integrations on the computer.",
  ),
  linearUnavailable: t("Linear issues are unavailable on this computer."),
  githubUnavailable: {
    unauthorized: t("GitHub is not connected on this computer."),
    "scope-limited": t("The GitHub account is missing a required scope."),
    "rate-limited": t("GitHub reported a rate limit. Try again later."),
    "insecure-storage": t("This computer's GitHub credential storage is insecure."),
    "external-token": t("An ambient GitHub token blocks this capability."),
    "invalid-cursor": t("The issue page reference expired. Refresh the list."),
    unavailable: t("GitHub issues are unavailable on this computer."),
  } satisfies Readonly<Record<GithubCatalogueUnavailableReason, string>>,

  // Choosing a repository
  recentRepositories: t("Recent repositories"),
  repositories: t("Repositories"),
  searchRepositories: t("Search repositories"),
  noRepositories: t("No repositories match."),
  moreRepositories: t("Search to find more repositories."),

  // An open issue
  selectTitle: t("Select an issue to read it"),
  selectBody: t("Its text, comments and your answers open here."),
  refresh: t("Refresh issue"),
  openedBy: (author: string, when: string): string => t`${author} · opened ${when}`,
  noAssignee: t("No assignee"),
  closedAs: {
    completed: t("Closed as completed"),
    "not-planned": t("Closed as not planned"),
    duplicate: t("Closed as duplicate"),
  },
  startThread: t("Start a thread"),
  openOn: (tracker: Tracker): string =>
    tracker === "github" ? t("Open on GitHub") : t("Open in Linear"),
  copyLink: t("Copy link"),
  linkCopied: t("Link copied"),
  description: t("Description"),
  noDescription: t("No description."),
  descriptionCut: (tracker: Tracker): string =>
    tracker === "github"
      ? t("Body truncated. Open on GitHub for the rest.")
      : t("Description truncated. Open in Linear for the rest."),
  comments: t("Comments"),
  noComments: t("No comments."),
  commentCut: t("Comment truncated."),
  olderComments: (count: number, tracker: Tracker): string =>
    count === 1
      ? tracker === "github"
        ? t`${count} older comment on GitHub.`
        : t`${count} older comment on Linear.`
      : tracker === "github"
        ? t`${count} older comments on GitHub.`
        : t`${count} older comments on Linear.`,
  unread: t("This issue could not be read."),

  // Answers
  yourAnswer: t("Your answer"),
  postsAs: (account: string): string => t`Posts as ${account}`,
  postsAsYou: t("Posts as your Linear account"),
  commentPlaceholder: t("Leave a comment"),
  postComment: t("Post comment"),
  commentTooLong: (tracker: Tracker): string =>
    tracker === "github"
      ? t`A comment on GitHub can be at most ${16} KB.`
      : t`A comment on Linear can be at most ${4} KB.`,
  close: t("Close issue"),
  closeTitle: t("Close as"),
  closeReasons: { completed: t("Completed"), "not-planned": t("Not planned") },
  closeHelp: {
    completed: t("The work is done."),
    "not-planned": t("It will not be worked on."),
  },
  reopen: t("Reopen issue"),
  status: t("Status"),
  labels: t("Labels"),
  assignees: t("Assignees"),
  assignee: t("Assignee"),
  noLabels: t("None"),
  noOffered: {
    labels: t("There are no labels to choose from."),
    people: t("There is nobody to assign."),
  },
  searchLabels: t("Search labels"),
  searchPeople: t("Search people"),
  noMatch: t("Nothing matches."),
  nobody: t("Nobody"),
  save: t("Save"),
  tooManyChanges: (most: number): string => t`Change at most ${most} at a time.`,

  // A new issue
  create: t("New issue"),
  title: t("Title"),
  body: t("Description"),
  bodyPlaceholder: t("What is it about? Markdown works."),
  createSend: t("Create issue"),
  descriptionTooLong: t("A description can be at most 16 KB."),
  chooseTeam: t("Choose a team"),
  discardTitle: t("Discard this issue?"),
  discardBody: t("What you wrote is not saved."),
  discard: t("Discard"),
  keepWriting: t("Keep writing"),

  // What came of an answer
  sending: t("Sending…"),
  done: {
    comment: t("Comment posted."),
    close: t("Issue closed."),
    reopen: t("Issue reopened."),
    "set-state": t("Status changed."),
    labels: t("Labels changed."),
    assignees: t("Assignees changed."),
    assign: t("Assignee changed."),
    create: t("Issue created."),
  },
  unconfirmed: t(
    "Octant could not tell whether this went through. Look at the issue before you try again.",
  ),
  createUnconfirmed: t(
    "Octant could not tell whether the issue was created. Look in the list before you try again.",
  ),
  noAnswer: t("No answer from the computer. Try again: it will not be sent twice."),
  needsUpdate: t(
    "Octant on that computer is too old to answer issues from here. Update it there first.",
  ),
  actionsNeedFullAccess: t(
    "This phone may not answer issues on this computer. Pair it again with Full access on that computer.",
  ),
  actionsUnread: t("What you can do here could not be read."),
  actionsPaused: (tracker: Tracker): string =>
    tracker === "github"
      ? t`GitHub asks for a pause. Try again later.`
      : t`Linear asks for a pause. Try again later.`,
  rateLimited: (tracker: Tracker): string =>
    tracker === "github"
      ? t`GitHub asks for a pause. Nothing was changed. Try again later.`
      : t`Linear asks for a pause. Nothing was changed. Try again later.`,
  unavailable: (tracker: Tracker): string =>
    tracker === "github"
      ? t`GitHub did not answer. Nothing was changed.`
      : t`Linear did not answer. Nothing was changed.`,
  archived: t("This repository is archived, so nothing can be changed."),
  locked: t("This conversation is locked. Only people with write access can comment."),
  mayNotTriage: t("This account may not change labels or assignees here."),
  linearReadOnly: t(
    "Linear lets Octant read only. Reconnect Linear in Settings › Integrations on the computer to allow updates.",
  ),
  refusal: (reason: IssueActionRefusal, tracker: Tracker): string => {
    switch (reason) {
      case "not-authorized":
        return ISSUES_COPY.actionsNeedFullAccess;
      case "not-connected":
        return tracker === "github"
          ? t("GitHub is not signed in on this computer. Sign in there with gh auth login.")
          : ISSUES_COPY.linearOff;
      case "missing-scope":
        return ISSUES_COPY.linearReadOnly;
      case "missing-permission":
        return tracker === "github"
          ? t`The GitHub account on this computer may not do this here.`
          : t`The Linear account on this computer may not do this here.`;
      case "not-found":
        return t("The issue or repository could not be found with the account on this computer.");
      case "archived":
        return tracker === "github"
          ? ISSUES_COPY.archived
          : t("This issue is archived, so nothing can be changed.");
      case "locked":
        return ISSUES_COPY.locked;
      case "issues-disabled":
        return t("This repository has issues turned off.");
      case "pull-request":
        return t("That number is a pull request, not an issue.");
      case "not-open":
        return t("The issue is already closed.");
      case "not-closed":
        return t("The issue is already open.");
      case "label-not-found":
        return t("A chosen label no longer exists.");
      case "assignee-not-found":
        return t("That person cannot be assigned here.");
      case "state-not-found":
        return t("That status no longer exists for this team.");
      case "request-reused":
        return t("This answer was already used for something else. Try again.");
    }
  },

  /** On the New thread page, and removed there. */
  sourceLabel: (reference: string): string => t`Issue ${reference}`,
} as const;
