import { THREAD_COMMAND } from "./threadProtocol";
import { describe, expect, it } from "vitest";
import {
  CODE_PROJECT_GITLAB_MERGE_WHEN_READY_AGGREGATE,
  CODE_PROJECT_PULL_REQUEST_SWITCHES_AGGREGATE,
  decodeCodeProjectPullRequestAutoFixCommand,
  decodeCodeProjectPullRequestAutoFixRecorded,
  decodeCodeProjectPullRequestMergeWhenReadyCommand,
  decodeCodeProjectPullRequestMergeWhenReadyRecorded,
  decodeCodeProjectPullRequestMergeWhenReadyRecordedV2,
  decodeCodeProjectPullRequestSwitchOutcome,
  decodeCodeProjectPullRequestSwitchesView,
  decodeCodeProjectPullRequestWatchRecorded,
  decodeThreadPullRequestWaits,
  decodeStopThreadPullRequestWait,
} from "./codeProjectPullRequestSwitches";

const target = {
  projectId: "10000000-0000-4000-8000-000000000001",
  repositoryOwner: "octant",
  repositoryName: "octant",
  number: 12,
};
const threadId = "20000000-0000-4000-8000-000000000001";

describe("pull-request switch contracts", () => {
  it("requires the seen head to turn Merge when ready on, and refuses a renderer-supplied identity", () => {
    expect(
      decodeCodeProjectPullRequestMergeWhenReadyCommand({ kind: "enable", target, headSha: "a1" }),
    ).toEqual({ kind: "enable", target, headSha: "a1" });
    expect(() =>
      decodeCodeProjectPullRequestMergeWhenReadyCommand({ kind: "enable", target }),
    ).toThrow();
    expect(() =>
      decodeCodeProjectPullRequestMergeWhenReadyCommand({
        kind: "disable",
        target,
        windowId: "00000000-0000-4000-8000-000000000901",
      }),
    ).toThrow();
  });

  it("carries a paired device's confirmation of the seen head, and only the literal true", () => {
    expect(
      decodeCodeProjectPullRequestMergeWhenReadyCommand({
        kind: "enable",
        target,
        headSha: "a1",
        confirmed: true,
      }),
    ).toMatchObject({ confirmed: true });
    expect(() =>
      decodeCodeProjectPullRequestMergeWhenReadyCommand({
        kind: "enable",
        target,
        headSha: "a1",
        confirmed: false,
      }),
    ).toThrow();
  });

  it("names the thread an Auto-fix switch wakes", () => {
    expect(
      decodeCodeProjectPullRequestAutoFixCommand({ kind: "enable", target, threadId }),
    ).toEqual({ kind: "enable", target, threadId });
    expect(() => decodeCodeProjectPullRequestAutoFixCommand({ kind: "enable", target })).toThrow();
  });

  it("journals a wake by failure identity and attempt, within the most Settings may allow", () => {
    const wake = {
      target,
      threadId,
      change: {
        kind: "woke",
        headSha: "a1",
        failures: [{ kind: "check", key: "lint" }],
        attempt: 3,
        result: "started",
      },
    };
    expect(decodeCodeProjectPullRequestAutoFixRecorded(wake)).toEqual(wake);
    expect(() =>
      decodeCodeProjectPullRequestAutoFixRecorded({
        ...wake,
        change: { ...wake.change, attempt: 21 },
      }),
    ).toThrow();
    expect(() =>
      decodeCodeProjectPullRequestAutoFixRecorded({
        ...wake,
        change: { ...wake.change, failures: [] },
      }),
    ).toThrow();
    expect(() =>
      decodeCodeProjectPullRequestAutoFixRecorded({
        ...wake,
        change: { ...wake.change, log: "error text" },
      }),
    ).toThrow();
  });

  it("journals a watch wake by signal identity within the most Settings may allow, and never forge text", () => {
    const wake = {
      target,
      threadId,
      change: {
        kind: "woke",
        headSha: "a1",
        signals: [
          { kind: "checks-failed", key: "a1" },
          { kind: "comment", key: "IC_1" },
        ],
        wake: 10,
        result: "started",
      },
    };
    expect(decodeCodeProjectPullRequestWatchRecorded(wake)).toEqual(wake);
    expect(() =>
      decodeCodeProjectPullRequestWatchRecorded({ ...wake, change: { ...wake.change, wake: 101 } }),
    ).toThrow();
    expect(() =>
      decodeCodeProjectPullRequestWatchRecorded({
        ...wake,
        change: { ...wake.change, signals: [] },
      }),
    ).toThrow();
    expect(() =>
      decodeCodeProjectPullRequestWatchRecorded({
        ...wake,
        change: { ...wake.change, body: "comment text" },
      }),
    ).toThrow();
  });

  it("journals the new wake reasons by identity, and still reads a watch journaled before them", () => {
    const wake = {
      target,
      threadId,
      change: {
        kind: "woke",
        headSha: "a1",
        signals: [
          { kind: "behind", key: "a1" },
          { kind: "workflow-approval", key: "a1" },
          { kind: "merge-queue-removed", key: "RFMQE_1" },
        ],
        wake: 1,
        result: "started",
      },
    };
    expect(decodeCodeProjectPullRequestWatchRecorded(wake)).toEqual(wake);
    expect(() =>
      decodeCodeProjectPullRequestWatchRecorded({
        ...wake,
        change: {
          ...wake.change,
          signals: [{ kind: "merge-queue-removed", key: "RFMQE_1", reason: "failed checks" }],
        },
      }),
    ).toThrow();
    const before = {
      target,
      threadId,
      change: { kind: "enabled", baseline: [{ kind: "conflict", key: "a1" }] },
    };
    expect(decodeCodeProjectPullRequestWatchRecorded(before)).toEqual(before);
  });

  it("records the baseline a watch began from, which may be empty", () => {
    const enabled = { target, threadId, change: { kind: "enabled", baseline: [] } };
    expect(decodeCodeProjectPullRequestWatchRecorded(enabled)).toEqual(enabled);
    expect(() =>
      decodeCodeProjectPullRequestWatchRecorded({ target, threadId, change: { kind: "enabled" } }),
    ).toThrow();
    expect(() =>
      decodeCodeProjectPullRequestWatchRecorded({
        target,
        threadId,
        change: { kind: "stopped", reason: "bored" },
      }),
    ).toThrow();
  });

  it("answers an unsupported forge as a value, not an error", () => {
    expect(
      decodeCodeProjectPullRequestSwitchOutcome({
        status: "unsupported",
        reason: "auto-merge-not-allowed",
      }),
    ).toEqual({ status: "unsupported", reason: "auto-merge-not-allowed" });
  });

  it("lists a thread's waits with the watch's spent wakes and end, and refuses a wait past its wake limit's range", () => {
    const wait = {
      kind: "watch",
      target,
      since: "2026-11-25T10:00:00.000Z",
      paused: false,
      wakes: 2,
      wakeLimit: 10,
      endsAt: "2026-11-28T10:00:00.000Z",
    };
    expect(decodeThreadPullRequestWaits({ threadId, waits: [wait] })).toEqual({
      threadId,
      waits: [wait],
    });
    expect(() =>
      decodeThreadPullRequestWaits({ threadId, waits: [{ ...wait, wakeLimit: 0 }] }),
    ).toThrow();
  });

  it("stops one named wait and refuses a window identity the renderer supplied", () => {
    const command = {
      kind: THREAD_COMMAND.checkout.stopPullRequestWait,
      threadId,
      wait: "watch",
      target,
      since: "2026-11-25T10:00:00.000Z",
    };
    expect(decodeStopThreadPullRequestWait(command)).toEqual(command);
    expect(() => decodeStopThreadPullRequestWait({ ...command, wait: "merge" })).toThrow();
    expect(() =>
      decodeStopThreadPullRequestWait({
        ...command,
        windowId: "00000000-0000-4000-8000-000000000901",
      }),
    ).toThrow();
  });
});

