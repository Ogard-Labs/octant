import type { AutomationClient } from "@octant/client-runtime";
import { AutomationClientFailure } from "@octant/client-runtime";
import type { PlaybookClient } from "@octant/client-runtime/playbook-client";
import type { ScriptedWorkflowClient } from "@octant/client-runtime/scripted-workflow-client";
import type { PlaybooksView } from "@octant/contracts/playbook";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { automationDraftKey, dropAutomationDraft } from "./automationEditorDraft";
import { AutomationCenter, type AutomationCenterProps } from "./AutomationCenter";
import type {
  AutomationCoordinatorOption,
  AutomationEditorCatalog,
} from "@octant/domain/automation-center-model";
import {
  AUTOMATION_UI_TEST_IDS,
  AUTOMATION_UI_TEST_NOW,
  automationFolderDraftFixture,
  automationDefinitionFixture,
  automationRunFixture,
  automationSummaryFixture,
} from "@octant/domain/automation-fixtures";
import { workflowRunFixture } from "./workflows/workflowTestFixtures";

const folderDraft = automationFolderDraftFixture();
const definition = automationDefinitionFixture();
const workSummary = automationSummaryFixture({ recentRuns: [] });
const codeSummary = automationSummaryFixture({
  id: AUTOMATION_UI_TEST_IDS.otherAutomation,
  displayName: "Nightly build check",
  mode: "code",
  projectId: AUTOMATION_UI_TEST_IDS.otherProject,
  lifecycle: "paused",
  nextDueAt: null,
  latestRunLifecycle: "failed",
} as never);
const completedRun = automationRunFixture(definition, { lifecycle: "completed" });
const failedRun = automationRunFixture(definition, {
  id: AUTOMATION_UI_TEST_IDS.otherRun,
  lifecycle: "failed",
});

function catalog(): AutomationEditorCatalog {
  return {
    hosts: [{ hostId: "local", label: "This Mac" }],
    projects: [
      {
        projectId: folderDraft.projectId,
        name: "Docs Project",
        mode: "work",
        projectVersion: folderDraft.projectVersion,
        binding: folderDraft.binding,
      },
    ],
    executionProfiles: [{ label: "Work default", receipt: folderDraft.executionProfile }],
    authorityProfiles: [
      {
        label: "Ask first Work",
        receipt: {
          ...folderDraft.authorityProfile,
          profileId: String(folderDraft.executionProfile.profileId) as never,
        },
      },
    ],
    models: [
      {
        mode: "work",
        onServer: false,
        providerInstanceId: String(folderDraft.executionProfile.providerInstanceId),
        modelId: String(folderDraft.executionProfile.modelId),
        label: "Approved model",
      },
    ],
    actorId: AUTOMATION_UI_TEST_IDS.actor,
  };
}

function fakeClient(overrides: Partial<AutomationClient> = {}): AutomationClient {
  return {
    list: vi.fn(async () => ({
      kind: "automation-list" as const,
      items: [workSummary, codeSummary],
    })),
    get: vi.fn(async () => ({
      kind: "automation-detail" as const,
      automation: definition,
      runs: [completedRun, failedRun],
    })),
    history: vi.fn(async () => ({
      kind: "automation-history" as const,
      automationId: definition.id,
      runs: [completedRun, failedRun],
    })),
    execute: vi.fn(async () => ({ kind: "automation-paused" as const, automation: definition })),
    ...overrides,
  } as AutomationClient;
}

function renderCenter(overrides: Record<string, unknown> = {}) {
  const client = (overrides["client"] as AutomationClient | undefined) ?? fakeClient();
  const props = {
    client,
    catalog: catalog(),
    displayTimeZone: "UTC",
    localHostId: "local",
    now: () => AUTOMATION_UI_TEST_NOW,
    generateId: () => AUTOMATION_UI_TEST_IDS.runNowRequest,
    ...overrides,
  };
  return {
    client,
    ...render(<AutomationCenter {...(props as unknown as AutomationCenterProps)} />),
  };
}

let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
let consoleWarnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  // A form left open keeps its text, also between tests.
  dropAutomationDraft(automationDraftKey(undefined));
  consoleErrorSpy = vi.spyOn(console, "error");
  consoleWarnSpy = vi.spyOn(console, "warn");
});

afterEach(() => {
  expect(consoleErrorSpy).not.toHaveBeenCalled();
  expect(consoleWarnSpy).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

/** Opens the one Filter menu, picks a radio choice inside the named group, and closes the menu. */
async function chooseFilter(group: string, choice: string): Promise<void> {
  await userEvent.click(screen.getByRole("button", { name: /^Filter/ }));
  const groupElement = await screen.findByRole("group", { name: group });
  await userEvent.click(within(groupElement).getByRole("menuitemradio", { name: choice }));
  await userEvent.keyboard("{Escape}");
}

describe("AutomationCenter default surface", () => {
  it("shows search, the view switch, one Filter menu, compact rows, and one create control", async () => {
    renderCenter();

    expect(screen.getByRole("status")).toHaveTextContent("Loading automations");
    const rows = await screen.findByRole("list", { name: "Automations" });
    expect(screen.getByLabelText("Search automations")).toBeVisible();
    expect(screen.getByRole("button", { name: "Filter" })).toBeVisible();
    expect(screen.getByRole("button", { name: "List" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Work" })).not.toBeInTheDocument();
    expect(screen.queryByText("Show completed")).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Create an automation" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New automation" })).toHaveLength(1);

    const workRow = within(rows).getByRole("listitem", { name: "Weekly summary" });
    // A row is one line of a table: what the routine runs on and for which
    // Project, its last runs, when it runs next, and its switch.
    expect(within(workRow).getByText("Weekly on Mon at 9:00 · Docs Project")).toBeVisible();
    expect(within(workRow).getByText("in 21d 21h")).toBeVisible();
    expect(within(workRow).getByText("No runs yet")).toBeVisible();
    expect(within(workRow).queryByRole("img")).toBeNull();
    expect(within(workRow).getByRole("switch", { name: "Weekly summary on" })).toHaveAttribute(
      "aria-checked",
      "true",
    );
    // A routine on this machine names no environment: naming every row's would
    // make the machine you are sitting at look like one more remote one.
    expect(within(workRow).queryByText(/Local/)).toBeNull();

    const codeRow = within(rows).getByRole("listitem", { name: "Nightly build check" });
    expect(screen.getByText("State")).toBeVisible();
    expect(
      within(codeRow).getByRole("button", { name: "Nightly build check" }),
    ).toHaveAccessibleDescription(/Run history unavailable.*No scheduled time.*Failed/);
    // On and off are the switch's to say.
    expect(within(codeRow).queryByText("Paused")).not.toBeInTheDocument();
    expect(within(codeRow).getByRole("switch", { name: "Nightly build check on" })).toHaveAttribute(
      "aria-checked",
      "false",
    );
  });

  it("re-queries the server when the mode filter or search change", async () => {
    const { client } = renderCenter();
    await screen.findByRole("list", { name: "Automations" });

    await chooseFilter("Threads", "Folder threads");
    await waitFor(() =>
      expect(client.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ mode: "work" }),
        expect.anything(),
      ),
    );

    await userEvent.type(screen.getByLabelText("Search automations"), "weekly");
    await waitFor(() =>
      expect(client.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: "weekly" }),
        expect.anything(),
      ),
    );
  });

  it("names an unavailable list and recovers through retry", async () => {
    let fail = true;
    const client = fakeClient({
      list: vi.fn(async () => {
        if (fail) throw new AutomationClientFailure("network", "The host is unreachable.");
        return { kind: "automation-list" as const, items: [workSummary] };
      }),
    });
    renderCenter({ client });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The host is unreachable.");

    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("list", { name: "Automations" })).toBeVisible();
  });

  it("says the history could not load instead of showing an empty list", async () => {
    const client = fakeClient({
      list: vi.fn(async () => ({
        kind: "automation-list" as const,
        items: [],
        historyUnavailable: true as const,
      })),
    });
    renderCenter({ client });

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Automation history could not be loaded");
    expect(alert).toHaveTextContent("none are scheduled");
    expect(screen.queryByRole("list", { name: "Automations" })).not.toBeInTheDocument();
    expect(screen.queryByText("No automations match.")).not.toBeInTheDocument();
  });

  it("turns an empty list into suggestions beside the one create control", async () => {
    const client = fakeClient({
      list: vi.fn(async () => ({ kind: "automation-list" as const, items: [] })),
    });
    renderCenter({ client });

    expect(await screen.findByRole("heading", { name: "Suggested automations" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Create an automation" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New automation" })).toHaveLength(1);
    expect(screen.queryByText("No automations match.")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Every weekday morning/ }));
    expect(screen.getByLabelText("What do you want automated?")).toHaveValue(
      "Every weekday at 9:00, summarize what changed in this Project overnight",
    );
  });

  it("ends the suggestions with a card that opens the dialog for the person's own words", async () => {
    const client = fakeClient({
      list: vi.fn(async () => ({ kind: "automation-list" as const, items: [] })),
    });
    renderCenter({ client });

    await userEvent.click(await screen.findByRole("button", { name: /Write your own/ }));
    expect(screen.getByLabelText("What do you want automated?")).toHaveValue("");
  });
});

