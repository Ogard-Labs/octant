import {
  CODE_PULL_REQUEST_LINK_CREATED,
  CODE_PULL_REQUEST_LINK_CREATED_V2,
  CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED,
  CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED_V2,
  CODE_PULL_REQUEST_LINK_FORGE_IDS_BACKFILLED,
  CODE_PULL_REQUEST_LINK_MERGED_INTO,
  CODE_PULL_REQUEST_LINK_THREAD_ATTACHED,
  MAX_CODE_PULL_REQUEST_LINK_THREADS,
  type CodePullRequestLinkCreated,
  type CodePullRequestLinkDisplayUpdated,
  type CodePullRequestLinkForgeIdsBackfilled,
  type CodePullRequestLinkMergedInto,
  type CodePullRequestLinkThreadAttached,
  type CodeThreadId,
  type GithubPullRequestNodeId,
  type GithubRepositoryNodeId,
  type ProjectId,
  type PullRequestLinkId,
  type PullRequestSwitchKind,
} from "@octant/contracts";

/**
 * One linked change request, forge-neutral: a GitHub pull request or a GitLab
 * merge request. Its forge ids are read according to `forge`.
 */
export interface PullRequestLinkRecord {
  readonly linkId: PullRequestLinkId;
  readonly projectId: ProjectId;
  readonly status: "active" | "merged-into";
  readonly mergedIntoLinkId?: PullRequestLinkId;
  /** The forge the repository is on, such as `github`. */
  readonly forge: string;
  /** The host the link was made on, with its port. A link never changes host. */
  readonly host: string;
  /** The repository's path as last observed, such as GitHub's `owner/name`. */
  readonly repositoryPath: string;
  /** GitHub's `#n` or GitLab's `!iid`. */
  readonly number: number;
  readonly url?: string;
  readonly baseBranch?: string;
  readonly headOwner?: string;
  readonly headBranch?: string;
  /** GitHub's pull-request node ID, or a GitLab merge request's global id. */
  readonly changeRequestForgeId?: string;
  /** The base (target) repository's forge id. */
  readonly repositoryForgeId?: string;
  /**
   * GitHub's coordinates, derived from the fields above whenever they change
   * ({@link withGithubCoordinates}) so GitHub readers keep reading a link as
   * they always have. A path's last segment is the name.
   */
  readonly repositoryOwner: string;
  readonly repositoryName: string;
  readonly pullRequestNodeId?: GithubPullRequestNodeId;
  readonly baseRepositoryNodeId?: GithubRepositoryNodeId;
  readonly threadIds: ReadonlyArray<CodeThreadId>;
  readonly linkedAt: string;
  /** Monotonic creation order from replay sequence, used to break equal-timestamp ties. */
  readonly createdOrder: number;
  /** Monotonic sequence of the most recent display-setting event (`created` or `display-updated`). */
  readonly displayOrder: number;
}

/** A link's first record, forge-neutral; the payload of `created@2`. */
export interface PullRequestLinkCreatedIdentity {
  readonly linkId: PullRequestLinkId;
  readonly projectId: ProjectId;
  readonly threadIds: ReadonlyArray<CodeThreadId>;
  readonly repository: {
    readonly forge: string;
    readonly host: string;
    readonly path: string;
    readonly forgeId?: string | undefined;
  };
  readonly changeRequest: { readonly number: number; readonly forgeId?: string | undefined };
  readonly url?: string | undefined;
  readonly baseBranch?: string | undefined;
  readonly headOwner?: string | undefined;
  readonly headBranch?: string | undefined;
  readonly linkedAt: string;
}

/** A link's display update, forge-neutral; the payload of `display-updated@2`. */
export interface PullRequestLinkDisplayIdentity {
  readonly linkId: PullRequestLinkId;
  readonly repositoryPath: string;
  readonly number: number;
  readonly url?: string | undefined;
  readonly baseBranch?: string | undefined;
  readonly headOwner?: string | undefined;
  readonly headBranch?: string | undefined;
}

/** The link events apply functions see: created and display-updated in their neutral form. */
export type PullRequestLinkJournalEvent =
  | { readonly kind: "created"; readonly payload: PullRequestLinkCreatedIdentity }
  | { readonly kind: "thread-attached"; readonly payload: CodePullRequestLinkThreadAttached }
  | {
      readonly kind: "forge-ids-backfilled";
      readonly payload: CodePullRequestLinkForgeIdsBackfilled;
    }
  | { readonly kind: "display-updated"; readonly payload: PullRequestLinkDisplayIdentity }
  | { readonly kind: "merged-into"; readonly payload: CodePullRequestLinkMergedInto };

/** The link events as `@1` writes them. */
export type PullRequestLinkV1JournalEvent =
  | { readonly kind: "created"; readonly payload: CodePullRequestLinkCreated }
  | { readonly kind: "thread-attached"; readonly payload: CodePullRequestLinkThreadAttached }
  | {
      readonly kind: "forge-ids-backfilled";
      readonly payload: CodePullRequestLinkForgeIdsBackfilled;
    }
  | { readonly kind: "display-updated"; readonly payload: CodePullRequestLinkDisplayUpdated }
  | { readonly kind: "merged-into"; readonly payload: CodePullRequestLinkMergedInto };

/** GitHub's repository path: its owner and name. */
export function githubRepositoryPath(repositoryOwner: string, repositoryName: string): string {
  return `${repositoryOwner}/${repositoryName}`;
}

/**
 * Splits a path into GitHub's owner and name: the last segment is the name.
 * For a GitHub path, which has exactly two segments, it is the path's owner
 * and name.
 */
export function githubCoordinatesOfPath(path: string): {
  readonly repositoryOwner: string;
  readonly repositoryName: string;
} {
  const slash = path.lastIndexOf("/");
  return { repositoryOwner: path.slice(0, slash), repositoryName: path.slice(slash + 1) };
}

