// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  AutomationEventSourceCheckpoint,
  AutomationFileSourceSummary,
  AutomationThreadDefinition,
} from "@octant/contracts";
import { automationDefinitionFixture } from "@octant/domain/automation-fixtures";
import { ThemeProvider } from "../../design-system/theme";
import { AutomationEventInput, AutomationFileInput } from "./AutomationInputs";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../../design-system", async () => ({
  ...(await import("../../design-system/theme")),
  ...(await import("../../design-system/tokens")),
  ...(await import("../../design-system/tone")),
  ...(await import("../../design-system/GlassChip")),
  ...(await import("../../design-system/GlassSurface")),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const roots: Root[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.replaceChildren();
});

/** The page's part about the input, as text, and whether it offers the review. */
function shown(part: ReturnType<typeof createElement>) {
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const root = createRoot(container);
  roots.push(root);
  act(() => root.render(createElement(ThemeProvider, { preference: "light", children: part })));
  return {
    text: container.textContent ?? "",
    review: container.querySelector('[data-testid^="mobile-automation-review-"]') !== null,
  };
}

const page = {
  changes: { busy: false, change: vi.fn(), clear: vi.fn(), outcome: undefined },
  run: vi.fn(),
};

describe("what a file automation's page says about its folder", () => {
  const automation = automationDefinitionFixture({
    trigger: {
      kind: "file-arrival",
      directory: "Inbox",
      includeExtensions: [],
      excludeDirectories: [],
      settleSeconds: 5,
      automaticStartLimit: 8,
    },
    nextDueAt: null,
  });
  const held: AutomationFileSourceSummary = {
    phase: "held",
    reason: "input-changed-while-running",
    observationRevision: 1,
    remainingStarts: 7,
    coverageGap: false,
    heldFiles: ["invoice.txt" as never],
    heldDigest: "b".repeat(64) as never,
    reviewDigest: "b".repeat(64) as never,
    sourceIdentity: "a".repeat(64) as never,
  };
  const files = (
    lifecycle: AutomationThreadDefinition["lifecycle"],
    source: AutomationFileSourceSummary,
  ) =>
    shown(
      createElement(AutomationFileInput, {
        ...page,
        automation: { ...automation, lifecycle },
        source,
      }),
    );

  it("says a paused one is paused, and offers the review of what waits once it is on", () => {
    const paused = files("paused", { ...held, phase: "paused" });
    expect(paused.text).toContain("Paused");
    expect(paused.text).not.toContain("your review");
    expect(paused.text).toContain(
      "Octant looks at the folder again when you resume the automation.",
    );
    expect(paused.review).toBe(false);
    // Work that went on when it was paused is nothing to finish now.
    const worked = files("paused", { ...held, phase: "paused", reason: "known-activity" });
    expect(worked.text).not.toContain("Finish or stop the Project's work");
    expect(files("enabled", { ...held, reason: "known-activity" }).text).toContain(
      "Finish or stop the Project's work",
    );
    const on = files("enabled", held);
    expect(on.text).toContain("Input held for review");
    expect(on.text).toContain("It still waits for your review.");
    expect(on.review).toBe(true);
  });
});

describe("what an event automation's page says about its source", () => {
  const automation = automationDefinitionFixture({
    trigger: {
      kind: "integration-event",
      integrationId: "github",
      sourceId: "github.opened",
      sourceIdentity: "c".repeat(64),
      filters: {},
      pollMinutes: 5,
      automaticStartLimit: 8,
    },
    nextDueAt: null,
  });
  const source: AutomationEventSourceCheckpoint = {
    sourceIdentity: "c".repeat(64),
    observationRevision: 4,
    automaticStarts: 8,
    baselineReady: true,
    seen: [],
    pending: [],
    observedAt: automation.updatedAt,
    phase: "needs-rearm",
    reason: "automatic-start-limit",
    coverageGap: false,
  };
  const events = (
    lifecycle: AutomationThreadDefinition["lifecycle"],
    notRun = 0,
    integrationId = "github",
  ) =>
    shown(
      createElement(AutomationEventInput, {
        ...page,
        automation: {
          ...automation,
          lifecycle,
          trigger: { ...automation.trigger, integrationId } as typeof automation.trigger,
        },
        notRun,
        source,
      }),
    );

  it("names both steps for a paused one out of runs, since Resume alone gives no new count", () => {
    const paused = events("paused");
    expect(paused.text).toContain("Resume it, then choose Review and turn on again.");
    expect(paused.review).toBe(false);
    const on = events("enabled");
    expect(on.text).toContain("Turn it on again to start a new count.");
    expect(on.review).toBe(true);
  });

  it("counts the events it left out from the last review, which a pause does not reset", () => {
    expect(events("enabled", 1).text).toContain(
      "1 event did not match and started no run since this automation was set up or last reviewed",
    );
    expect(events("enabled", 3).text).toContain(
      "3 events did not match and started no run since this automation was set up or last reviewed",
    );
  });

  it("sends a webhook automation's reader to the computer, where each delivery says why", () => {
    expect(events("enabled", 1, "octant.webhooks").text).toContain(
      "1 delivery started no run since this automation was set up or last reviewed. Open the automation on the computer to see why.",
    );
    expect(events("enabled", 3, "octant.webhooks").text).toContain("3 deliveries started no run");
  });
});
