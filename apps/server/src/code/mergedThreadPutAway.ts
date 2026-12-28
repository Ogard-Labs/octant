import type { ThreadWithCheckout, ThreadId } from "@octant/contracts";
import {
  recordCoversPullRequest,
  type MergedPullRequest,
  type MergedThreadPutAwayOutcome,
} from "./checkoutThreadService";
import type {
  CheckoutThreadOwnPullRequest,
  CheckoutThreadMetadataService,
} from "./checkoutThreadMetadataService";
import { splitRepositoryName } from "./pullRequestLinkService";

/**
 * How often the host looks for checkout threads whose pull request merged. The
 * evidence is already cached (the Pull requests refresh, the pull-request
 * watch and the thread's own operations), so a shorter wait finds nothing new.
 */
export const MERGED_THREAD_PUT_AWAY_INTERVAL_MS = 2 * 60 * 1_000;

/** As many merged pull requests as a thread records; matches its contract bound. */
export const MAX_RECORDED_MERGES = 32;

/** Threads looked at between yields to the event loop, as in the archive sweep. */
const MERGED_THREAD_PUT_AWAY_BATCH = 25;

export type { MergedPullRequest };

/**
 * Whether two merged pull requests are the same one in this Project, across a
 * repository rename: a recorded name is the one the host saw at the time.
 */
export type SameMergedPullRequest = (
  projectId: ThreadWithCheckout["projectId"],
  left: MergedPullRequest,
  right: MergedPullRequest,
) => boolean;

export interface MergedThreadPutAwayOptions {
  readonly threads: () => ReadonlyArray<ThreadWithCheckout>;
  readonly readThread: (threadId: string) => ThreadWithCheckout | undefined;
  readonly projectExists: (projectId: ThreadWithCheckout["projectId"]) => boolean;
  /** The board's cached-only projection: it never calls GitHub or Git. */
  readonly metadata: Pick<CheckoutThreadMetadataService, "project">;
  /**
   * The merged pull requests the Pull requests refresh cache shows as this
   * thread's own delivery (`threadDeliversPullRequest`). A merge made outside
   * Octant reaches this cache, not the thread's history.
   */
  readonly cachedMerges: (thread: ThreadWithCheckout) => ReadonlyArray<MergedPullRequest>;
  /**
   * The pull requests the cache shows closed without merging as this thread's
   * own delivery. Read only while the closed rule is on.
   */
  readonly cachedClosed: (thread: ThreadWithCheckout) => ReadonlyArray<MergedPullRequest>;
  /** Whether the cache shows an open pull request this thread delivers. */
  readonly deliversOpenPullRequest: (thread: ThreadWithCheckout) => boolean;
  /** A finished turn's decision still waiting on the person keeps the thread in view. */
  readonly decisionPending: (thread: ThreadWithCheckout) => boolean;
  readonly samePullRequest: SameMergedPullRequest;
  readonly putAway: (
    threadId: ThreadId,
    merges: ReadonlyArray<MergedPullRequest>,
    samePullRequest: (left: MergedPullRequest, right: MergedPullRequest) => boolean,
  ) => MergedThreadPutAwayOutcome;
  /**
   * The person's Settings choice, read each pass. With both rules off the pass
   * reads and writes nothing.
   */
  readonly rules: () => { readonly merge: boolean; readonly closed: boolean };
  readonly intervalMs?: number;
}

/**
 * Whether a cached pull request is what the thread delivers: one Octant's own
 * pull-request operations recorded for it, or one on its delivery branch in its
 * delivery repository. That is the repository its target names, and the one
 * those operations ran in: a server thread's target is a `local/…` placeholder,
 * which only the operation resolves. A thread is also linked to pull requests
 * its tool calls reviewed or commented on, in any of the Project's
 * repositories, and merging one of those delivers nothing here, even when it
 * shares a number or a branch name with the thread's own.
 */