type NeutralPullRequestLinkFields = Omit<
  PullRequestLinkRecord,
  "repositoryOwner" | "repositoryName" | "pullRequestNodeId" | "baseRepositoryNodeId"
>;

/** Derives a link's GitHub coordinates from its neutral fields. */
export function withGithubCoordinates(link: NeutralPullRequestLinkFields): PullRequestLinkRecord {
  return {
    ...link,
    ...githubCoordinatesOfPath(link.repositoryPath),
    ...(link.changeRequestForgeId === undefined
      ? {}
      : { pullRequestNodeId: link.changeRequestForgeId }),
    ...(link.repositoryForgeId === undefined
      ? {}
      : { baseRepositoryNodeId: link.repositoryForgeId }),
  };
}

/**
 * Reads a `@1` link event as its neutral form: forge `github`, path
 * `owner/name`, and the node IDs as the change request's and the base
 * repository's forge ids. Nothing is written back.
 */
export function pullRequestLinkEventFromV1(
  event: PullRequestLinkV1JournalEvent,
): PullRequestLinkJournalEvent {
  switch (event.kind) {
    case "created": {
      const p = event.payload;
      return {
        kind: "created",
        payload: {
          linkId: p.linkId,
          projectId: p.projectId,
          threadIds: p.threadIds,
          repository: {
            forge: "github",
            host: p.host,
            path: githubRepositoryPath(p.repositoryOwner, p.repositoryName),
            ...(p.baseRepositoryNodeId === undefined ? {} : { forgeId: p.baseRepositoryNodeId }),
          },
          changeRequest: {
            number: p.number,
            ...(p.pullRequestNodeId === undefined ? {} : { forgeId: p.pullRequestNodeId }),
          },
          ...(p.url === undefined ? {} : { url: p.url }),
          ...(p.baseBranch === undefined ? {} : { baseBranch: p.baseBranch }),
          ...(p.headOwner === undefined ? {} : { headOwner: p.headOwner }),
          ...(p.headBranch === undefined ? {} : { headBranch: p.headBranch }),
          linkedAt: p.linkedAt,
        },
      };
    }
    case "display-updated": {
      const p = event.payload;
      return {
        kind: "display-updated",
        payload: {
          linkId: p.linkId,
          repositoryPath: githubRepositoryPath(p.repositoryOwner, p.repositoryName),
          number: p.number,
          ...(p.url === undefined ? {} : { url: p.url }),
          ...(p.baseBranch === undefined ? {} : { baseBranch: p.baseBranch }),
          ...(p.headOwner === undefined ? {} : { headOwner: p.headOwner }),
          ...(p.headBranch === undefined ? {} : { headBranch: p.headBranch }),
        },
      };
    }
    default:
      return event;
  }
}

function neutralPullRequestLinkEvent(
  event: PullRequestLinkJournalEvent | PullRequestLinkV1JournalEvent,
): PullRequestLinkJournalEvent {
  if (event.kind === "created" && !("repository" in event.payload)) {
    return pullRequestLinkEventFromV1({ kind: "created", payload: event.payload });
  }
  if (event.kind === "display-updated" && !("repositoryPath" in event.payload)) {
    return pullRequestLinkEventFromV1({ kind: "display-updated", payload: event.payload });
  }
  return event as PullRequestLinkJournalEvent;
}

/**
 * The repository a `@1` merge, action or stack-rebase record names: forge
 * `github`, path `owner/name`, and its `repositoryHost`, which `@1` leaves out
 * for github.com.
 */
export function forgeRepositoryFromV1Record(record: {
  readonly repositoryHost?: string | undefined;
  readonly repositoryOwner: string;
  readonly repositoryName: string;
}): { readonly forge: string; readonly host: string; readonly path: string } {
  return {
    forge: "github",
    host: record.repositoryHost ?? "github.com",
    path: githubRepositoryPath(record.repositoryOwner, record.repositoryName),
  };
}

const GITHUB_OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,37}[A-Za-z0-9])?$/;
const GITHUB_NAME = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
const GITHUB_HEAD_OWNER = /^[A-Za-z0-9_.-]{1,128}$/;

/**
 * Whether a repository fits the `@1` journal events: forge `github` and a path
 * of one owner and one name that GitHub's `@1` patterns admit. A writer
 * appends `@1` when it does, and `@2` otherwise.
 */
export function forgeRepositoryFitsV1(repository: {
  readonly forge: string;
  readonly path: string;
}): boolean {
  if (repository.forge !== "github") return false;
  const segments = repository.path.split("/");
  const [owner = "", name = ""] = segments;
  return segments.length === 2 && GITHUB_OWNER.test(owner) && GITHUB_NAME.test(name);
}

/**
 * The journal entry a writer appends for a neutral link event: the `@1` name
 * and payload when the identity fits `@1` (including its head owner), else
 * `@2`. Events that are forge-neutral already stay `@1`.
 */
