import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  AUTOMATION_EVENT_DATA_MAX_CHARS,
  AutomationIntegrationEvent,
  type AutomationIntegrationEventTrigger,
} from "@octant/contracts";
import type { GithubActionsSourceResult, GithubOpenedItem } from "@octant/host-runtime";
import type { GithubActionsSource } from "./mcpServerSignIn";
import { integrationEventSources } from "../integration/integrationEventSources";
import { githubRoutineEventSources } from "./githubRoutineEventSources";

const selection: AutomationIntegrationEventTrigger = {
  kind: "integration-event",
  integrationId: "repo-connector",
  sourceId: "repository",
  filters: { owner: "example", repository: "project", branch: "main", conclusions: "failure" },
  pollMinutes: 1,
  automaticStartLimit: 8,
};
describe("completed CI event contribution", () => {
  it("binds one selected repository and distinguishes attempts without reading logs or changing CI", async () => {
    let current = true;
    const repository = { id: 123, nodeId: "R_123", owner: "example", name: "project" };
    const runs: GithubActionsSource["runs"] = vi.fn<GithubActionsSource["runs"]>(async () => ({
      kind: "page",
      accountId: "42",
      repository,
      totalCount: 1000,
      nextPage: 2,
      runs: [1, 2].map((attempt) => ({
        id: 456,
        attempt,
        workflowId: 9,
        headSha: "a".repeat(40),
        branch: "main",
        conclusion: "failure",
        createdAt: "2026-11-06T12:00:00.000Z",
        updatedAt: "2026-11-06T12:01:00.000Z",
        url: "https://github.com/example/project/actions/runs/456",
      })),
    }));
    const bind = vi.fn(async () => ({
      current: () => current,
      accountId: "42",
      repository,
      runs,
      openedItems: vi.fn<GithubActionsSource["openedItems"]>(),
    }));
    const provider = githubRoutineEventSources(() => ({
      bindGithubActionsSource: bind,
      githubActionsConnections: async () => [
        {
          extensionId: "repo-connector",
          componentId: "repository",
          label: "CI connection",
          account: "42",
        },
      ],
    }));
    expect(await provider.choices()).toHaveLength(2);
    const source = await provider.bind(selection, new AbortController().signal);
    expect(bind).toHaveBeenCalledWith("repo-connector", "repository", {
      owner: "example",
      name: "project",
    });
    const observed = await source?.read(new AbortController().signal);
    expect(observed).toMatchObject({
      kind: "complete",
      events: [{ id: "123:456:1" }, { id: "123:456:2" }],
    });
    expect(runs).toHaveBeenCalledWith({ page: 1, branch: "main" });
    current = false;
    expect(source?.current()).toBe(false);
  });
  it("retains the unfiltered bounded CI window even when only one conclusion matches", async () => {
    const repository = { id: 123, nodeId: "R_123", owner: "example", name: "project" };
    const runs: GithubActionsSource["runs"] = vi.fn<GithubActionsSource["runs"]>(async () => ({
      kind: "page",
      accountId: "42",
      repository,
      totalCount: 1000,
      nextPage: 2,
      runs: Array.from({ length: 100 }, (_, index) => ({
        id: 500 + index,
        attempt: 1,
        workflowId: 9,
        headSha: "a".repeat(40),
        branch: "main",
        conclusion: index === 0 ? "failure" : "success",
        createdAt: "2026-11-06T12:00:00.000Z",
        updatedAt: "2026-11-06T12:01:00.000Z",
        url: `https://github.com/example/project/actions/runs/${500 + index}`,
      })),
    }));
    const provider = githubRoutineEventSources(() => ({
      bindGithubActionsSource: async () => ({
        current: () => true,
        accountId: "42",
        repository,
        runs,
        openedItems: vi.fn<GithubActionsSource["openedItems"]>(),
      }),
      githubActionsConnections: async () => [],
    }));
    const source = await provider.bind(selection, new AbortController().signal);
    const observed = await source?.read(new AbortController().signal);
    expect(observed).toMatchObject({
      kind: "complete",
      events: [{ id: "123:500:1" }],
      window: { atLimit: true },
    });
    if (observed?.kind !== "complete") throw new Error("Expected complete source window");
    expect(observed.window?.ids).toHaveLength(100);
  });

  it("refuses invalid source filters before a credential-owned reader is selected", async () => {
    const bind = vi.fn();
    const provider = githubRoutineEventSources(() => ({
      bindGithubActionsSource: bind,
      githubActionsConnections: async () => [],
    }));
    expect(
      await provider.bind(
        { ...selection, filters: { ...selection.filters, token: "forbidden" } },
        new AbortController().signal,
      ),
    ).toBeUndefined();
    expect(
      await provider.bind(
        { ...selection, filters: { ...selection.filters, workflow: "1; execute" } },
        new AbortController().signal,
      ),
    ).toBeUndefined();
    expect(bind).not.toHaveBeenCalled();
  });
});

