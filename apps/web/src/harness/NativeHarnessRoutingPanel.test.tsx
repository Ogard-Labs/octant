import { render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS,
  type NativeHarnessRoutingConfiguration,
  type NativeHarnessRoutingSettings,
  type ProviderInstance,
  type ProviderObservedState,
} from "@octant/contracts";
import { buildModelPickerGroups } from "@octant/domain";
import { NativeHarnessClientFailure } from "@octant/client-runtime/native-harness-client";
import { chooseSelectFieldOption } from "../test/chooseSelectFieldOption.test-support";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import {
  NativeHarnessRoutingPanel,
  type NativeHarnessProviderOption,
} from "./NativeHarnessRoutingPanel";

const hostId = "00000000-0000-0000-0000-000000000001";
const now = "2026-09-05T12:00:00.000Z";
const endpointA = "10000000-0000-4000-8000-00000000000a";
const endpointB = "10000000-0000-4000-8000-00000000000b";

const settings = (
  configuration: NativeHarnessRoutingConfiguration = { slots: [], jobSlots: [] },
  version = 1,
): NativeHarnessRoutingSettings => ({
  configuration,
  version: version as never,
  updatedAt: now as never,
});

const candidate = (providerInstanceId: string, modelId: string) => ({
  hostId: hostId as never,
  providerInstanceId: providerInstanceId as never,
  modelId: modelId as never,
});

const roles = (slots: Readonly<Record<string, ReadonlyArray<ReturnType<typeof candidate>>>>) =>
  settings({
    slots: Object.entries(slots).map(([id, candidates]) => ({ id: id as never, candidates })),
    jobSlots: [],
  });

interface EndpointFixture {
  readonly id: string;
  readonly name: string;
  readonly models: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly images?: boolean;
    readonly effort?: boolean | ReadonlyArray<string>;
  }>;
  readonly readiness?: "ready" | "degraded" | "unauthenticated";
  readonly carriesTools?: boolean;
  /** A provider that runs the model itself rather than through Octant's harness. */
  readonly driverKind?: "claude";
  /** An endpoint as the host reports it while Octant Harness is off. */
  readonly off?: true;
}

function instance(fixture: EndpointFixture): ProviderInstance {
  return {
    id: fixture.id,
    displayName: fixture.name,
    driverKind: fixture.driverKind ?? "openai-compatible",
    configuration: {
      kind: "openai-compatible-http",
      baseUrl: "http://127.0.0.1:11434/v1/",
      authentication: "none",
      protocol: "responses",
      manualModelIds: [],
    },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1,
    createdAt: now,
    updatedAt: now,
  } as unknown as ProviderInstance;
}

function observed(fixture: EndpointFixture): ProviderObservedState {
  return {
    instanceId: fixture.id,
    readiness: fixture.readiness ?? "ready",
    processState: "running",
    ...(fixture.off === true ? { threadsOff: "octant-harness-off" } : {}),
    models: fixture.models.map((model) => ({
      id: model.id,
      displayName: model.name,
      reasoning: "unsupported",
      inputModalities: model.images === true ? ["text", "image"] : ["text"],
      options:
        model.effort === true
          ? [{ id: "effort", displayName: "Effort", kind: "selection", values: ["low", "high"] }]
          : Array.isArray(model.effort)
            ? [{ id: "effort", displayName: "Effort", kind: "selection", values: model.effort }]
            : [],
      source: "discovered",
      verification: "verified",
    })),
    capabilities: {
      streaming: "supported",
      resume: "unsupported",
      interruption: "supported",
      approvals: "unsupported",
      userQuestions: "unsupported",
      reasoning: "unsupported",
      usage: "supported",
      toolActivity: "supported",
      fileChanges: "unsupported",
      diffs: "unsupported",
      taskProgress: "unsupported",
      nativeChildAgents: "unsupported",
      harnessAutoReview: "unsupported",
      nativeAttachments: "unsupported",
      nativeWebResearch: "unsupported",
      appManagedTools: fixture.carriesTools === false ? "unsupported" : "supported",
      citations: "unsupported",
    },
    observedAt: now,
  } as unknown as ProviderObservedState;
}

function endpoints(fixtures: ReadonlyArray<EndpointFixture>) {
  const groups = buildModelPickerGroups({
    instances: fixtures.map(instance),
    observedByInstance: new Map(
      fixtures.map((fixture) => [fixture.id as never, observed(fixture)] as const),
    ),
    mode: "chat",
    withThreadsOff: true,
  });
  const providers: ReadonlyArray<NativeHarnessProviderOption> = fixtures.map((fixture) => ({
    instanceId: fixture.id,
    label: fixture.name,
    modelCount: fixture.models.length,
    readiness: fixture.readiness ?? "ready",
  }));
  return { groups, providers };
}

const local: EndpointFixture = {
  id: endpointA,
  name: "Scribe Local",
  models: [
    { id: "scribe-2", name: "scribe-2" },
    { id: "scribe-2-mini", name: "scribe-2-mini" },
  ],
};
const claudeId = "10000000-0000-4000-8000-0000000000c1";
const claude: EndpointFixture = {
  id: claudeId,
  name: "Claude",
  driverKind: "claude",
  models: [
    { id: "opus-5-5", name: "Opus 5.5", images: true },
    { id: "sonnet-5-5", name: "Sonnet 5.5", images: true },
    { id: "haiku-5-5", name: "Haiku 5.5", images: true },
  ],
};
const router: EndpointFixture = {
  id: endpointB,
  name: "Model router",
  models: [
    { id: "router-text", name: "router-text" },
    { id: "router-vision", name: "router-vision", images: true },
  ],
};

function renderPanel(input: {
  readonly routing: () => Promise<NativeHarnessRoutingSettings>;
  readonly updateRouting?: ReturnType<typeof vi.fn>;
  readonly fixtures?: ReadonlyArray<EndpointFixture>;
  readonly onOpenProviders?: () => void;
  readonly onVerifyTools?: ReturnType<typeof vi.fn>;
  readonly wrap?: (panel: ReactNode) => ReactNode;
  readonly part?: "roles" | "advisor";
}) {
  const { groups, providers } = endpoints(input.fixtures ?? []);
  const routing = vi.fn(input.routing);
  const updateRouting = input.updateRouting ?? vi.fn();
  const panel = (
    <NativeHarnessRoutingPanel
      client={{ routing, updateRouting: updateRouting as never }}
      groups={groups}
      hostId={hostId}
      providers={providers}
      {...(input.part === undefined ? {} : { part: input.part })}
      {...(input.onOpenProviders === undefined ? {} : { onOpenProviders: input.onOpenProviders })}
      {...(input.onVerifyTools === undefined
        ? {}
        : { onVerifyTools: input.onVerifyTools as never })}
    />
  );
  render(input.wrap === undefined ? panel : input.wrap(panel));
  return { routing, updateRouting };
}