export function pullRequestLinkJournalEntry(
  event: PullRequestLinkJournalEvent,
  repository: { readonly forge: string },
): { readonly eventName: string; readonly payload: unknown } {
  const headOwnerFits =
    event.kind !== "created" && event.kind !== "display-updated"
      ? true
      : event.payload.headOwner === undefined || GITHUB_HEAD_OWNER.test(event.payload.headOwner);
  if (event.kind === "created") {
    const p = event.payload;
    if (!headOwnerFits || !forgeRepositoryFitsV1(p.repository)) {
      return { eventName: CODE_PULL_REQUEST_LINK_CREATED_V2, payload: p };
    }
    const { repositoryOwner, repositoryName } = githubCoordinatesOfPath(p.repository.path);
    return {
      eventName: CODE_PULL_REQUEST_LINK_CREATED,
      payload: {
        linkId: p.linkId,
        projectId: p.projectId,
        threadIds: p.threadIds,
        host: p.repository.host,
        repositoryOwner,
        repositoryName,
        number: p.changeRequest.number,
        ...(p.url === undefined ? {} : { url: p.url }),
        ...(p.baseBranch === undefined ? {} : { baseBranch: p.baseBranch }),
        ...(p.headOwner === undefined ? {} : { headOwner: p.headOwner }),
        ...(p.headBranch === undefined ? {} : { headBranch: p.headBranch }),
        ...(p.changeRequest.forgeId === undefined
          ? {}
          : { pullRequestNodeId: p.changeRequest.forgeId }),
        ...(p.repository.forgeId === undefined
          ? {}
          : { baseRepositoryNodeId: p.repository.forgeId }),
        linkedAt: p.linkedAt,
      },
    };
  }
  if (event.kind === "display-updated") {
    const p = event.payload;
    if (
      !headOwnerFits ||
      !forgeRepositoryFitsV1({ forge: repository.forge, path: p.repositoryPath })
    ) {
      return { eventName: CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED_V2, payload: p };
    }
    const { repositoryOwner, repositoryName } = githubCoordinatesOfPath(p.repositoryPath);
    return {
      eventName: CODE_PULL_REQUEST_LINK_DISPLAY_UPDATED,
      payload: {
        linkId: p.linkId,
        repositoryOwner,
        repositoryName,
        number: p.number,
        ...(p.url === undefined ? {} : { url: p.url }),
        ...(p.baseBranch === undefined ? {} : { baseBranch: p.baseBranch }),
        ...(p.headOwner === undefined ? {} : { headOwner: p.headOwner }),
        ...(p.headBranch === undefined ? {} : { headBranch: p.headBranch }),
      },
    };
  }
  return { eventName: PULL_REQUEST_LINK_V1_NAMES[event.kind], payload: event.payload };
}

const PULL_REQUEST_LINK_V1_NAMES = {
  "thread-attached": CODE_PULL_REQUEST_LINK_THREAD_ATTACHED,
  "forge-ids-backfilled": CODE_PULL_REQUEST_LINK_FORGE_IDS_BACKFILLED,
  "merged-into": CODE_PULL_REQUEST_LINK_MERGED_INTO,
} as const;

export interface PullRequestDisplayCoordinate {
  readonly repositoryOwner: string;
  readonly repositoryName: string;
  readonly number: number;
}

export interface PullRequestHistoricalDisplay {
  readonly linkId: PullRequestLinkId;
  readonly projectId: ProjectId;
  readonly repositoryPath: string;
  readonly number: number;
}

export interface PullRequestLinkRegistryState {
  readonly byId: ReadonlyMap<string, PullRequestLinkRecord>;
  /**
   * Every historical `(projectId, owner/name, number)` display key recorded by
   * `created` and `display-updated` events, mapped to the links that have owned
   * it (most recent first) so reusing a repository name never erases an earlier
   * link's historical alias. `resolveCanonicalPullRequestLink` follows any
   * `merged-into` chain to the active surviving link.
   */
  readonly historicalDisplayByKey: ReadonlyMap<string, ReadonlyArray<PullRequestHistoricalDisplay>>;
}

function recordHistoricalDisplay(
  historicalDisplayByKey: Map<string, ReadonlyArray<PullRequestHistoricalDisplay>>,
  key: string,
  entry: PullRequestHistoricalDisplay,
): void {
  const existing = historicalDisplayByKey.get(key) ?? [];
  const filtered = existing.filter((item) => String(item.linkId) !== String(entry.linkId));
  historicalDisplayByKey.set(key, [entry, ...filtered]);
}

export function emptyPullRequestLinkRegistryState(): PullRequestLinkRegistryState {
  return { byId: new Map(), historicalDisplayByKey: new Map() };
}

/** Case-insensitive owner/name lookup key used while a link has no forge node ID yet. */
export function pullRequestDisplayLookupKey(
  projectId: ProjectId | string,
  repositoryOwner: string,
  repositoryName: string,
  number: number,
): string {
  return pullRequestPathLookupKey(
    projectId,
    githubRepositoryPath(repositoryOwner, repositoryName),
    number,
  );
}

/**
 * Case-insensitive path lookup key, `projectId:path#number`. For a GitHub
 * path it is exactly the owner/name display key.
 */
export function pullRequestPathLookupKey(
  projectId: ProjectId | string,
  repositoryPath: string,
  number: number,
): string {
  return `${String(projectId)}:${repositoryPath.toLowerCase()}#${number}`;
}

export function pullRequestForgeLookupKey(
  projectId: ProjectId | string,
  pullRequestNodeId: string,
): string {
  return `${String(projectId)}:${pullRequestNodeId}`;
}

/**
 * Pure event fold for the pull-request link identity aggregate. Replaying all
 * journaled link events in order reconstructs the exact active links and
 * merged-into redirect history without deleting anything from history.
 */
