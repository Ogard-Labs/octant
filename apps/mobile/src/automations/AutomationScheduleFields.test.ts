// @vitest-environment jsdom
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AutomationEventSourceChoice } from "@octant/contracts";
import {
  initialRoutineScheduleState,
  routineTriggerToSave,
  type RoutineScheduleFormState,
} from "@octant/domain/routine-schedule-form";
import { ThemeProvider } from "../../design-system/theme";
import { AutomationScheduleFields } from "./AutomationScheduleFields";

vi.mock("react-native", () => vi.importActual("react-native-web"));
vi.mock("expo-blur", () => ({ BlurView: () => null }));
vi.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
vi.mock("../ui/DateTimeField", () => ({ DateTimeField: () => null }));
vi.mock("../ui/haptics", () => ({ hapticSelect: vi.fn() }));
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

const WEBHOOK: AutomationEventSourceChoice = {
  integrationId: "octant.webhooks",
  sourceId: "deliveries",
  label: "Webhook",
  fields: [
    { id: "endpoint", label: "Endpoint", required: true },
    ...[1, 2, 3].map((number) => ({
      id: `when-${number}`,
      label: `Condition ${number}`,
      required: false,
    })),
  ],
};
const GITHUB: AutomationEventSourceChoice = {
  integrationId: "octant.github",
  sourceId: "pull-requests",
  label: "GitHub: pull requests",
  fields: [
    { id: "repository", label: "Repository", required: true },
    { id: "kind", label: "What to watch", required: true },
    { id: "hold-own-pull-requests", label: "Hold its own", required: false },
  ],
};

/** The form over one source, and the filters it would store now. */
function form(source: AutomationEventSourceChoice, eventFilters: Record<string, string>) {
  let latest: RoutineScheduleFormState | undefined;
  function Form() {
    const [trigger, setTrigger] = useState<RoutineScheduleFormState>(() => ({
      ...initialRoutineScheduleState(undefined, {
        timeZone: "Europe/Oslo",
        onceLocal: "2026-08-11T09:00",
        anchorLocal: "2026-08-11T09:00",
      }),
      kind: "integration-event",
      integrationId: source.integrationId,
      sourceId: source.sourceId,
      eventFilters,
    }));
    latest = trigger;
    return createElement(AutomationScheduleFields, {
      allowEvents: true,
      allowFiles: true,
      eventSources: [WEBHOOK, GITHUB],
      missedRunPolicy: "skip",
      onChange: setTrigger,
      onMissedRunPolicyChange: vi.fn(),
      onServer: false,
      phoneTimeZone: "Europe/Oslo",
      trigger,
    });
  }
  const container = document.createElement("div");
  document.body.replaceChildren(container);
  const root = createRoot(container);
  roots.push(root);
  act(() =>
    root.render(
      createElement(ThemeProvider, { preference: "light", children: createElement(Form) }),
    ),
  );
  const at = (id: string) => container.querySelector<HTMLElement>(`[data-testid="${id}"]`);
  const field = (label: string) =>
    container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  return {
    at,
    field,
    press: (id: string) => act(() => at(id)?.click()),
    type: (label: string, value: string) =>
      act(() => {
        const input = field(label);
        if (input === null) throw new Error(`No field ${label}`);
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(
          input,
          value,
        );
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    filters: () => {
      const saved = latest === undefined ? undefined : routineTriggerToSave(undefined, latest);
      return saved?.kind === "integration-event" ? saved.filters : undefined;
    },
    text: () => container.textContent ?? "",
  };
}

describe("the phone's event form", () => {
  it("adds, fills and removes a webhook's conditions, and stores each as one text", () => {
    const page = form(WEBHOOK, { endpoint: "e1", "when-1": "body.action is opened" });
    expect(page.field("Condition 1 field")?.value).toBe("body.action");
    expect(page.field("Condition 1 value")?.value).toBe("opened");
    expect(page.text()).toContain("Only a delivery that meets every condition can start a run.");

    page.press("mobile-automation-condition-add");
    // Common fields stand beside an empty field and leave once it holds one.
    expect(page.at("mobile-automation-condition-when-2-common")).not.toBeNull();
    page.type("Condition 2 field", "body.sender.login");
    expect(page.at("mobile-automation-condition-when-2-common")).toBeNull();
    page.type("Condition 2 value", "octocat");
    expect(page.filters()).toEqual({
      endpoint: "e1",
      "when-1": "body.action is opened",
      "when-2": "body.sender.login is octocat",
    });

    page.press("mobile-automation-condition-when-1-remove");
    expect(page.field("Condition 1 field")?.value).toBe("body.sender.login");
    expect(page.filters()).toEqual({ endpoint: "e1", "when-2": "body.sender.login is octocat" });
    page.press("mobile-automation-condition-when-2-remove");
    expect(page.text()).toContain("Any delivery can start a run.");
  });

  it("says when the list is full, and keeps a condition it cannot read as it was written", () => {
    const page = form(WEBHOOK, {
      endpoint: "e1",
      "when-1": "body.action exists",
      "when-2": "body.count greater-than 4",
      "when-3": "body.ref starts-with refs/heads/",
    });
    expect(page.field("Condition 1 value")).toBeNull();
    expect(page.field("Condition 2, as written")?.value).toBe("body.count greater-than 4");
    expect(page.at("mobile-automation-condition-add")).toBeNull();
    expect(page.text()).toContain("3 conditions is the most one automation can hold.");
  });

  it("asks about missed runs only where a source can have any", () => {
    const webhook = form(WEBHOOK, { endpoint: "e1" });
    expect(webhook.at("mobile-automation-missed")).toBeNull();
    expect(webhook.text()).toContain("Deliveries that wait while Octant is closed on the computer");
    const github = form(GITHUB, { repository: "octant/app" });
    expect(github.at("mobile-automation-missed")).not.toBeNull();
    expect(github.text()).toContain("Octant has to be running on the computer.");
  });

  it("says what a run opens itself under the field that is about it", () => {
    const pulls = "Left off, a pull request it opens itself can start its next run.";
    const watching = (kind: string) => form(GITHUB, { repository: "octant/app", kind });
    const pullRequests = watching("pull-requests");
    expect(pullRequests.field("Hold its own")?.parentElement?.textContent).toContain(pulls);
    const issues = watching("issues");
    expect(issues.text()).not.toContain(pulls);
    expect(issues.field("What to watch (required)")?.parentElement?.textContent).toContain(
      "An issue it opens itself can start its next run.",
    );
  });
});
