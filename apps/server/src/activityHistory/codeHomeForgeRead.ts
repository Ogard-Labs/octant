import { type ActivityWindow } from "@octant/contracts/code-home-activity";
import {
  decodeUtcTimestamp,
  type ProjectId,
  type UtcTimestamp,
  type WindowId,
} from "@octant/contracts";
import type {
  IntegrationActivityObservation,
  IntegrationActivitySource,
} from "@octant/plugin-host/ports/integration";
import { mapConcurrentOrdered } from "../checkout/boundedReads";
import type {
  CodeHomeActivityForgeRecord,
  CodeHomeActivityForgeResult,
  CodeHomeActivityServicePorts,
} from "./codeHomeActivityService";

const CACHE_TTL_MS = 60_000;
/** Room for every Project's repository in each count, over more than one timeframe. */
const MAX_CACHE_ENTRIES = 256;
/** How many repositories one count asks about at once. */
const REPOSITORY_READ_CONCURRENCY = 4;

/**
 * The scope key one admitted Project/repository pair contributes. The read
 * and the service's live listing build it identically, so a roster that
 * changed while rows were gathered is refused rather than stamped.
 */
export const activityRepositoryScope = (repository: {
  readonly projectId: ProjectId;
  readonly repositoryOwner: string;
  readonly repositoryName: string;
}): string =>
  `${String(repository.projectId)}|${repository.repositoryOwner.toLowerCase()}/${repository.repositoryName.toLowerCase()}`;

const onOtherHost = (repository: { readonly host?: string }): boolean =>
  repository.host !== undefined && repository.host.toLowerCase() !== "github.com";

/** The sign-ins one read stands on, and the key that names them all. */
interface ForgeBinding {
  readonly key: string;
  readonly github: string | undefined;
  readonly logins: ReadonlyMap<string, string | undefined>;
}

interface CachedRepositoryRead {
  readonly storedAtMs: number;
  readonly checkedAt: string;
  readonly result: Extract<
    IntegrationActivityObservation,
    { readonly status: "ready" | "partial" }
  >;
}

/** What one repository came to: its rows, nothing it could add, or the end of the whole read. */
type RepositoryRead =
  | {
      readonly kind: "rows";
      readonly observed: CachedRepositoryRead;
      readonly projectId: string;
      readonly repositoryKey: string;
      readonly accessAccount: string;
      readonly repositoryEpoch: number;
    }
  | { readonly kind: "left-out" }
  | { readonly kind: "ended"; readonly result: CodeHomeActivityForgeResult };

export interface CodeHomeForgeReadPorts {
  /**
   * The registered repository activity source, or undefined while the
   * integration is ineffective. It is looked up ahead of every observation
   * and rechecked after every await, so a source released mid-read — by a
   * disable or a re-registration — cannot serve the rows it gathered.
   */
  readonly source: () => IntegrationActivitySource | undefined;
  /** Connected repositories named only by the Projects this reader may browse. */
  readonly listRepositories: (windowId: WindowId) => Promise<
    ReadonlyArray<{
      readonly projectId: ProjectId;
      readonly repositoryOwner: string;
      readonly repositoryName: string;
      /** The repository's GitHub host; github.com when absent. */
      readonly host?: string;
    }>
  >;
  /** Milliseconds now, for the cache lifetime and observation times. */
  readonly now: () => number;
}

/**
 * The resolved history read behind the activity service's forge seam,
 * answered through the contributed activity source the host admits. Results
 * are cached per sign-in (the github.com account and the login on every other
 * host read) + repository + card for one minute; a change to any of those
 * sign-ins, a disconnect or insecure storage drops every entry so no
 * view can borrow another account's history, and a refused transient refresh
 * serves the last good rows as partial with their original checkedAt instead
 * of a fabricated fresh answer. A repository the source reports missing is
 * not a temporary failure: its cache is purged, its access epoch is bumped
 * so snapshots and in-flight reads built on its rows end instead of serving
 * them, and its formerly read rows are never reused.
 */