export function applyPullRequestLinkEvent(
  state: PullRequestLinkRegistryState,
  journalEvent: PullRequestLinkJournalEvent | PullRequestLinkV1JournalEvent,
  sequence: number,
): PullRequestLinkRegistryState {
  // A `@1` event is read as its neutral form first, so the fold below sees
  // only the neutral record.
  const event = neutralPullRequestLinkEvent(journalEvent);
  const byId = new Map(state.byId);
  const historicalDisplayByKey = new Map(state.historicalDisplayByKey);
  switch (event.kind) {
    case "created": {
      const p = event.payload;
      const number = p.changeRequest.number;
      byId.set(
        String(p.linkId),
        withGithubCoordinates({
          linkId: p.linkId,
          projectId: p.projectId,
          status: "active",
          forge: p.repository.forge,
          host: p.repository.host,
          repositoryPath: p.repository.path,
          number,
          ...(p.url === undefined ? {} : { url: p.url }),
          ...(p.baseBranch === undefined ? {} : { baseBranch: p.baseBranch }),
          ...(p.headOwner === undefined ? {} : { headOwner: p.headOwner }),
          ...(p.headBranch === undefined ? {} : { headBranch: p.headBranch }),
          ...(p.changeRequest.forgeId === undefined
            ? {}
            : { changeRequestForgeId: p.changeRequest.forgeId }),
          ...(p.repository.forgeId === undefined
            ? {}
            : { repositoryForgeId: p.repository.forgeId }),
          threadIds: [...p.threadIds],
          linkedAt: p.linkedAt,
          createdOrder: sequence,
          displayOrder: sequence,
        }),
      );
      recordHistoricalDisplay(
        historicalDisplayByKey,
        pullRequestPathLookupKey(p.projectId, p.repository.path, number),
        { linkId: p.linkId, projectId: p.projectId, repositoryPath: p.repository.path, number },
      );
      return { byId, historicalDisplayByKey };
    }
    case "thread-attached": {
      const existing = byId.get(String(event.payload.linkId));
      if (existing === undefined) return state;
      if (existing.threadIds.some((id) => String(id) === String(event.payload.threadId))) {
        return state;
      }
      if (existing.threadIds.length >= MAX_CODE_PULL_REQUEST_LINK_THREADS) return state;
      byId.set(String(existing.linkId), {
        ...existing,
        threadIds: [...existing.threadIds, event.payload.threadId],
      });
      return { byId, historicalDisplayByKey };
    }
    case "forge-ids-backfilled": {
      const existing = byId.get(String(event.payload.linkId));
      if (existing === undefined) return state;
      const changeRequestForgeId = event.payload.pullRequestNodeId ?? existing.changeRequestForgeId;
      const repositoryForgeId = event.payload.baseRepositoryNodeId ?? existing.repositoryForgeId;
      byId.set(
        String(existing.linkId),
        withGithubCoordinates({
          ...existing,
          ...(changeRequestForgeId === undefined ? {} : { changeRequestForgeId }),
          ...(repositoryForgeId === undefined ? {} : { repositoryForgeId }),
        }),
      );
      return { byId, historicalDisplayByKey };
    }
    case "display-updated": {
      const existing = byId.get(String(event.payload.linkId));
      if (existing === undefined) return state;
      const p = event.payload;
      const url = p.url ?? existing.url;
      const baseBranch = p.baseBranch ?? existing.baseBranch;
      const headOwner = p.headOwner ?? existing.headOwner;
      const headBranch = p.headBranch ?? existing.headBranch;
      byId.set(
        String(existing.linkId),
        withGithubCoordinates({
          ...existing,
          repositoryPath: p.repositoryPath,
          number: p.number,
          ...(url === undefined ? {} : { url }),
          ...(baseBranch === undefined ? {} : { baseBranch }),
          ...(headOwner === undefined ? {} : { headOwner }),
          ...(headBranch === undefined ? {} : { headBranch }),
          displayOrder: sequence,
        }),
      );
      recordHistoricalDisplay(
        historicalDisplayByKey,
        pullRequestPathLookupKey(existing.projectId, p.repositoryPath, p.number),
        {
          linkId: existing.linkId,
          projectId: existing.projectId,
          repositoryPath: p.repositoryPath,
          number: p.number,
        },
      );
      return { byId, historicalDisplayByKey };
    }
    case "merged-into": {
      const p = event.payload;
      const merged = byId.get(String(p.linkId));
      if (merged !== undefined) {
        const changeRequestForgeId = merged.changeRequestForgeId ?? p.pullRequestNodeId;
        const repositoryForgeId = merged.repositoryForgeId ?? p.baseRepositoryNodeId;
        byId.set(
          String(merged.linkId),
          withGithubCoordinates({
            ...merged,
            status: "merged-into",
            mergedIntoLinkId: p.survivingLinkId,
            changeRequestForgeId,
            ...(repositoryForgeId === undefined ? {} : { repositoryForgeId }),
          }),
        );
      }
      const survivor = byId.get(String(p.survivingLinkId));
      if (survivor !== undefined) {
        const mergedThreads = appendUniqueThreads(survivor.threadIds, p.movedThreadIds);
        const changeRequestForgeId = survivor.changeRequestForgeId ?? p.pullRequestNodeId;
        const repositoryForgeId = survivor.repositoryForgeId ?? p.baseRepositoryNodeId;
        byId.set(
          String(survivor.linkId),
          withGithubCoordinates({
            ...survivor,
            threadIds: mergedThreads,
            changeRequestForgeId,
            ...(repositoryForgeId === undefined ? {} : { repositoryForgeId }),
          }),
        );
      }
      return { byId, historicalDisplayByKey };
    }
  }
}

/** Follows `merged-into` pointers to the active surviving link. */
export function resolveCanonicalPullRequestLink(
  state: PullRequestLinkRegistryState,
  linkId: PullRequestLinkId,
): PullRequestLinkRecord | undefined {
  let current = state.byId.get(String(linkId));
  const visited = new Set<string>();
  while (current !== undefined && current.status === "merged-into") {
    const key = String(current.linkId);
    if (visited.has(key) || current.mergedIntoLinkId === undefined) return current;
    visited.add(key);
    current = state.byId.get(String(current.mergedIntoLinkId));
  }
  return current;
}

