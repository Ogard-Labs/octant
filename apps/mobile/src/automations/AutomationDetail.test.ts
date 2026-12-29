// @vitest-environment jsdom
import { decodeAutomationTrigger } from "@octant/contracts";
import {
  automationDefinitionFixture,
  automationRunFixture,
  AUTOMATION_UI_TEST_IDS,
} from "@octant/domain/automation-fixtures";
import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThemeProvider } from "../../design-system/theme";
import { AutomationDetail } from "./AutomationDetail";

const { change, detail, confirm } = vi.hoisted(() => ({
  change: vi.fn(),
  detail: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("./useAutomationChange", () => ({ useAutomationChange: () => ({ busy: false, change }) }));
vi.mock("./useAutomationDetail", () => ({ useAutomationDetail: detail }));
vi.mock("../runtime/mobileId", () => ({ mobileId: () => "new-request" }));
vi.mock("../ui/askFirst", () => ({ askFirst: confirm }));
vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
}));
vi.mock("../inbox/MobileThreadsContext", () => ({
  useMobileThreads: () => ({
    hostLabel: () => "Studio",
    projectFor: () => ({ name: "Site" }),
    rows: [],
  }),
}));
vi.mock("../navigation/ScreenHeader", () => ({ ScreenHeader: () => null }));
vi.mock("../navigation/ScreenBody", () => ({ ScreenBody: () => null }));
vi.mock("../navigation/pageScroll", () => ({ PageScroll: () => null }));
vi.mock("../ui/BottomSheet", () => ({
  BottomSheet: (props: { readonly visible: boolean; readonly children: ReactNode }) =>
    props.visible ? props.children : null,
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: Root | undefined;
afterEach(() => {
  act(() => root?.unmount());
  document.body.replaceChildren();
  vi.resetAllMocks();
});

const get = (id: string) =>
  document.querySelector<HTMLElement>(`[data-testid="mobile-automation-${id}"]`);
const days = [1, 2, 3, 4, 5, 6, 7];
const events = (integrationId: string) =>
  decodeAutomationTrigger({
    kind: "integration-event",
    integrationId,
    sourceId: "deliveries",
    sourceIdentity: "c".repeat(64),
    filters: {},
    pollMinutes: 5,
    automaticStartLimit: 8,
  });
function show(
  active = false,
  trigger = decodeAutomationTrigger({
    kind: "weekly-local",
    weekdays: active ? [1] : days,
    localTime: "02:00",
    timeZone: "Europe/Oslo",
  }),
) {
  const automation = automationDefinitionFixture({ trigger });
  const failure = automationRunFixture(automation, {
    lifecycle: "failed",
    failureMessage: "Project unavailable.",
  });
  const running = automationRunFixture(automation, {
    lifecycle: "running",
    id: AUTOMATION_UI_TEST_IDS.otherRun,
  });
  detail.mockReturnValue({ detail: { automation }, runs: active ? [running, failure] : [failure] });
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root?.render(
      createElement(
        ThemeProvider,
        null,
        createElement(AutomationDetail, {
          beside: true,
          target: { hostId: "local", automationId: automation.id },
          onEdit: vi.fn(),
          onOpenThread: vi.fn(),
        }),
      ),
    ),
  );
  return failure;
}

describe("automation recovery", () => {
  it("shows the failure and a run-specific retry ahead of new runs and the schedule", async () => {
    const failed = show();
    expect(get("failure")?.textContent).toContain("Project unavailable.");
    expect(
      document.querySelectorAll(`[data-testid="mobile-automation-run-${failed.id}"]`),
    ).toHaveLength(1);
    expect(get("schedule")?.textContent).toContain("Daily at 02:00 (Europe/Oslo)");
    const text = document.body.textContent ?? "";
    expect(text.indexOf("Retry run")).toBeGreaterThan(text.indexOf("Project unavailable."));
    expect(text.indexOf("Run now")).toBeGreaterThan(text.indexOf("Retry run"));
    expect(text.indexOf("Daily at")).toBeGreaterThan(text.indexOf("Run now"));
    await act(async () => get(`retry-${failed.id}`)?.click());
    expect(change.mock.calls[0]?.[0]).toMatchObject({
      kind: "run-now-automation",
      retryRunId: failed.id,
      expectedVersion: 1,
    });
    await act(async () => get("run-now")?.click());
    expect(change.mock.calls[1]?.[0]).toEqual({
      kind: "run-now-automation",
      runNowRequestId: "new-request",
      automationId: AUTOMATION_UI_TEST_IDS.automation,
      expectedVersion: 1,
    });
    expect(get("more-list-archive")).toBeNull();
    act(() => get("more")?.click());
    act(() => get("more-list-archive")?.click());
    expect(confirm).toHaveBeenCalledOnce();
    expect(change).toHaveBeenCalledTimes(2);
  });

  it("keeps past failures in history during another run, without a retry", () => {
    const failed = show(true);
    expect(get("failure")).toBeNull();
    expect(get("history")?.textContent).toContain("Project unavailable.");
    expect(get(`retry-${failed.id}`)).toBeNull();
    expect(get("schedule")?.textContent).toContain("Weekly on");
    expect(get("cancel-run")).not.toBeNull();
  });

  it("leaves missed runs out for a webhook, which misses none", () => {
    show(false, events("octant.github"));
    expect(document.body.textContent).toContain("Missed runs");
    act(() => root?.unmount());
    document.body.replaceChildren();
    show(false, events("octant.webhooks"));
    expect(document.body.textContent).toContain("Confirm");
    expect(document.body.textContent).not.toContain("Missed runs");
  });
});
