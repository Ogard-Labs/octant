import { describe, expect, it, vi } from "vitest";
import {
  decodeUtcTimestamp,
  type GithubAuthenticationSnapshot,
  type ProjectId,
  type WindowId,
} from "@octant/contracts";
import type { ActivityWindow } from "@octant/contracts/code-home-activity";
import type { GhHomeActivityResult, GhHomeActivityRow } from "../github/ghHomeActivityPort";
import { contributeGithubActivity } from "../plugins/github/githubActivityIntegration";
import {
  createIntegrationHostPort,
  integrationActivitySourceSlot,
} from "../integration/integrationHostPort";
import { createCodeHomeForgeRead } from "./codeHomeForgeRead";

const windowId = "83000000-0000-4000-8000-0000000000aa" as WindowId;
const projectId = "83000000-0000-4000-8000-000000000004" as ProjectId;
const deniedProject = "83000000-0000-4000-8000-000000000005" as ProjectId;
const START_MS = 1_700_000_000_000;
const START_CHECKED_AT = new Date(START_MS).toISOString();

const current: ActivityWindow = {
  from: null,
  until: decodeUtcTimestamp("2026-08-21T00:00:00.000Z"),
};

const readySnapshot = (login = "henrik"): GithubAuthenticationSnapshot => ({
  state: "ready",
  account: { login, gitProtocol: "https", scopes: [] },
  capabilities: [
    { kind: "pull-requests-read", available: true },
    { kind: "issues-read", available: true },
    { kind: "repository-catalogue", available: true },
  ],
});

const mergedRow: GhHomeActivityRow = {
  kind: "prs-merged",
  number: 42,
  title: "Ship it",
  mergedAt: "2026-08-20T10:00:00Z",
  mergedBy: "henrik",
};
const closedRow: GhHomeActivityRow = {
  kind: "issues-closed",
  number: 11,
  title: "Real issue",
  closedAt: "2026-08-20T09:05:00Z",
  closedBy: "henrik",
};
const releaseRow: GhHomeActivityRow = {
  kind: "releases-published",
  releaseId: 77,
  tag: "v1.2.3",
  name: "One two three",
  url: "https://github.com/octant-dev/octant/releases/tag/v1.2.3",
  publishedAt: "2026-08-19T12:00:00Z",
  publishedBy: "henrik",
};

const repository = {
  projectId,
  repositoryOwner: "Octant-Dev",
  repositoryName: "Octant",
};

type ObserveCall = (input: {
  readonly owner: string;
  readonly name: string;
  readonly card: "prs-merged" | "issues-closed" | "releases-published";
  readonly since: string | undefined;
  readonly until: string | undefined;
  readonly signal: AbortSignal;
}) => Promise<GhHomeActivityResult>;

const deferred = <T>() => {
  const box: { resolve?: (value: T) => void } = {};
  const promise = new Promise<T>((res) => {
    box.resolve = res;
  });
  return { promise, resolve: (value: T) => box.resolve?.(value) };
};

/**
 * Feeds raw `gh` responses through the real bundled registration in a real
 * host slot, so the tests exercise the production bridge between the
 * integration's activity source and the forge seam.
 */
function fixture(options: {
  readonly snapshot?: GithubAuthenticationSnapshot | (() => GithubAuthenticationSnapshot);
  readonly effective?: boolean;
  readonly repositories?: ReadonlyArray<typeof repository & { readonly host?: string }>;
  readonly denied?: ReadonlySet<string>;
  readonly hostProfile?: (
    host: string,
  ) => Promise<{ host: string; login: string; active: boolean } | undefined>;
  /** The active profile in state ready alone; see `readyProfile`. */
  readonly readyProfile?: (
    host: string,
  ) => Promise<{ host: string; login: string; active: boolean } | undefined>;
  readonly results?: ReadonlyArray<GhHomeActivityResult>;
  readonly observe?: ObserveCall;
  /** Repositories a given window admits; overrides `repositories` when given. */
  readonly repositoriesFor?: (
    windowId: WindowId,
  ) => ReadonlyArray<typeof repository & { readonly host?: string }>;
}) {
  const queue = [...(options.results ?? [{ status: "ready", rows: [mergedRow] }])];
  const observe = vi.fn<ObserveCall>(
    options.observe ??
      (async (): Promise<GhHomeActivityResult> =>
        queue.length > 1 ? queue.shift()! : (queue[0] ?? { status: "ready", rows: [] })),
  );
  let nowMs = START_MS;
  let effective = options.effective ?? true;
  const snapshotOf = options.snapshot;
  const capabilitySnapshot = vi.fn(async () =>
    typeof snapshotOf === "function" ? snapshotOf() : (snapshotOf ?? readySnapshot()),
  );
  const slot = integrationActivitySourceSlot(() => effective);
  const host = createIntegrationHostPort({
    registerActivitySource: slot.registerActivitySource,
  });
  const contribute = (observePort: ObserveCall) =>
    contributeGithubActivity(host, {
      capabilitySnapshot,
      effective: () => effective,
      observe: observePort,
      ...(options.hostProfile === undefined ? {} : { hostProfile: options.hostProfile }),
      ...(options.readyProfile === undefined ? {} : { readyProfile: options.readyProfile }),
    });
  const registration = contribute(observe);
  const denied = options.denied ?? new Set<string>();
  const listRepositories = vi.fn(async (asked: WindowId) =>
    (options.repositoriesFor?.(asked) ?? options.repositories ?? [repository]).filter(
      (entry) => !denied.has(String(entry.projectId)),
    ),
  );
  const { forgeRead, forgeAccount, forgeRepositoryEpoch } = createCodeHomeForgeRead({
    source: slot.current,
    listRepositories,
    now: () => nowMs,
  });
  return {
    forgeRead,
    forgeAccount,
    forgeRepositoryEpoch,
    observe,
    capabilitySnapshot,
    listRepositories,
    slot,
    registration,
    contribute,
    setEffective: (value: boolean) => {
      effective = value;
    },
    advance: (ms: number) => {
      nowMs += ms;
    },
  };
}