function forgeIdCompatible(
  link: PullRequestLinkRecord,
  pullRequestNodeId: string | undefined,
  baseRepositoryNodeId: string | undefined,
): boolean {
  if (
    pullRequestNodeId !== undefined &&
    link.changeRequestForgeId !== undefined &&
    link.changeRequestForgeId !== pullRequestNodeId
  ) {
    return false;
  }
  if (
    baseRepositoryNodeId !== undefined &&
    link.repositoryForgeId !== undefined &&
    link.repositoryForgeId !== baseRepositoryNodeId
  ) {
    return false;
  }
  return true;
}

/** The host every active link of a Project shares, or undefined when they share none. */
export function projectLinkHost(
  state: PullRequestLinkRegistryState,
  projectKey: string,
): string | undefined {
  let host: string | undefined;
  for (const link of state.byId.values()) {
    if (link.status !== "active" || String(link.projectId) !== projectKey) continue;
    if (host !== undefined && host !== link.host) return undefined;
    host = link.host;
  }
  return host;
}

/**
 * Resolves a pull request to its single active canonical link in `projectId`:
 * forge node ID first, then active display coordinates, then historical display
 * aliases (for renamed or transferred repositories and merged duplicate links).
 * Never matches a link whose recorded forge node ID or base repository node ID
 * differs from a supplied one, nor, when either ID is supplied, a link on
 * another forge.
 */
export function resolvePullRequestLink(
  state: PullRequestLinkRegistryState,
  query: {
    readonly projectId: ProjectId | string;
    /** The forge the ids are read by; absent means `github`. */
    readonly forge?: string;
    readonly repositoryOwner?: string;
    readonly repositoryName?: string;
    /** The repository's path, in place of `repositoryOwner`/`repositoryName`. */
    readonly repositoryPath?: string;
    readonly number?: number;
    readonly pullRequestNodeId?: string;
    readonly baseRepositoryNodeId?: string;
    /**
     * The Project's host. A link on another host never matches. Absent, it is
     * the host the Project's links share (one Project has one repository
     * host), or github.com when they share none.
     */
    readonly host?: string;
  },
): PullRequestLinkRecord | undefined {
  const projectKey = String(query.projectId);
  const host = query.host ?? projectLinkHost(state, projectKey) ?? "github.com";
  const forge = query.forge ?? "github";
  // An ID names something only on the forge it was read by, so a query that
  // carries one never falls back by coordinates to another forge's link: a
  // GitLab link at the same host, path and number once answered a GitHub ID.
  const carriesForgeId =
    query.pullRequestNodeId !== undefined || query.baseRepositoryNodeId !== undefined;
  const onQueriedForge = (link: PullRequestLinkRecord): boolean =>
    !carriesForgeId || link.forge === forge;
  if (query.pullRequestNodeId !== undefined) {
    for (const link of state.byId.values()) {
      if (
        link.status === "active" &&
        String(link.projectId) === projectKey &&
        link.host === host &&
        link.forge === forge &&
        link.changeRequestForgeId === query.pullRequestNodeId &&
        forgeIdCompatible(link, query.pullRequestNodeId, query.baseRepositoryNodeId)
      ) {
        return link;
      }
    }
  }
  const repositoryPath =
    query.repositoryPath ??
    (query.repositoryOwner === undefined || query.repositoryName === undefined
      ? undefined
      : githubRepositoryPath(query.repositoryOwner, query.repositoryName));
  if (repositoryPath === undefined || query.number === undefined) {
    return undefined;
  }
  const wanted = pullRequestPathLookupKey(query.projectId, repositoryPath, query.number);
  for (const link of state.byId.values()) {
    if (
      link.status === "active" &&
      link.host === host &&
      onQueriedForge(link) &&
      pullRequestPathLookupKey(link.projectId, link.repositoryPath, link.number) === wanted &&
      forgeIdCompatible(link, query.pullRequestNodeId, query.baseRepositoryNodeId)
    ) {
      return link;
    }
  }
  const historicalEntries = state.historicalDisplayByKey.get(wanted);
  if (historicalEntries === undefined) return undefined;
  for (const historical of historicalEntries) {
    const canonical = resolveCanonicalPullRequestLink(state, historical.linkId);
    if (
      canonical !== undefined &&
      canonical.status === "active" &&
      canonical.host === host &&
      onQueriedForge(canonical) &&
      String(canonical.projectId) === projectKey &&
      forgeIdCompatible(canonical, query.pullRequestNodeId, query.baseRepositoryNodeId)
    ) {
      return canonical;
    }
  }
  return undefined;
}

/**
 * Every `merged-into` link ID whose redirect chain resolves to `linkId`.
 */
export function listMergedPullRequestLinkIds(
  state: PullRequestLinkRegistryState,
  linkId: PullRequestLinkId,
): ReadonlyArray<PullRequestLinkId> {
  const canonical = resolveCanonicalPullRequestLink(state, linkId);
  if (canonical === undefined) return [];
  const canonicalId = String(canonical.linkId);
  const merged: PullRequestLinkId[] = [];
  for (const link of state.byId.values()) {
    if (link.status !== "merged-into") continue;
    const resolved = resolveCanonicalPullRequestLink(state, link.linkId);
    if (resolved !== undefined && String(resolved.linkId) === canonicalId) {
      merged.push(link.linkId);
    }
  }
  return merged;
}

/**
 * Every `(owner, name, number)` coordinate — current and historical, including
 * merged duplicate links — that resolves to `linkId`.
 */