export function threadDeliversPullRequest(input: {
  readonly thread: Pick<ThreadWithCheckout, "deliveryTarget" | "projectId">;
  readonly own: ReadonlyArray<CheckoutThreadOwnPullRequest>;
  readonly pullRequest: {
    readonly repositoryOwner: string;
    readonly repositoryName: string;
    readonly number: number;
    readonly headBranch: string;
  };
  readonly sameRepository: (
    projectId: ThreadWithCheckout["projectId"],
    left: { readonly owner: string; readonly name: string },
    right: { readonly owner: string; readonly name: string },
  ) => boolean;
}): boolean {
  const { thread, own, pullRequest } = input;
  const here = { owner: pullRequest.repositoryOwner, name: pullRequest.repositoryName };
  const same = (repository: { readonly owner: string; readonly name: string }) =>
    input.sameRepository(thread.projectId, repository, here);
  if (own.some((entry) => entry.number === pullRequest.number && same(entry.repository))) {
    return true;
  }
  if (pullRequest.headBranch !== thread.deliveryTarget.branchIntent) return false;
  const target = splitRepositoryName(thread.deliveryTarget.proposedBaseRepository);
  return (target !== undefined && same(target)) || own.some((entry) => same(entry.repository));
}

/**
 * Puts a checkout thread away once a pull request it delivers merged. Only a
 * merge settles a thread on its own: an opened pull request, a finished
 * investigation or a local commit is Done on the board yet still work the
 * person is likely to come back to the same day. Child work still running or
 * unread, and a decision still waiting on the person, keep it in view.
 *
 * Each candidate is re-decided by the Code service against the thread's
 * journaled record, which also remembers the pull request it was put away
 * for, so a thread taken back out of the shelf is not put away again for the
 * same merge. Passes never overlap and one failing thread does not end a pass.
 */
export class MergedThreadPutAway {
  readonly #options: MergedThreadPutAwayOptions;
  readonly #intervalMs: number;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running = false;
  #stopped = false;

  constructor(options: MergedThreadPutAwayOptions) {
    this.#options = options;
    this.#intervalMs = Math.max(options.intervalMs ?? MERGED_THREAD_PUT_AWAY_INTERVAL_MS, 1_000);
  }