const read = (
  forgeRead: ReturnType<typeof fixture>["forgeRead"],
  input: { readonly refresh?: boolean; readonly admission?: () => boolean } = {},
) =>
  forgeRead({
    windowId,
    card: "prs-merged",
    current,
    refresh: input.refresh ?? false,
    ...(input.admission === undefined ? {} : { admission: input.admission }),
  });

describe("createCodeHomeForgeRead", () => {
  it("refuses an insecure account as a labeled fallback without calling gh", async () => {
    const { forgeRead, observe } = fixture({
      snapshot: { state: "insecure-storage", capabilities: [] },
    });
    const result = await read(forgeRead);
    expect(result).toEqual({ status: "fallback", fallback: "insecure-github-storage" });
    expect(observe).not.toHaveBeenCalled();
  });

  it("treats an external token with no ready stored github.com login as insecure storage, not a connection", async () => {
    const { forgeRead, observe } = fixture({
      snapshot: { state: "external-token", capabilities: [] },
      // A stored login in plain-text storage is no ready profile.
      readyProfile: async () => undefined,
      hostProfile: async (asked) => ({ host: asked, login: "plain", active: true }),
    });
    expect(await read(forgeRead)).toEqual({
      status: "fallback",
      fallback: "insecure-github-storage",
    });
    expect(observe).not.toHaveBeenCalled();
  });

  it("reads Home as gh's stored login when a token is exported beside it, on github.com and an Enterprise host", async () => {
    const enterprise = "github.acme.example";
    const { forgeRead, observe } = fixture({
      snapshot: { state: "external-token", capabilities: [] },
      repositories: [repository, { ...repository, repositoryName: "Widgets", host: enterprise }],
      readyProfile: async (asked) =>
        asked === "github.com" ? { host: "github.com", login: "Henrik", active: true } : undefined,
      hostProfile: async (asked) =>
        asked === enterprise ? { host: enterprise, login: "Mona", active: true } : undefined,
    });

    const result = await read(forgeRead);

    expect(result).toMatchObject({ status: "ready" });
    expect(observe).toHaveBeenCalledTimes(2);
    // github.com is read as its stored login, the Enterprise host as its own.
    expect(observe.mock.calls.map(([input]) => input.name)).toEqual(["Octant", "Widgets"]);
  });

  it("refuses a disconnected account as a labeled fallback", async () => {
    const { forgeRead, observe } = fixture({
      snapshot: { state: "unauthorized", capabilities: [] },
    });
    expect(await read(forgeRead)).toEqual({
      status: "fallback",
      fallback: "no-github-connection",
    });
    expect(observe).not.toHaveBeenCalled();
  });

  it("reports an unobservable account as a read failure, not a fallback", async () => {
    const { forgeRead, observe } = fixture({
      snapshot: { state: "unavailable", capabilities: [] },
    });
    expect(await read(forgeRead)).toEqual({
      status: "unavailable",
      reason: "read-failed",
    });
    expect(observe).not.toHaveBeenCalled();
  });

  it("refuses when the bundled integration is not effective, without observing credentials", async () => {
    const { forgeRead, observe, capabilitySnapshot } = fixture({ effective: false });
    expect(await read(forgeRead)).toEqual({
      status: "unavailable",
      reason: "not-connected",
    });
    expect(observe).not.toHaveBeenCalled();
    expect(capabilitySnapshot).not.toHaveBeenCalled();
  });

  it("reports a rate-limited capability snapshot honestly", async () => {
    const { forgeRead, observe } = fixture({
      snapshot: { ...readySnapshot(), state: "rate-limited" },
    });
    expect(await read(forgeRead)).toEqual({
      status: "unavailable",
      reason: "rate-limited",
    });
    expect(observe).not.toHaveBeenCalled();
  });

  it("refuses when the pull-requests capability is not granted", async () => {
    const { forgeRead, observe } = fixture({
      snapshot: {
        state: "scope-limited",
        account: readySnapshot().account,
        capabilities: [{ kind: "pull-requests-read", available: false }],
      },
    });
    expect(await read(forgeRead)).toEqual({
      status: "unavailable",
      reason: "not-connected",
    });
    expect(observe).not.toHaveBeenCalled();
  });

  it("returns normalized records witnessed per Project and skips denied Projects without fetching", async () => {
    const { forgeRead, observe } = fixture({
      repositories: [
        repository,
        { ...repository, projectId: deniedProject, repositoryName: "Other" },
      ],
      denied: new Set([String(deniedProject)]),
    });
    const result = await read(forgeRead);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.checkedAt).toBe(START_CHECKED_AT);
    expect(result.queriedScope).toEqual([`${projectId}|octant-dev/octant`]);
    expect(result.records).toHaveLength(1);
    expect(result.records[0]).toMatchObject({
      projectId: String(projectId),
      repositoryKey: "octant-dev/octant",
      record: {
        kind: "prs-merged",
        id: "octant-dev/octant#42",
        mergedBy: "henrik",
      },
    });
    expect(observe).toHaveBeenCalledTimes(1);
    expect(vi.mocked(observe).mock.calls[0]![0]).toMatchObject({
      owner: "Octant-Dev",
      name: "Octant",
    });
  });

  it("counts only the signed-in person's own merges, never another actor's", async () => {
    const { forgeRead } = fixture({
      results: [
        {
          status: "ready",
          rows: [
            mergedRow,
            { ...mergedRow, number: 7, mergedBy: "teammate" },
            { ...mergedRow, number: 8, mergedBy: "HENRIK" },
          ],
        },
      ],
    });
    const result = await read(forgeRead);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.records.map((entry) => entry.record.id)).toEqual([
      "octant-dev/octant#42",
      "octant-dev/octant#8",
    ]);
  });

  it("reads an Enterprise repository as the account signed in on its host and counts only that account's merges", async () => {
    const host = "github.acme.example";
    const { forgeRead, observe } = fixture({
      repositories: [{ ...repository, host }],
      hostProfile: async (asked) =>
        asked === host ? { host, login: "Mona", active: true } : undefined,
      results: [
        {
          status: "ready",
          rows: [mergedRow, { ...mergedRow, number: 9, mergedBy: "mona" }],
        },
      ],
    });

    const result = await read(forgeRead);

    expect(observe).toHaveBeenCalledWith(
      expect.objectContaining({ profile: { host, login: "Mona", active: true } }),
    );
    expect(result).toMatchObject({ status: "ready" });
    if (result.status !== "ready") return;
    expect(result.records.map((entry) => entry.record)).toEqual([
      expect.objectContaining({ id: "github.acme.example/octant-dev/octant#9", host }),
    ]);
  });

  it("keeps github.com activity when an Enterprise repository's host has no sign-in", async () => {
    const { forgeRead, observe } = fixture({
      repositories: [
        repository,
        { ...repository, repositoryName: "Widgets", host: "github.acme.example" },
      ],
      hostProfile: async () => undefined,
    });

    const result = await read(forgeRead);

    expect(observe).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: "partial", signedOutHosts: ["github.acme.example"] });
    if (result.status !== "partial") return;
    expect(result.records.map((entry) => entry.record.id)).toEqual([
      expect.stringMatching(/^octant-dev\/octant#/),
    ]);
  });

  it("reads an Enterprise host for a person signed out of github.com", async () => {
    const host = "github.acme.example";
    const { forgeRead, observe } = fixture({
      snapshot: { state: "unauthorized", capabilities: [] },
      repositories: [repository, { ...repository, repositoryName: "Widgets", host }],
      hostProfile: async (asked) =>
        asked === host ? { host, login: "Mona", active: true } : undefined,
      results: [{ status: "ready", rows: [{ ...mergedRow, mergedBy: "mona" }] }],
    });

    const result = await read(forgeRead);

    expect(observe).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ status: "partial", signedOutHosts: ["github.com"] });
    if (result.status !== "partial") return;
    expect(result.records.map((entry) => entry.record)).toEqual([
      expect.objectContaining({ id: "github.acme.example/octant-dev/widgets#42", host }),
    ]);
  });

  it("answers an empty partial read naming the host when every repository's host is signed out", async () => {
    const { forgeRead, observe } = fixture({
      repositories: [{ ...repository, host: "github.acme.example" }],
      hostProfile: async () => undefined,
    });

    const result = await read(forgeRead);

    expect(observe).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: "partial",
      records: [],
      signedOutHosts: ["github.acme.example"],
    });
  });

  it("reads Home as ready beside a Project on GitLab, and shows a person signed out of github.com with only GitLab beside it what Octant recorded", async () => {
    // A Project on GitLab, a look-alike or an SSH alias has no connected
    // repository, so it is never listed here and never named as signed out.
    const signedIn = fixture({ repositories: [repository] });
    const ready = await read(signedIn.forgeRead);
    expect(ready).toMatchObject({ status: "ready" });
    expect(ready).not.toHaveProperty("signedOutHosts");

    const signedOut = fixture({
      snapshot: { state: "unauthorized", capabilities: [] },
      repositories: [],
    });
    expect(await read(signedOut.forgeRead)).toEqual({
      status: "fallback",
      fallback: "no-github-connection",
    });
    expect(signedOut.observe).not.toHaveBeenCalled();
  });

  it("lets two windows that read different Projects read side by side, and retires both windows' rows on an access loss either confirms", async () => {
    const otherWindow = "83000000-0000-4000-8000-0000000000bb" as WindowId;
    const host = "github.acme.example";
    const gate = deferred<GhHomeActivityResult>();
    let calls = 0;
    const { forgeRead, forgeRepositoryEpoch } = fixture({
      repositoriesFor: (asked) =>
        asked === otherWindow
          ? [repository, { ...repository, repositoryName: "Widgets", host }]
          : [repository],
      hostProfile: async () => ({ host, login: "mona", active: true }),
      observe: async () => {
        calls += 1;
        // The first window's read is held while the other window reads.
        if (calls === 1) return gate.promise;
        if (calls > 3) return { status: "partial", reason: "repository-missing", rows: [] };
        return { status: "ready", rows: [mergedRow] };
      },
    });

    const first = forgeRead({ windowId, card: "prs-merged", current, refresh: false });
    const second = await forgeRead({
      windowId: otherWindow,
      card: "prs-merged",
      current,
      refresh: true,
    });
    gate.resolve({ status: "ready", rows: [mergedRow] });
    const firstResult = await first;

    expect(second.status).toBe("ready");
    expect(firstResult).toMatchObject({ status: "ready" });
    if (firstResult.status !== "ready") return;
    const [row] = firstResult.records;
    expect(row?.accessAccount).toBe("henrik");

    // The other window's refresh confirms the repository is gone: the first
    // window's rows, read under the same github.com sign-in, retire too.
    expect(forgeRepositoryEpoch("henrik", "octant-dev/octant")).toBe(row?.repositoryEpoch);
    await forgeRead({ windowId: otherWindow, card: "prs-merged", current, refresh: true });
    expect(forgeRepositoryEpoch("henrik", "octant-dev/octant")).not.toBe(row?.repositoryEpoch);
  });

  it("reads an Enterprise repository again once the login on its host changes", async () => {
    const host = "github.acme.example";
    let login = "mona";
    const { forgeRead, forgeAccount, observe } = fixture({
      repositories: [{ ...repository, host }],
      hostProfile: async () => ({ host, login, active: true }),
      results: [{ status: "ready", rows: [{ ...mergedRow, mergedBy: "mona" }] }],
    });

    await read(forgeRead);
    const before = await forgeAccount("prs-merged", windowId);
    login = "octocat";
    const after = await forgeAccount("prs-merged", windowId);
    await read(forgeRead);

    expect(before).not.toEqual(after);
    expect(observe).toHaveBeenCalledTimes(2);
  });

  it("counts only the signed-in person's own closures and releases", async () => {
    const { forgeRead } = fixture({
      results: [
        {
          status: "ready",
          rows: [closedRow, { ...closedRow, number: 12, closedBy: "teammate" }],
        },
      ],
    });
    const closed = await forgeRead({ windowId, card: "issues-closed", current, refresh: false });
    expect(closed.status).toBe("ready");
    if (closed.status !== "ready") return;
    expect(closed.records.map((entry) => entry.record.id)).toEqual(["octant-dev/octant#11"]);
  });

  it("identifies a release by its stable id and only counts the person's publish", async () => {
    const { forgeRead } = fixture({
      results: [
        {
          status: "partial",
          reason: "incomplete",
          rows: [releaseRow, { ...releaseRow, releaseId: 78, publishedBy: "teammate" }],
        },
      ],
    });
    const result = await forgeRead({
      windowId,
      card: "releases-published",
      current,
      refresh: false,
    });
    expect(result.status).toBe("partial");
    if (result.status !== "partial") return;
    expect(result.records).toHaveLength(1);
    expect(result.records[0]!.record).toMatchObject({
      kind: "releases-published",
      id: "octant-dev/octant/releases/77",
      tag: "v1.2.3",
    });
  });

  it("drops a release whose link is not a canonical tag page for the repository", async () => {
    const { forgeRead } = fixture({
      results: [
        {
          status: "partial",
          reason: "incomplete",
          rows: [
            {
              ...releaseRow,
              url: "https://github.com/octant-dev/other/releases/tag/v1.2.3",
            },
            { ...releaseRow, releaseId: 78, url: "https://evil.example/x", tag: "v9" },
            {
              ...releaseRow,
              releaseId: 79,
              url: "https://user:pw@github.com/octant-dev/octant/releases/tag/v1",
            },
            {
              ...releaseRow,
              releaseId: 80,
              url: "https://github.com.evil.example/octant-dev/octant/releases/tag/v1",
            },
          ],
        },
      ],
    });
    const result = await forgeRead({
      windowId,
      card: "releases-published",
      current,
      refresh: false,
    });
    expect(result.status).toBe("partial");
    if (result.status !== "partial") return;
    expect(result.records).toHaveLength(0);
  });

  it("serves the one-minute cache before refetching, and refresh bypasses it", async () => {
    const { forgeRead, observe, advance } = fixture({});
    const first = await read(forgeRead);
    const second = await read(forgeRead);
    expect(observe).toHaveBeenCalledTimes(1);
    if (first.status === "ready" && second.status === "ready") {
      expect(second.checkedAt).toBe(first.checkedAt);
    }
    advance(61_000);
    await read(forgeRead);
    expect(observe).toHaveBeenCalledTimes(2);
    await read(forgeRead, { refresh: true });
    expect(observe).toHaveBeenCalledTimes(3);
  });

  it("serves the last good rows as partial with their original checkedAt on a refused refresh", async () => {
    const { forgeRead, observe } = fixture({
      results: [
        { status: "ready", rows: [mergedRow] },
        { status: "unavailable", reason: "read-failed" },
      ],
    });
    const first = await read(forgeRead);
    const stale = await read(forgeRead, { refresh: true });
    expect(observe).toHaveBeenCalledTimes(2);
    expect(stale.status).toBe("partial");
    if (first.status !== "ready" || stale.status !== "partial") return;
    expect(stale.checkedAt).toBe(first.checkedAt);
    expect(stale.records).toHaveLength(1);
  });

  it("keeps one repository's rows when another fails, marked partial", async () => {
    const { forgeRead } = fixture({
      repositories: [repository, { ...repository, repositoryName: "Failing" }],
      results: [
        { status: "ready", rows: [mergedRow] },
        { status: "unavailable", reason: "rate-limited" },
      ],
    });
    const result = await read(forgeRead);
    expect(result.status).toBe("partial");
    if (result.status !== "partial") return;
    expect(result.records).toHaveLength(1);
    expect(result.checkedAt).toBe(START_CHECKED_AT);
    // Every admitted repository counts toward the scope the read ran under,
    // including the one that contributed no rows.
    expect(result.queriedScope).toEqual([
      `${projectId}|octant-dev/octant`,
      `${projectId}|octant-dev/failing`,
    ]);
  });

  it("evicts cached history when the signed-in account changes", async () => {
    let snapshot = readySnapshot("henrik");
    const { observe, slot, listRepositories } = fixture({ snapshot: () => snapshot });
    const read2 = createCodeHomeForgeRead({
      source: slot.current,
      listRepositories,
      now: () => START_MS,
    }).forgeRead;
    await read2({ windowId, card: "prs-merged", current, refresh: false });
    snapshot = readySnapshot("other-login");
    await read2({ windowId, card: "prs-merged", current, refresh: false });
    expect(observe).toHaveBeenCalledTimes(2);
  });

  it("purges a missing repository's cache and never serves its former rows", async () => {
    const { forgeRead, observe } = fixture({
      results: [
        { status: "ready", rows: [mergedRow] },
        { status: "partial", rows: [], reason: "repository-missing" },
      ],
    });
    await read(forgeRead);
    const after = await read(forgeRead, { refresh: true });
    expect(observe).toHaveBeenCalledTimes(2);
    // A 404 repo is no coverage at all: with nothing else read the whole
    // answer stays unavailable rather than reusing the earlier rows.
    expect(after).toMatchObject({ status: "unavailable", reason: "read-failed" });
  });

  it("closes a past window's search at its end, ceiled to the second", async () => {
    const lastMonth: ActivityWindow = {
      from: decodeUtcTimestamp("2023-10-01T00:00:00.000Z"),
      until: decodeUtcTimestamp("2023-11-01T00:00:00.500Z"),
    };
    const { forgeRead, observe } = fixture({});
    await forgeRead({ windowId, card: "prs-merged", current: lastMonth, refresh: false });
    expect(vi.mocked(observe).mock.calls[0]?.[0]).toMatchObject({
      since: "2023-10-01T00:00:00.000Z",
      until: "2023-11-01T00:00:01.000Z",
    });
  });

  it("reads a window ending near now as open-ended so its cache stays shared", async () => {
    const thisWeek: ActivityWindow = {
      from: decodeUtcTimestamp("2023-11-13T00:00:00.000Z"),
      until: decodeUtcTimestamp("2023-11-14T22:12:20.000Z"),
    };
    const { forgeRead, observe } = fixture({});
    await forgeRead({ windowId, card: "prs-merged", current: thisWeek, refresh: false });
    expect(vi.mocked(observe).mock.calls[0]?.[0]).toMatchObject({
      since: "2023-11-13T00:00:00.000Z",
      until: undefined,
    });
  });

  it("closes the search at the later comparison end when it is the bound that matters", async () => {
    const lastMonth: ActivityWindow = {
      from: decodeUtcTimestamp("2023-10-01T00:00:00.000Z"),
      until: decodeUtcTimestamp("2023-11-01T00:00:00.000Z"),
    };
    const monthBefore: ActivityWindow = {
      from: decodeUtcTimestamp("2023-09-01T00:00:00.000Z"),
      until: decodeUtcTimestamp("2023-10-01T00:00:00.000Z"),
    };
    const { forgeRead, observe } = fixture({});
    await forgeRead({
      windowId,
      card: "issues-closed",
      current: lastMonth,
      comparison: monthBefore,
      refresh: false,
    });
    expect(vi.mocked(observe).mock.calls[0]?.[0]).toMatchObject({
      since: "2023-09-01T00:00:00.000Z",
      until: "2023-11-01T00:00:00.000Z",
    });
  });

  it("does not share cache entries between reads with different upper bounds", async () => {
    const weekA: ActivityWindow = {
      from: decodeUtcTimestamp("2023-10-25T00:00:00.000Z"),
      until: decodeUtcTimestamp("2023-11-01T00:00:00.000Z"),
    };
    const weekB: ActivityWindow = {
      from: decodeUtcTimestamp("2023-10-25T00:00:00.000Z"),
      until: decodeUtcTimestamp("2023-11-05T00:00:00.000Z"),
    };
    const { forgeRead, observe } = fixture({});
    await forgeRead({ windowId, card: "prs-merged", current: weekA, refresh: false });
    await forgeRead({ windowId, card: "prs-merged", current: weekB, refresh: false });
    expect(observe).toHaveBeenCalledTimes(2);
    await forgeRead({ windowId, card: "prs-merged", current: weekA, refresh: false });
    expect(observe).toHaveBeenCalledTimes(2);
  });

  it("bumps a repository's access epoch when a refresh confirms it is missing", async () => {
    const { forgeRead, forgeRepositoryEpoch } = fixture({
      results: [
        { status: "ready", rows: [mergedRow] },
        { status: "partial", rows: [], reason: "repository-missing" },
      ],
    });
    await read(forgeRead);
    expect(forgeRepositoryEpoch("henrik", "octant-dev/octant")).toBe(0);
    await read(forgeRead, { refresh: true });
    expect(forgeRepositoryEpoch("henrik", "octant-dev/octant")).toBe(1);
  });

  it("drops a late success that races a confirmed access loss instead of resurrecting it", async () => {
    const gate = deferred<GhHomeActivityResult>();
    const newerRow: GhHomeActivityRow = { ...mergedRow, number: 55 };
    const { forgeRead, observe } = fixture({
      observe: vi
        .fn<ObserveCall>()
        .mockImplementationOnce(async () => gate.promise)
        .mockImplementationOnce(async () => ({
          status: "partial",
          rows: [],
          reason: "repository-missing",
        }))
        .mockImplementation(async () => ({ status: "ready", rows: [newerRow] })),
    });
    const racing = forgeRead({ windowId, card: "prs-merged", current, refresh: true });
    await vi.waitFor(() => {
      expect(observe).toHaveBeenCalledTimes(1);
    });
    const lost = await forgeRead({ windowId, card: "prs-merged", current, refresh: true });
    expect(lost).toMatchObject({ status: "unavailable" });
    gate.resolve({ status: "ready", rows: [mergedRow] });
    // The late answer arrived after the revocation it raced: it is dropped,
    // so the read ends honest instead of serving the revoked rows.
    expect(await racing).toMatchObject({ status: "unavailable" });
    const again = await forgeRead({ windowId, card: "prs-merged", current, refresh: false });
    // A repopulated cache would have skipped the fresh observation entirely.
    expect(observe).toHaveBeenCalledTimes(3);
    if (again.status !== "ready") throw new Error(`expected a ready read, got ${again.status}`);
    expect(again.records.map((entry) => entry.record.id)).toEqual(["octant-dev/octant#55"]);
  });

  it("drops the cached fallback when a refused refresh races a confirmed access loss", async () => {
    const gate = deferred<GhHomeActivityResult>();
    const { forgeRead, observe } = fixture({
      observe: vi
        .fn<ObserveCall>()
        .mockImplementationOnce(async () => ({ status: "ready", rows: [mergedRow] }))
        .mockImplementationOnce(async () => gate.promise)
        .mockImplementationOnce(async () => ({
          status: "partial",
          rows: [],
          reason: "repository-missing",
        })),
    });
    await read(forgeRead);
    const racing = forgeRead({ windowId, card: "prs-merged", current, refresh: true });
    await vi.waitFor(() => {
      expect(observe).toHaveBeenCalledTimes(2);
    });
    const lost = await forgeRead({ windowId, card: "prs-merged", current, refresh: true });
    expect(lost).toMatchObject({ status: "unavailable" });
    gate.resolve({ status: "unavailable", reason: "read-failed" });
    // The transient refusal would ordinarily serve the cached rows — but the
    // purge that ran during the await revoked them, so nothing is served.
    expect(await racing).toMatchObject({ status: "unavailable" });
  });

  it("never serves cached rows while the integration is disabled", async () => {
    const { forgeRead, observe, setEffective } = fixture({});
    await read(forgeRead);
    setEffective(false);
    expect(await read(forgeRead)).toEqual({ status: "unavailable", reason: "not-connected" });
    expect(observe).toHaveBeenCalledTimes(1);
  });

  it("still purges a repository confirmed missing when the requesting window was abandoned", async () => {
    let admitted = true;
    const { forgeRead, forgeRepositoryEpoch } = fixture({
      observe: async () => {
        admitted = false;
        return { status: "partial", rows: [], reason: "repository-missing" };
      },
    });
    const refused = await read(forgeRead, { admission: () => admitted });
    // The abandoned read refuses its own result, but the confirmed access
    // loss still revoked the repository for every other window's read.
    expect(refused).toMatchObject({ status: "unavailable" });
    expect(forgeRepositoryEpoch("henrik", "octant-dev/octant")).toBe(1);
  });

  it("treats a rejecting source read as a transient refusal, not a thrown failure", async () => {
    const { forgeRead } = fixture({
      observe: vi
        .fn<ObserveCall>()
        .mockImplementationOnce(async () => ({ status: "ready", rows: [mergedRow] }))
        .mockImplementationOnce(async () => {
          throw new Error("gh exploded");
        }),
    });
    await read(forgeRead);
    const stale = await read(forgeRead, { refresh: true });
    expect(stale.status).toBe("partial");
    if (stale.status !== "partial") return;
    expect(stale.records).toHaveLength(1);
  });

  it("serves no cached rows under a provider re-registered for the same account", async () => {
    const { forgeRead, observe, registration, contribute } = fixture({});
    await read(forgeRead);
    if (registration?.kind !== "registered") throw new Error("registration refused");
    registration.release();
    const observeTwo = vi.fn<ObserveCall>(async () => ({
      status: "ready",
      rows: [{ ...mergedRow, number: 9 }],
    }));
    contribute(observeTwo);
    const again = await read(forgeRead);
    // Rows belong to the provider instance that gathered them: the new
    // registration's read fetches instead of serving the first one's cache.
    expect(observe).toHaveBeenCalledTimes(1);
    expect(observeTwo).toHaveBeenCalledTimes(1);
    if (again.status !== "ready") throw new Error(`expected a ready read, got ${again.status}`);
    expect(again.records.map((entry) => entry.record.id)).toEqual(["octant-dev/octant#9"]);
  });

  it("drops a read the integration is disabled in the middle of", async () => {
    const gate = deferred<GhHomeActivityResult>();
    const { forgeRead, observe, setEffective } = fixture({
      observe: async () => gate.promise,
    });
    const pending = read(forgeRead);
    await vi.waitFor(() => {
      expect(observe).toHaveBeenCalledTimes(1);
    });
    setEffective(false);
    gate.resolve({ status: "ready", rows: [mergedRow] });
    expect(await pending).toEqual({ status: "unavailable", reason: "not-connected" });
  });

  it("purges a missing repository's rows under every timeframe, not just the refreshed one", async () => {
    const weekA: ActivityWindow = {
      from: decodeUtcTimestamp("2026-08-04T00:00:00.000Z"),
      until: decodeUtcTimestamp("2026-08-11T00:00:00.000Z"),
    };
    const weekB: ActivityWindow = {
      from: decodeUtcTimestamp("2026-08-11T00:00:00.000Z"),
      until: decodeUtcTimestamp("2026-08-18T00:00:00.000Z"),
    };
    const newerRow: GhHomeActivityRow = { ...mergedRow, number: 55 };
    const { forgeRead, observe } = fixture({
      results: [
        { status: "ready", rows: [mergedRow] },
        { status: "ready", rows: [mergedRow] },
        { status: "partial", rows: [], reason: "repository-missing" },
        { status: "ready", rows: [newerRow] },
      ],
    });
    // Two windows cache under two different `since` keys.
    await forgeRead({ windowId, card: "prs-merged", current: weekA, refresh: false });
    await forgeRead({ windowId, card: "prs-merged", current: weekB, refresh: false });
    expect(observe).toHaveBeenCalledTimes(2);
    // Losing access on week B's refresh must not let week A serve its old rows.
    const lost = await forgeRead({
      windowId,
      card: "prs-merged",
      current: weekB,
      refresh: true,
    });
    expect(lost).toMatchObject({ status: "unavailable" });
    const again = await forgeRead({
      windowId,
      card: "prs-merged",
      current: weekA,
      refresh: true,
    });
    expect(observe).toHaveBeenCalledTimes(4);
    if (again.status !== "ready") throw new Error(`expected a ready read, got ${again.status}`);
    expect(again.records[0]?.record).toMatchObject({ number: 55 });
  });

  it("marks the read partial when a repository answer was truncated", async () => {
    const { forgeRead } = fixture({
      results: [{ status: "partial", rows: [mergedRow], reason: "incomplete" }],
    });
    const result = await read(forgeRead);
    expect(result.status).toBe("partial");
  });

  it("refuses when the window has no connected repositories to read", async () => {
    const { forgeRead, observe } = fixture({ repositories: [] });
    expect(await read(forgeRead)).toEqual({
      status: "unavailable",
      reason: "not-connected",
    });
    expect(observe).not.toHaveBeenCalled();
  });

  it("asks about four repositories at once, keeps their order, and shares one answer between two Projects", async () => {
    const names = ["One", "Two", "Three", "Four", "Five", "Six"];
    const answers = new Map(names.map((name) => [name, deferred<GhHomeActivityResult>()]));
    let inFlight = 0;
    let most = 0;
    const { forgeRead, observe } = fixture({
      repositories: [
        ...names.map((name) => ({ ...repository, repositoryName: name })),
        { ...repository, projectId: deniedProject, repositoryName: "Six" },
      ],
      observe: async ({ name }) => {
        inFlight += 1;
        most = Math.max(most, inFlight);
        const answer = await answers.get(name)!.promise;
        inFlight -= 1;
        return answer;
      },
    });
    const reading = read(forgeRead);
    await vi.waitFor(() => expect(observe).toHaveBeenCalledTimes(4));
    // The last one to start answers first; the rows still stand in the order
    // the Projects do once they share a time.
    for (const name of names.toReversed()) {
      answers.get(name)!.resolve({ status: "ready", rows: [mergedRow] });
    }
    const result = await reading;
    expect(most).toBe(4);
    expect(observe).toHaveBeenCalledTimes(names.length);
    expect(result.status).toBe("ready");
    if (result.status !== "ready") return;
    expect(result.records.map((entry) => `${entry.projectId}|${entry.repositoryKey}`)).toEqual(
      expect.arrayContaining([
        `${projectId}|octant-dev/six`,
        `${deniedProject}|octant-dev/six`,
        `${projectId}|octant-dev/one`,
      ]),
    );
    expect(result.records).toHaveLength(names.length + 1);
  });

  it("asks no further repository once GitHub says it was asked too often, and none for the rest of that minute", async () => {
    let limited = false;
    const { forgeRead, observe, advance } = fixture({
      repositories: Array.from({ length: 20 }, (_, index) => ({
        ...repository,
        repositoryName: `Repo-${index}`,
      })),
      observe: async () =>
        limited
          ? { status: "unavailable", reason: "rate-limited" }
          : { status: "ready", rows: [mergedRow] },
    });
    const first = await read(forgeRead);
    expect(first).toMatchObject({ status: "ready", checkedAt: START_CHECKED_AT });

    limited = true;
    const asked = async (input?: Parameters<typeof read>[1]) => {
      observe.mockClear();
      const result = await read(forgeRead, input);
      // What was read before the limit still counts, as of when it was read.
      expect(result).toMatchObject({ status: "partial", checkedAt: START_CHECKED_AT });
      if (result.status === "partial") expect(result.records).toHaveLength(20);
      return observe.mock.calls.length;
    };
    advance(61_000);
    expect(await asked()).toBe(4);
    advance(10_000);
    expect(await asked()).toBe(0);
    // The person's own refresh asks again, and stops at the same answer.
    expect(await asked({ refresh: true })).toBe(4);
    advance(59_000);
    expect(await asked()).toBe(0);
    advance(1_000);
    expect(await asked()).toBe(4);

    limited = false;
    advance(60_000);
    observe.mockClear();
    expect(await read(forgeRead)).toMatchObject({ status: "ready" });
    expect(observe).toHaveBeenCalledTimes(20);
  });

  it("keeps a limit to the sign-in and host that reached it", async () => {
    const onEnterprise = { ...repository, repositoryName: "Inner", host: "github.example.com" };
    const { forgeRead, observe } = fixture({
      repositories: [repository, onEnterprise],
      hostProfile: async (host) => ({ host, login: "work", active: true }),
      observe: async ({ name }) =>
        name === "Inner"
          ? { status: "ready", rows: [{ ...mergedRow, mergedBy: "work" }] }
          : { status: "unavailable", reason: "rate-limited" },
    });
    // The second read has Enterprise's rows from its own minute.
    for (const calls of [2, 0]) {
      observe.mockClear();
      const result = await read(forgeRead);
      expect(result).toMatchObject({ status: "partial" });
      if (result.status === "partial") expect(result.records).toHaveLength(1);
      expect(observe).toHaveBeenCalledTimes(calls);
    }
  });

  it("asks about no further repository once GitHub is turned off during the read", async () => {
    const { forgeRead, observe, setEffective } = fixture({
      repositories: ["One", "Two", "Three", "Four", "Five", "Six"].map((name) => ({
        ...repository,
        repositoryName: name,
      })),
      observe: async () => {
        setEffective(false);
        return { status: "ready", rows: [mergedRow] };
      },
    });
    expect(await read(forgeRead)).toMatchObject({ status: "unavailable" });
    expect(observe.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("stops between repositories the moment admission is lost", async () => {
    const { forgeRead, observe } = fixture({
      repositories: [repository, { ...repository, repositoryName: "Second" }],
      results: [
        { status: "ready", rows: [mergedRow] },
        { status: "ready", rows: [mergedRow] },
      ],
    });
    const result = await read(forgeRead, {
      // Admission holds until the first repository has been observed, so the
      // loss lands between repositories rather than before the first read.
      admission: () => observe.mock.calls.length === 0,
    });
    expect(result).toMatchObject({ status: "unavailable" });
    expect(observe).toHaveBeenCalledTimes(1);
  });

  it("answers the normalized account only while the connection holds", async () => {
    const { forgeAccount } = fixture({});
    expect(await forgeAccount("prs-merged", windowId)).toBe("henrik");
  });

  it("answers no account when the integration or capability gate is not effective", async () => {
    const off = fixture({ effective: false });
    expect(await off.forgeAccount("prs-merged", windowId)).toBeUndefined();
    expect(off.capabilitySnapshot).not.toHaveBeenCalled();
    const denied = fixture({
      snapshot: {
        state: "scope-limited",
        account: readySnapshot().account,
        capabilities: [{ kind: "pull-requests-read", available: false }],
      },
    });
    expect(await denied.forgeAccount("prs-merged", windowId)).toBeUndefined();
  });

  it("gates each card on its own catalogue capability", async () => {
    const limited = {
      state: "scope-limited" as const,
      account: readySnapshot().account,
      capabilities: [
        { kind: "issues-read" as const, available: true },
        { kind: "pull-requests-read" as const, available: false },
      ],
    };
    const { forgeRead, observe } = fixture({ snapshot: limited });
    const issues = await forgeRead({
      windowId,
      card: "issues-closed",
      current,
      refresh: false,
    });
    expect(issues.status).not.toBe("unavailable");
    expect(observe).toHaveBeenCalledTimes(1);

    const merged = await forgeRead({
      windowId,
      card: "prs-merged",
      current,
      refresh: false,
    });
    expect(merged).toMatchObject({ status: "unavailable", reason: "not-connected" });
    expect(observe).toHaveBeenCalledTimes(1);
  });
});
