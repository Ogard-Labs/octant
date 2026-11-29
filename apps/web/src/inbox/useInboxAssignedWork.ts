import type { GithubAssignedWorkItem, GithubCatalogueReadResponse } from "@octant/contracts";
import type { LinearIssueRow } from "@octant/contracts/linear-issues";
import { useCallback, useEffect, useMemo, useState } from "react";
import { unseenAssignedItemCount } from "./inboxModel";
import { useSeenInboxKeys } from "./inboxSeen";
import type { AssignedLinearIssuesList } from "./loadAssignedLinearIssues";

export interface InboxAssignedWork {
  /** The GitHub read the Inbox page uses; every answer also updates the count. */
  readonly loadGithub: () => Promise<GithubCatalogueReadResponse>;
  /** The Linear read the Inbox page uses; every answer also updates the count. */
  readonly loadLinear: () => Promise<AssignedLinearIssuesList>;
  /** GitHub and Linear rows the Inbox shows with an unseen dot. */
  readonly unseenCount: number;
}

/**
 * The assigned GitHub and Linear work behind the rail's Inbox count. The rail
 * once counted only threads, so it read "Inbox, 0" over a page of unseen
 * GitHub rows. One read when the window starts gives the count before the
 * Inbox has been opened; the Inbox's own reads and Refresh keep it current, and
 * the seen set is the one the page's dots read. A failed read leaves the last
 * answer in place.
 */
export function useInboxAssignedWork(source: {
  readonly loadGithub: () => Promise<GithubCatalogueReadResponse>;
  readonly loadLinear: () => Promise<AssignedLinearIssuesList>;
  /** The Inbox lists GitHub only when this window may read it; so does the count. */
  readonly githubAvailable: boolean;
  /** The Inbox lists Linear only when a Linear account is ready; so does the count. */
  readonly linearAvailable: boolean;
}): InboxAssignedWork {
  const { loadGithub, loadLinear, githubAvailable, linearAvailable } = source;
  const [github, setGithub] = useState<ReadonlyArray<GithubAssignedWorkItem>>([]);
  const [linear, setLinear] = useState<ReadonlyArray<LinearIssueRow>>([]);
  const seen = useSeenInboxKeys();

  const readGithub = useCallback(async () => {
    const response = await loadGithub();
    if (response.kind === "assigned-work") setGithub(response.page.items);
    return response;
  }, [loadGithub]);
  const readLinear = useCallback(async () => {
    const page = await loadLinear();
    setLinear(page.rows);
    return page;
  }, [loadLinear]);

  useEffect(() => {
    if (githubAvailable) readGithub().catch(() => undefined);
  }, [githubAvailable, readGithub]);
  useEffect(() => {
    if (linearAvailable) readLinear().catch(() => undefined);
  }, [linearAvailable, readLinear]);

  const unseenCount = useMemo(
    () =>
      unseenAssignedItemCount(
        githubAvailable ? github : [],
        linearAvailable ? linear : [],
        seen,
      ),
    [github, githubAvailable, linear, linearAvailable, seen],
  );
  return { loadGithub: readGithub, loadLinear: readLinear, unseenCount };
}