const repository = { id: 123, nodeId: "R_123", owner: "example", name: "project" };
const opened = (
  filters: Record<string, string> = {},
  extra: Partial<AutomationIntegrationEventTrigger> = {},
): AutomationIntegrationEventTrigger => ({
  kind: "integration-event",
  integrationId: "repo-connector",
  sourceId: "repository.opened",
  filters: { owner: "example", repository: "project", kind: "issues", ...filters },
  pollMinutes: 1,
  automaticStartLimit: 8,
  ...extra,
});
const item = (number: number, extra: Partial<GithubOpenedItem> = {}): GithubOpenedItem => ({
  number,
  pullRequest: false,
  open: true,
  title: `Item ${number}`,
  author: "stranger",
  labels: [],
  createdAt: "2026-12-07T16:00:09Z",
  url: `https://github.com/example/project/issues/${number}`,
  body: "",
  bodyTruncated: false,
  ...extra,
});
const pull = (number: number, extra: Partial<GithubOpenedItem> = {}) =>
  item(number, {
    pullRequest: true,
    url: `https://github.com/example/project/pull/${number}`,
    draft: false,
    baseBranch: "main",
    headBranch: "feature",
    headInRepository: true,
    ...extra,
  });

/** A provider over one connection whose broker returns `items`, recording each bind. */
function openedProvider(
  items: (page: number) => ReadonlyArray<GithubOpenedItem> | GithubActionsSourceResult,
  atLimit: boolean | ((page: number) => boolean) = false,
) {
  const openedItems = vi.fn<GithubActionsSource["openedItems"]>(async (input) => {
    const page = input.page ?? 1;
    const result = items(page);
    return Array.isArray(result)
      ? {
          kind: "opened-items",
          accountId: "42",
          repository,
          items: result,
          atLimit: typeof atLimit === "boolean" ? atLimit : atLimit(page),
        }
      : (result as GithubActionsSourceResult);
  });
  const bind = vi.fn(async () => ({
    current: () => true,
    accountId: "42",
    repository,
    runs: vi.fn<GithubActionsSource["runs"]>(),
    openedItems,
  }));
  const signIns = {
    bindGithubActionsSource: bind,
    githubActionsConnections: async () => [
      { extensionId: "repo-connector", componentId: "repository", label: "CI", account: "42" },
    ],
  };
  const provider = githubRoutineEventSources(() => signIns);
  return {
    provider,
    bind,
    openedItems,
    read: async (
      selection: AutomationIntegrationEventTrigger,
      previousWindow?: ReadonlyArray<string>,
    ) => {
      const source = await provider.bind(selection, new AbortController().signal);
      if (source === undefined) throw new Error("Expected a bound source");
      return source.read(
        new AbortController().signal,
        previousWindow === undefined ? {} : { previousWindow },
      );
    },
  };
}
const eventIds = (observed: unknown) =>
  (observed as { events: ReadonlyArray<{ id: string }> }).events.map((event) => event.id);

