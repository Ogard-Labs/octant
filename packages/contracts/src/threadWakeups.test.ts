import { describe, expect, it } from "vitest";
import {
  decodeThreadWakeupChanged,
  decodeThreadWakeupChangedV2,
  decodeThreadWakeupList,
} from "./threadWakeups";

describe("merge wake-up records", () => {
  const common = {
    kind: "pull-request-merged",
    repository: "team/project",
    number: 12,
    bindingKey: "binding",
  };
  const gitlab = {
    ...common,
    forge: "gitlab",
    projectId: "93000000-0000-4000-8000-000000000001",
    host: "gitlab.example",
    mergeRequestId: "231",
  };
  const wakeup = {
    id: "93000000-0000-4000-8000-000000000002",
    threadId: "93000000-0000-4000-8000-000000000003",
    mode: "code",
    providerToolName: "octant_pull_request",
    prompt: "Check the release.",
    humanSchedule: "When team/project!12 merges",
    createdAt: "2026-12-17T10:00:00.000Z",
    nextFireAt: "2026-12-17T10:01:00.000Z",
    status: "pending",
    schedule: gitlab,
  };

  it("keeps GitHub and GitLab identities distinct even for the same two-segment path and number", () => {
    const github = { ...wakeup, schedule: { ...common, pullRequestId: "231" } };
    const old = { change: "scheduled", wakeup: github };
    const next = { change: "scheduled", wakeup };
    expect(decodeThreadWakeupChanged(old)).toEqual(old);
    expect(decodeThreadWakeupChangedV2(next)).toEqual(next);
    expect(() => decodeThreadWakeupChanged(next)).toThrow();
    expect(() => decodeThreadWakeupChangedV2(old)).toThrow();
    expect(decodeThreadWakeupList({ wakeups: [github, wakeup] }).wakeups).toEqual([github, wakeup]);
  });

  it("refuses a Work assignment or a GitLab wait missing a stable identity", () => {
    for (const invalid of [
      { ...wakeup, mode: "work" },
      { ...wakeup, schedule: { ...gitlab, mergeRequestId: "PR_1" } },
      { ...wakeup, schedule: { ...gitlab, mergeRequestId: undefined } },
      { ...wakeup, schedule: { ...gitlab, host: undefined } },
      { ...wakeup, schedule: { ...gitlab, projectId: undefined } },
      { ...wakeup, schedule: { ...gitlab, pullRequestId: "231" } },
    ]) {
      expect(() => decodeThreadWakeupChangedV2({ change: "scheduled", wakeup: invalid })).toThrow();
      expect(() => decodeThreadWakeupList({ wakeups: [invalid] })).toThrow();
    }
  });
});
