import {
  decodeCodeCheckWaitRecorded,
  type CodeCheckTarget,
  type CodeCheckWaitRecorded,
  type CheckoutThreadNavigation,
  type ThreadWithCheckout,
  type ThreadId,
  type WindowId,
} from "@octant/contracts";
import { codeCheckOutcome, INDEFINITE_SNOOZE_UNTIL } from "@octant/domain/thread-completion-policy";
import type { Journal } from "../persistence/journal";
import type {
  PullRequestSwitchAuthority,
  PullRequestSwitchForge,
  PullRequestSwitchGitlab,
} from "./codeProjectPullRequestSwitchService";
import type { ForgePullRequestSwitchObservation } from "./forgePullRequestPorts";

export const CHECK_WAIT_STREAM = "code-check-wait";
export const CHECK_WAIT_EVENT = "thread.checkout.check-wait-recorded@1";
const CHECK_READ_MS = 15_000;
const MAX_CHECK_WAITS_PER_PASS = 8;
export type CheckResult = Exclude<CodeCheckWaitRecorded["outcome"], "waiting">;

// A Project read can outlive its caller, or join a forge read with a longer
// deadline. Stop waiting even when that operation cannot itself be cancelled.
// The signal is also checked at the point of delivery to ignore late replies.
export async function withinDeadline<T>(signal: AbortSignal, start: () => Promise<T> | undefined) {
  if (signal.aborted) return;
  const stop = Promise.withResolvers<undefined>();
  const abort = () => stop.resolve(undefined);
  signal.addEventListener("abort", abort, { once: true });
  try {
    return await Promise.race([start(), stop.promise]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

export interface CheckWaitHost {
  readonly journal: Pick<Journal, "latestAggregateEvent">;
  readonly read: (id: ThreadId) => ThreadWithCheckout | undefined;
  readonly canRead: (windowId: WindowId, thread: ThreadWithCheckout) => boolean;
  readonly finish: (wait: CodeCheckWaitRecorded, outcome: CheckResult) => void;
  readonly raisedHand: (thread: ThreadWithCheckout) => boolean;
}

interface Scope {
  readonly windowId: WindowId;
  readonly current: () => boolean;
}

export interface CheckWaitSession {
  readonly decorate: <T extends CheckoutThreadNavigation>(value: T) => T;
  readonly admit: (
    thread: ThreadWithCheckout,
    target: CodeCheckTarget,
    signal: AbortSignal,
  ) => Promise<CodeCheckWaitRecorded | undefined>;
  readonly follow: (wait: CodeCheckWaitRecorded) => void;
}

export interface CheckRead {
  readonly target: CodeCheckTarget;
  readonly authorize: (signal: AbortSignal) => Promise<boolean>;
  readonly current: () => boolean;
  readonly deliver: (read: ForgePullRequestSwitchObservation, signal: AbortSignal) => Promise<void>;
}

export function checkRequest(target: CodeCheckTarget) {
  return {
    host: target.host,
    projectId: target.projectId,
    owner: target.repositoryOwner,
    name: target.repositoryName,
    number: target.number,
  };
}

export function checkGitlabRequest(target: CodeCheckTarget) {
  return {
    host: target.host,
    path: target.repositoryOwner + "/" + target.repositoryName,
    number: target.number,
  };
}

/** An owner window vouches only for its own visible generations. Nothing is polled on replay. */
export class CodeCheckWaits {
  readonly #host: CheckWaitHost;
  readonly #authority: PullRequestSwitchAuthority;
  readonly #forge: Pick<PullRequestSwitchForge, "observe">;
  readonly #gitlab: PullRequestSwitchGitlab | undefined;
  readonly #uuid: () => string;
  readonly #active = new Map<ThreadId, { readonly generation: string; readonly scope: Scope }>();

  constructor(
    host: CheckWaitHost,
    authority: PullRequestSwitchAuthority,
    forge: Pick<PullRequestSwitchForge, "observe">,
    gitlab: PullRequestSwitchGitlab | undefined,
    uuid: () => string,
  ) {
    this.#host = host;
    this.#authority = authority;
    this.#forge = forge;
    this.#gitlab = gitlab;
    this.#uuid = uuid;
  }

  get pending() {
    return this.#active.size > 0;
  }

  #record(thread: ThreadWithCheckout) {
    const generation = thread.snooze?.checkWaitGeneration;
    if (!generation) return;
    const current = this.#host.read(thread.id);
    if (current?.snooze?.checkWaitGeneration !== generation || current.version !== thread.version)
      return;
    const event = this.#host.journal.latestAggregateEvent({
      aggregateType: CHECK_WAIT_STREAM,
      aggregateId: generation,
    });
    if (event?.eventName !== CHECK_WAIT_EVENT) return;
    const wait = decodeCodeCheckWaitRecorded(event.payload);
    return wait.generation === generation &&
      wait.threadId === thread.id &&
      wait.target.projectId === thread.projectId
      ? wait
      : undefined;
  }

  session(windowId: WindowId, current: () => boolean): CheckWaitSession {
    const scope = { windowId, current };
    const follow = ({ threadId, generation }: CodeCheckWaitRecorded) => {
      const previous = this.#active.get(threadId);
      if (previous?.generation === generation && previous.scope.current()) return;
      this.#active.set(threadId, { generation, scope });
    };
    return {
      follow,
      admit: (thread, target, parent) => {
        const signal = AbortSignal.any([parent, AbortSignal.timeout(CHECK_READ_MS)]);
        return withinDeadline(signal, () => this.#admit(scope, thread, target, signal));
      },
      decorate: (value) => {
        if (!current()) return value;
        const threads = new Map(value.threads.map((thread) => [thread.id, thread]));
        const runtime = value.runtime.map((row) => {
          const thread = threads.get(row.threadId);
          if (!thread || thread.lifecycle !== "active" || thread.completedAt || thread.markedDoneAt)
            return row;
          if (thread.snooze?.checkWaitGeneration && !this.#allowed(scope, thread)) return row;
          const wait = this.#record(thread);
          const supported = { ...row, checkWaitSupported: true as const };
          if (!wait) return supported;
          if (wait.outcome === "waiting") {
            if (
              thread.snooze?.until !== INDEFINITE_SNOOZE_UNTIL ||
              row.awaitingInput ||
              (thread.snooze.duringTurn && !row.executing)
            )
              return supported;
            follow(wait);
          }
          return {
            ...supported,
            checkWait: { generation: wait.generation, target: wait.target, outcome: wait.outcome },
          };
        });
        return { ...value, runtime };
      },
    };
  }

  #allowed(scope: Scope, thread: ThreadWithCheckout) {
    return (
      thread.lifecycle === "active" &&
      !thread.completedAt &&
      !thread.markedDoneAt &&
      scope.current() &&
      this.#host.canRead(scope.windowId, thread)
    );
  }

  async #link(
    scope: Scope,
    thread: ThreadWithCheckout,
    target: CodeCheckTarget,
    signal: AbortSignal,
  ) {
    if (signal.aborted || !this.#allowed(scope, thread) || target.projectId !== thread.projectId)
      return;
    const { forge, host, headSha: _sha, ...request } = target;
    const authority =
      forge === "gitlab"
        ? await this.#authority.authorizeGitlabSwitch?.(
            scope.windowId,
            { ...request, forge },
            signal,
          )
        : await this.#authority.authorizePullRequest(scope.windowId, request, signal);
    if (
      signal.aborted ||
      !this.#allowed(scope, thread) ||
      authority?.status !== "authorized" ||
      (forge === "github" && this.#authority.connectionRevoked(host, thread.projectId))
    )
      return;
    const canonical = authority.canonicalTarget ?? request;
    if (
      host !== authority.host ||
      !authority.linkedThreadIds.includes(thread.id) ||
      canonical.projectId !== target.projectId ||
      canonical.number !== target.number ||
      canonical.repositoryOwner.toLowerCase() !== target.repositoryOwner.toLowerCase() ||
      canonical.repositoryName.toLowerCase() !== target.repositoryName.toLowerCase()
    )
      return "lost";
    return { requestId: authority.pullRequestNodeId };
  }

  async observe(target: CodeCheckTarget, signal: AbortSignal) {
    const reads = { failures: false, activity: false, checkSnooze: true } as const;
    return withinDeadline(signal, () =>
      target.forge === "gitlab"
        ? this.#gitlab?.observeSwitch?.(checkGitlabRequest(target), signal, reads)
        : this.#forge.observe(checkRequest(target), signal, reads),
    );
  }

  async #admit(
    scope: Scope,
    thread: ThreadWithCheckout,
    target: CodeCheckTarget,
    signal: AbortSignal,
  ) {
    const before = await this.#link(scope, thread, target, signal);
    if (
      !before ||
      before === "lost" ||
      signal.aborted ||
      !this.#allowed(scope, thread) ||
      this.#host.read(thread.id)?.version !== thread.version
    )
      return;
    const read = await this.observe(target, signal);
    if (
      signal.aborted ||
      read?.status !== "observed" ||
      !read.pullRequestNodeId ||
      read.state !== "open" ||
      read.headSha !== target.headSha ||
      read.checkSnooze !== "pending" ||
      (before.requestId && before.requestId !== read.pullRequestNodeId) ||
      !sameBase(target, read.baseRepository)
    )
      return;
    const after = await this.#link(scope, thread, target, signal);
    if (
      !after ||
      after === "lost" ||
      (after.requestId && after.requestId !== read.pullRequestNodeId) ||
      signal.aborted ||
      !this.#allowed(scope, thread) ||
      this.#host.read(thread.id)?.version !== thread.version
    )
      return;
    return decodeCodeCheckWaitRecorded({
      threadId: thread.id,
      target,
      generation: this.#uuid(),
      requestId: read.pullRequestNodeId,
      outcome: "waiting",
    });
  }

  /** Snapshot once per pass. A new generation cannot receive a read already in flight. */
  reads(): ReadonlyArray<CheckRead> {
    const reads: CheckRead[] = [];
    // Rotate the bounded batch so a long-running pipeline never starves a later wait.
    const batch = Array.from(this.#active).slice(0, MAX_CHECK_WAITS_PER_PASS);
    for (const [threadId, entry] of batch) {
      this.#active.delete(threadId);
      this.#active.set(threadId, entry);
      const { scope, generation } = entry;
      const live = () => {
        if (entry !== this.#active.get(threadId)) return;
        const thread = this.#host.read(threadId);
        if (
          thread?.snooze?.checkWaitGeneration !== generation ||
          thread.snooze.until !== INDEFINITE_SNOOZE_UNTIL ||
          !this.#allowed(scope, thread) ||
          this.#host.raisedHand(thread)
        ) {
          this.#active.delete(threadId);
          return;
        }
        return thread;
      };
      const thread = live();
      const wait = thread && this.#record(thread);
      if (wait?.outcome !== "waiting") {
        this.#active.delete(threadId);
        continue;
      }
      const finish = (outcome: CheckResult) => {
        if (!live()) return;
        this.#host.finish(wait, outcome);
        this.#active.delete(threadId);
      };
      const authorize = async (signal: AbortSignal) => {
        const current = live();
        if (!current || signal.aborted) return false;
        const link = await this.#link(scope, current, wait.target, signal);
        if (signal.aborted || !live() || !link) return false;
        if (link === "lost" || (link.requestId && link.requestId !== wait.requestId)) {
          finish("link-lost");
          return false;
        }
        return true;
      };
      reads.push({
        target: wait.target,
        authorize,
        current: () => !!live(),
        deliver: async (read, signal) => {
          if (read.status !== "observed" || !(await authorize(signal)) || signal.aborted || !live())
            return;
          const outcome = !sameBase(wait.target, read.baseRepository)
            ? "link-lost"
            : codeCheckOutcome(
                { requestId: wait.requestId, headSha: wait.target.headSha },
                {
                  state: read.state,
                  headSha: read.headSha,
                  requestId: read.pullRequestNodeId,
                  checks: read.checkSnooze,
                },
              );
          if (outcome) finish(outcome);
        },
      });
    }
    return reads;
  }
}

function sameBase(target: CodeCheckTarget, observed: string | undefined) {
  return (
    observed === undefined ||
    observed.toLowerCase() === (target.repositoryOwner + "/" + target.repositoryName).toLowerCase()
  );
}

/** Independent waiters may consume the same live read. Never retain a result for a later pass. */
export async function authorizeCheckReads(
  group: ReadonlyArray<CheckRead> | undefined,
  parent: AbortSignal,
) {
  if (!group?.length) return;
  const signal = AbortSignal.any([parent, AbortSignal.timeout(CHECK_READ_MS)]);
  const allowed = await withinDeadline(signal, () =>
    Promise.all(group.map((read) => read.authorize(signal).catch(() => false))),
  );
  if (!allowed) return;
  const readers = group.filter((read, index) => allowed[index] && read.current());
  const first = readers[0];
  if (!first || signal.aborted) return;
  return {
    signal,
    target: first.target,
    deliver: async (observation: ForgePullRequestSwitchObservation) => {
      await withinDeadline(signal, () =>
        Promise.allSettled(readers.map((read) => read.deliver(observation, signal))),
      );
    },
  };
}