describe("GitLab merge request switch contracts", () => {
  const gitlabTarget = {
    ...target,
    forge: "gitlab",
    repositoryOwner: "acme/platform",
    repositoryName: "app.web",
  } as const;
  const generatedAt = "2026-12-17T08:00:00.000Z";

  it("keeps GitLab on Auto-fix and Babysit commands without widening GitHub records", () => {
    const enable = { kind: "enable", target: gitlabTarget, threadId, babysit: { checks: "all" } };
    const disable = { kind: "disable", target: gitlabTarget, threadId };
    expect(decodeCodeProjectPullRequestAutoFixCommand(enable)).toEqual(enable);
    expect(decodeCodeProjectPullRequestAutoFixCommand(disable)).toEqual(disable);
    expect(() =>
      decodeCodeProjectPullRequestAutoFixCommand({
        ...enable,
        target: { ...target, repositoryOwner: gitlabTarget.repositoryOwner },
      }),
    ).toThrow();
    const record = {
      target: { ...target, forge: "gitlab" },
      threadId,
      change: { kind: "disabled" },
    };
    expect(() => decodeCodeProjectPullRequestAutoFixRecorded(record)).toThrow();
    expect(() => decodeCodeProjectPullRequestWatchRecorded(record)).toThrow();
  });

  it("lists and stops a disconnected GitLab wait without shortening its repository path", () => {
    const longTarget = { ...gitlabTarget, repositoryOwner: "group/" + "a".repeat(255) };
    const wait = {
      kind: "babysit",
      target: longTarget,
      since: generatedAt,
      paused: true,
      pausedBy: "gitlab-disconnected",
    };
    const list = { threadId, waits: [wait] };
    expect(decodeThreadPullRequestWaits(list)).toEqual(list);
    const stop = {
      kind: THREAD_COMMAND.checkout.stopPullRequestWait,
      threadId,
      wait: "auto-fix",
      target: longTarget,
      since: generatedAt,
    };
    expect(decodeStopThreadPullRequestWait(stop)).toEqual(stop);
  });

  it("turns Merge when ready on and off for a GitLab merge request named by its nested path", () => {
    const enable = {
      kind: "enable",
      target: gitlabTarget,
      headSha: "a1",
      method: "squash",
    } as const;
    expect(decodeCodeProjectPullRequestMergeWhenReadyCommand(enable)).toEqual(enable);
    expect(
      decodeCodeProjectPullRequestMergeWhenReadyCommand({ kind: "disable", target: gitlabTarget }),
    ).toEqual({ kind: "disable", target: gitlabTarget });
    for (const bad of [
      { repositoryOwner: "acme/../platform" },
      { repositoryName: "a/b" },
      { forge: "github" },
    ]) {
      expect(() =>
        decodeCodeProjectPullRequestMergeWhenReadyCommand({
          ...enable,
          target: { ...gitlabTarget, ...bad },
        }),
      ).toThrow();
    }
    // Without forge the target is GitHub's, held to GitHub's owner pattern.
    expect(() =>
      decodeCodeProjectPullRequestMergeWhenReadyCommand({
        ...enable,
        target: { ...target, repositoryOwner: "acme/platform" },
      }),
    ).toThrow();
  });

  it("answers a GitLab switch with a view of that merge request", () => {
    const view = {
      version: 1,
      target: gitlabTarget,
      mergeWhenReady: { status: "on", method: "merge", enabledAt: generatedAt, waitingOn: [] },
      autoFix: { status: "off" },
      generatedAt,
    } as const;
    expect(decodeCodeProjectPullRequestSwitchesView(view)).toEqual(view);
    expect(decodeCodeProjectPullRequestSwitchOutcome({ status: "applied", view })).toEqual({
      status: "applied",
      view,
    });
  });

  it("the first version of the Merge-when-ready record refuses who allowed it, and a GitHub target stays GitHub's", () => {
    const record = {
      target,
      change: { kind: "enabled", method: "squash", headSha: "a1" },
    } as const;
    expect(decodeCodeProjectPullRequestMergeWhenReadyRecorded(record)).toEqual(record);
    expect(() =>
      decodeCodeProjectPullRequestMergeWhenReadyRecorded({
        ...record,
        change: { ...record.change, allowedBy: "agents-may-merge" },
      }),
    ).toThrow();
    expect(() =>
      decodeCodeProjectPullRequestMergeWhenReadyRecorded({ ...record, target: gitlabTarget }),
    ).toThrow();
  });

  it("the second version of the Merge-when-ready record says who turned it on, on GitLab's own aggregate", () => {
    const record = {
      target: { projectId: target.projectId, repositoryPath: "acme/platform/app.web", number: 12 },
      change: {
        kind: "enabled",
        method: "merge",
        headSha: "a1",
        allowedBy: "routine",
      },
    } as const;
    expect(decodeCodeProjectPullRequestMergeWhenReadyRecordedV2(record)).toEqual(record);
    for (const kind of ["disabled", "merged", "turned-off-by-forge"] as const) {
      expect(
        decodeCodeProjectPullRequestMergeWhenReadyRecordedV2({ ...record, change: { kind } }),
      ).toEqual({ ...record, change: { kind } });
      expect(() =>
        decodeCodeProjectPullRequestMergeWhenReadyRecordedV2({
          ...record,
          change: { kind, allowedBy: "person" },
        }),
      ).toThrow();
    }
    expect(() =>
      decodeCodeProjectPullRequestMergeWhenReadyRecordedV2({
        ...record,
        change: { ...record.change, allowedBy: "full-access" },
      }),
    ).toThrow();
    expect(CODE_PROJECT_GITLAB_MERGE_WHEN_READY_AGGREGATE).not.toBe(
      CODE_PROJECT_PULL_REQUEST_SWITCHES_AGGREGATE,
    );
  });
});