export function listPullRequestDisplayAliases(
  state: PullRequestLinkRegistryState,
  linkId: PullRequestLinkId,
): ReadonlyArray<PullRequestDisplayCoordinate> {
  const canonical = resolveCanonicalPullRequestLink(state, linkId);
  if (canonical === undefined) return [];
  const canonicalId = String(canonical.linkId);
  const byKey = new Map<string, PullRequestDisplayCoordinate>();
  const add = (coord: { readonly repositoryPath: string; readonly number: number }) => {
    const key = `${coord.repositoryPath.toLowerCase()}#${coord.number}`;
    if (!byKey.has(key)) {
      byKey.set(key, { ...githubCoordinatesOfPath(coord.repositoryPath), number: coord.number });
    }
  };
  add(canonical);
  for (const entries of state.historicalDisplayByKey.values()) {
    for (const entry of entries) {
      const resolved = resolveCanonicalPullRequestLink(state, entry.linkId);
      if (resolved !== undefined && String(resolved.linkId) === canonicalId) {
        add(entry);
      }
    }
  }
  return [...byKey.values()];
}

interface RepositoryEquivalenceGroup {
  readonly baseRepositoryNodeId?: string;
  readonly names: Set<string>;
  canonical: { readonly path: string; readonly order: number };
}

function projectRepositoryGroups(
  state: PullRequestLinkRegistryState,
  projectId: ProjectId | string,
): ReadonlyArray<RepositoryEquivalenceGroup> {
  const projectKey = String(projectId);
  const byCanonicalLinkId = new Map<string, Set<string>>();
  for (const link of state.byId.values()) {
    if (link.status !== "active" || String(link.projectId) !== projectKey) continue;
    const names = new Set<string>([link.repositoryPath.toLowerCase()]);
    byCanonicalLinkId.set(String(link.linkId), names);
  }
  for (const entries of state.historicalDisplayByKey.values()) {
    for (const entry of entries) {
      if (String(entry.projectId) !== projectKey) continue;
      const resolved = resolveCanonicalPullRequestLink(state, entry.linkId);
      if (resolved === undefined || resolved.status !== "active") continue;
      const names = byCanonicalLinkId.get(String(resolved.linkId));
      names?.add(entry.repositoryPath.toLowerCase());
    }
  }

  const groups: RepositoryEquivalenceGroup[] = [];
  const byNodeId = new Map<string, RepositoryEquivalenceGroup>();
  const currentNodeIdsByName = new Map<string, Set<string>>();
  for (const link of state.byId.values()) {
    if (link.status !== "active" || String(link.projectId) !== projectKey) continue;
    const currentName = link.repositoryPath.toLowerCase();
    const baseRepositoryNodeId = link.repositoryForgeId;
    if (baseRepositoryNodeId !== undefined) {
      let currentOwners = currentNodeIdsByName.get(currentName);
      if (currentOwners === undefined) {
        currentOwners = new Set<string>();
        currentNodeIdsByName.set(currentName, currentOwners);
      }
      currentOwners.add(baseRepositoryNodeId);
    }
    const names = byCanonicalLinkId.get(String(link.linkId)) ?? new Set<string>();
    const existing =
      baseRepositoryNodeId === undefined ? undefined : byNodeId.get(baseRepositoryNodeId);
    if (existing !== undefined) {
      for (const name of names) existing.names.add(name);
      if (link.displayOrder >= existing.canonical.order) {
        existing.canonical = { path: link.repositoryPath, order: link.displayOrder };
      }
      continue;
    }
    const group: RepositoryEquivalenceGroup = {
      ...(baseRepositoryNodeId === undefined ? {} : { baseRepositoryNodeId }),
      names: new Set(names),
      canonical: { path: link.repositoryPath, order: link.displayOrder },
    };
    groups.push(group);
    if (baseRepositoryNodeId !== undefined) {
      byNodeId.set(baseRepositoryNodeId, group);
    }
  }

  // Never let a reused repository name bridge two distinct baseRepositoryNodeIds:
  // - If multiple active repository node IDs currently claim a name, strip it
  //   from every group so it cannot alias to another name.
  // - If one active repository node ID currently owns a name, strip that name
  //   from any group with a KNOWN different baseRepositoryNodeId. Keep it on an
  //   unbackfilled group (`baseRepositoryNodeId === undefined`) unless that
  //   group's names span two distinct known current repository node IDs.
  // - If a purely historical name was used by multiple distinct repository node
  //   IDs, strip it from every group so equivalence fails closed.
  const allNodeIdsByName = new Map<string, Set<string>>();
  for (const group of groups) {
    if (group.baseRepositoryNodeId === undefined) continue;
    for (const name of group.names) {
      let owners = allNodeIdsByName.get(name);
      if (owners === undefined) {
        owners = new Set<string>();
        allNodeIdsByName.set(name, owners);
      }
      owners.add(String(group.baseRepositoryNodeId));
    }
  }
  for (const group of groups) {
    if (group.baseRepositoryNodeId === undefined) {
      const effectiveOwners = new Set<string>();
      for (const name of group.names) {
        const owners = currentNodeIdsByName.get(name) ?? allNodeIdsByName.get(name);
        if (owners !== undefined) {
          for (const owner of owners) effectiveOwners.add(owner);
        }
      }
      if (effectiveOwners.size > 1) {
        group.names.clear();
        continue;
      }
    }
    for (const name of Array.from(group.names)) {
      const currentOwners = currentNodeIdsByName.get(name);
      if (currentOwners !== undefined && currentOwners.size > 1) {
        group.names.delete(name);
        continue;
      }
      if (currentOwners !== undefined && currentOwners.size === 1) {
        const [soleOwner] = currentOwners;
        if (
          soleOwner !== undefined &&
          group.baseRepositoryNodeId !== undefined &&
          String(group.baseRepositoryNodeId) !== soleOwner
        ) {
          group.names.delete(name);
        }
        continue;
      }
      const historicalOwners = allNodeIdsByName.get(name);
      if (historicalOwners !== undefined && historicalOwners.size > 1) {
        group.names.delete(name);
      }
    }
  }
  return groups;
}

/**
 * Whether two `owner/name` repository names refer to the same base repository
 * in `projectId`, either directly (case-insensitive) or because one renamed or
 * transferred into the other on a recorded pull-request link or shared base
 * repository node ID.
 */
