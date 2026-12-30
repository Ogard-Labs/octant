import {
  MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_LINE_COMMENTS,
  type CodeProjectPullRequestReviewLineComment,
} from "@octant/contracts";
import { useCallback, useState } from "react";
import { useLiveComposerDraft } from "../composer/liveComposerDrafts";

/**
 * A line comment the person drafted for GitHub. It belongs to the head it was
 * written against: GitHub anchors a line comment to a commit, so a draft on an
 * older head is shown as outdated and never sent.
 */
export interface PullRequestLineDraft {
  readonly id: string;
  readonly headSha: string;
  readonly path: string;
  readonly side: "LEFT" | "RIGHT";
  readonly line: number;
  readonly startLine?: number;
  readonly excerpt: string;
  readonly body: string;
}

export const MAX_PULL_REQUEST_LINE_DRAFTS = MAX_CODE_PROJECT_PULL_REQUEST_REVIEW_LINE_COMMENTS;
const LINE_DRAFTS_PREFIX = "octant.pullRequests.lineDrafts.v1:";

export function pullRequestLineDraftsKey(repository: string, number: number): string {
  return `${LINE_DRAFTS_PREFIX}${repository}#${String(number)}`;
}

/** The comments of one review, in the order the person drafted them. */
export function reviewLineComments(
  drafts: ReadonlyArray<PullRequestLineDraft>,
  headSha: string,
): ReadonlyArray<CodeProjectPullRequestReviewLineComment> {
  return drafts
    .filter((draft) => draft.headSha === headSha)
    .map((draft) => ({
      path: draft.path,
      side: draft.side,
      line: draft.line,
      ...(draft.startLine === undefined ? {} : { startLine: draft.startLine }),
      body: draft.body,
    }));
}

function isDraft(value: unknown): value is PullRequestLineDraft {
  if (typeof value !== "object" || value === null) return false;
  const draft: Record<string, unknown> = { ...value };
  return (
    typeof draft["id"] === "string" &&
    typeof draft["headSha"] === "string" &&
    typeof draft["path"] === "string" &&
    (draft["side"] === "LEFT" || draft["side"] === "RIGHT") &&
    typeof draft["line"] === "number" &&
    (draft["startLine"] === undefined || typeof draft["startLine"] === "number") &&
    typeof draft["excerpt"] === "string" &&
    typeof draft["body"] === "string"
  );
}

function readDrafts(key: string): ReadonlyArray<PullRequestLineDraft> {
  try {
    const parsed: unknown = JSON.parse(globalThis.sessionStorage?.getItem(key) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter(isDraft) : [];
  } catch {
    return [];
  }
}

/** A replacement window loses this tab's GitHub and GitLab reviews, even on older heads. */
export function hasStoredPullRequestLineDrafts(): boolean {
  try {
    const storage = globalThis.sessionStorage;
    if (storage === undefined) return false;
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(LINE_DRAFTS_PREFIX) && readDrafts(key).length > 0) return true;
    }
  } catch {
    // A blocked store still has the open review's live draft check.
  }
  return false;
}

function writeDrafts(key: string, drafts: ReadonlyArray<PullRequestLineDraft>): void {
  try {
    if (drafts.length === 0) globalThis.sessionStorage?.removeItem(key);
    else globalThis.sessionStorage?.setItem(key, JSON.stringify(drafts));
  } catch {
    // Storage can be full or blocked; the drafts then last as long as the page does.
  }
}

/**
 * GitHub line-comment drafts for one pull request, kept in this window's
 * session storage so they survive a re-read but never leave the window until
 * the person submits the review.
 */
export function usePullRequestLineDrafts(key: string) {
  const [state, setState] = useState(() => ({ key, drafts: readDrafts(key) }));
  const current = state.key === key ? state.drafts : readDrafts(key);
  useLiveComposerDraft(current.length > 0);
  if (state.key !== key) setState({ key, drafts: current });

  const update = useCallback(
    (
      change: (drafts: ReadonlyArray<PullRequestLineDraft>) => ReadonlyArray<PullRequestLineDraft>,
    ) =>
      setState((previous) => {
        const drafts = change(previous.key === key ? previous.drafts : readDrafts(key));
        writeDrafts(key, drafts);
        return { key, drafts };
      }),
    [key],
  );
  const add = useCallback(
    (draft: PullRequestLineDraft) =>
      update((drafts) =>
        // Outdated drafts are never sent, so only the head's own drafts fill a review.
        drafts.filter((entry) => entry.headSha === draft.headSha).length >=
        MAX_PULL_REQUEST_LINE_DRAFTS
          ? drafts
          : [...drafts, draft],
      ),
    [update],
  );
  const remove = useCallback(
    (id: string) => update((drafts) => drafts.filter((draft) => draft.id !== id)),
    [update],
  );
  /**
   * Drops the drafts a submitted review carried. Drafts added while it was on
   * its way, and those on other heads, stay.
   */
  const removeSent = useCallback(
    (ids: ReadonlyArray<string>) =>
      update((drafts) => drafts.filter((draft) => !ids.includes(draft.id))),
    [update],
  );
  return { drafts: current, add, remove, removeSent };
}
