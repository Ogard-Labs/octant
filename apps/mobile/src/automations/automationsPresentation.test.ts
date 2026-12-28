import { decodeAutomationTrigger, type AutomationSummary } from "@octant/contracts";
import {
  automationDefinitionFixture,
  automationRunFixture,
  automationSummaryFixture,
} from "@octant/domain/automation-fixtures";
import { describe, expect, it } from "vitest";
import { hostAutomationsAfter, mergeAutomationRuns } from "./automationReads";
import {
  EVERY_AUTOMATION,
  automationGroup,
  automationRowText,
  automationRunCanRetry,
  groupMobileAutomations,
} from "./automationsPresentation";

const NOW = "2026-08-10T12:00:00.000Z";
const summary = (fields: Partial<AutomationSummary> = {}) => automationSummaryFixture(fields);

describe("where an automation stands on the phone", () => {
  it("labels a weekly wall clock outside the device time zone", () => {
    const here = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    const away = here === "Europe/Oslo" ? "Pacific/Auckland" : "Europe/Oslo";
    const schedule = (timeZone: string) =>
      automationRowText(
        summary({
          trigger: decodeAutomationTrigger({
            kind: "weekly-local",
            weekdays: [1],
            localTime: "09:00",
            timeZone,
          }),
        }),
        NOW,
      ).schedule;
    expect(schedule(away)).toContain(away);
    expect(schedule(here)).not.toContain(here);
  });
  it.each([
    ["scheduled", {}],
    ["running", { latestRunLifecycle: "running" }],
    ["needs-you", { latestRunLifecycle: "awaiting-confirmation" }],
    ["needs-you", { latestRunLifecycle: "failed" }],
    ["needs-you", { lifecycle: "paused", blockedReason: "binding-mismatch" }],
    // Paused by the person, so its last failure waits for nothing.
    ["paused", { lifecycle: "paused", latestRunLifecycle: "failed" }],
    ["archived", { lifecycle: "archived", blockedReason: "binding-mismatch" }],
    [
      "finished",
      { trigger: { kind: "once", scheduledAt: "2026-08-09T09:00:00.000Z" }, nextDueAt: null },
    ],
  ] as const)("puts it in %s", (group, fields) => {
    expect(automationGroup(summary(fields as Partial<AutomationSummary>))).toBe(group);
  });

  it("lists what needs the person first and the soonest first in a group", () => {
    const at = (id: string, fields: Partial<AutomationSummary>) => ({
      hostId: "studio",
      summary: summary({ id: id as AutomationSummary["id"], ...fields }),
    });
    const all = [
      at("later", { nextDueAt: "2026-08-12T09:00:00.000Z" as never }),
      at("sooner", { nextDueAt: "2026-08-11T09:00:00.000Z" as never }),
      at("failed", { latestRunLifecycle: "failed", displayName: "Export check" }),
    ];
    const groups = (query: string) =>
      groupMobileAutomations(all, { ...EVERY_AUTOMATION, query }, () => "Website").map(
        ({ id, items }) => [id, items.map((item) => String(item.summary.id))],
      );
    expect(groups("")).toEqual([
      ["needs-you", ["failed"]],
      ["scheduled", ["sooner", "later"]],
    ]);
    expect(groups("export")).toEqual([["needs-you", ["failed"]]]);
    expect(groups("website")).toHaveLength(2);
    expect(
      groupMobileAutomations(all, { ...EVERY_AUTOMATION, hostId: "laptop" }, () => undefined),
    ).toEqual([]);
  });

  it("says a stopped automation is stopped, and a running one is running", () => {
    const words = (fields: Partial<AutomationSummary>) => automationRowText(summary(fields), NOW);
    expect(words({ lifecycle: "paused", blockedReason: "binding-mismatch" }).state?.label).toBe(
      "Stopped",
    );
    expect(words({ lifecycle: "paused" }).state?.label).toBe("Paused");
    expect(words({ latestRunLifecycle: "running" }).state?.label).toBe("Working");
    expect(
      words({ recentRuns: [{ lifecycle: "completed", at: "2026-08-10T10:00:00.000Z" as never }] })
        .notes,
    ).toContain("2h ago");
    const { latestRunLifecycle: _latest, ...neverRan } = summary();
    expect(automationRowText(neverRan, NOW)).toMatchObject({ state: undefined });
  });

  it("offers a retry only while the automation still means what the run did", () => {
    const automation = automationDefinitionFixture();
    const failed = automationRunFixture(automation, { lifecycle: "failed" });
    expect(automationRunCanRetry(automation, failed)).toBe(true);
    expect(
      automationRunCanRetry(
        automation,
        automationRunFixture(automation, { lifecycle: "completed" }),
      ),
    ).toBe(false);
    const edited = automationDefinitionFixture({ definitionRevision: 2 as never });
    expect(automationRunCanRetry(edited, failed)).toBe(false);
  });
});

describe("keeping what a computer last said", () => {
  const loaded = hostAutomationsAfter("studio", undefined, {
    status: "loaded",
    value: { items: [summary()], truncated: false },
  });

  it("keeps the list while the computer is away and drops it when the computer refuses", () => {
    expect(
      hostAutomationsAfter("studio", loaded, { status: "failed", reason: "unreachable" }),
    ).toMatchObject({ items: loaded.items, problem: "unreachable" });
    expect(hostAutomationsAfter("studio", loaded, { status: "refused" })).toMatchObject({
      items: [],
      problem: "refused",
    });
    expect(hostAutomationsAfter("studio", loaded, { status: "outdated" }).items).toEqual([]);
  });

  it("lists each run once, newest first, by its newest reading", () => {
    const automation = automationDefinitionFixture();
    const older = automationRunFixture(automation, { lifecycle: "running", at: NOW });
    const newer = automationRunFixture(automation, {
      id: "aa000000-0000-4000-8000-000000000011",
      at: "2026-08-10T13:00:00.000Z",
    });
    const finished = automationRunFixture(automation, { lifecycle: "completed", at: NOW });
    expect(mergeAutomationRuns([older], [finished, newer])).toEqual([newer, finished]);
  });
});
