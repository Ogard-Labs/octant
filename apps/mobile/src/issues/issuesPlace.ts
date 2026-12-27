import { useSyncExternalStore } from "react";
import type { IssueRepository } from "./issueList";
import type { IssueTracker } from "./issuePresentation";

/** What the Issues list shows; kept while the app runs, so leaving it changes nothing. */
export interface IssueListChoice {
  readonly tracker: IssueTracker;
  readonly hostId: string | undefined;
  readonly state: "open" | "closed" | "all";
  /** One repository; absent is the recent ones together. */
  readonly repository: IssueRepository | undefined;
  /** Which Linear workspace, by its place in the computer's list. */
  readonly accountRef: string | undefined;
  readonly teamId: string | undefined;
}

export interface IssuesPlace {
  /** What the Pull requests place lists. */
  readonly list: "pulls" | "issues";
  readonly choice: IssueListChoice;
  /** Counts up when an answer changed an issue, so a list beside it reads again. */
  readonly changes: number;
}

const FIRST: IssuesPlace = {
  list: "pulls",
  choice: {
    tracker: "github",
    hostId: undefined,
    state: "open",
    repository: undefined,
    accountRef: undefined,
    teamId: undefined,
  },
  changes: 0,
};

let place = FIRST;
const listeners = new Set<() => void>();

function keep(next: IssuesPlace): void {
  place = next;
  for (const listener of listeners) listener();
}

export const issuesPlace = {
  read: (): IssuesPlace => place,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  show: (list: IssuesPlace["list"]) => {
    if (place.list !== list) keep({ ...place, list });
  },
  /** Another computer or workspace has other repositories and teams. */
  choose: (patch: Partial<IssueListChoice>) => {
    const { choice } = place;
    const elsewhere = patch.hostId !== undefined && patch.hostId !== choice.hostId;
    keep({
      ...place,
      choice: {
        ...choice,
        ...(elsewhere ? { repository: undefined, accountRef: undefined, teamId: undefined } : {}),
        ...("accountRef" in patch && patch.accountRef !== choice.accountRef
          ? { teamId: undefined }
          : {}),
        ...patch,
      },
    });
  },
  changed: () => keep({ ...place, changes: place.changes + 1 }),
  reset: () => keep(FIRST),
};

export function useIssuesPlace(): IssuesPlace {
  return useSyncExternalStore(issuesPlace.subscribe, issuesPlace.read, issuesPlace.read);
}
