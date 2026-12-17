import { Schema } from "effect";
import { describe, expect, it, vi } from "vitest";
import {
  AutomationEventSourceChoices,
  AutomationIntegrationEvent,
  decodeProjectId,
  type AutomationIntegrationEventTrigger,
  type UtcTimestamp,
} from "@octant/contracts";
import {
  initialAutomationEventCheckpoint,
  reconcileAutomationEventObservation,
} from "../automation/automationEventSourceState";
import { prepareAutomationEventDefinition } from "../automation/automationEventSources";
import {
  automationDefinitionDraftFixture,
  automationDefinitionFixture,
} from "../automation/automationTestFixtures";
import { gitlabRoutineEventSources } from "./gitlabRoutineEventSources";

const signal = new AbortController().signal;
const id = decodeProjectId("8d025634-4252-40f4-9207-97a355dd0d52");
const other = decodeProjectId("e7228e24-40de-490b-906b-006ed74bc380");
const target = { host: "gitlab.example.org", path: "Group/tools/repo" };
const at = "2026-12-17T12:00:00.000Z" as UtcTimestamp;
const selection: AutomationIntegrationEventTrigger = {
  kind: "integration-event",
  integrationId: "gitlab",
  sourceId: "gitlab.merge-requests.opened",
  filters: { project: id },
  pollMinutes: 1,
};
const mr = (number: number) => ({
  number,
  forgeId: String(9000 + number),
  url: `https://gitlab.example.org/Group/tools/repo/-/merge_requests/${number}`,
  title: "A patch",
  author: "Grace_dev",
  labels: ["Ready", "frontend"],
  body: "review this",
  baseBranch: "main",
  headBranch: "fix",
  crossRepository: false,
  draft: false,
  state: "closed" as const,
  createdAt: new Date(Date.parse(at) + number * 1000).toISOString(),
  updatedAt: at,
});
function fixture() {
  const state = {
    effective: true,
    active: true,
    repository: { ...target },
    rows: [mr(1)],
    projectId: "41",
    instance: "https://gitlab.example.org",
    accountId: "52",
    failAt: -1,
  };
  const read = vi.fn(async (_target: typeof target, limit: number) =>
    limit === state.failAt
      ? { status: "unavailable" as const, retryAfterSeconds: 90 }
      : {
          status: "read" as const,
          instance: state.instance,
          accountId: state.accountId,
          projectId: state.projectId,
          changeRequests: state.rows.slice(0, limit),
        },
  );
  const provider = gitlabRoutineEventSources({
    effective: () => state.effective,
    projects: () =>
      state.active
        ? [
            { id: other, name: "Other", version: 1 },
            { id, name: "Repo", version: 1 },
          ]
        : [],
    current: (projectId) => state.active && projectId === id,
    repository: async (projectId) =>
      projectId === id && state.active ? { ...state.repository } : undefined,
    read,
  });
  const bind = async (trigger = selection) => {
    const source = await provider.bind(trigger, signal);
    if (!source) throw new Error("Expected a GitLab routine source");
    return source;
  };
  return { provider, read, state, bind };
}