  /** Runs one pass now, then one per interval. Idempotent. */
  start(): void {
    if (this.#stopped || this.#timer !== undefined || this.#running) return;
    void this.#runPassThenSchedule();
  }

  stop(): void {
    this.#stopped = true;
    if (this.#timer !== undefined) clearTimeout(this.#timer);
    this.#timer = undefined;
  }

  /** One pass over potential matches. Exposed so a test can drive it without the timer. */
  async pass(): Promise<ReadonlyArray<ThreadId>> {
    const putAway: ThreadId[] = [];
    if (!this.#anyRuleOn()) return putAway;
    const candidates = this.#options
      .threads()
      .filter((thread) => thread.lifecycle === "active" && !isCoordinator(thread));
    let examined = 0;
    for (const thread of candidates) {
      if (examined > 0 && examined % MERGED_THREAD_PUT_AWAY_BATCH === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      examined += 1;
      if (this.#stopped) return putAway;
      if (await this.#consider(thread)) putAway.push(thread.id);
    }
    return putAway;
  }

  /**
   * Looks at one thread now, by the rules of a pass, once what held it is
   * gone. An id that is no active checkout thread is left alone.
   */
  async recheck(threadId: string): Promise<void> {
    if (this.#stopped || !this.#anyRuleOn()) return;
    const thread = this.#options.readThread(threadId);
    if (thread === undefined || thread.lifecycle !== "active" || isCoordinator(thread)) return;
    await this.#consider(thread);
  }

  #anyRuleOn(): boolean {
    const rules = this.#options.rules();
    return rules.merge || rules.closed;
  }

  /** Whether the thread's merged or closed pull request put it away just now. */
  async #consider(thread: ThreadWithCheckout): Promise<boolean> {
    try {
      const merges = await this.#merges(thread);
      const same = (left: MergedPullRequest, right: MergedPullRequest) =>
        this.#options.samePullRequest(thread.projectId, left, right);
      const recorded = thread.putAwayForPullRequests ?? [];
      // Only a merge the thread was never put away for counts, whatever its
      // number: pull request numbers order creation, not merging.
      if (
        !merges.some(
          (merge) => !recorded.some((known) => recordCoversPullRequest(known, merge, same)),
        )
      ) {
        return false;
      }
      if (this.#options.decisionPending(thread)) return false;
      return this.#options.putAway(thread.id, merges, same).status === "put-away";
    } catch {
      // A version race means the thread changed under the look, and the next
      // pass re-decides it; any other failure is this thread's alone.
      return false;
    }
  }

  /**
   * Every merged pull request linked to the thread, from the thread's own
   * delivery evidence and the refresh cache; none while child work the thread
   * started is still running or its result is unread. All of them are
   * recorded when the thread is put away, so one that a cache drops and
   * another still shows (a GitHub sign-out clears the refresh cache) never
   * reads as new.
   */
  async #merges(thread: ThreadWithCheckout): Promise<ReadonlyArray<MergedPullRequest>> {
    const rules = this.#options.rules();
    const view = await this.#options.metadata.project([
      { thread, projectProjectionPresent: this.#options.projectExists(thread.projectId) },
    ]);
    const metadata = view.threads[0];
    if (metadata === undefined) return [];
    if (metadata.childAgents.active > 0 || metadata.childAgents.unacknowledgedResults > 0) {
      return [];
    }
    const linked = metadata.linkedPullRequest;
    // A pull request that closed unmerged settles a thread only when it
    // delivers no other open one: an agent often closes a pull request to
    // replace it, and the thread is still working on the replacement.
    const closed =
      rules.closed &&
      !this.#options.deliversOpenPullRequest(thread) &&
      !(linked.kind === "linked" && linked.state === "open" && linked.matchesDeliveryBranch)
        ? [
            ...(linked.kind === "linked" &&
            linked.state === "closed" &&
            linked.matchesDeliveryBranch
              ? [{ baseRepository: linked.baseRepository, number: linked.number }]
              : []),
            ...this.#options.cachedClosed(thread),
          ].map((pullRequest) => ({
            baseRepository: pullRequest.baseRepository,
            number: pullRequest.number,
            outcome: "closed" as const,
          }))
        : [];
    const seen: MergedPullRequest[] = [
      ...(rules.merge
        ? [
            ...(linked.kind === "linked" &&
            linked.state === "merged" &&
            linked.matchesDeliveryBranch
              ? [{ baseRepository: linked.baseRepository, number: linked.number }]
              : []),
            ...this.#options.cachedMerges(thread),
          ]
        : []),
      ...closed,
    ];
    // Both sources often name the same merge; it is one merge. Past the
    // record's bound the same fixed slice is kept every pass, so a thread with
    // more merged pull requests than it can record does not trade one for
    // another on each pass and read the dropped one as new.
    const distinct: MergedPullRequest[] = [];
    for (const merge of seen) {
      if (
        !distinct.some((known) => this.#options.samePullRequest(thread.projectId, known, merge))
      ) {
        distinct.push(merge);
      }
    }
    return distinct
      .sort(
        (left, right) =>
          left.baseRepository.localeCompare(right.baseRepository) || left.number - right.number,
      )
      .slice(0, MAX_RECORDED_MERGES);
  }

  async #runPassThenSchedule(): Promise<void> {
    this.#running = true;
    try {
      await this.pass();
    } catch {
      // One unreadable pass must not end the timer; the next interval retries.
    } finally {
      this.#running = false;
    }
    if (this.#stopped) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#runPassThenSchedule();
    }, this.#intervalMs);
  }
}

/** A coordinator ends by its own done-when condition, never by a merge it did not make. */
function isCoordinator(thread: ThreadWithCheckout): boolean {
  return thread.coordinator === true;
}