describe("newly opened issues and pull requests", () => {
  it("offers opened issues and pull requests as a second source on each connected account", async () => {
    const { provider } = openedProvider(() => []);
    const choices = await provider.choices();
    expect(choices.map((choice) => [choice.sourceId, choice.label])).toEqual([
      ["repository", "CI"],
      ["repository.opened", "GitHub newly opened issues and pull requests (account 42)"],
    ]);
    expect(choices[1]?.fields.map((field) => [field.id, field.required])).toEqual([
      ["owner", true],
      ["repository", true],
      ["kind", true],
      ["labels", false],
      ["title", false],
      ["opened-by", false],
      ["hold-own-pull-requests", false],
    ]);
    // It reads back to its last look, so its routines start with no limits;
    // the CI source keeps its allowance.
    expect(choices.map((choice) => choice.readsBack)).toEqual([undefined, true]);
    const many = githubRoutineEventSources(() => ({
      bindGithubActionsSource: vi.fn(),
      githubActionsConnections: async () =>
        Array.from({ length: 40 }, (_, index) => ({
          extensionId: `connector-${index}`,
          componentId: "repository",
          label: "CI",
          account: String(index + 1),
        })),
    }));
    expect(await many.choices()).toHaveLength(64);
  });

  it("vouches only for a journaled pull request from the reviewed GitHub source", async () => {
    const { provider, bind } = openedProvider(() => [pull(2)]);
    const sources = integrationEventSources([integrationEventSources([provider])]);
    const controller = new AbortController();
    const { signal } = controller;
    const selection = opened({ kind: "pull-requests" });
    const source = await sources.bind(selection, signal);
    if (source === undefined) throw new Error("Expected the reviewed source");
    const result = await source.read(signal);
    if (result.kind !== "complete" || result.events[0] === undefined)
      throw new Error("Expected the GitHub pull request event");
    const [event] = result.events;
    expect(source.approvedPullRequest).toBeUndefined();
    const approved = { ...selection, sourceIdentity: source.identity };
    const bound = await sources.bind(approved, signal);
    expect(bound?.approvedPullRequest?.(event)).toBe("https://github.com/example/project/pull/2");
    expect(
      bound?.approvedPullRequest?.({ ...event, url: "https://github.com/other/project/pull/2" }),
    ).toBeUndefined();
    expect(bound?.approvedPullRequest?.({ ...event, id: "fake:2" })).toBeUndefined();
    const bodyOnly = { id: event.id, data: "https://github.com/example/project/pull/2" };
    expect(bound?.approvedPullRequest?.(bodyOnly)).toBeUndefined();
    expect(bind).toHaveBeenCalledTimes(2);
    const issues = await sources.bind(opened(), signal);
    if (issues === undefined) throw new Error("Expected an issue source");
    expect(
      (await sources.bind(opened({}, { sourceIdentity: issues.identity }), signal))
        ?.approvedPullRequest,
    ).toBeUndefined();
    controller.abort();
    expect(bound?.approvedPullRequest?.(event)).toBeUndefined();
  });

  it("reports each new issue once, never a pull request", async () => {
    const host = openedProvider(() => [item(3), pull(2), item(1, { open: false })]);
    const observed = await host.read(opened());
    expect(host.bind).toHaveBeenCalledWith("repo-connector", "repository", {
      owner: "example",
      name: "project",
    });
    expect(host.openedItems).toHaveBeenCalledWith({ items: "issues", page: 1 });
    expect(eventIds(observed)).toEqual(["123:3", "123:1"]);
    expect(observed).toMatchObject({
      events: [
        {
          label: "Issue #3 opened: Item 3",
          url: "https://github.com/example/project/issues/3",
          routineOutput: false,
        },
        {},
      ],
      window: { ids: ["123:3", "123:2", "123:1"], atLimit: false },
    });
  });

  it("matches an item only when it carries every listed label, and keeps the whole window", async () => {
    const host = openedProvider(
      () => [
        item(4, { labels: ["bug", "triage", "ui"] }),
        item(3, { labels: ["bug"] }),
        item(2, { labels: ["triage"] }),
        item(1),
      ],
      true,
    );
    const observed = await host.read(opened({ labels: "bug, triage" }));
    expect(eventIds(observed)).toEqual(["123:4"]);
    expect(observed).toMatchObject({
      window: { ids: ["123:4", "123:3", "123:2", "123:1"], atLimit: true },
    });
  });

  it("matches a label or title text without regard to case", async () => {
    const host = openedProvider(() => [
      item(3, { labels: ["Bug"], title: "Crash when SAVING" }),
      item(2, { labels: ["bug"], title: "Typo" }),
      item(1, { labels: ["BUG"], title: "Saving is slow" }),
    ]);
    expect(eventIds(await host.read(opened({ labels: "bUg", title: "saving" })))).toEqual([
      "123:3",
      "123:1",
    ]);
  });

  it("starts a run for an item opened and closed between two looks", async () => {
    const host = openedProvider(() => [item(9, { open: false })]);
    expect(eventIds(await host.read(opened()))).toEqual(["123:9"]);
  });

  it("holds a pull request from the repository's reserved automation branch for review only when the routine's switch is on", async () => {
    const pulls = () => [
      pull(3, { headBranch: "automation/abc" }),
      pull(2, { headBranch: "automation/abc", headInRepository: false }),
      pull(1, { headBranch: "feature" }),
    ];
    const outputs = (observed: unknown) =>
      (observed as { events: ReadonlyArray<{ routineOutput: boolean }> }).events.map(
        (event) => event.routineOutput,
      );
    const off = openedProvider(pulls);
    expect(outputs(await off.read(opened({ kind: "pull-requests" })))).toEqual([
      false,
      false,
      false,
    ]);
    const on = openedProvider(pulls);
    expect(
      outputs(await on.read(opened({ kind: "pull-requests", "hold-own-pull-requests": "yes" }))),
    ).toEqual([true, false, false]);
    expect(on.openedItems).toHaveBeenCalledWith({ items: "pull-requests", page: 1 });
  });

  it("cuts the body, then drops labels, rather than exceed the event data bound", async () => {
    // Each line break doubles in the event's JSON, so GitHub's longest body
    // passes the bound; three thousand long labels pass it with no body.
    const body = `${"\n".repeat(65_535)}e`;
    const labels = Array.from({ length: 3_000 }, (_, index) => `label-${index}-${"x".repeat(40)}`);
    const host = openedProvider(() => [
      item(3, { body, labels: ["bug"] }),
      item(2, { body, labels }),
      item(1, { body: "short", labels: ["bug"] }),
    ]);
    const observed = (await host.read(opened())) as {
      events: ReadonlyArray<{ data: string }>;
    };
    const [cutBody, droppedLabels, whole] = observed.events.map((event) => {
      expect(event.data.length).toBeLessThanOrEqual(AUTOMATION_EVENT_DATA_MAX_CHARS);
      return JSON.parse(event.data);
    });
    expect(cutBody).toMatchObject({ labels: ["bug"], bodyTruncated: true });
    expect(body.startsWith(cutBody.body)).toBe(true);
    expect(cutBody.body.length).toBeGreaterThan(50_000);
    expect(droppedLabels).toMatchObject({ body: "", bodyTruncated: true });
    expect(droppedLabels.labels.length + droppedLabels.omittedLabels).toBe(3_000);
    expect(droppedLabels.labels).toEqual(labels.slice(0, droppedLabels.labels.length));
    expect(whole).toEqual({
      repository: "example/project",
      kind: "issue",
      number: 1,
      title: "Item 1",
      author: "stranger",
      labels: ["bug"],
      body: "short",
      bodyTruncated: false,
    });
  });

  it.each([
    { token: "forbidden" },
    { workflow: "1" },
    { kind: "commits" },
    { kind: "" },
    { "hold-own-pull-requests": "no" },
    { "opened-by": "user@example" },
  ])(
    "refuses an unknown filter, kind or switch value before a reader is selected %#",
    async (bad) => {
      const host = openedProvider(() => []);
      expect(await host.provider.bind(opened(bad), new AbortController().signal)).toBeUndefined();
      expect(host.bind).not.toHaveBeenCalled();
    },
  );

  it("gives a different identity when the kind, labels, title text, hold switch or opened-by list change", async () => {
    const identity = async (filters: Record<string, string>) =>
      (await openedProvider(() => []).provider.bind(opened(filters), new AbortController().signal))
        ?.identity;
    const base = await identity({ labels: "bug, ui", "opened-by": "alice" });
    // Order, case and spacing name the same selection.
    expect(await identity({ labels: " UI,bug ", "opened-by": "Alice" })).toBe(base);
    const changed = await Promise.all([
      identity({ labels: "bug, ui", "opened-by": "alice", kind: "pull-requests" }),
      identity({ labels: "bug", "opened-by": "alice" }),
      identity({ labels: "bug, ui", "opened-by": "alice", title: "crash" }),
      identity({ labels: "bug, ui", "opened-by": "alice", "hold-own-pull-requests": "yes" }),
      identity({ labels: "bug, ui", "opened-by": "alice, bob" }),
      identity({ labels: "bug, ui" }),
    ]);
    expect(new Set([base, ...changed]).size).toBe(7);
    // A routine stored with another identity is not bound silently.
    const host = openedProvider(() => []);
    expect(
      await host.provider.bind(
        opened({}, { sourceIdentity: "f".repeat(64) }),
        new AbortController().signal,
      ),
    ).toBeUndefined();
  });

  it("starts a run only for an item opened by a listed login, without regard to case, and for any author when the list is empty", async () => {
    const items = () => [
      item(3, { author: "Alice" }),
      item(2, { author: "mallory" }),
      item(1, { author: "dependabot[bot]" }),
    ];
    const listed = await openedProvider(items).read(
      opened({ "opened-by": "alice, DEPENDABOT[bot]" }),
    );
    expect(eventIds(listed)).toEqual(["123:3", "123:1"]);
    // The item that does not match stays in the window, as one failing a label filter does.
    expect(listed).toMatchObject({ window: { ids: ["123:3", "123:2", "123:1"] } });
    expect(eventIds(await openedProvider(items).read(opened({ "opened-by": "" })))).toEqual([
      "123:3",
      "123:2",
      "123:1",
    ]);
  });

  it("reports events the routine contract accepts when GitHub gives times to the second", async () => {
    const decode = Schema.decodeUnknownSync(AutomationIntegrationEvent);
    const host = openedProvider(() => [item(1, { title: "" })]);
    const observed = (await host.read(opened())) as {
      events: ReadonlyArray<AutomationIntegrationEvent>;
    };
    expect(observed.events[0]?.occurredAt).toBe("2026-12-07T16:00:09.000Z");
    expect(observed.events[0]?.label).toBe("Issue #1 opened:");
    expect(() => decode(observed.events[0])).not.toThrow();
    const ci = githubRoutineEventSources(() => ({
      bindGithubActionsSource: async () => ({
        current: () => true,
        accountId: "42",
        repository,
        openedItems: vi.fn<GithubActionsSource["openedItems"]>(),
        runs: async () => ({
          kind: "page",
          accountId: "42",
          repository,
          totalCount: 1,
          runs: [
            {
              id: 456,
              attempt: 1,
              workflowId: 9,
              headSha: "a".repeat(40),
              branch: "main",
              conclusion: "failure",
              createdAt: "2026-12-07T16:00:00Z",
              updatedAt: "2026-12-07T16:00:09Z",
              url: "https://github.com/example/project/actions/runs/456",
            },
          ],
        }),
      }),
      githubActionsConnections: async () => [],
    }));
    const source = await ci.bind(selection, new AbortController().signal);
    const runs = (await source?.read(new AbortController().signal)) as {
      events: ReadonlyArray<AutomationIntegrationEvent>;
    };
    expect(runs.events[0]?.occurredAt).toBe("2026-12-07T16:00:09.000Z");
    expect(() => decode(runs.events[0])).not.toThrow();
  });

  it("reads further pages until it reaches the previous window, and starts a run for every new item", async () => {
    // A hundred and ninety issues opened since the last look, which saw 1 to 60.
    const page = (number: number) =>
      Array.from({ length: 100 }, (_, index) => item(250 - (number - 1) * 100 - index));
    const ids = (from: number, to: number) =>
      Array.from({ length: to - from + 1 }, (_, index) => `123:${to - index}`);
    const host = openedProvider(page, true);
    const source = await host.provider.bind(opened(), new AbortController().signal);
    expect(source?.readsBack).toBe(true);
    const observed = await host.read(opened(), ids(1, 60));
    if (observed.kind !== "complete") throw new Error("Expected a complete look");
    // Page 2 reached item 60, so nothing is lost: every item read is offered,
    // and the routine's seen list passes over the ones it already had.
    expect(host.openedItems.mock.calls.map(([input]) => input.page)).toEqual([1, 2]);
    expect(observed.window).toEqual({ ids: ids(51, 250), atLimit: false });
    expect(observed.events.map((event) => event.id)).toEqual(ids(51, 250));
  });

  it("stops at the window's bound and says it is still at the limit when the previous window is not reached", async () => {
    const pages = openedProvider(
      (page) => Array.from({ length: 100 }, (_, index) => item(1_000 - (page - 1) * 100 - index)),
      true,
    );
    const observed = await pages.read(opened(), ["123:5"]);
    if (observed.kind !== "complete") throw new Error("Expected a complete look");
    expect(pages.openedItems).toHaveBeenCalledTimes(2);
    expect(observed.window).toMatchObject({ atLimit: true });
    expect(observed.window?.ids).toHaveLength(200);
    // The first look, with no previous window, reads one page.
    const first = openedProvider(() => [item(2), item(1)], true);
    await first.read(opened());
    expect(first.openedItems).toHaveBeenCalledTimes(1);
  });

  it("never offers again an older item that a deleted newer one pulls back into view", async () => {
    // The last look saw 101 to 200; 150 was deleted since, so 100 moved up.
    const previous = Array.from({ length: 100 }, (_, index) => `123:${200 - index}`);
    const host = openedProvider(
      () =>
        [item(201), ...Array.from({ length: 101 }, (_, index) => item(200 - index))].filter(
          (entry) => entry.number !== 150,
        ),
      true,
    );
    const observed = await host.read(opened(), previous);
    if (observed.kind !== "complete") throw new Error("Expected a complete look");
    expect(observed.events.map((event) => event.id)).not.toContain("123:100");
    expect(observed.window?.ids).not.toContain("123:100");
    expect(observed.events.map((event) => event.id)).toContain("123:201");
  });

  it("reports a rate limit on a later page as unavailable and keeps the previous window", async () => {
    const host = openedProvider(
      (page) =>
        page === 1
          ? Array.from({ length: 100 }, (_, index) => item(300 - index))
          : { kind: "refused", reason: "rate-limited", retryAfterSeconds: 90 },
      true,
    );
    expect(await host.read(opened(), ["123:1"])).toEqual({
      kind: "unavailable",
      reason: "source-unavailable",
      retryAfterSeconds: 90,
    });
    expect(host.openedItems.mock.calls.map(([input]) => input.page)).toEqual([1, 2]);
  });

  it("reports a refused or rate-limited read as unavailable with its delay", async () => {
    const host = openedProvider(() => ({
      kind: "refused",
      reason: "rate-limited",
      retryAfterSeconds: 60,
    }));
    expect(await host.read(opened())).toEqual({
      kind: "unavailable",
      reason: "source-unavailable",
      retryAfterSeconds: 60,
    });
  });
});