describe("AutomationCenter row actions", () => {
  it("pauses from the row's switch, and runs now and archives from its menu, with exact versions", async () => {
    const { client } = renderCenter();
    const rows = await screen.findByRole("list", { name: "Automations" });
    const row = within(rows).getByRole("listitem", { name: "Weekly summary" });

    await userEvent.click(within(row).getByRole("switch", { name: "Weekly summary on" }));
    await waitFor(() =>
      expect(client.execute).toHaveBeenLastCalledWith({
        kind: "pause-automation",
        automationId: workSummary.id,
        expectedVersion: workSummary.version,
      }),
    );
    expect(await screen.findByText("Automation paused.")).toBeVisible();

    await userEvent.click(within(row).getByRole("button", { name: "Actions for Weekly summary" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Run now" }));
    await waitFor(() =>
      expect(client.execute).toHaveBeenLastCalledWith({
        kind: "run-now-automation",
        automationId: workSummary.id,
        expectedVersion: workSummary.version,
        runNowRequestId: AUTOMATION_UI_TEST_IDS.runNowRequest,
      }),
    );

    await userEvent.click(within(row).getByRole("button", { name: "Actions for Weekly summary" }));
    await userEvent.click(await screen.findByRole("menuitem", { name: "Archive" }));
    const archiveDialog = await screen.findByRole("dialog", { name: "Archive Weekly summary?" });
    await userEvent.click(
      within(archiveDialog).getByRole("button", { name: "Archive automation" }),
    );
    await waitFor(() =>
      expect(client.execute).toHaveBeenLastCalledWith({
        kind: "archive-automation",
        automationId: workSummary.id,
        expectedVersion: workSummary.version,
      }),
    );
  });

  it("offers no switch for a routine that has run out, so a click cannot re-arm it", async () => {
    renderCenter({
      client: fakeClient({
        list: vi.fn(async () => ({
          kind: "automation-list" as const,
          items: [{ ...workSummary, lifecycle: "exhausted", nextDueAt: null }],
        })) as never,
      }),
    });
    const rows = await screen.findByRole("list", { name: "Automations" });
    const row = within(rows).getByRole("listitem", { name: "Weekly summary" });
    expect(within(row).queryByRole("switch")).toBeNull();
  });

  it("resumes a paused automation from its switch", async () => {
    const { client } = renderCenter();
    const rows = await screen.findByRole("list", { name: "Automations" });
    const row = within(rows).getByRole("listitem", { name: "Nightly build check" });
    await userEvent.click(within(row).getByRole("switch", { name: "Nightly build check on" }));
    await waitFor(() =>
      expect(client.execute).toHaveBeenLastCalledWith({
        kind: "resume-automation",
        automationId: codeSummary.id,
        expectedVersion: codeSummary.version,
      }),
    );
  });
});

describe("AutomationCenter detail disclosure", () => {
  async function openDetail() {
    const rows = await screen.findByRole("list", { name: "Automations" });
    await userEvent.click(within(rows).getByRole("button", { name: "Weekly summary" }));
    return await screen.findByRole("region", { name: "Automation details" });
  }

  it("shows trigger, context, confirmed target, and keeps authority behind disclosure", async () => {
    renderCenter();
    const detail = await openDetail();

    expect(within(detail).getByText("Once at Sep 1, 2026, 9:00")).toBeVisible();
    expect(within(detail).getByText("Docs Project · This computer")).toBeVisible();
    expect(
      within(detail).getByText("A confirmed weekly summary document exists in the Project."),
    ).toBeVisible();

    const authoritySummary = within(detail).getByText("filesystem, shell, git, tools");
    expect(authoritySummary).not.toBeVisible();
    await userEvent.click(within(detail).getByText("Advanced"));
    expect(authoritySummary).toBeVisible();
    expect(within(detail).getByText("Skip missed runs")).toBeVisible();
  });

  it.each([
    ["octant.webhooks", 0],
    ["octant.github", 1],
  ])("names Missed runs only where it decides something (%s)", async (integrationId, lines) => {
    const automation = {
      ...definition,
      nextDueAt: null,
      trigger: {
        kind: "integration-event" as const,
        integrationId,
        sourceId: "events",
        filters: {},
        pollMinutes: 1,
      },
    };
    const client = fakeClient({
      get: vi.fn(async () => ({ kind: "automation-detail" as const, automation, runs: [] })),
    } as never);
    renderCenter({ client });
    const detail = await openDetail();
    await userEvent.click(within(detail).getByText("Advanced"));
    expect(within(detail).getByText("May use")).toBeVisible();
    expect(within(detail).queryAllByText("Missed runs")).toHaveLength(lines);
  });

  it("loads bounded history lazily and pages through the opaque cursor", async () => {
    const olderRun = automationRunFixture(definition, {
      id: "aa000000-0000-4000-8000-0000000000ff",
      lifecycle: "cancelled",
    });
    const history = vi.fn(async (input: { cursor?: string }) =>
      input.cursor === undefined
        ? {
            kind: "automation-history" as const,
            automationId: definition.id,
            runs: [completedRun],
            nextCursor: "cursor-1",
          }
        : {
            kind: "automation-history" as const,
            automationId: definition.id,
            runs: [olderRun],
          },
    );
    const client = fakeClient({ history: history as never });
    renderCenter({ client });
    const detail = await openDetail();

    expect(client.history).not.toHaveBeenCalled();
    await userEvent.click(within(detail).getByText("Run history"));
    const historyList = await within(detail).findByRole("list", { name: "Run history" });
    expect(within(historyList).getAllByRole("listitem")).toHaveLength(1);

    await userEvent.click(within(detail).getByRole("button", { name: "Load more runs" }));
    await waitFor(() => expect(within(historyList).getAllByRole("listitem")).toHaveLength(2));
    expect(within(historyList).getByText("Cancelled")).toBeVisible();
    expect(
      within(detail).queryByRole("button", { name: "Load more runs" }),
    ).not.toBeInTheDocument();
  });

  it("shows what a run's agent reported beside the run's own status", async () => {
    const reported = {
      ...completedRun,
      reportedResult: {
        outcome: "needs-attention" as const,
        summary: "Two invoices lack a total.",
        reportedAt: completedRun.claimedAt,
      },
    } as typeof completedRun;
    const history = vi.fn(async () => ({
      kind: "automation-history" as const,
      automationId: definition.id,
      runs: [reported],
    }));
    renderCenter({ client: fakeClient({ history: history as never }) });
    const detail = await openDetail();

    await userEvent.click(within(detail).getByText("Run history"));
    const historyList = await within(detail).findByRole("list", { name: "Run history" });
    expect(within(historyList).getByText("Finished")).toBeVisible();
    expect(
      within(historyList).getByText("Agent reported: Needs you. Two invoices lack a total."),
    ).toBeVisible();
  });

  it("navigates run rows to the ordinary thread only after the thread exists", async () => {
    const onOpenThread = vi.fn();
    renderCenter({ onOpenThread });
    const detail = await openDetail();

    await userEvent.click(within(detail).getByText("Run history"));
    const historyList = await within(detail).findByRole("list", { name: "Run history" });
    const entries = within(historyList).getAllByRole("listitem");

    const completedEntry = entries.find((entry) => within(entry).queryByText("Finished"))!;
    await userEvent.click(within(completedEntry).getByRole("button", { name: "Open thread" }));
    expect(onOpenThread).toHaveBeenCalledWith({
      mode: "work",
      threadId: AUTOMATION_UI_TEST_IDS.thread,
      title: "Weekly summary",
    });

    const failedEntry = entries.find((entry) => within(entry).queryByText("Failed"))!;
    expect(
      within(failedEntry).queryByRole("button", { name: "Open thread" }),
    ).not.toBeInTheDocument();
    expect(within(failedEntry).getByText("The confirmed settings no longer match.")).toBeVisible();
  });

  it("asks for review before re-arming against the current GitLab account and repository", async () => {
    const trigger = {
      kind: "integration-event" as const,
      integrationId: "gitlab",
      sourceId: "gitlab.merge-requests.opened",
      filters: { project: folderDraft.projectId },
      pollMinutes: 1,
    };
    const routine = {
      ...definition,
      nextDueAt: null,
      trigger: {
        ...trigger,
        sourceIdentity: "c".repeat(64),
        sourceLabel: "Merge requests in gitlab.example/team/app",
      },
    };
    const client = fakeClient({
      get: vi.fn(async () => ({
        kind: "automation-detail" as const,
        automation: routine,
        eventSource: {
          sourceIdentity: routine.trigger.sourceIdentity,
          observationRevision: 4,
          automaticStarts: 1,
          baselineReady: true,
          seen: [],
          pending: [],
          observedAt: routine.updatedAt,
          phase: "needs-rearm" as const,
          reason: "source-changed" as const,
          coverageGap: false,
        },
        runs: [],
      })),
    });
    renderCenter({ client });
    const detail = await openDetail();
    await userEvent.click(within(detail).getByRole("button", { name: "Review and turn on again" }));
    const review = await screen.findByRole("dialog", { name: "Review event input" });
    expect(within(review).getByText(/current GitLab account and repository/)).toBeVisible();
    await userEvent.click(
      within(review).getByRole("button", { name: "Turn on and skip the events that wait" }),
    );
    expect(client.execute).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "update-automation",
        rearmEvents: true,
        definition: expect.objectContaining({ trigger: routine.trigger }),
      }),
    );
  });

  it("shows how many deliveries did not start a run", async () => {
    const webhookRoutine = {
      ...definition,
      nextDueAt: null,
      trigger: {
        kind: "integration-event" as const,
        integrationId: "octant.webhooks",
        sourceId: "endpoint",
        sourceLabel: "Webhook: Pull requests",
        sourceIdentity: "c".repeat(64),
        filters: { endpoint: "Cb1xQ3vT9kLmN2pR4sUw8y", "when-1": "body.action is opened" },
        pollMinutes: 1,
        automaticStartLimit: 8,
      },
    };
    const client = fakeClient({
      get: vi.fn(async () => ({
        kind: "automation-detail" as const,
        automation: webhookRoutine,
        eventSource: {
          sourceIdentity: "c".repeat(64),
          observationRevision: 4,
          automaticStarts: 1,
          baselineReady: true,
          seen: [],
          pending: [],
          observedAt: AUTOMATION_UI_TEST_NOW,
          phase: "watching" as const,
          coverageGap: false,
        },
        eventSourceNotRun: 3,
        runs: [completedRun],
      })),
    } as never);
    renderCenter({ client });
    const detail = await openDetail();
    expect(
      within(detail).getByText(
        "3 deliveries started no run since this automation was set up or last reviewed.",
      ),
    ).toBeVisible();
  });

  it("opens a delivery and shows its body and the prompt its run received", async () => {
    const webhookRoutine = {
      ...definition,
      nextDueAt: null,
      trigger: {
        kind: "integration-event" as const,
        integrationId: "octant.webhooks",
        sourceId: "endpoint",
        sourceLabel: "Webhook: Pull requests",
        sourceIdentity: "c".repeat(64),
        filters: { endpoint: "Cb1xQ3vT9kLmN2pR4sUw8y" },
        pollMinutes: 1,
        automaticStartLimit: 8,
      },
    };
    const webhookDeliveries = vi.fn(async (_automationId: unknown, deliveryId?: string) =>
      deliveryId === undefined
        ? {
            kind: "automation-webhook-deliveries" as const,
            automationId: webhookRoutine.id,
            deliveries: [
              { at: Date.parse(AUTOMATION_UI_TEST_NOW), outcome: "accepted", deliveryId: "d-7" },
              { at: Date.parse(AUTOMATION_UI_TEST_NOW) - 60_000, outcome: "bad-signature" },
            ],
          }
        : {
            kind: "automation-webhook-delivery" as const,
            automationId: webhookRoutine.id,
            deliveryId,
            request: {
              method: "POST",
              contentType: "application/json",
              headers: { "x-github-event": "pull_request" },
              query: {},
              body: '{"action":"opened","number":7}',
              bodyCut: false,
            },
            prompt: "Review the pull request.\n\nGitHub pull_request delivery",
            promptCut: false,
          },
    );
    const client = fakeClient({
      get: vi.fn(async () => ({
        kind: "automation-detail" as const,
        automation: webhookRoutine,
        runs: [completedRun],
      })),
      webhookDeliveries,
    } as never);
    renderCenter({ client });
    const detail = await openDetail();
    const history = await within(detail).findByRole("region", { name: "Delivery history" });
    await within(history).findByRole("list", { name: "Recent deliveries" });
    await userEvent.click(within(detail).getByRole("button", { name: "Refresh event status" }));
    await waitFor(() => expect(webhookDeliveries).toHaveBeenCalledTimes(2));
    const deliveries = await screen.findByRole("list", { name: "Recent deliveries" });
    expect(within(deliveries).getByText("Refused: the signature did not match")).toBeVisible();
    await userEvent.click(within(deliveries).getByRole("button", { name: /Open delivery/ }));
    const dialog = await screen.findByRole("dialog", { name: "Webhook delivery" });
    expect(webhookDeliveries).toHaveBeenLastCalledWith(webhookRoutine.id, "d-7", expect.anything());
    expect(within(dialog).getByRole("region", { name: "Request body" })).toHaveTextContent(
      '{"action":"opened","number":7}',
    );
    expect(
      within(dialog).getByRole("region", { name: "Prompt the run received" }),
    ).toHaveTextContent("Review the pull request.");
    expect(within(dialog).getByText('{"action":"opened","number":7}')).toBeVisible();
    expect(within(dialog).getByText(/x-github-event: pull_request/)).toBeVisible();
    expect(within(dialog).getByText(/GitHub pull_request delivery/)).toBeVisible();
  });

  it("cancels the current run with the exact run identity and version", async () => {
    const activeRun = automationRunFixture(definition, {
      id: AUTOMATION_UI_TEST_IDS.otherRun,
      lifecycle: "running",
    });
    const client = fakeClient({
      get: vi.fn(async () => ({
        kind: "automation-detail" as const,
        automation: definition,
        runs: [activeRun],
      })),
    });
    renderCenter({ client });
    const detail = await openDetail();

    await userEvent.click(within(detail).getByRole("button", { name: "Cancel current run" }));
    await waitFor(() =>
      expect(client.execute).toHaveBeenLastCalledWith({
        kind: "cancel-current-automation-run",
        automationId: definition.id,
        expectedVersion: definition.version,
        runId: activeRun.id,
        cancelRunRequestId: AUTOMATION_UI_TEST_IDS.runNowRequest,
        expectedRunVersion: activeRun.version,
      }),
    );
  });

  it("shows confirmation guidance and confirms an awaiting-confirmation run via Send now", async () => {
    const waitingRun = automationRunFixture(definition, {
      id: AUTOMATION_UI_TEST_IDS.otherRun,
      lifecycle: "awaiting-confirmation",
      threadId: undefined,
      dispatchIntent: undefined,
      firstTurnAcceptance: undefined,
    } as never);
    const client = fakeClient({
      get: vi.fn(async () => ({
        kind: "automation-detail" as const,
        automation: definition,
        runs: [waitingRun],
      })),
    });
    renderCenter({ client });
    const detail = await openDetail();

    expect(
      within(detail).getByText(/This run is waiting for your confirmation before starting/i),
    ).toBeVisible();
    await userEvent.click(within(detail).getByRole("button", { name: "Send now" }));
    await waitFor(() =>
      expect(client.execute).toHaveBeenLastCalledWith({
        kind: "confirm-automation-run",
        automationId: definition.id,
        expectedVersion: definition.version,
        runId: waitingRun.id,
        expectedRunVersion: waitingRun.version,
      }),
    );
  });

  it("names a blocked definition's typed reason as plain text", async () => {
    const blocked = automationDefinitionFixture({
      lifecycle: "paused",
      blockedReason: "missed-run-cap-exceeded",
      nextDueAt: null,
    } as never);
    const client = fakeClient({
      get: vi.fn(async () => ({
        kind: "automation-detail" as const,
        automation: blocked,
        runs: [],
      })),
    });
    renderCenter({ client });
    const detail = await openDetail();
    expect(
      within(detail).getByText(
        "Paused automatically: too many missed runs. Resume after reviewing the schedule.",
      ),
    ).toBeVisible();
  });

  it("a paused routine's banner shows the refusal its run recorded", async () => {
    const refused = automationRunFixture(definition, {
      lifecycle: "failed",
      failureMessage: "The provider refused this run's sign-in.",
    });
    const blocked = automationDefinitionFixture({
      lifecycle: "paused",
      blockedReason: "delivery-target-invalid",
      blockedRunId: refused.id,
      nextDueAt: null,
    });
    const client = fakeClient({
      get: vi.fn(async () => ({
        kind: "automation-detail" as const,
        automation: blocked,
        runs: [refused],
      })),
    });
    renderCenter({ client });
    const detail = await openDetail();
    expect(within(detail).getByText("The provider refused this run's sign-in.")).toBeVisible();
    expect(
      within(detail).queryByText("Review the automation and confirm its settings again."),
    ).toBeNull();
  });

  it("a paused routine's banner keeps the pausing run's message over a newer same-reason failure", async () => {
    const pausing = automationRunFixture(definition, {
      lifecycle: "failed",
      failureMessage: "The run that paused it was refused its sign-in.",
    });
    const newer = automationRunFixture(definition, {
      id: AUTOMATION_UI_TEST_IDS.otherRun,
      lifecycle: "failed",
      failureMessage: "A later retry was refused the same way.",
    });
    const blocked = automationDefinitionFixture({
      lifecycle: "paused",
      blockedReason: "delivery-target-invalid",
      blockedRunId: pausing.id,
      nextDueAt: null,
    });
    const client = fakeClient({
      get: vi.fn(async () => ({
        kind: "automation-detail" as const,
        automation: blocked,
        // The detail feed is newest-first.
        runs: [newer, pausing],
      })),
    });
    renderCenter({ client });
    const detail = await openDetail();
    expect(
      within(detail).getByText("The run that paused it was refused its sign-in."),
    ).toBeVisible();
    expect(
      within(detail).queryByText("A later retry was refused the same way."),
    ).not.toBeInTheDocument();
  });

  it("a paused routine with no recorded run for its pause keeps the generic label", async () => {
    const unrelated = automationRunFixture(definition, {
      lifecycle: "failed",
      failureMessage: "The confirmed settings no longer match.",
    });
    const blocked = automationDefinitionFixture({
      lifecycle: "paused",
      blockedReason: "missed-run-cap-exceeded",
      nextDueAt: null,
    });
    const client = fakeClient({
      get: vi.fn(async () => ({
        kind: "automation-detail" as const,
        automation: blocked,
        runs: [unrelated],
      })),
    });
    renderCenter({ client });
    const detail = await openDetail();
    expect(
      within(detail).getByText(
        "Paused automatically: too many missed runs. Resume after reviewing the schedule.",
      ),
    ).toBeVisible();
  });

  it("names an unavailable detail and recovers through retry", async () => {
    let fail = true;
    const client = fakeClient({
      get: vi.fn(async () => {
        if (fail) throw new AutomationClientFailure("http", "Automation is unavailable.", 404);
        return { kind: "automation-detail" as const, automation: definition, runs: [] };
      }),
    });
    renderCenter({ client });
    const rows = await screen.findByRole("list", { name: "Automations" });
    await userEvent.click(within(rows).getByRole("button", { name: "Weekly summary" }));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Automation is unavailable.");
    fail = false;
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByRole("region", { name: "Automation details" })).toBeVisible();
  });
});