describe("GitLab newly opened merge requests", () => {
  it("offers only resolved Projects and refuses invented Projects, filters and usernames before using the account", async () => {
    const { provider, state, read } = fixture();
    expect(
      Schema.decodeUnknownSync(AutomationEventSourceChoices)(await provider.choices()),
    ).toMatchObject([
      {
        agentSettable: true,
        readsBack: true,
        sourceId: selection.sourceId,
        fields: expect.arrayContaining([
          {
            id: "project",
            label: "Project",
            required: true,
            options: [{ value: id, label: "Repo" }],
          },
        ]),
      },
    ]);
    for (const filters of [
      { project: other },
      { project: target.path },
      { project: id, host: "other.test" },
      { project: id, "opened-by": "someone/else" },
      { project: id, "hold-own-merge-requests": "no" },
    ]) {
      expect(await provider.bind({ ...selection, filters }, signal)).toBeUndefined();
    }
    state.effective = false;
    expect(await provider.choices()).toEqual([]);
    expect(await provider.bind(selection, signal)).toBeUndefined();
    expect(read).not.toHaveBeenCalled();
  });
  it("starts one run for a merge request opened and closed between two looks, with no repeat", async () => {
    const { bind, read, state } = fixture();
    const source = await bind();
    let previous = initialAutomationEventCheckpoint(source.identity, at);
    const look = async () => {
      const result = await source.read(
        signal,
        previous.observedWindow ? { previousWindow: previous.observedWindow } : {},
      );
      if (result.kind !== "complete" || !result.window)
        throw new Error("Expected a complete window");
      const answer = reconcileAutomationEventObservation({
        previous,
        trigger: selection,
        events: result.events,
        window: result.window,
        readsBack: source.readsBack === true,
        semantics: source.semantics,
        observedAt: at,
        coverageGap: false,
        missedRunPolicy: "run-once",
        busy: false,
      });
      previous = answer.kind === "claim" ? answer.receipt.checkpoint : answer.checkpoint;
      return answer;
    };
    expect(await look()).toMatchObject({ kind: "checkpoint", checkpoint: { automaticStarts: 0 } });
    state.rows.unshift(mr(2));
    const next = await look();
    expect(next.kind).toBe("claim");
    if (next.kind !== "claim") throw new Error("Missing run");
    expect(JSON.parse(next.receipt.event.data)).toMatchObject({
      repository: "gitlab.example.org/Group/tools/repo",
      kind: "merge-request",
      number: 2,
      author: "Grace_dev",
      body: "review this",
    });
    expect(await look()).toMatchObject({ kind: "checkpoint", checkpoint: { automaticStarts: 1 } });
    for (const [repository] of read.mock.calls) expect(repository).toEqual(target);
    state.rows = Array.from({ length: 256 }, (_, i) => mr(300 - i));
    expect(await look()).toMatchObject({
      kind: "checkpoint",
      checkpoint: { phase: "needs-rearm", reason: "source-limit", automaticStarts: 1 },
    });
  });
  it("never re-offers older or temporarily hidden requests when rows disappear", async () => {
    const { bind, state } = fixture();
    const source = await bind();
    state.rows = [mr(5), mr(4), mr(3)];
    const look = async (previousWindow?: ReadonlyArray<string>) => {
      const result = await source.read(signal, previousWindow ? { previousWindow } : {});
      if (result.kind !== "complete" || !result.window) throw new Error("Missing window");
      return result.window.ids;
    };
    const baseline = await look();
    state.rows = [mr(5), mr(3), { ...mr(2), forgeId: "9900" }];
    const second = await look(baseline);
    expect(new Set(second)).toEqual(new Set(baseline));
    state.rows = [];
    const empty = await look(second);
    state.rows = [mr(5), mr(4), mr(3), mr(1)];
    expect(new Set(await look(empty))).toEqual(new Set(baseline));
  });
  it("claims one of 255 new requests when a hidden row and the last overlap compete for space", async () => {
    const { state, bind } = fixture();
    const source = await bind();
    state.rows = Array.from({ length: 20 }, (_, i) => mr(20 - i));
    const first = await source.read(signal);
    if (first.kind !== "complete" || !first.window) throw new Error("Missing baseline");
    const previous = {
      ...initialAutomationEventCheckpoint(source.identity, at),
      baselineReady: true,
      observedWindow: first.window.ids,
      seen: first.window.ids,
    };
    state.rows = Array.from({ length: 255 }, (_, i) => mr(275 - i)).concat(mr(19));
    const result = await source.read(signal, { previousWindow: first.window.ids });
    if (result.kind !== "complete" || !result.window) throw new Error("Missing look");
    const next = reconcileAutomationEventObservation({
      previous,
      trigger: selection,
      events: result.events,
      window: result.window,
      readsBack: true,
      semantics: source.semantics,
      observedAt: at,
      coverageGap: false,
      missedRunPolicy: "run-once",
      busy: false,
    });
    if (next.kind !== "claim") throw new Error("Overlapping look should start a run");
    expect(next.receipt.checkpoint.pending).toHaveLength(254);
  });
  it("refuses a binding when the remote changes during the account read", async () => {
    const { state, read, provider } = fixture();
    read.mockImplementationOnce(async () => {
      state.repository.path = "another/project";
      return {
        status: "read",
        instance: state.instance,
        accountId: "52",
        projectId: "41",
        changeRequests: [],
      };
    });
    expect(await provider.bind(selection, signal)).toBeUndefined();
  });
  it("honors an identity read's retry delay without admitting runs on a stale account", async () => {
    const { state, read, provider } = fixture();
    state.failAt = 0;
    expect(await provider.bind(selection, signal)).toBeUndefined();
    state.failAt = -1;
    expect(await provider.bind(selection, signal)).toBeUndefined();
    expect(read).toHaveBeenCalledTimes(1);
    state.repository.host = "elsewhere.example";
    expect(await provider.bind(selection, signal)).toBeDefined();
  });
  it("retries a failed later read from the same window and overlaps on an unmatched row without re-offering older rows", async () => {
    const { state, bind, read } = fixture();
    state.rows = [{ ...mr(5), labels: [] }];
    const source = await bind({
      ...selection,
      filters: {
        project: id,
        labels: "READY, frontend",
        "opened-by": "grace_DEV",
        title: "PATCH",
        "hold-own-merge-requests": "yes",
      },
    });
    const first = await source.read(signal);
    if (first.kind !== "complete" || !first.window) throw new Error("Missing baseline");
    expect(first.events).toEqual([]);
    const context = { previousWindow: first.window.ids };
    state.rows = Array.from({ length: 30 }, (_, i) => ({
      ...mr(35 - i),
      headBranch: "automation/change",
      crossRepository: i !== 0,
    })).concat(state.rows, mr(4));
    state.failAt = 40;
    expect(await source.read(signal, context)).toMatchObject({
      kind: "unavailable",
      retryAfterSeconds: 90,
    });
    state.failAt = -1;
    const result = await source.read(signal, context);
    if (result.kind !== "complete") throw new Error("Missing look");
    expect(result.events).toHaveLength(30);
    expect(result.events[0]?.routineOutput).toBe(true);
    expect(result.events[1]?.routineOutput).toBe(false);
    expect(result.window?.ids).toHaveLength(31);
    expect(result.window?.atLimit).toBe(false);
    expect(read.mock.calls.slice(-4).map(([, limit]) => limit)).toEqual([20, 40, 20, 40]);
  });
  it("binds normalized filters and stable account, project and remote identities, even on a second host with the same path", async () => {
    const { state, bind } = fixture();
    const trigger = { ...selection, filters: { project: id, labels: " Ready, frontend, ready " } };
    const source = await bind(trigger);
    const armed = { ...trigger, sourceIdentity: source.identity };
    state.repository.path = target.path.toLowerCase();
    expect(
      (await bind({ ...armed, filters: { project: id, labels: "FRONTEND,ready" } })).identity,
    ).toBe(source.identity);
    expect((await bind({ ...armed, filters: { project: id, labels: "other" } })).identity).not.toBe(
      source.identity,
    );
    for (const edit of [
      { projectId: "42" },
      { accountId: "53" },
      { instance: "https://gitlab.example.org/second" },
      { repository: { ...target, host: "elsewhere.test" } },
      { repository: { ...target, path: "other/project" } },
    ]) {
      const before = { ...state };
      Object.assign(state, edit);
      const replacement = await bind(armed);
      expect(replacement.identity).not.toBe(source.identity);
      expect(await source.read(signal)).toMatchObject({ kind: "unavailable" });
      Object.assign(state, before);
    }
    state.active = false;
    expect(source.current()).toBe(false);
  });
  it("requires explicit re-arm to replace the bound account and start a new quiet baseline", async () => {
    const { provider, bind, state } = fixture();
    const trigger = { ...selection, sourceIdentity: (await bind()).identity };
    const previous = automationDefinitionFixture({ trigger, nextDueAt: null });
    state.accountId = "61";
    const prepare = (rearm: boolean) =>
      prepareAutomationEventDefinition({
        sources: provider,
        definition: automationDefinitionDraftFixture({ trigger }),
        previous,
        rearm,
        current: () => true,
        signal,
        now: () => at,
      });
    expect(await prepare(false)).toBeUndefined();
    expect(await (await bind(trigger)).read(signal)).toMatchObject({ kind: "unavailable" });
    const updated = await prepare(true);
    expect(updated?.checkpoint).toMatchObject({
      baselineReady: false,
      sourceIdentity: (await bind()).identity,
    });
    expect(updated?.checkpoint?.sourceIdentity).not.toBe(trigger.sourceIdentity);
  });
  it("retains the event without sending an unsupported link for a plain HTTP host", async () => {
    const { bind, state } = fixture();
    state.rows = [{ ...mr(3), url: mr(3).url.replace("https:", "http:") }];
    const result = await (await bind()).read(signal);
    if (result.kind !== "complete") throw new Error("Missing look");
    expect(
      Schema.decodeUnknownSync(AutomationIntegrationEvent)(result.events[0]),
    ).not.toHaveProperty("url");
  });
  it("fits large descriptions to the event contract and publishes nothing after revocation", async () => {
    const { bind, state, read } = fixture();
    const source = await bind();
    state.rows = [{ ...mr(2), body: "😀".repeat(90000) }];
    const result = await source.read(signal);
    if (result.kind !== "complete") throw new Error("Missing look");
    const event = Schema.decodeUnknownSync(AutomationIntegrationEvent)(result.events[0]);
    expect(JSON.parse(event.data)).toMatchObject({
      bodyTruncated: true,
      labels: state.rows[0]?.labels,
    });
    read.mockImplementationOnce(async () => {
      state.effective = false;
      return {
        status: "read",
        instance: state.instance,
        accountId: "52",
        projectId: "41",
        changeRequests: state.rows,
      };
    });
    expect(await source.read(signal)).toMatchObject({ kind: "unavailable" });
    expect(source.current()).toBe(false);
  });
});