const savedAs = (next: NativeHarnessRoutingSettings) =>
  vi.fn(async () => ({ kind: "routing-settings" as const, settings: next }));
const offerName = "Choose a Builder to start";

describe("NativeHarnessRoutingPanel before its roles are read", () => {
  it.each([
    ["roles", "Model roles"],
    ["advisor", "Advisor"],
  ] as const)(
    "keeps the heading of the %s part over loading and over a failure",
    async (part, title) => {
      const read = Promise.withResolvers<NativeHarnessRoutingSettings>();
      renderPanel({ part, routing: () => read.promise });
      expect(screen.getByRole("heading", { name: title })).toBeVisible();
      expect(screen.queryByRole("alert")).toBeNull();

      read.reject(new NativeHarnessClientFailure("Model roles are out of reach.", 503));
      expect(await screen.findByRole("alert")).toHaveTextContent("Model roles are out of reach.");
      expect(screen.getByRole("heading", { name: title })).toBeVisible();
    },
  );
});

describe("NativeHarnessRoutingPanel without providers", () => {
  it("explains how to add a provider instead of showing empty roles", async () => {
    const user = userEvent.setup();
    const onOpenProviders = vi.fn();
    // A fresh host stores the standard job bindings, which are not a choice.
    renderPanel({
      routing: async () => settings(DEFAULT_NATIVE_HARNESS_ROUTING_SETTINGS.configuration),
      onOpenProviders,
    });

    expect(
      await screen.findByText(
        "Model roles choose among the models of your providers. Add a provider first.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("heading", { name: "Model roles" })).toBeVisible();
    expect(screen.queryByText(/Which job uses which role/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Open Providers & Models" }));
    expect(onOpenProviders).toHaveBeenCalledOnce();
  });

  it("keeps a saved choice readable when no provider offers it", async () => {
    const user = userEvent.setup();
    const onOpenProviders = vi.fn();
    renderPanel({
      routing: async () => roles({ default: [candidate("missing-provider", "missing-model")] }),
      onOpenProviders,
    });

    expect(await screen.findByText("missing-model")).toBeVisible();
    expect(screen.getByText("No provider is ready.")).toBeVisible();
    expect(screen.queryByText(/Add a provider first/)).not.toBeInTheDocument();
    expect(screen.getByText("Not offered by a ready provider")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Add a provider" }));
    expect(onOpenProviders).toHaveBeenCalledOnce();
  });

  it("names the provider that has no models yet rather than asking for one", async () => {
    renderPanel({
      routing: async () => settings(),
      fixtures: [{ id: endpointA, name: "Azure", models: [] }],
      onOpenProviders: vi.fn(),
    });

    expect(await screen.findByText("No models from Azure yet.")).toBeVisible();
    expect(screen.queryByText(/Add a provider first/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open Providers & Models" })).toBeVisible();
  });
});

const openOtherRoles = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByText("Other roles"));

describe("NativeHarnessRoutingPanel roles", () => {
  it("lists the roles by their names, in the order the work gets harder, and reads an empty one as the Builder's", async () => {
    renderPanel({ routing: async () => settings(), fixtures: [local, router] });

    expect(await screen.findByRole("button", { name: "Builder model" })).toHaveTextContent(
      "Choose model",
    );
    const names = screen
      .getAllByRole("group")
      .map((group) => group.getAttribute("aria-labelledby"))
      .filter((id): id is string => id?.startsWith("model-role-") === true)
      .map((id) => document.getElementById(id)?.textContent)
      .slice(0, 6);
    expect(names).toEqual([
      "Scout",
      "Quick edit",
      "Builder",
      "Hard problems",
      "Reviewer",
      "Sees images",
    ]);
    for (const role of ["Scout", "Quick edit", "Hard problems", "Reviewer"]) {
      expect(screen.getByRole("button", { name: `${role} model` })).toHaveTextContent(
        "Same as Builder",
      );
    }
    expect(screen.getByRole("button", { name: "Sees images model" })).toHaveTextContent("Off");
    expect(screen.queryByRole("group", { name: "Planner" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Small jobs" })).not.toBeInTheDocument();
    expect(
      screen.getByText(
        "A role is a job, such as Builder, and the model coordinators and agents use for it.",
      ),
    ).toBeVisible();
    // The Advisor is Octant Harness's own and stands on that page; with no role
    // of the person's own there is nothing under Other roles.
    expect(screen.queryByRole("button", { name: "Advisor model" })).toBeNull();
    expect(screen.queryByText("Other roles")).toBeNull();
  });

  it("draws the Advisor alone for Octant Harness's page, off until it has a model", async () => {
    renderPanel({ part: "advisor", routing: async () => settings(), fixtures: [local, router] });

    expect(await screen.findByRole("button", { name: "Advisor model" })).toHaveTextContent("Off");
    expect(screen.getByRole("heading", { name: "Advisor" })).toBeVisible();
    expect(screen.getByText(/For threads that Octant Harness runs/)).toBeVisible();
    // One role is one row under its section's heading, not a table that says
    // the name twice more. The row's own label is kept for a screen reader.
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.queryByRole("columnheader")).toBeNull();
    expect(screen.getByText("Advisor", { selector: ".setrow-label" })).toHaveAttribute(
      "data-labelled-by-section",
      "true",
    );
    expect(screen.queryByRole("button", { name: "Builder model" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Suggest all" })).toBeNull();
    expect(screen.queryByText("Which job uses which role")).toBeNull();
  });

  it("hides slots and jobs the server does not resolve even when saved routing carries them", async () => {
    const user = userEvent.setup();
    const saved = settings({
      slots: [
        { id: "plan" as never, candidates: [candidate(endpointA, "scribe-2")] },
        { id: "smol" as never, candidates: [candidate(endpointA, "scribe-2-mini")] },
        { id: "default" as never, candidates: [candidate(endpointA, "scribe-2")] },
      ],
      jobSlots: [
        { job: "planner", slotId: "plan" as never },
        { job: "title", slotId: "smol" as never },
      ],
    });
    renderPanel({ routing: async () => saved, fixtures: [local, router] });

    await screen.findByRole("button", { name: "Builder, main" });
    expect(screen.queryByRole("group", { name: "Planner" })).not.toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "Small jobs" })).not.toBeInTheDocument();

    expect(screen.queryByText("Other roles")).toBeNull();

    await user.click(screen.getByText(/Which job uses which role/));
    for (const resolved of [
      "Research role",
      "Implementing role",
      "Reviewing finished work role",
      "Reading images role",
      "Repository lessons role",
      "Custom agents role",
    ]) {
      expect(screen.getByRole("combobox", { name: resolved })).toBeInTheDocument();
    }
    for (const unresolved of [
      "Planning role",
      "Exploring the code role",
      "Thread titles role",
      "Shortening long threads role",
    ]) {
      expect(screen.queryByRole("combobox", { name: unresolved })).not.toBeInTheDocument();
    }
  });

  it("keeps plan and smol editable whenever a live server-resolved job explicitly binds to them", async () => {
    const user = userEvent.setup();
    const saved = settings({
      slots: [
        { id: "plan" as never, candidates: [candidate(endpointA, "scribe-2")] },
        { id: "smol" as never, candidates: [candidate(endpointA, "scribe-2-mini")] },
      ],
      jobSlots: [
        { job: "researcher", slotId: "plan" as never },
        { job: "implementer", slotId: "smol" as never },
      ],
    });
    const withoutPlan = settings(
      {
        slots: [{ id: "smol" as never, candidates: [candidate(endpointA, "scribe-2-mini")] }],
        jobSlots: saved.configuration.jobSlots,
      },
      2,
    );
    const updateRouting = savedAs(withoutPlan);
    renderPanel({ routing: async () => saved, updateRouting, fixtures: [local, router] });

    const planner = await screen.findByRole("group", { name: "Planner" });
    const smallJobs = screen.getByRole("group", { name: "Small jobs" });
    expect(within(planner).getByRole("button", { name: "Planner, main" })).toHaveTextContent(
      "Scribe 2",
    );
    expect(within(smallJobs).getByRole("button", { name: "Small jobs, main" })).toHaveTextContent(
      "Scribe 2 Mini",
    );

    await user.click(within(planner).getByRole("button", { name: "Remove scribe-2 from Planner" }));
    expect(updateRouting).toHaveBeenCalledWith({
      configuration: withoutPlan.configuration,
      expectedVersion: 1,
    });
  });

  it("saves a chosen model at once, with the version it was read at", async () => {
    const user = userEvent.setup();
    const next = roles({ task: [candidate(endpointB, "router-text")] });
    const updateRouting = savedAs(settings(next.configuration, 2));
    renderPanel({ routing: async () => settings(), updateRouting, fixtures: [local, router] });

    await user.click(await screen.findByRole("button", { name: "Scout model" }));
    await user.click(await screen.findByRole("option", { name: "Router Text" }));

    expect(updateRouting).toHaveBeenCalledWith({
      configuration: next.configuration,
      expectedVersion: 1,
    });
    expect(screen.queryByRole("button", { name: /Save/ })).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Scout, main" })).toHaveTextContent("Router Text"),
    );
    expect(screen.getByText("Chosen here · no fallback")).toBeVisible();
  });

  it("says a change made elsewhere won, and reloads the roles", async () => {
    const user = userEvent.setup();
    const elsewhere = roles({ quick: [candidate(endpointA, "scribe-2-mini")] });
    let reads = 0;
    const updateRouting = vi.fn(async () => ({
      kind: "routing-refused" as const,
      reason: "stale-version" as const,
      message: "The routing table changed.",
    }));
    const { routing } = renderPanel({
      routing: async () => (reads++ === 0 ? settings() : settings(elsewhere.configuration, 5)),
      updateRouting,
      fixtures: [local, router],
    });

    await user.click(await screen.findByRole("button", { name: "Scout model" }));
    await user.click(await screen.findByRole("option", { name: "Router Text" }));

    expect(
      await screen.findByText("Changed elsewhere. Reloaded; make your change again."),
    ).toBeVisible();
    expect(routing).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "Quick edit, main" })).toHaveTextContent(
      "Scribe 2 Mini",
    );
    expect(screen.getByRole("button", { name: "Scout model" })).toHaveTextContent(
      "Same as Builder",
    );
  });

  it("turns a role back to the Builder by removing its only model, and keeps the Advisor's", async () => {
    const user = userEvent.setup();
    const both = roles({
      task: [candidate(endpointA, "scribe-2")],
      advisor: [candidate(endpointA, "scribe-2-mini")],
    });
    const advisorOnly = roles({ advisor: [candidate(endpointA, "scribe-2-mini")] });
    const updateRouting = savedAs(advisorOnly);
    renderPanel({ routing: async () => both, updateRouting, fixtures: [local] });

    await user.click(await screen.findByRole("button", { name: "Remove scribe-2 from Scout" }));
    expect(updateRouting).toHaveBeenLastCalledWith({
      configuration: advisorOnly.configuration,
      expectedVersion: 1,
    });
  });

  it("turns the Advisor off from its own section and leaves the other roles as they are", async () => {
    const user = userEvent.setup();
    const both = roles({
      task: [candidate(endpointA, "scribe-2")],
      advisor: [candidate(endpointA, "scribe-2-mini")],
    });
    const scoutOnly = roles({ task: [candidate(endpointA, "scribe-2")] });
    const updateRouting = savedAs(scoutOnly);
    renderPanel({ part: "advisor", routing: async () => both, updateRouting, fixtures: [local] });

    await user.click(
      await screen.findByRole("button", { name: "Remove scribe-2-mini from Advisor" }),
    );
    expect(updateRouting).toHaveBeenLastCalledWith({
      configuration: scoutOnly.configuration,
      expectedVersion: 1,
    });
  });

  it("keeps a role's own settings while its main model changes", async () => {
    const user = userEvent.setup();
    const promotion = candidate(endpointB, "router-vision");
    const custom = settings({
      slots: [
        {
          id: "review-pass" as never,
          candidates: [candidate(endpointA, "scribe-2")],
          overflowPromotion: promotion,
          askBeforeUsing: true,
        },
      ],
      jobSlots: [],
    });
    const updateRouting = savedAs(custom);
    renderPanel({ routing: async () => custom, updateRouting, fixtures: [local, router] });

    await openOtherRoles(user);
    await user.click(await screen.findByRole("button", { name: "review-pass, main" }));
    await user.click(await screen.findByRole("option", { name: "Router Text" }));

    expect(updateRouting).toHaveBeenCalledWith({
      configuration: {
        slots: [
          {
            id: "review-pass",
            candidates: [candidate(endpointB, "router-text")],
            overflowPromotion: promotion,
            askBeforeUsing: true,
          },
        ],
        jobSlots: [],
      },
      expectedVersion: 1,
    });
  });

  it("offers only models that accept images to Sees images", async () => {
    const user = userEvent.setup();
    renderPanel({ routing: async () => settings(), fixtures: [local, router] });

    await user.click(await screen.findByRole("button", { name: "Sees images model" }));

    expect(await screen.findByRole("option", { name: "Router Vision" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Router Text" })).not.toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Scribe 2" })).not.toBeInTheDocument();
  });

  it("says no model can read images when no ready endpoint reports image input", async () => {
    renderPanel({ routing: async () => settings(), fixtures: [local] });

    const row = await screen.findByRole("group", { name: "Sees images" });
    expect(row).toHaveTextContent("Off");
    expect(row).toHaveTextContent("No ready model says it accepts images.");
    expect(screen.queryByRole("button", { name: "Sees images model" })).not.toBeInTheDocument();
  });
});

describe("NativeHarnessRoutingPanel role choices", () => {
  const withReviewer = roles({ slow: [candidate(endpointA, "scribe-2")] });

  it("shows Ask before using off and Continue on the fallback on until a person changes them", async () => {
    renderPanel({ routing: async () => withReviewer, fixtures: [local] });

    const reviewer = await screen.findByRole("group", { name: "Reviewer" });
    expect(within(reviewer).getByRole("checkbox", { name: "Ask before using" })).not.toBeChecked();
    expect(
      within(reviewer).getByRole("checkbox", {
        name: "Continue on the fallback if the model stops",
      }),
    ).toBeChecked();
    // A role with no model has nothing to attach a choice to.
    expect(
      within(screen.getByRole("group", { name: "Scout" })).queryByRole("checkbox"),
    ).not.toBeInTheDocument();
  });

  it("saves each choice with the role, storing only what differs from the default", async () => {
    const user = userEvent.setup();
    const updateRouting = vi.fn(
      async (input: { readonly configuration: NativeHarnessRoutingConfiguration }) => ({
        kind: "routing-settings" as const,
        settings: settings(input.configuration, 2),
      }),
    );
    renderPanel({ routing: async () => withReviewer, updateRouting, fixtures: [local] });

    const reviewer = await screen.findByRole("group", { name: "Reviewer" });
    await user.click(within(reviewer).getByRole("checkbox", { name: "Ask before using" }));
    expect(updateRouting).toHaveBeenLastCalledWith({
      configuration: {
        slots: [
          { id: "slow", candidates: [candidate(endpointA, "scribe-2")], askBeforeUsing: true },
        ],
        jobSlots: [],
      },
      expectedVersion: 1,
    });
    await waitFor(() =>
      expect(
        within(screen.getByRole("group", { name: "Reviewer" })).getByRole("checkbox", {
          name: "Continue on the fallback if the model stops",
        }),
      ).toBeEnabled(),
    );
    await user.click(
      within(screen.getByRole("group", { name: "Reviewer" })).getByRole("checkbox", {
        name: "Continue on the fallback if the model stops",
      }),
    );
    expect(updateRouting.mock.lastCall?.[0].configuration.slots[0]).toEqual({
      id: "slow",
      candidates: [candidate(endpointA, "scribe-2")],
      askBeforeUsing: true,
      continueOnFallback: false,
    });
  });

  it("saves a reasoning level for one model of a role and clears it back to the default", async () => {
    const user = userEvent.setup();
    const effortModel: EndpointFixture = {
      ...local,
      models: [{ id: "scribe-2", name: "scribe-2", effort: true }],
    };
    const updateRouting = vi.fn(
      async (input: { readonly configuration: NativeHarnessRoutingConfiguration }) => ({
        kind: "routing-settings" as const,
        settings: settings(input.configuration, 2),
      }),
    );
    renderPanel({ routing: async () => withReviewer, updateRouting, fixtures: [effortModel] });

    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name: "scribe-2 reasoning" }),
      "Reasoning: high",
    );
    expect(updateRouting.mock.lastCall?.[0].configuration.slots[0]?.candidates[0]).toEqual({
      ...candidate(endpointA, "scribe-2"),
      reasoning: "high",
    });
  });
});

describe("NativeHarnessRoutingPanel fallbacks", () => {
  const chain = roles({
    task: [candidate(endpointA, "scribe-2"), candidate(endpointB, "router-text")],
  });

  it("adds a fallback in place and saves it after the choice", async () => {
    const user = userEvent.setup();
    const one = roles({ task: [candidate(endpointA, "scribe-2")] });
    const updateRouting = savedAs(chain);
    renderPanel({ routing: async () => one, updateRouting, fixtures: [local, router] });

    expect(await screen.findByText("Chosen here · no fallback")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Add a fallback for Scout" }));
    expect(updateRouting).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Scout, new fallback" }));
    await user.click(await screen.findByRole("option", { name: "Router Text" }));

    expect(updateRouting).toHaveBeenCalledWith({
      configuration: chain.configuration,
      expectedVersion: 1,
    });
    await waitFor(() =>
      expect(screen.queryByText("Chosen here · no fallback")).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("button", { name: "Scout, fallback 1" })).toHaveTextContent(
      "Router Text",
    );
  });

  it("reorders and removes with the keyboard, not only a pointer", async () => {
    const user = userEvent.setup();
    const swapped = roles({
      task: [candidate(endpointB, "router-text"), candidate(endpointA, "scribe-2")],
    });
    const updateRouting = savedAs(swapped);
    renderPanel({ routing: async () => chain, updateRouting, fixtures: [local, router] });

    const menuOf = async (model: string) => {
      const more = await screen.findByRole("button", {
        name: `More actions for ${model} in Scout`,
      });
      await waitFor(() => expect(more).toBeEnabled());
      more.focus();
      await user.keyboard("{Enter}");
      return screen.findByRole("menu");
    };
    let menu = await menuOf("router-text");
    expect(within(menu).getByRole("menuitem", { name: "Move down" })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    const moveUp = within(menu).getByRole("menuitem", { name: "Move up" });
    await waitFor(() => expect(moveUp).toHaveFocus());
    await user.keyboard("{Enter}");
    expect(updateRouting).toHaveBeenLastCalledWith({
      configuration: swapped.configuration,
      expectedVersion: 1,
    });

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    menu = await menuOf("scribe-2");
    const remove = within(menu).getByRole("menuitem", { name: "Remove" });
    await waitFor(() =>
      expect(within(menu).getByRole("menuitem", { name: "Move up" })).toHaveFocus(),
    );
    await user.keyboard("{End}");
    await waitFor(() => expect(remove).toHaveFocus());
    await user.keyboard("{Enter}");
    expect(updateRouting).toHaveBeenLastCalledWith({
      configuration: roles({ task: [candidate(endpointB, "router-text")] }).configuration,
      expectedVersion: 1,
    });
  });
});

describe("NativeHarnessRoutingPanel model tags", () => {
  it("shows a model reads images without tools and verifies its tools with one request", async () => {
    const user = userEvent.setup();
    const onVerifyTools = vi.fn(async () => "unsupported" as const);
    renderPanel({
      routing: async () =>
        roles({
          default: [candidate(endpointA, "scribe-2"), candidate(endpointB, "router-vision")],
        }),
      fixtures: [{ ...local, carriesTools: false }, router],
      onVerifyTools,
    });

    const builder = await screen.findByRole("group", { name: "Builder" });
    expect(within(builder).getByText("Reads images")).toBeVisible();
    expect(within(builder).getByText(/No tools/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Verify tools for scribe-2 (1 request)" }));

    expect(onVerifyTools).toHaveBeenCalledWith(endpointA, "scribe-2");
    expect(await screen.findByText(/did not call the test tool/)).toBeVisible();
  });

  it("says nothing about tools for a model Octant already sends tools to", async () => {
    renderPanel({
      routing: async () => roles({ default: [candidate(endpointA, "scribe-2")] }),
      fixtures: [local],
      onVerifyTools: vi.fn(),
    });

    await screen.findByRole("button", { name: "Builder, main" });
    expect(screen.queryByText(/No tools/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Verify tools/ })).not.toBeInTheDocument();
  });

  it("says when a model's account is not signed in", async () => {
    renderPanel({
      routing: async () => roles({ default: [candidate(endpointA, "scribe-2")] }),
      fixtures: [{ ...local, readiness: "unauthenticated" }],
    });

    expect(await screen.findByText("Not signed in")).toBeVisible();
  });

  it("says when a model's account is at its usage limit, and until when", async () => {
    const observedAt = new Date().toISOString();
    const resetsAt = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
    const snapshot = {
      version: 1,
      refreshedAt: observedAt,
      entries: [
        {
          providerInstanceId: endpointA,
          status: "available",
          source: "provider-runtime",
          observedAt,
          limits: {
            providerInstanceId: endpointA,
            scope: "account",
            requests: { status: "unavailable" },
            tokens: { status: "unavailable" },
            concurrency: { status: "unavailable" },
            retry: { status: "inactive" },
            quota: "available",
            source: "observed-evidence",
            confidence: "high",
            updatedAt: observedAt,
            rateLimitWindows: [
              { window: "five_hour", status: "exhausted", utilization: 1, observedAt, resetsAt },
            ],
          },
        },
      ],
    };
    renderPanel({
      routing: async () => roles({ default: [candidate(endpointA, "scribe-2")] }),
      fixtures: [local],
      wrap: (panel) => (
        <PlanUsageProvider client={{ list: vi.fn(async () => snapshot) } as never}>
          {panel}
        </PlanUsageProvider>
      ),
    });

    expect(await screen.findByText(/At usage limit until \d/)).toBeVisible();
  });

  it("says a model is not offered when no ready endpoint lists it", async () => {
    renderPanel({
      routing: async () => roles({ default: [candidate("missing-provider", "missing-model")] }),
      fixtures: [local],
    });
    expect(await screen.findByText("Not offered by a ready provider")).toBeVisible();
  });
});

describe("NativeHarnessRoutingPanel while Octant Harness is off", () => {
  const offRouter: EndpointFixture = {
    ...router,
    models: [
      // Called something its id does not say, so a guessed name is told apart.
      { id: "router-text", name: "Fast Writer" },
      { id: "router-vision", name: "router-vision", images: true },
    ],
    off: true,
  };

  it("keeps an endpoint model's name in a role that runs agents, says why it waits, and offers the others", async () => {
    const user = userEvent.setup();
    renderPanel({
      routing: async () =>
        roles({ default: [candidate(endpointB, "router-text"), candidate(claudeId, "opus-5-5")] }),
      fixtures: [offRouter, claude],
    });

    const builder = await screen.findByRole("group", { name: "Builder" });
    const [main, fallback] = within(builder).getAllByRole("listitem");
    expect(main).toHaveTextContent("Octant Harness is off");
    expect(fallback).not.toHaveTextContent("Octant Harness is off");
    expect(screen.queryByText("Not offered by a ready provider")).toBeNull();
    const chooser = screen.getByRole("button", { name: "Builder, main" });
    expect(chooser).toHaveTextContent("Fast Writer");

    await user.click(chooser);
    expect(await screen.findByRole("option", { name: "Opus 5.5" })).toBeVisible();
    expect(screen.queryByRole("option", { name: "Fast Writer" })).toBeNull();
  });

  it("says its models run no agents, and neither suggests nor offers one, where there is nothing else", async () => {
    renderPanel({
      routing: async () => settings(),
      fixtures: [offRouter],
      onOpenProviders: vi.fn(),
    });

    expect(
      await screen.findByText("Octant Harness is off, so its models run no agents."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Open Providers & Models" })).toBeVisible();
    expect(screen.queryByText("No provider is ready.")).toBeNull();
    expect(screen.queryByRole("group", { name: offerName })).toBeNull();
    expect(screen.queryByRole("button", { name: "Suggest all" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Builder model" })).toBeNull();
  });

  it("suggests no endpoint model for a role", async () => {
    const user = userEvent.setup();
    renderPanel({
      routing: async () => settings(),
      fixtures: [
        claude,
        {
          ...local,
          off: true,
          models: local.models.map((model) => ({ ...model, images: true })),
        },
      ],
    });

    await user.click(await screen.findByRole("button", { name: "Suggest all" }));
    const dialog = await screen.findByRole("dialog", { name: "Use these suggested models?" });
    const lines = within(dialog).getByRole("list", { name: "Suggested models" });
    expect(lines).toHaveTextContent(/Builder → Sonnet 5.5 \(Claude\)/);
    expect(lines).not.toHaveTextContent(/scribe/i);
  });

  it("still gives Sees images an endpoint's model, which answers one question at a time", async () => {
    const user = userEvent.setup();
    renderPanel({
      routing: async () => roles({ vision: [candidate(endpointB, "router-vision")] }),
      fixtures: [offRouter],
    });

    const row = await screen.findByRole("group", { name: "Sees images" });
    expect(row).not.toHaveTextContent("Octant Harness is off");
    await user.click(within(row).getByRole("button", { name: "Sees images, main" }));
    expect(await screen.findByRole("option", { name: "Router Vision" })).toBeVisible();
  });

  it("lets the Advisor be set up from its endpoints before the harness is turned on", async () => {
    const user = userEvent.setup();
    renderPanel({
      part: "advisor",
      routing: async () => roles({ advisor: [candidate(endpointB, "router-text")] }),
      fixtures: [offRouter],
    });

    const chooser = await screen.findByRole("button", { name: "Advisor, main" });
    expect(chooser).toHaveTextContent("Fast Writer");
    expect(screen.queryByText("Octant Harness is off")).toBeNull();
    await user.click(chooser);
    expect(await screen.findByRole("option", { name: "Router Vision" })).toBeVisible();
  });
});

describe("NativeHarnessRoutingPanel Builder suggestion", () => {
  it("offers the one ready endpoint's model as the Builder by name, and saves only when asked", async () => {
    const user = userEvent.setup();
    const next = roles({ default: [candidate(endpointA, "scribe-2")] });
    const updateRouting = savedAs(next);
    renderPanel({ routing: async () => settings(), updateRouting, fixtures: [local] });

    const offer = await screen.findByRole("group", { name: offerName });
    expect(offer).toHaveTextContent("Scribe Local has 2 models.");
    expect(updateRouting).not.toHaveBeenCalled();
    await user.click(within(offer).getByRole("button", { name: "Use Scribe 2 as the Builder" }));

    expect(updateRouting).toHaveBeenCalledWith({
      configuration: next.configuration,
      expectedVersion: 1,
    });
    await waitFor(() =>
      expect(screen.queryByRole("group", { name: offerName })).not.toBeInTheDocument(),
    );
  });

  it("makes no offer when two endpoints are ready", async () => {
    renderPanel({ routing: async () => settings(), fixtures: [local, router] });
    await screen.findByRole("button", { name: "Builder model" });
    expect(screen.queryByRole("group", { name: offerName })).not.toBeInTheDocument();
  });

  it("makes no offer once a Builder is set", async () => {
    renderPanel({
      routing: async () => roles({ default: [candidate(endpointA, "scribe-2-mini")] }),
      fixtures: [local],
    });
    await screen.findByRole("button", { name: "Builder, main" });
    expect(screen.queryByRole("group", { name: offerName })).not.toBeInTheDocument();
  });

  it("makes no offer while the only endpoint is not ready", async () => {
    renderPanel({
      routing: async () => settings(),
      fixtures: [{ ...local, readiness: "degraded" }],
    });
    await screen.findByRole("button", { name: "Builder model" });
    expect(screen.queryByRole("group", { name: offerName })).not.toBeInTheDocument();
  });
});

describe("NativeHarnessRoutingPanel jobs", () => {
  it("folds the job list away, leaves the lead and the advisor out, and saves a rebinding at once", async () => {
    const user = userEvent.setup();
    const next = settings({
      slots: [],
      jobSlots: [{ job: "reviewer", slotId: "default" as never }],
    });
    const updateRouting = savedAs(next);
    renderPanel({ routing: async () => settings(), updateRouting, fixtures: [local] });

    const summary = await screen.findByText("Which job uses which role");
    const disclosure = summary.closest("details");
    // Closed, the fold says whether the bindings are the standard ones.
    expect(within(disclosure as HTMLElement).getByText("Standard")).toBeVisible();
    expect(disclosure).not.toHaveAttribute("open");
    await user.click(summary);
    expect(disclosure).toHaveAttribute("open");
    expect(screen.queryByRole("combobox", { name: "Lead role" })).not.toBeInTheDocument();
    // The advisor runs only on its own role, so its Off cannot be bypassed here.
    expect(screen.queryByRole("combobox", { name: "Advisor role" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("combobox", { name: / role$/ })).toHaveLength(6);

    await chooseSelectFieldOption(
      user,
      screen.getByRole("combobox", { name: "Reviewing finished work role" }),
      "Builder",
    );

    expect(updateRouting).toHaveBeenCalledWith({
      configuration: next.configuration,
      expectedVersion: 1,
    });
    expect(await within(disclosure as HTMLElement).findByText("Changed")).toBeVisible();
  });
});

describe("NativeHarnessRoutingPanel with providers that are not harness endpoints", () => {
  it("shows the roles when only a provider that runs its own models is connected", async () => {
    renderPanel({ routing: async () => settings(), fixtures: [claude] });
    expect(await screen.findByRole("button", { name: "Builder model" })).toBeVisible();
    expect(screen.queryByText(/Add a provider first/)).not.toBeInTheDocument();
  });

  it("previews a suggestion for every role and saves nothing until Use these", async () => {
    const user = userEvent.setup();
    const updateRouting = vi.fn(async () => ({
      kind: "routing-settings" as const,
      settings: settings(),
    }));
    const visionLocal: EndpointFixture = {
      ...local,
      models: local.models.map((model) =>
        model.id === "scribe-2-mini" ? { ...model, images: true } : model,
      ),
    };
    renderPanel({
      routing: async () => settings(),
      updateRouting,
      fixtures: [claude, visionLocal],
    });

    await user.click(await screen.findByRole("button", { name: "Suggest all" }));
    const dialog = await screen.findByRole("dialog", { name: "Use these suggested models?" });
    const lines = within(dialog).getByRole("list", { name: "Suggested models" });
    expect(lines).toHaveTextContent(/Builder → Sonnet 5.5 \(Claude\)/);
    expect(lines).toHaveTextContent(/Hard problems → Opus 5.5 \(Claude\)/);
    // A role that runs no tools takes its fallback from the other provider; the
    // endpoint's models have no proven tools, so the others stay on Claude.
    expect(lines).toHaveTextContent(/Fallback: scribe-2-mini \(Scribe Local\)/);
    expect(lines).not.toHaveTextContent(/Builder → scribe/);
    expect(updateRouting).not.toHaveBeenCalled();

    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(
      screen.queryByRole("dialog", { name: "Use these suggested models?" }),
    ).not.toBeInTheDocument();
    expect(updateRouting).not.toHaveBeenCalled();
  });

  it("saves the suggestion through the versioned command and keeps a role's flags", async () => {
    const user = userEvent.setup();
    const updateRouting = vi.fn(async () => ({
      kind: "routing-settings" as const,
      settings: settings(),
    }));
    const saved = settings(
      {
        slots: [
          {
            id: "default" as never,
            candidates: [candidate(endpointA, "scribe-2")],
            askBeforeUsing: true,
          },
        ],
        jobSlots: [],
      },
      4,
    );
    renderPanel({ routing: async () => saved, updateRouting, fixtures: [claude, local] });

    await user.click(await screen.findByRole("button", { name: "Suggest all" }));
    await user.click(await screen.findByRole("button", { name: "Use these models" }));

    await waitFor(() => expect(updateRouting).toHaveBeenCalledOnce());
    const sent = updateRouting.mock.calls[0] as unknown as readonly [
      { configuration: NativeHarnessRoutingConfiguration; expectedVersion: number },
    ];
    expect(sent[0].expectedVersion).toBe(4);
    const builder = sent[0].configuration.slots.find((slot) => String(slot.id) === "default");
    expect(String(builder?.candidates[0]?.modelId)).toBe("sonnet-5-5");
    expect(builder?.askBeforeUsing).toBe(true);
    const deep = sent[0].configuration.slots.find((slot) => String(slot.id) === "deep");
    expect(String(deep?.candidates[0]?.modelId)).toBe("opus-5-5");
    expect(sent[0].configuration.slots.find((slot) => String(slot.id) === "plan")).toBeUndefined();
    expect(sent[0].configuration.slots.find((slot) => String(slot.id) === "smol")).toBeUndefined();
  });

  it("offers one Suggest all for the table and no Suggest on any role", async () => {
    renderPanel({ routing: async () => settings(), fixtures: [claude] });

    expect(await screen.findByRole("button", { name: "Suggest all" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Suggest a model for/ })).toBeNull();
  });

  it("lays the roles out as one table of role and model, and says an empty role follows the Builder once", async () => {
    renderPanel({
      routing: async () => roles({ default: [candidate(endpointA, "scribe-2")] }),
      fixtures: [local],
    });

    const table = await screen.findByRole("table", { name: "Model roles" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Role", "Model"]);
    const builder = within(table).getByRole("row", { name: /^Builder/ });
    expect(builder).toHaveTextContent("Chosen here · no fallback");
    const scout = within(table).getByRole("row", { name: /^Scout/ });
    expect(scout).toHaveTextContent("Same as Builder");
    expect(scout).not.toHaveTextContent("Follows Builder");
  });

  it("says why a role stays empty when no connected model fits it", async () => {
    const user = userEvent.setup();
    renderPanel({ routing: async () => settings(), fixtures: [local] });

    await user.click(await screen.findByRole("button", { name: "Suggest all" }));
    const dialog = await screen.findByRole("dialog", { name: "Use these suggested models?" });
    expect(dialog).toHaveTextContent(/Sees images stays as it is/);
  });
});

describe("NativeHarnessRoutingPanel helpers of threads you start", () => {
  const name = "Agents in threads you start";
  const select = () => screen.getByRole("combobox", { name });
  const chosen = (
    choice: "thread-model" | "model-roles",
    base: NativeHarnessRoutingSettings = settings(),
    version = 1,
  ): NativeHarnessRoutingSettings => ({
    ...base,
    helpersOfStartedThreads: choice,
    version: version as never,
  });

  it("shows the thread's model until a person chooses, in a row search and links can land on", async () => {
    renderPanel({ routing: async () => settings(), fixtures: [local, router] });

    const row = await screen.findByRole("group", { name: `${name} setting` });
    expect(row).toHaveAttribute("data-setting-id", "helpers-of-started-threads");
    expect(within(row).getByRole("combobox", { name })).toHaveTextContent("Thread's model");
    expect(row).toHaveTextContent("Which model an agent uses in a thread you start.");
    // The default is named beside the select only once the choice differs.
    expect(within(row).getByText("Default Thread's model")).toHaveAttribute(
      "data-at-default",
      "true",
    );
  });

  it("offers the two choices and saves one at once, with the roles as they are and the version read", async () => {
    const user = userEvent.setup();
    const saved = roles({ task: [candidate(endpointB, "router-text")] });
    const updateRouting = savedAs(chosen("model-roles", saved, 2));
    renderPanel({ routing: async () => saved, updateRouting, fixtures: [local, router] });

    await user.click(await screen.findByRole("combobox", { name }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "Thread's model",
      "Model roles",
    ]);
    await user.click(screen.getByRole("option", { name: "Model roles" }));

    expect(updateRouting).toHaveBeenCalledOnce();
    expect(updateRouting).toHaveBeenCalledWith({
      configuration: saved.configuration,
      helpersOfStartedThreads: "model-roles",
      expectedVersion: 1,
    });
    await waitFor(() => expect(select()).toBeEnabled());
    expect(select()).toHaveTextContent("Model roles");
    expect(screen.getByText("Default Thread's model")).toHaveAttribute("data-at-default", "false");
  });

  it("reads a saved choice and leaves it out of a change to a role", async () => {
    const user = userEvent.setup();
    const next = roles({ task: [candidate(endpointB, "router-text")] });
    const updateRouting = savedAs(chosen("model-roles", next, 2));
    renderPanel({
      routing: async () => chosen("model-roles"),
      updateRouting,
      fixtures: [local, router],
    });

    expect(await screen.findByRole("combobox", { name })).toHaveTextContent("Model roles");
    await user.click(screen.getByRole("button", { name: "Scout model" }));
    await user.click(await screen.findByRole("option", { name: "Router Text" }));

    expect(updateRouting).toHaveBeenCalledWith({
      configuration: next.configuration,
      expectedVersion: 1,
    });
    await waitFor(() => expect(select()).toBeEnabled());
    expect(select()).toHaveTextContent("Model roles");
  });

  it("is read-only while a change is being saved, as the roles are, and shows the choice being saved", async () => {
    const user = userEvent.setup();
    let finish: (settings: NativeHarnessRoutingSettings) => void = () => undefined;
    const updateRouting = vi.fn(
      () =>
        new Promise((resolve) => {
          finish = (saved) => resolve({ kind: "routing-settings", settings: saved });
        }),
    );
    renderPanel({ routing: async () => settings(), updateRouting, fixtures: [local, router] });

    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name }),
      "Model roles",
    );

    expect(select()).toBeDisabled();
    expect(select()).toHaveTextContent("Model roles");
    expect(screen.getByRole("button", { name: "Scout model" })).toBeDisabled();
    finish(chosen("model-roles", settings(), 2));
    await waitFor(() => expect(select()).toBeEnabled());
    expect(select()).toHaveTextContent("Model roles");
    expect(updateRouting).toHaveBeenCalledOnce();
  });

  it("says why when the computer refuses the change, and shows the saved choice again", async () => {
    const user = userEvent.setup();
    const updateRouting = vi.fn(async () => {
      throw new NativeHarnessClientFailure("This device cannot manage these model roles.", 403);
    });
    renderPanel({ routing: async () => settings(), updateRouting, fixtures: [local, router] });

    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name }),
      "Model roles",
    );

    expect(await screen.findByText("This device cannot manage these model roles.")).toBeVisible();
    expect(select()).toHaveTextContent("Thread's model");
    expect(select()).toBeEnabled();
  });

  it("says a change made elsewhere won, and shows the choice that computer keeps", async () => {
    const user = userEvent.setup();
    let reads = 0;
    const updateRouting = vi.fn(async () => ({
      kind: "routing-refused" as const,
      reason: "stale-version" as const,
      message: "The routing table changed.",
    }));
    const { routing } = renderPanel({
      routing: async () => (reads++ === 0 ? settings() : chosen("thread-model", settings(), 5)),
      updateRouting,
      fixtures: [local, router],
    });

    await chooseSelectFieldOption(
      user,
      await screen.findByRole("combobox", { name }),
      "Model roles",
    );

    expect(
      await screen.findByText("Changed elsewhere. Reloaded; make your change again."),
    ).toBeVisible();
    expect(routing).toHaveBeenCalledTimes(2);
    expect(select()).toHaveTextContent("Thread's model");
    expect(updateRouting).toHaveBeenCalledOnce();
  });

  it("stays off the Advisor's part of the record", async () => {
    renderPanel({ part: "advisor", routing: async () => settings(), fixtures: [local, router] });

    expect(await screen.findByRole("button", { name: "Advisor model" })).toBeVisible();
    expect(screen.queryByRole("combobox", { name })).toBeNull();
  });
});

describe("NativeHarnessRoutingPanel choosing agent models per thread", () => {
  const name = "Choose agent models per thread";
  const toggle = () => screen.getByRole("switch", { name });
  const turned = (
    on: boolean,
    base: NativeHarnessRoutingSettings = settings(),
    version = 1,
  ): NativeHarnessRoutingSettings => ({
    ...base,
    helperModelsPerThread: on,
    version: version as never,
  });

  it("is off until a person turns it on, in a row under Agents in threads you start that search and links can land on", async () => {
    renderPanel({ routing: async () => settings(), fixtures: [local, router] });

    const row = await screen.findByRole("group", { name: `${name} setting` });
    expect(row).toHaveAttribute("data-setting-id", "agent-models-per-thread");
    expect(within(row).getByRole("switch", { name })).not.toBeChecked();
    expect(row).toHaveTextContent("Adds an Agents row to the model picker.");
    const helpers = screen.getByRole("group", { name: "Agents in threads you start setting" });
    expect(helpers.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
  });

  it("saves the switch at once with the roles as they are and the version read, and leaves the other choice out", async () => {
    const user = userEvent.setup();
    const saved = roles({ task: [candidate(endpointB, "router-text")] });
    const updateRouting = savedAs(turned(true, saved, 2));
    renderPanel({ routing: async () => saved, updateRouting, fixtures: [local, router] });

    await user.click(await screen.findByRole("switch", { name }));

    expect(updateRouting).toHaveBeenCalledOnce();
    expect(updateRouting).toHaveBeenCalledWith({
      configuration: saved.configuration,
      helperModelsPerThread: true,
      expectedVersion: 1,
    });
    await waitFor(() => expect(toggle()).toBeEnabled());
    expect(toggle()).toBeChecked();
  });

  it("reads a saved switch, turns it off again, and leaves it out of a change to a role", async () => {
    const user = userEvent.setup();
    const next = roles({ task: [candidate(endpointB, "router-text")] });
    const updateRouting = vi.fn(async (change: { readonly helperModelsPerThread?: boolean }) => ({
      kind: "routing-settings" as const,
      settings: turned(change.helperModelsPerThread ?? true, next, 2),
    }));
    renderPanel({
      routing: async () => turned(true),
      updateRouting,
      fixtures: [local, router],
    });

    expect(await screen.findByRole("switch", { name })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Scout model" }));
    await user.click(await screen.findByRole("option", { name: "Router Text" }));
    expect(updateRouting).toHaveBeenLastCalledWith({
      configuration: next.configuration,
      expectedVersion: 1,
    });
    await waitFor(() => expect(toggle()).toBeEnabled());
    expect(toggle()).toBeChecked();

    await user.click(toggle());
    expect(updateRouting).toHaveBeenLastCalledWith({
      configuration: next.configuration,
      helperModelsPerThread: false,
      expectedVersion: 2,
    });
    await waitFor(() => expect(toggle()).toBeEnabled());
    expect(toggle()).not.toBeChecked();
  });

  it("says why when the computer refuses the change, and shows the saved switch again", async () => {
    const user = userEvent.setup();
    const updateRouting = vi.fn(async () => {
      throw new NativeHarnessClientFailure("This device cannot manage these model roles.", 403);
    });
    renderPanel({ routing: async () => settings(), updateRouting, fixtures: [local, router] });

    await user.click(await screen.findByRole("switch", { name }));

    expect(await screen.findByText("This device cannot manage these model roles.")).toBeVisible();
    expect(toggle()).not.toBeChecked();
    expect(toggle()).toBeEnabled();
  });

  it("stays off the Advisor's part of the record", async () => {
    renderPanel({ part: "advisor", routing: async () => settings(), fixtures: [local, router] });

    expect(await screen.findByRole("button", { name: "Advisor model" })).toBeVisible();
    expect(screen.queryByRole("switch", { name })).toBeNull();
  });
});

describe("NativeHarnessRoutingPanel roles of the person's own that review flows name", () => {
  const named = settings({
    slots: [
      {
        id: "live-qa" as never,
        label: "Browser checks",
        candidates: [candidate(endpointB, "router-vision")],
      },
    ],
    jobSlots: [],
  });

  function renderNamed(input: {
    readonly updateRouting: ReturnType<typeof vi.fn>;
    readonly flowsUsingRole?: (roleId: string) => ReadonlyArray<string>;
  }) {
    const { groups, providers } = endpoints([local, router]);
    render(
      <NativeHarnessRoutingPanel
        client={{ routing: async () => named, updateRouting: input.updateRouting as never }}
        groups={groups}
        hostId={hostId}
        providers={providers}
        {...(input.flowsUsingRole === undefined ? {} : { flowsUsingRole: input.flowsUsingRole })}
      />,
    );
  }

  it("lists the role under the name the person gave it", async () => {
    const user = userEvent.setup();
    renderNamed({ updateRouting: vi.fn() });

    await openOtherRoles(user);

    expect(await screen.findByRole("button", { name: "Browser checks, main" })).toBeVisible();
    expect(screen.queryByText("live-qa")).toBeNull();
  });

  it("names the flows that use the role before its last model is removed", async () => {
    const user = userEvent.setup();
    const updateRouting = savedAs(settings({ slots: [], jobSlots: [] }, 2));
    const flowsUsingRole = vi.fn((roleId: string) =>
      roleId === "live-qa" ? ["Security", "UI"] : [],
    );
    renderNamed({ updateRouting, flowsUsingRole });

    await openOtherRoles(user);
    await user.click(
      await screen.findByRole("button", { name: "Remove router-vision from Browser checks" }),
    );

    const confirm = await screen.findByRole("dialog", { name: "Remove Browser checks?" });
    expect(confirm).toHaveTextContent("This role does checks in Security and UI.");
    expect(updateRouting).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog", { name: "Remove Browser checks?" })).toBeNull();
    expect(updateRouting).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "Remove router-vision from Browser checks" }),
    );
    await user.click(
      within(await screen.findByRole("dialog", { name: "Remove Browser checks?" })).getByRole(
        "button",
        { name: "Remove role" },
      ),
    );
    await waitFor(() =>
      expect(updateRouting).toHaveBeenCalledWith({
        configuration: { slots: [], jobSlots: [] },
        expectedVersion: 1,
      }),
    );
  });

  it("removes the role without asking where no flow names it", async () => {
    const user = userEvent.setup();
    const updateRouting = savedAs(settings({ slots: [], jobSlots: [] }, 2));
    renderNamed({ updateRouting, flowsUsingRole: () => [] });

    await openOtherRoles(user);
    await user.click(
      await screen.findByRole("button", { name: "Remove router-vision from Browser checks" }),
    );

    await waitFor(() => expect(updateRouting).toHaveBeenCalledOnce());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