describe("AutomationCenter creation and editing", () => {
  it("carries a confirmed routine request into the editor", async () => {
    const client = fakeClient({
      list: vi.fn(async () => ({ kind: "automation-list" as const, items: [] })),
    });
    renderCenter({ client });

    await screen.findByRole("heading", { name: "Suggested automations" });
    await userEvent.click(screen.getByRole("button", { name: /Every weekday morning/ }));
    await userEvent.click(screen.getByRole("button", { name: "Review this automation" }));

    const form = await screen.findByRole("form", { name: "New automation" });
    expect(within(form).getByLabelText("Name")).toHaveValue(
      "Summarize what changed in this Project overnight",
    );
    expect(within(form).getByLabelText("Task for each run")).toHaveValue(
      "summarize what changed in this Project overnight",
    );
    expect(within(form).getByLabelText("Starts")).toHaveTextContent("Weekly on chosen days");
    expect(within(form).getByRole("checkbox", { name: "Mon" })).toBeChecked();
    expect(within(form).getByRole("checkbox", { name: "Fri" })).toBeChecked();
    expect(within(form).getByLabelText("Time of day")).toHaveValue("09:00");
    expect(within(form).getByLabelText("Timezone")).toHaveValue("UTC");

    await userEvent.click(within(form).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("What do you want automated?")).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "Suggested automations" })).toBeVisible();
  });

  it("creates through the editor with expected version zero and refreshes the list", async () => {
    const client = fakeClient({
      execute: vi.fn(async () => ({
        kind: "automation-created" as const,
        automation: definition,
      })),
    });
    renderCenter({ client });
    await screen.findByRole("list", { name: "Automations" });
    const listCalls = (client.list as ReturnType<typeof vi.fn>).mock.calls.length;

    // Bright until its form is open, which ends in a bright Save of its own.
    const create = screen.getByRole("button", { name: "New automation" });
    expect(create.className).toContain("octant-button-ink");
    await userEvent.click(create);
    await userEvent.click(await screen.findByRole("menuitem", { name: "Create manually" }));
    const form = await screen.findByRole("form", { name: "New automation" });
    expect(create.className).not.toContain("octant-button-ink");

    await userEvent.type(within(form).getByLabelText("Name"), "Weekly summary");
    await userEvent.type(within(form).getByLabelText("Task for each run"), "Summarize work.");
    await userEvent.click(within(form).getByLabelText("Project"));
    await userEvent.click(await screen.findByRole("option", { name: "Docs Project" }));
    fireEvent.change(within(form).getByLabelText("Run at"), {
      target: { value: "2026-09-01T09:00" },
    });
    await userEvent.click(within(form).getByLabelText("I confirm these settings for every run"));
    await userEvent.click(within(form).getByRole("button", { name: "Save automation" }));

    await waitFor(() =>
      expect(client.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "create-automation",
          automationId: AUTOMATION_UI_TEST_IDS.runNowRequest,
          expectedVersion: 0,
        }),
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole("form", { name: "New automation" })).not.toBeInTheDocument(),
    );
    expect(await screen.findByText("Automation created.")).toBeVisible();
    expect((client.list as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(listCalls);
  });

  it("edits the selected automation with its exact expected version", async () => {
    const client = fakeClient({
      execute: vi.fn(async () => ({
        kind: "automation-updated" as const,
        automation: definition,
      })),
    });
    renderCenter({ client });
    const rows = await screen.findByRole("list", { name: "Automations" });
    await userEvent.click(within(rows).getByRole("button", { name: "Weekly summary" }));
    const detail = await screen.findByRole("region", { name: "Automation details" });

    await userEvent.click(within(detail).getByRole("button", { name: "Edit" }));
    const form = await screen.findByRole("form", { name: "Edit automation" });
    expect(within(form).getByLabelText("Name")).toHaveValue("Weekly summary");

    await userEvent.click(within(form).getByLabelText("I confirm these settings for every run"));
    await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(client.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "update-automation",
          automationId: definition.id,
          expectedVersion: definition.version,
        }),
      ),
    );
  });

  it("saves against the version Edit opened, so a change made elsewhere meanwhile is not overwritten", async () => {
    let version = definition.version;
    const get = vi.fn(async () => ({
      kind: "automation-detail" as const,
      automation: { ...definition, version },
      runs: [automationRunFixture(definition, { lifecycle: "running" })],
    }));
    const client = fakeClient({ get });
    renderCenter({ client });
    const rows = await screen.findByRole("list", { name: "Automations" });
    await userEvent.click(within(rows).getByRole("button", { name: "Weekly summary" }));
    const detail = await screen.findByRole("region", { name: "Automation details" });
    await userEvent.click(within(detail).getByRole("button", { name: "Edit" }));
    const form = await screen.findByRole("form", { name: "Edit automation" });

    version = (definition.version + 1) as typeof version;
    const read = get.mock.calls.length;
    await waitFor(() => expect(get.mock.calls.length).toBeGreaterThan(read), { timeout: 5_000 });
    await userEvent.click(within(form).getByLabelText("I confirm these settings for every run"));
    await userEvent.click(within(form).getByRole("button", { name: "Save changes" }));

    await waitFor(() =>
      expect(client.execute).toHaveBeenCalledWith(
        expect.objectContaining({
          kind: "update-automation",
          expectedVersion: definition.version,
        }),
      ),
    );
  });
});