export function areSamePullRequestRepositoryInProject(
  state: PullRequestLinkRegistryState,
  projectId: ProjectId | string,
  left: { readonly owner: string; readonly name: string },
  right: { readonly owner: string; readonly name: string },
): boolean {
  const leftKey = `${left.owner.toLowerCase()}/${left.name.toLowerCase()}`;
  const rightKey = `${right.owner.toLowerCase()}/${right.name.toLowerCase()}`;
  if (leftKey === rightKey) return true;
  for (const group of projectRepositoryGroups(state, projectId)) {
    if (group.names.has(leftKey) && group.names.has(rightKey)) return true;
  }
  return false;
}

/**
 * Canonical current display `(owner, name)` for a repository in `projectId` if
 * any recorded pull-request link knows `candidate` (either currently or as a
 * pre-rename historical alias).
 */
export function canonicalPullRequestRepositoryInProject(
  state: PullRequestLinkRegistryState,
  projectId: ProjectId | string,
  candidate: { readonly owner: string; readonly name: string },
):
  | {
      readonly owner: string;
      readonly name: string;
      readonly baseRepositoryNodeId?: GithubRepositoryNodeId;
    }
  | undefined {
  const key = `${candidate.owner.toLowerCase()}/${candidate.name.toLowerCase()}`;
  let best: RepositoryEquivalenceGroup | undefined;
  for (const group of projectRepositoryGroups(state, projectId)) {
    if (!group.names.has(key)) continue;
    if (
      best === undefined ||
      (best.baseRepositoryNodeId === undefined && group.baseRepositoryNodeId !== undefined) ||
      (Boolean(best.baseRepositoryNodeId) === Boolean(group.baseRepositoryNodeId) &&
        group.canonical.order > best.canonical.order)
    ) {
      best = group;
    }
  }
  if (best === undefined) return undefined;
  const { repositoryOwner, repositoryName } = githubCoordinatesOfPath(best.canonical.path);
  return {
    owner: repositoryOwner,
    name: repositoryName,
    ...(best.baseRepositoryNodeId === undefined
      ? {}
      : { baseRepositoryNodeId: best.baseRepositoryNodeId }),
  };
}

/**
 * Picks the surviving link when backfill discovers two or more active links
 * resolving to the same pull request node ID: the one linked first stays.
 */
export function selectSurvivingPullRequestLink(links: ReadonlyArray<PullRequestLinkRecord>): {
  readonly survivor: PullRequestLinkRecord;
  readonly duplicates: ReadonlyArray<PullRequestLinkRecord>;
} {
  const sorted = [...links].sort(compareLinkEarliestFirst);
  const [survivor, ...duplicates] = sorted;
  if (survivor === undefined) {
    throw new Error("Expected at least one pull request link to select a survivor.");
  }
  return { survivor, duplicates };
}

function compareLinkEarliestFirst(
  left: PullRequestLinkRecord,
  right: PullRequestLinkRecord,
): number {
  const leftMs = Date.parse(left.linkedAt);
  const rightMs = Date.parse(right.linkedAt);
  if (Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs !== rightMs) {
    return leftMs - rightMs;
  }
  const timestampOrder = left.linkedAt.localeCompare(right.linkedAt);
  if (timestampOrder !== 0) return timestampOrder;
  if (left.createdOrder !== right.createdOrder) return left.createdOrder - right.createdOrder;
  return String(left.linkId).localeCompare(String(right.linkId));
}

/**
 * Returns only the forge IDs present in `observed` that `link` does not yet
 * have recorded, or `undefined` when nothing new needs to be backfilled.
 */
export function missingPullRequestForgeIds(
  link: PullRequestLinkRecord,
  observed: {
    readonly pullRequestNodeId?: GithubPullRequestNodeId;
    readonly baseRepositoryNodeId?: GithubRepositoryNodeId;
  },
):
  | {
      readonly pullRequestNodeId?: GithubPullRequestNodeId;
      readonly baseRepositoryNodeId?: GithubRepositoryNodeId;
    }
  | undefined {
  const pullRequestNodeId =
    link.changeRequestForgeId === undefined ? observed.pullRequestNodeId : undefined;
  const baseRepositoryNodeId =
    link.repositoryForgeId === undefined ? observed.baseRepositoryNodeId : undefined;
  if (pullRequestNodeId === undefined && baseRepositoryNodeId === undefined) return undefined;
  return {
    ...(pullRequestNodeId === undefined ? {} : { pullRequestNodeId }),
    ...(baseRepositoryNodeId === undefined ? {} : { baseRepositoryNodeId }),
  };
}

/**
 * Whether an observation carries updated display/lookup fields for `link`.
 * Optional fields omitted by the observation never clear previously recorded values.
 */
export function pullRequestDisplayFieldsChanged(
  link: PullRequestLinkRecord,
  observed: {
    readonly repositoryOwner: string;
    readonly repositoryName: string;
    readonly number: number;
    readonly url?: string;
    readonly baseBranch?: string;
    readonly headOwner?: string;
    readonly headBranch?: string;
  },
): boolean {
  if (
    link.repositoryPath !==
      githubRepositoryPath(observed.repositoryOwner, observed.repositoryName) ||
    link.number !== observed.number
  ) {
    return true;
  }
  if (observed.url !== undefined && link.url !== observed.url) return true;
  if (observed.baseBranch !== undefined && link.baseBranch !== observed.baseBranch) return true;
  if (observed.headOwner !== undefined && link.headOwner !== observed.headOwner) return true;
  if (observed.headBranch !== undefined && link.headBranch !== observed.headBranch) return true;
  return false;
}

export interface PullRequestLinkSwitchSnapshot {
  readonly mergeWhenReadyOn: boolean;
  readonly autoFix: { readonly on: boolean; readonly threadId?: string };
  readonly watch: { readonly on: boolean; readonly threadId?: string };
}