export function createCodeHomeForgeRead(ports: CodeHomeForgeReadPorts): {
  readonly forgeRead: NonNullable<CodeHomeActivityServicePorts["forgeRead"]>;
  readonly forgeAccount: NonNullable<CodeHomeActivityServicePorts["forgeAccount"]>;
  readonly forgeRepositoryEpoch: NonNullable<CodeHomeActivityServicePorts["forgeRepositoryEpoch"]>;
} {
  // Rows are cached per host sign-in, never per window: two windows that
  // read different Projects share the rows of a repository both read.
  const cache = new Map<string, CachedRepositoryRead>();
  // When each host sign-in was last told it had asked too often. Asking about
  // one repository after another then only keeps the limit up, so for the minute
  // rows last it is not asked about any.
  const limitedAtMs = new Map<string, number>();
  // The sign-ins each window's last read stood on. A window's own binding
  // changing ends its snapshots; it never ends another window's read.
  const bindingByWindow = new Map<string, string>();
  // Rows belong to the provider instance that gathered them, not merely its
  // account: a re-registered source starts with an empty cache.
  let cacheSource: IntegrationActivitySource | undefined;
  // Confirmed access losses, per host sign-in|repository, so a loss one
  // window's read confirms retires every window's rows of that repository:
  // a snapshot or an in-flight read built on since-purged rows must still
  // notice even though the rows are gone.
  const epochs = new Map<string, number>();

  /**
   * The sign-ins a read of these repositories stands on: the github.com
   * account, when one is connected, and the login on each other host they
   * live on, undefined where that host has no sign-in. Its key names every
   * one, so a sign-in change on any host ends the rows read under the last.
   */
  const bindingOf = async (
    source: IntegrationActivitySource,
    github: string | undefined,
    repositories: ReadonlyArray<{ readonly host?: string }>,
    signal: AbortSignal,
  ): Promise<ForgeBinding> => {
    const hosts = [
      ...new Set(
        repositories
          .map((repository) => repository.host?.toLowerCase() ?? "github.com")
          .filter((host) => host !== "github.com"),
      ),
    ].sort();
    const logins = new Map<string, string | undefined>();
    for (const host of hosts) {
      let login: string | undefined;
      try {
        login = await source.hostAccount?.(host, signal);
      } catch {
        login = undefined;
      }
      logins.set(host, login);
    }
    const key = [github ?? "", ...hosts.map((host) => `${host}=${logins.get(host) ?? ""}`)].join(
      "|",
    );
    return { key, github, logins };
  };

  const forgeAccount = async (
    card: "prs-merged" | "issues-closed" | "releases-published",
    windowId: WindowId,
  ): Promise<string | undefined> => {
    // A disabled or untrusted integration observes no credentials at all.
    const source = ports.source();
    if (source === undefined) return undefined;
    const signal = new AbortController().signal;
    try {
      const connection = await source.account(card, signal);
      if (ports.source() !== source) return undefined;
      if (connection.status === "unavailable") return undefined;
      if (connection.status === "insecure-storage") {
        cache.clear();
        bindingByWindow.clear();
        return undefined;
      }
      const github = connection.status === "connected" ? connection.account : undefined;
      const repositories = await ports.listRepositories(windowId);
      if (ports.source() !== source) return undefined;
      if (github === undefined && !repositories.some(onOtherHost)) {
        cache.clear();
        bindingByWindow.clear();
        return undefined;
      }
      const binding = await bindingOf(source, github, repositories, signal);
      if (ports.source() !== source) return undefined;
      // A different sign-in observed here ends this window's rows read under
      // the previous one, even if its concurrent read still believes it current.
      bindingByWindow.set(String(windowId), binding.key);
      return binding.key;
    } catch {
      return undefined;
    }
  };

  /** `account` is a host sign-in as records carry it in `accessAccount`. */
  const forgeRepositoryEpoch = (account: string, repositoryKey: string): number =>
    epochs.get(`${account}|${repositoryKey}`) ?? 0;

  const forgeRead = async (input: {
    readonly windowId: WindowId;
    readonly card: "prs-merged" | "issues-closed" | "releases-published";
    readonly current: ActivityWindow;
    readonly comparison?: ActivityWindow;
    readonly refresh: boolean;
    readonly signal?: AbortSignal;
    readonly admission?: () => boolean;
  }): Promise<CodeHomeActivityForgeResult> => {
    const signal = input.signal ?? new AbortController().signal;
    const admitted = () => input.admission === undefined || input.admission();
    const startedAtMs = ports.now();
    /** A refresh the person asked for waits out no earlier limit, only one met since it began. */
    const limitHolds = (signIn: string): boolean => {
      const limitedAt = limitedAtMs.get(signIn);
      if (limitedAt === undefined) return false;
      return input.refresh ? limitedAt >= startedAtMs : ports.now() - limitedAt < CACHE_TTL_MS;
    };
    // The slot lookup comes before any account observation, so a disabled
    // integration never reaches its own credentials for this read.
    const source = ports.source();
    if (source === undefined) return { status: "unavailable", reason: "not-connected" };
    const sourceLost = (): CodeHomeActivityForgeResult => ({
      status: "unavailable",
      reason: ports.source() === undefined ? "not-connected" : "read-failed",
    });
    let connection: Awaited<ReturnType<IntegrationActivitySource["account"]>>;
    try {
      connection = await source.account(input.card, signal);
    } catch {
      return { status: "unavailable", reason: "read-failed" };
    }
    if (ports.source() !== source) return sourceLost();
    if (!admitted()) return { status: "unavailable", reason: "read-failed" };
    if (connection.status === "unavailable") {
      return { status: "unavailable", reason: connection.reason };
    }
    const noConnection = (
      fallback: "insecure-github-storage" | "no-github-connection",
    ): CodeHomeActivityForgeResult => {
      cache.clear();
      bindingByWindow.clear();
      return { status: "fallback", fallback };
    };
    if (connection.status === "insecure-storage") return noConnection("insecure-github-storage");
    const github = connection.status === "connected" ? connection.account : undefined;

    const repositories = await ports.listRepositories(input.windowId);
    if (ports.source() !== source) return sourceLost();
    // Signed out of github.com, a person with a repository on another GitHub
    // host still reads it, or is told where to sign in; with none, Home shows
    // what Octant recorded, as before. A Project on GitLab or any host that is
    // not GitHub has no connected repository and changes none of this.
    if (github === undefined && !repositories.some(onOtherHost)) {
      return noConnection("no-github-connection");
    }
    if (repositories.length === 0) {
      return { status: "unavailable", reason: "not-connected" };
    }
    const binding = await bindingOf(source, github, repositories, signal);
    if (ports.source() !== source) return sourceLost();
    if (!admitted()) return { status: "unavailable", reason: "read-failed" };
    const account = binding.key;
    if (cacheSource !== source) {
      cache.clear();
      limitedAtMs.clear();
      cacheSource = source;
      bindingByWindow.clear();
    }
    const windowKey = String(input.windowId);
    bindingByWindow.set(windowKey, account);
    const bindingHolds = () => bindingByWindow.get(windowKey) === account;

    // The read's lower bound is the earlier window start, floored to the
    // second GitHub qualifiers use; an unbounded window walks back without
    // one. It belongs to the cache key so a widened window cannot serve a
    // narrower read's rows.
    const froms = [input.current.from, input.comparison?.from];
    const since =
      input.current.from === null || input.comparison?.from === null
        ? undefined
        : new Date(
            Math.floor(
              Math.min(
                ...froms
                  .filter((from): from is UtcTimestamp => from !== undefined)
                  .map((from) => Date.parse(from)),
              ) / 1000,
            ) * 1000,
          ).toISOString();

    // The read's upper bound is the later window end, ceiled to the second.
    // An end still close to now (a live range such as This week) reads
    // open-ended instead, so its cache key stays stable while the range slides.
    const OPEN_ENDED_EDGE_MS = 5 * 60 * 1000;
    const latestUntilMs = Math.max(
      ...[input.current.until, input.comparison?.until]
        .filter((end): end is UtcTimestamp => end !== undefined)
        .map((end) => Date.parse(end)),
    );
    const until =
      ports.now() - latestUntilMs <= OPEN_ENDED_EDGE_MS
        ? undefined
        : new Date(Math.ceil(latestUntilMs / 1000) * 1000).toISOString();

    const records: CodeHomeActivityForgeRecord[] = [];
    let partial = false;
    let rateLimited = false;
    let checkedAt: string | undefined;
    const signedOutHosts = new Set<string>();
    const leftOut = (): RepositoryRead => {
      partial = true;
      return { kind: "left-out" };
    };
    // One answer ends the whole read, so no repository still waiting is asked.
    let endedRead = false;
    const ended = (result: CodeHomeActivityForgeResult): RepositoryRead => {
      endedRead = true;
      return { kind: "ended", result };
    };
    const refused = { status: "unavailable", reason: "read-failed" } as const;
    // Two Projects on one repository share its answer.
    const asked = new Map<string, Promise<IntegrationActivityObservation>>();
    const readRepository = async (
      repository: (typeof repositories)[number],
    ): Promise<RepositoryRead> => {
      if (endedRead || !admitted()) return ended(refused);
      const repositoryKey = `${repository.repositoryOwner.toLowerCase()}/${repository.repositoryName.toLowerCase()}`;
      const host = repository.host?.toLowerCase() ?? "github.com";
      // A host with no sign-in is one Home cannot read: its repositories are
      // left out and the view names the host to sign in to.
      const readAs = host === "github.com" ? binding.github : binding.logins.get(host);
      if (readAs === undefined) {
        signedOutHosts.add(host);
        return leftOut();
      }
      // The sign-in this repository is read under: the login alone on
      // github.com, as before, and host=login on another host, so two hosts'
      // same-named repositories hold different rows.
      const accessAccount = host === "github.com" ? readAs : `${host}=${readAs}`;
      const epochKey = `${accessAccount}|${repositoryKey}`;
      const cacheKey = `${epochKey}|${input.card}|${since ?? "all"}|${until ?? "open"}`;
      const cached = cache.get(cacheKey);
      const fresh =
        cached !== undefined && !input.refresh && ports.now() - cached.storedAtMs < CACHE_TTL_MS
          ? cached
          : undefined;
      let observed: CachedRepositoryRead | undefined = fresh;
      // The access epoch this repository's rows may be served under,
      // captured before the read's only await and carried on every record
      // so a later revocation still retires them.
      const repositoryEpoch = epochs.get(epochKey) ?? 0;
      if (observed === undefined) {
        let result: IntegrationActivityObservation;
        try {
          if (limitHolds(accessAccount)) {
            result = { status: "unavailable", reason: "rate-limited" };
          } else {
            const answer =
              asked.get(cacheKey) ??
              source.readRepository({
                ...(host === "github.com" ? {} : { host }),
                owner: repository.repositoryOwner,
                name: repository.repositoryName,
                card: input.card,
                since,
                until,
                account: readAs,
                signal,
              });
            asked.set(cacheKey, answer);
            result = await answer;
            if (result.status === "unavailable" && result.reason === "rate-limited") {
              limitedAtMs.set(accessAccount, ports.now());
            }
          }
        } catch {
          // A rejecting source read is a transient failure like any adapter
          // refusal: it falls back to cached rows when they are still
          // authorized rather than escaping to the caller.
          result = { status: "unavailable", reason: "read-failed" };
        }
        if (ports.source() !== source || !bindingHolds()) return ended(sourceLost());
        if (result.status === "repository-missing") {
          // A confirmed access loss invalidates this repository's rows for
          // every window, so the purge and epoch bump run even when this
          // read's own admission was lost while it flew — though the
          // abandoned read still refuses its result.
          const prefix = `${epochKey}|`;
          for (const key of cache.keys()) {
            if (key.startsWith(prefix)) cache.delete(key);
          }
          epochs.set(epochKey, (epochs.get(epochKey) ?? 0) + 1);
          return admitted() ? leftOut() : ended(refused);
        }
        if (!admitted()) return ended(refused);
        // Any other answer that arrived across an epoch bump is as stale as
        // the revocation it raced: never cached, never served. That holds
        // for fresh rows and for the cached fallback a refused refresh
        // would otherwise resurrect.
        if ((epochs.get(epochKey) ?? 0) !== repositoryEpoch) return leftOut();
        if (result.status === "unavailable") {
          // A session-level refusal ends the read; a per-read transient
          // keeps the last good rows as partial coverage with their own
          // original observation time.
          if (result.reason === "not-connected" || result.reason === "not-checked") {
            return ended({ status: "unavailable", reason: result.reason });
          }
          if (result.reason === "rate-limited") rateLimited = true;
          partial = true;
          if (cached === undefined) return leftOut();
          observed = cached;
        } else {
          observed = {
            storedAtMs: ports.now(),
            checkedAt: new Date(ports.now()).toISOString(),
            result,
          };
          cache.set(cacheKey, observed);
          while (cache.size > MAX_CACHE_ENTRIES) {
            const oldest = cache.keys().next().value;
            if (oldest === undefined) break;
            cache.delete(oldest);
          }
        }
      }
      return {
        kind: "rows",
        observed,
        projectId: String(repository.projectId),
        repositoryKey,
        accessAccount,
        repositoryEpoch,
      };
    };
    const answers = await mapConcurrentOrdered(
      repositories,
      REPOSITORY_READ_CONCURRENCY,
      readRepository,
    );
    for (const answer of answers) {
      if (answer.kind === "ended") return answer.result;
      if (answer.kind === "left-out") continue;
      const { observed, kind: _rows, ...witness } = answer;
      if (observed.result.status === "partial") partial = true;
      if (checkedAt === undefined || observed.checkedAt < checkedAt) {
        checkedAt = observed.checkedAt;
      }
      for (const record of observed.result.records) records.push({ record, ...witness });
    }
    if (!admitted()) return refused;
    // Every repository on a signed-out host is still an answer: an empty
    // partial view that says where to sign in, not a failed read.
    if (checkedAt === undefined && signedOutHosts.size > 0) {
      checkedAt = new Date(ports.now()).toISOString();
    }
    if (checkedAt === undefined) {
      return {
        status: "unavailable",
        reason: rateLimited ? "rate-limited" : "read-failed",
      };
    }
    // Newest first so the service's first-wins dedupe keeps the freshest
    // witness, e.g. a reopened-then-reclosed issue counts its latest close.
    records.sort(
      (a, b) =>
        (a.record.occurredAt < b.record.occurredAt
          ? 1
          : a.record.occurredAt > b.record.occurredAt
            ? -1
            : 0) || (a.record.id < b.record.id ? -1 : a.record.id > b.record.id ? 1 : 0),
    );
    return {
      status: partial ? "partial" : "ready",
      account,
      checkedAt: decodeUtcTimestamp(checkedAt),
      // The whole admitted set the read enumerated, not the repositories
      // rows happened to come from: an empty repository still counts toward
      // the view this result may be served under.
      queriedScope: repositories.map(activityRepositoryScope),
      records,
      // The view names at most 32; the rest are still left out, and partial.
      ...(signedOutHosts.size === 0
        ? {}
        : { signedOutHosts: [...signedOutHosts].sort().slice(0, 32) }),
      // The binding this read's rows stand on. A view or page built on them
      // fails closed when the source was released or swapped, or another
      // caller confirmed a different account. It outlives this request's
      // signal on a snapshot, so cancellation stays with the caller.
      current: () => ports.source() === source && bindingHolds(),
    };
  };

  return { forgeRead, forgeAccount, forgeRepositoryEpoch };
}