describe("AutomationCenter narrow layout, keyboard, and focus", () => {
  it("uses one full-height detail view on narrow layouts and preserves list state", async () => {
    renderCenter({ narrow: true });
    await screen.findByRole("list", { name: "Automations" });
    await chooseFilter("Threads", "Folder threads");
    await userEvent.type(screen.getByLabelText("Search automations"), "weekly");
    const rows = await screen.findByRole("list", { name: "Automations" });

    await userEvent.click(within(rows).getByRole("button", { name: "Weekly summary" }));
    const detail = await screen.findByRole("region", { name: "Automation details" });
    expect(screen.queryByRole("list", { name: "Automations" })).not.toBeInTheDocument();
    expect(within(detail).getByRole("heading", { name: "Weekly summary" })).toHaveFocus();

    await userEvent.click(screen.getByRole("button", { name: "Back to list" }));
    expect(await screen.findByRole("list", { name: "Automations" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Filter, 1 active" })).toBeVisible();
    expect(screen.getByLabelText("Search automations")).toHaveValue("weekly");
    expect(screen.getByRole("button", { name: "Weekly summary" })).toHaveFocus();
  });

  it("opens a row and its detail entirely from the keyboard", async () => {
    renderCenter();
    const rows = await screen.findByRole("list", { name: "Automations" });
    const row = within(rows).getByRole("button", { name: "Weekly summary" });
    row.focus();
    await userEvent.keyboard("{Enter}");
    expect(await screen.findByRole("region", { name: "Automation details" })).toBeVisible();
  });

  it("announces command notices politely and can dismiss them", async () => {
    renderCenter();
    const rows = await screen.findByRole("list", { name: "Automations" });
    const row = within(rows).getByRole("listitem", { name: "Weekly summary" });
    await userEvent.click(within(row).getByRole("switch", { name: "Weekly summary on" }));

    const notice = await screen.findByText("Automation paused.");
    expect(notice.closest("[role='status']")).not.toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Automation paused.")).not.toBeInTheDocument();
  });

  it("scales with the interface size: the stylesheet sizes text from the type scale, never px fonts", () => {
    const stylesheet = readFileSync(resolve(process.cwd(), "src/styles/automation.css"), "utf8");
    // The type-scale tokens follow the Appearance interface size; px-sized
    // fonts and px-fixed heights would refuse to scale with it.
    expect(stylesheet).not.toMatch(/font-size:\s*\d+px/);
    expect(stylesheet).toMatch(/font-size:\s*var\(--oct-text-/);
    // 1px is the visually-hidden input idiom; anything larger must scale.
    expect(stylesheet).not.toMatch(/(?<!m(?:in|ax)-)height:\s*(?!1px)\d+px/);
    // The full-surface layer scrolls instead of clipping at high zoom.
    const layerStyles = readFileSync(resolve(process.cwd(), "src/styles/surface.css"), "utf8");
    expect(layerStyles).toMatch(/\.automation-center-layer\s*\{[^}]*overflow:\s*auto;/s);
  });
});

describe("AutomationCenter Filter menu", () => {
  it("counts non-default choices, shows completed routines from the menu, and resets them all", async () => {
    renderCenter();
    await screen.findByRole("list", { name: "Automations" });

    await chooseFilter("Sort", "Name");
    expect(screen.getByRole("button", { name: "Filter, 1 active" })).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Filter, 1 active" }));
    await userEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Show completed" }));
    expect(screen.getByRole("button", { name: "Filter, 2 active" })).toBeVisible();

    await userEvent.click(await screen.findByRole("menuitem", { name: "Reset filters" }));
    expect(screen.getByRole("button", { name: "Filter" })).toBeVisible();
  });

  it("offers describing and creating manually as the two items of the one create menu", async () => {
    renderCenter();
    await screen.findByRole("list", { name: "Automations" });

    await userEvent.click(screen.getByRole("button", { name: "New automation" }));
    expect(await screen.findByRole("menuitem", { name: "Describe with Octant" })).toBeVisible();
    expect(screen.getByRole("menuitem", { name: "Create manually" })).toBeVisible();
  });
});

describe("AutomationCenter calendar view", () => {
  it("lays the same routines out by when they run, and goes back to the list", async () => {
    renderCenter();
    expect(await screen.findByRole("list", { name: "Automations" })).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Calendar" }));

    const calendar = screen.getByRole("region", { name: "Automation calendar" });
    expect(
      within(calendar).getAllByRole("button", { name: /Weekly summary/ }).length,
    ).toBeGreaterThan(0);
    // The list is a view, not a place: switching away and back keeps the rows.
    expect(screen.queryByRole("list", { name: "Automations" })).toBeNull();

    await userEvent.click(screen.getByRole("button", { name: "List" }));

    expect(screen.getByRole("list", { name: "Automations" })).toBeTruthy();
  });

  it("moves between months without losing the routines", async () => {
    renderCenter();
    await screen.findByLabelText("Automations");
    await userEvent.click(screen.getByRole("button", { name: "Calendar" }));
    const heading = screen.getByRole("region", { name: "Automation calendar" });
    const before = within(heading).getByRole("heading").textContent;

    await userEvent.click(screen.getByRole("button", { name: "Next month" }));

    expect(within(heading).getByRole("heading").textContent).not.toBe(before);

    await userEvent.click(screen.getByRole("button", { name: "Previous month" }));

    expect(within(heading).getByRole("heading").textContent).toBe(before);
  });
});

describe("AutomationCenter arranging", () => {
  const remoteSummary = automationSummaryFixture({
    id: AUTOMATION_UI_TEST_IDS.otherAutomation,
    displayName: "Devbox nightly",
    hostId: "devbox",
    lifecycle: "enabled",
    latestRunLifecycle: "failed",
  } as never);

  function renderWithRemote() {
    return renderCenter({
      client: fakeClient({
        list: vi.fn(async () => ({
          kind: "automation-list" as const,
          items: [workSummary, remoteSummary],
        })),
      } as Partial<AutomationClient>),
      environmentNames: new Map([["devbox", "Devbox"]]),
    });
  }

  it("badges a routine that belongs to another environment, and only that one", async () => {
    renderWithRemote();
    const rows = await screen.findByRole("list", { name: "Automations" });

    const remote = within(rows).getByRole("listitem", { name: "Devbox nightly" });
    expect(within(remote).getByText("· Devbox", { exact: false })).toBeVisible();
    const local = within(rows).getByRole("listitem", { name: "Weekly summary" });
    expect(within(local).queryByText("Local")).toBeNull();
  });

  it("keeps only the routines whose status was asked for", async () => {
    renderWithRemote();
    await screen.findByRole("list", { name: "Automations" });

    await chooseFilter("Status", "Needs you");

    const rows = screen.getByRole("list", { name: "Automations" });
    expect(within(rows).getAllByRole("listitem")).toHaveLength(1);
    expect(within(rows).getByRole("listitem", { name: "Devbox nightly" })).toBeVisible();
  });

  it("groups by environment under the same names the filter uses", async () => {
    renderWithRemote();
    await screen.findByRole("list", { name: "Automations" });

    await chooseFilter("Group", "By environment");

    const local = screen.getByRole("list", { name: "Automations in Local" });
    const devbox = screen.getByRole("list", { name: "Automations in Devbox" });
    // Grouping is arrangement, not authority: the same rows, under headings.
    expect(
      within(local)
        .getAllByRole("listitem")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual(["Weekly summary"]);
    expect(
      within(devbox)
        .getAllByRole("listitem")
        .map((row) => row.getAttribute("aria-label")),
    ).toEqual(["Devbox nightly"]);
  });

  it("says nothing matched rather than showing an empty group", async () => {
    renderCenter({
      client: fakeClient({
        list: vi.fn(async () => ({
          kind: "automation-list" as const,
          items: [workSummary],
        })),
      } as Partial<AutomationClient>),
    });
    await screen.findByRole("list", { name: "Automations" });

    await chooseFilter("Status", "Needs you");

    expect(screen.queryByRole("list", { name: /Automations/ })).toBeNull();
    const empty = screen.getByRole("status");
    expect(empty).toHaveClass("surface-empty");
    expect(empty).toHaveTextContent("No automations match.");
    expect(empty.parentElement).toHaveClass("automation-center__list-pane");
    const clear = screen.getByRole("button", { name: "Clear filters" });
    expect(clear).toBeVisible();
    expect(clear).toHaveAttribute("data-variant", "link");
  });

  it("offers Clear search when only the search found nothing", async () => {
    renderCenter({
      client: fakeClient({
        list: vi.fn(async (query: { readonly search?: string }) => ({
          kind: "automation-list" as const,
          items: query.search === undefined || query.search === "" ? [workSummary] : [],
        })),
      } as Partial<AutomationClient>),
    });
    await screen.findByRole("list", { name: "Automations" });

    await userEvent.type(screen.getByLabelText("Search automations"), "zzqx");

    expect(await screen.findByText("No automations match.")).toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Clear search" }));
    // The rows on screen still answer the search for a moment. The page stays
    // a list with no match until the whole list is back; it does not turn into
    // the page of someone with no automations.
    expect(screen.getByLabelText("Search automations")).toHaveValue("");
    expect(screen.queryByRole("heading", { name: "Suggested automations" })).toBeNull();
    expect(screen.getByRole("button", { name: "Clear search" })).toBeVisible();
    expect(await screen.findByRole("list", { name: "Automations" })).toBeVisible();
    expect(screen.queryByText("No automations match.")).toBeNull();
  });

  it("says only completed automations are left, with Show completed as the way back", async () => {
    const finished = automationSummaryFixture({
      displayName: "One reminder",
      trigger: { kind: "once", scheduledAt: "2026-08-20T17:00:00.000Z" },
      nextDueAt: null,
    } as never);
    renderCenter({
      client: fakeClient({
        list: vi.fn(async () => ({ kind: "automation-list" as const, items: [finished] })),
      } as Partial<AutomationClient>),
    });

    // Nothing was searched or filtered, so "No automations match" and a Clear
    // filters that changes nothing would both be wrong.
    expect(await screen.findByText("Only completed automations are left.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
    const show = screen.getByRole("button", { name: "Show completed" });
    expect(show).toHaveAttribute("data-variant", "link");

    await userEvent.click(show);
    expect(await screen.findByRole("list", { name: "Automations" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Filter, 1 active" })).toBeVisible();
  });

  it("includes an enabled routine awaiting confirmation under the Needs you filter", async () => {
    const waitingSummary = automationSummaryFixture({
      id: "aa000000-0000-4000-8000-000000000099" as never,
      displayName: "Needs confirm",
      latestRunLifecycle: "awaiting-confirmation",
    });
    renderCenter({
      client: fakeClient({
        list: vi.fn(async () => ({
          kind: "automation-list" as const,
          items: [workSummary, waitingSummary],
        })),
      } as Partial<AutomationClient>),
    });
    await screen.findByRole("list", { name: "Automations" });

    await chooseFilter("Status", "Needs you");

    const rows = screen.getByRole("list", { name: "Automations" });
    expect(within(rows).getAllByRole("listitem")).toHaveLength(1);
    expect(within(rows).getByRole("listitem", { name: "Needs confirm" })).toBeVisible();
  });

  it("keeps Workflows out of Automations while off, but opens history and linked runs for cancellation", async () => {
    const suspended = workflowRunFixture("suspended");
    const { runId } = suspended.run;
    const projectId = String(folderDraft.projectId);
    const run = { ...suspended.run, projectId };
    const workflows = {
      client: {
        definitions: vi.fn(async () => ({ status: "page" as const, items: [] })),
        definition: vi.fn(),
        runs: vi.fn(async () => ({ status: "page" as const, items: [run] })),
        run: vi.fn(async () => ({ ...suspended, run })),
        step: vi.fn(),
        revision: vi.fn(),
        turnOwner: vi.fn(),
        command: vi.fn(async () => ({
          status: "done" as const,
          repeated: false,
          outcome: { aggregateType: "run", aggregateId: runId, aggregateVersion: 1 },
        })),
      },
      settings: { workflowsEnabled: false, workflowAgentTurnsPerRunLimit: 50 },
      platform: "darwin",
      threadsAwaitingPerson: new Set<string>(),
      onOpenSettings: vi.fn(),
    } satisfies NonNullable<AutomationCenterProps["workflows"]>;
    const center = {
      client: fakeClient(),
      catalog: catalog(),
      generateId: () => AUTOMATION_UI_TEST_IDS.runNowRequest,
      workflows,
    };
    const { rerender } = render(<AutomationCenter {...center} />);
    await screen.findByRole("list", { name: "Automations" });
    expect(screen.queryByRole("button", { name: "Workflows" })).toBeNull();
    expect(workflows.client.runs).not.toHaveBeenCalled();
    expect(workflows.client.definitions).not.toHaveBeenCalled();

    rerender(<AutomationCenter {...center} workflows={{ ...workflows, openHistory: true }} />);
    const list = await screen.findByRole("list", { name: "Workflow runs" }, { timeout: 5_000 });
    expect(within(list).getByText("Suspended")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Workflows" })).toBeNull();
    expect(workflows.client.run).not.toHaveBeenCalled();

    rerender(
      <AutomationCenter {...center} workflows={{ ...workflows, focusRun: { projectId, runId } }} />,
    );
    const detail = await screen.findByRole("article");
    await userEvent.click(within(detail).getByRole("button", { name: "Stop run…" }));
    const confirm = await screen.findByRole("dialog", { name: "Stop run?" });
    expect(workflows.client.command).not.toHaveBeenCalled();
    await userEvent.click(within(confirm).getByRole("button", { name: "Stop run" }));
    await waitFor(() =>
      expect(workflows.client.command).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "cancel", runId }),
      ),
    );
  });

  it("switches between Automations and Workflows and keeps the routines list", async () => {
    renderCenter();
    await screen.findByRole("list", { name: "Automations" });
    expect(screen.queryByRole("button", { name: "Workflows" })).not.toBeInTheDocument();
    cleanup();

    const workflowClient = {
      definitions: async () => ({ status: "page" as const, items: [] }),
      definition: vi.fn(),
      runs: async () => ({ status: "page" as const, items: [] }),
      run: vi.fn(),
      step: vi.fn(),
      revision: vi.fn(),
      turnOwner: vi.fn(),
      command: vi.fn(),
    } as ScriptedWorkflowClient;
    renderCenter({
      workflows: {
        client: workflowClient,
        settings: { workflowsEnabled: true, workflowAgentTurnsPerRunLimit: 50 },
        platform: "darwin",
        threadsAwaitingPerson: new Set<string>(),
        onOpenSettings: vi.fn(),
      },
    });
    await screen.findByRole("list", { name: "Automations" });
    expect(screen.getAllByRole("button", { name: "New automation" })).toHaveLength(1);

    await userEvent.click(screen.getByRole("button", { name: "Workflows" }));
    // The Workflows page loads on first open; under a full parallel run that import took over a second.
    expect(
      await screen.findByText("No workflows yet", undefined, { timeout: 5_000 }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "New automation" })).not.toBeInTheDocument();
    // The page title names the page the switch shows.
    expect(screen.getByRole("heading", { level: 1, name: "Workflows" })).toBeVisible();

    await userEvent.click(screen.getByRole("button", { name: "Automations" }));
    expect(screen.getByRole("heading", { level: 1, name: "Automations" })).toBeVisible();
    const rows = await screen.findByRole("list", { name: "Automations" });
    expect(within(rows).getByRole("listitem", { name: "Weekly summary" })).toBeVisible();
    expect(screen.getAllByRole("button", { name: "New automation" })).toHaveLength(1);
  });
});

describe("AutomationCenter coordinator Playbooks entry", () => {
  const projectA = "10000000-0000-4000-8000-0000000000a1";
  const projectB = "10000000-0000-4000-8000-0000000000b2";
  const coordA: AutomationCoordinatorOption = {
    hostId: "local",
    projectId: projectA,
    projectName: "Octant",
    threadId: "aaaaaaaa-0000-4000-8000-000000000001",
    title: "Release lead",
  };
  const coordB: AutomationCoordinatorOption = {
    hostId: "local",
    projectId: projectB,
    projectName: "Octant",
    threadId: "bbbbbbbb-0000-4000-8000-000000000002",
    title: "Release lead",
  };
  const runId = "22222222-2222-4222-8222-222222222222";
  const playbookId = "44444444-4444-4444-8444-444444444444";
  const revisionId = "55555555-5555-4555-8555-555555555555";
  const savedId = "66666666-6666-4666-8666-666666666666";
  const at = "2026-12-26T10:00:00.000Z";

  function playbooksViewFor(threadId: string, projectId: string, name: string): PlaybooksView {
    const steps = [
      { title: "Triage", instructions: "Sort the failures.", kind: "work" as const },
      {
        title: "Pick a fix",
        instructions: "Which fix should land first?",
        kind: "ask" as const,
        question: { choices: ["Retry", "Revert"] },
      },
    ];
    return {
      runs: [
        {
          playbookRunId: runId as never,
          threadId: threadId as never,
          projectId: projectId as never,
          playbookId: playbookId as never,
          revisionId: revisionId as never,
          name,
          steps,
          startedAt: at as never,
          stepStates: [
            { step: 1, status: "done", attempt: 1, resultSource: "helper", at: at as never },
            { step: 2, status: "waiting-for-person", attempt: 0, at: at as never },
          ],
        },
      ],
      playbooks: [
        {
          id: savedId as never,
          name,
          projectId: projectId as never,
          revisionId: revisionId as never,
          steps,
          savedBy: "coordinator",
          savedAt: at as never,
        } as never,
      ],
    };
  }

  it("opens the exact linked coordinator before first run, keeps zero requests until open, handles actions and confirmations, and restores focus", async () => {
    const user = userEvent.setup();
    const linkedSummary = automationSummaryFixture({
      id: AUTOMATION_UI_TEST_IDS.otherAutomation,
      displayName: "Release routine",
      mode: "code",
      hostId: "local",
      projectId: projectB,
      targetPolicy: "same-thread",
      originThreadId: coordB.threadId,
      recentRuns: [],
    } as never);
    const linkedDefinition = automationDefinitionFixture({
      id: linkedSummary.id,
      displayName: "Release routine",
      mode: "code",
      hostId: "local",
      projectId: projectB,
      targetPolicy: "same-thread",
      originThreadId: coordB.threadId,
      playbookName: "Release",
    } as never);
    const read = vi.fn<PlaybookClient["read"]>(async (threadId) =>
      playbooksViewFor(threadId, threadId === coordA.threadId ? projectA : projectB, "Release"),
    );
    const execute = vi.fn<PlaybookClient["execute"]>(async () => ({ status: "ok" as const }));
    const automationClient = fakeClient({
      list: vi.fn(async () => ({ kind: "automation-list" as const, items: [linkedSummary] })),
      get: vi.fn(async () => ({
        kind: "automation-detail" as const,
        automation: linkedDefinition,
        runs: [],
      })),
    });

    renderCenter({
      client: automationClient,
      catalog: { ...catalog(), coordinators: [coordA, coordB] },
      playbooks: {
        serverUrl: "http://127.0.0.1:4319",
        windowCapability: "local-cap",
        client: { read, execute },
      },
    });

    // Opening the Automation Center alone makes no Playbook requests.
    const rows = await screen.findByRole("list", { name: "Automations" });
    expect(read).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    // Header structure stays unchanged (one title and one primary create control).
    expect(screen.getByRole("heading", { level: 1, name: "Automations" })).toBeVisible();
    expect(screen.getAllByRole("button", { name: "New automation" })).toHaveLength(1);

    // Open the linked routine detail before any run has occurred.
    await user.click(within(rows).getByRole("button", { name: "Release routine" }));
    const detail = await screen.findByRole("region", { name: "Automation details" });
    const detailPlaybooksButton = within(detail).getByRole("button", { name: "Playbooks" });
    await user.click(detailPlaybooksButton);

    // Opens the exact coordinator ID (coordB, never same-named coordA).
    const dialog = await screen.findByRole("dialog", { name: "Playbooks" });
    expect(read).toHaveBeenCalledWith(coordB.threadId, expect.anything());
    expect(read).not.toHaveBeenCalledWith(coordA.threadId, expect.anything());

    // Answer waiting step, cancel Stop (0 side effects), confirm Stop (submitted once), and delete playbook.
    await user.click(within(dialog).getByRole("button", { name: "Revert" }));
    expect(execute).toHaveBeenCalledWith({
      kind: "answer-step",
      threadId: coordB.threadId,
      playbookRunId: runId,
      step: 2,
      choice: "Revert",
    });

    await user.click(within(dialog).getByRole("button", { name: "Stop run…" }));
    const confirmStop = await screen.findByRole("dialog", { name: "Stop Release?" });
    await user.click(within(confirmStop).getByRole("button", { name: "Cancel" }));
    expect(execute).toHaveBeenCalledTimes(1);

    await user.click(within(dialog).getByRole("button", { name: "Stop run…" }));
    await user.click(await screen.findByRole("button", { name: "Stop run" }));
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenLastCalledWith({
      kind: "stop-playbook-run",
      threadId: coordB.threadId,
      playbookRunId: runId,
    });

    await user.click(within(dialog).getByRole("button", { name: "Delete Release" }));
    const confirmDelete = await screen.findByRole("dialog", { name: "Delete Release?" });
    await user.click(within(confirmDelete).getByRole("button", { name: "Delete playbook" }));
    expect(execute).toHaveBeenCalledTimes(3);
    expect(execute).toHaveBeenLastCalledWith({
      kind: "delete-playbook",
      threadId: coordB.threadId,
      name: "Release",
    });

    // Closing returns focus to the detail trigger and preserves Automation Center selection.
    await user.click(within(dialog).getByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Playbooks" })).not.toBeInTheDocument(),
    );
    expect(detailPlaybooksButton).toHaveFocus();
    expect(screen.getByRole("region", { name: "Automation details" })).toBeVisible();
  });

  it("reaches an eligible coordinator without any routine, disambiguates identical names, and guards against missing bindings, refusals and lost capability", async () => {
    const user = userEvent.setup();
    const slowA = Promise.withResolvers<PlaybooksView>();
    const read = vi.fn<PlaybookClient["read"]>((threadId) => {
      if (threadId === coordA.threadId) return slowA.promise;
      return Promise.resolve(playbooksViewFor(coordB.threadId, projectB, "Release"));
    });
    const execute = vi.fn<PlaybookClient["execute"]>(async () => ({
      status: "refused" as const,
      error: "not-held",
      message: "You cannot reach that thread's playbooks from here.",
    }));
    const emptyClient = fakeClient({
      list: vi.fn(async () => ({ kind: "automation-list" as const, items: [] })),
    });

    const props: AutomationCenterProps = {
      client: emptyClient,
      catalog: { ...catalog(), coordinators: [coordA, coordB] },
      displayTimeZone: "UTC",
      localHostId: "local",
      now: () => AUTOMATION_UI_TEST_NOW,
      generateId: () => AUTOMATION_UI_TEST_IDS.runNowRequest,
      playbooks: {
        serverUrl: "http://127.0.0.1:4319",
        windowCapability: "local-cap",
        client: { read, execute },
      },
    };
    const { rerender } = render(<AutomationCenter {...props} />);

    // Even with zero routines, coordinators are reachable via disambiguated Project + thread ID labels.
    expect(await screen.findByRole("heading", { name: "Suggested automations" })).toBeVisible();
    const playbooksTrigger = screen.getByRole("button", { name: "Playbooks" });
    await user.click(playbooksTrigger);
    const menu = await screen.findByRole("menu", { name: "Coordinator playbooks" });
    await user.click(
      within(menu).getByRole("menuitem", { name: "Octant · Release lead (aaaaaaaa)" }),
    );
    expect(read).toHaveBeenCalledWith(coordA.threadId, expect.anything());

    // Close coordA while its read is still in flight, then open coordB; resolving coordA late cannot overwrite coordB.
    await user.click(
      within(await screen.findByRole("dialog", { name: "Playbooks" })).getByRole("button", {
        name: "Close",
      }),
    );
    expect(playbooksTrigger).toHaveFocus();

    await user.click(playbooksTrigger);
    await user.click(
      within(await screen.findByRole("menu", { name: "Coordinator playbooks" })).getByRole(
        "menuitem",
        { name: "Octant · Release lead (bbbbbbbb)" },
      ),
    );
    const dialogB = await screen.findByRole("dialog", { name: "Playbooks" });
    expect(await within(dialogB).findByRole("article", { name: "Release" })).toBeVisible();

    slowA.resolve(playbooksViewFor(coordA.threadId, projectA, "Stale run from A"));
    await waitFor(() =>
      expect(
        within(dialogB).queryByRole("article", { name: "Stale run from A" }),
      ).not.toBeInTheDocument(),
    );

    // Host refusal remains visible and safe.
    await user.click(within(dialogB).getByRole("button", { name: "Revert" }));
    expect(await within(dialogB).findByRole("status")).toHaveTextContent(
      "You cannot reach that thread's playbooks from here.",
    );

    // Losing window capability closes the dialog immediately with zero fallback writes.
    const { playbooks: _dropped, ...withoutCapability } = props;
    rerender(<AutomationCenter {...withoutCapability} />);
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: "Playbooks" })).not.toBeInTheDocument(),
    );
    expect(execute).toHaveBeenCalledTimes(1);

    // Restoring capability without coordB (binding changed) also refuses fallback to coordA.
    rerender(<AutomationCenter {...props} catalog={{ ...catalog(), coordinators: [coordA] }} />);
    expect(screen.queryByRole("dialog", { name: "Playbooks" })).not.toBeInTheDocument();
  });
});