export type PullRequestSwitchMergeAction = "keep-on" | "turn-off" | "already-off";

export interface PullRequestSwitchMergeDecision {
  readonly mergeWhenReady: PullRequestSwitchMergeAction;
  readonly autoFix: PullRequestSwitchMergeAction;
  readonly watch: PullRequestSwitchMergeAction;
  /** Every switch that was on in only one of the two duplicate links and must be turned off. */
  readonly disabledSwitches: ReadonlyArray<PullRequestSwitchKind>;
}

/**
 * Reconciles Merge when ready, Auto-fix, and pull-request watch when two
 * duplicate links resolve to the same pull request node ID: each switch stays
 * ON only if it was ON in both links; otherwise it is turned OFF.
 */
export function reconcileMergedPullRequestSwitches(
  surviving: PullRequestLinkSwitchSnapshot,
  merged: PullRequestLinkSwitchSnapshot,
): PullRequestSwitchMergeDecision {
  const decide = (leftOn: boolean, rightOn: boolean): PullRequestSwitchMergeAction => {
    if (leftOn && rightOn) return "keep-on";
    if (leftOn || rightOn) return "turn-off";
    return "already-off";
  };
  const mergeWhenReady = decide(surviving.mergeWhenReadyOn, merged.mergeWhenReadyOn);
  const autoFix = decide(surviving.autoFix.on, merged.autoFix.on);
  const watch = decide(surviving.watch.on, merged.watch.on);
  const disabledSwitches: PullRequestSwitchKind[] = [];
  if (mergeWhenReady === "turn-off") disabledSwitches.push("merge-when-ready");
  if (autoFix === "turn-off") disabledSwitches.push("auto-fix");
  if (watch === "turn-off") disabledSwitches.push("watch");
  return { mergeWhenReady, autoFix, watch, disabledSwitches };
}

export interface DuplicatePullRequestSwitchNotice {
  readonly threadId: string;
  readonly switches: ReadonlyArray<PullRequestSwitchKind>;
  readonly notice: string;
}

const SWITCH_LABELS: Readonly<Record<PullRequestSwitchKind, string>> = {
  "merge-when-ready": "Merge when ready",
  "auto-fix": "Auto-fix",
  watch: "Pull request watch",
};

/**
 * Builds one concise notice per affected thread naming every switch turned off
 * during a duplicate link merge and explaining why, so the person can turn it
 * back on.
 */
export function buildDuplicatePullRequestSwitchNotices(input: {
  readonly pullRequestNumber: number;
  readonly decision: PullRequestSwitchMergeDecision;
  readonly surviving: PullRequestLinkSwitchSnapshot;
  readonly merged: PullRequestLinkSwitchSnapshot;
  readonly allLinkedThreadIds: ReadonlyArray<string>;
}): ReadonlyArray<DuplicatePullRequestSwitchNotice> {
  if (input.decision.disabledSwitches.length === 0) return [];
  const switchesByThread = new Map<string, Set<PullRequestSwitchKind>>();
  const add = (threadId: string | undefined, kind: PullRequestSwitchKind) => {
    if (threadId === undefined || threadId === "") return;
    let set = switchesByThread.get(threadId);
    if (set === undefined) {
      set = new Set();
      switchesByThread.set(threadId, set);
    }
    set.add(kind);
  };

  if (input.decision.mergeWhenReady === "turn-off") {
    for (const threadId of input.allLinkedThreadIds) add(threadId, "merge-when-ready");
  }
  if (input.decision.autoFix === "turn-off") {
    const autoFixThread = input.surviving.autoFix.on
      ? input.surviving.autoFix.threadId
      : input.merged.autoFix.threadId;
    if (autoFixThread !== undefined) add(autoFixThread, "auto-fix");
    else for (const threadId of input.allLinkedThreadIds) add(threadId, "auto-fix");
  }
  if (input.decision.watch === "turn-off") {
    const watchThread = input.surviving.watch.on
      ? input.surviving.watch.threadId
      : input.merged.watch.threadId;
    if (watchThread !== undefined) add(watchThread, "watch");
    else for (const threadId of input.allLinkedThreadIds) add(threadId, "watch");
  }

  const orderedKinds: ReadonlyArray<PullRequestSwitchKind> = [
    "merge-when-ready",
    "auto-fix",
    "watch",
  ];
  const notices: DuplicatePullRequestSwitchNotice[] = [];
  for (const [threadId, set] of switchesByThread) {
    const switches = orderedKinds.filter((kind) => set.has(kind));
    if (switches.length === 0) continue;
    const labels = switches.map((kind) => SWITCH_LABELS[kind]);
    const list = formatList(labels);
    const notice =
      switches.length === 1
        ? `${list} was turned off on pull request #${input.pullRequestNumber} because two duplicate links for the same pull request were merged and it was only on in one of them. You can turn it back on.`
        : `${list} were turned off on pull request #${input.pullRequestNumber} because two duplicate links for the same pull request were merged and they were only on in one of them. You can turn them back on.`;
    notices.push({ threadId, switches, notice });
  }
  return notices;
}

function formatList(items: ReadonlyArray<string>): string {
  if (items.length <= 1) return items[0] ?? "";
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`;
}

function appendUniqueThreads(
  existing: ReadonlyArray<CodeThreadId>,
  incoming: ReadonlyArray<CodeThreadId>,
): ReadonlyArray<CodeThreadId> {
  const result = [...existing];
  const seen = new Set(existing.map((id) => String(id)));
  for (const threadId of incoming) {
    if (result.length >= MAX_CODE_PULL_REQUEST_LINK_THREADS) break;
    const key = String(threadId);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(threadId);
  }
  return result;
}
