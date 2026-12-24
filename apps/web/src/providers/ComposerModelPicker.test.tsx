import { readFileSync } from "node:fs";
import { requestThreadControl } from "../composer/threadControlNavigation";
import { toolsOffGroups } from "../composer/toolsOffStart";
import {
  ComposerControlProvider,
  useComposerControlRegistry,
} from "../composer/composerControlShortcuts";
import { KEYBINDINGS_STORAGE_KEY } from "../keybindings/useKeybindings";
import {
  decodeProviderInstance,
  decodeBenchmarkAdviceResponse,
  decodeProjectId,
  decodeProviderInstanceId,
  decodeProviderModelId,
  type ProviderInstance,
  type ProviderModel,
  type ProviderObservedState,
} from "@octant/contracts";
import { buildModelPickerGroups } from "@octant/domain";
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, type ComponentProps } from "react";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { useDraftModelOptions } from "./useDraftModelOptions";
import {
  holdBackLinkedModel,
  rememberModelChoice,
  readRememberedModelOptions,
  readLastModelChoice,
} from "./modelChoiceMemory";
import { ThreadNativeSetupProvider } from "./ThreadNativeSetupControl";
import { ComposerModelPicker } from "./ComposerModelPicker";
import { decodeContextCompactionReceipt } from "@octant/contracts/context";
import { CompactionDivider } from "../context/CompactionDivider";
import {
  ComposerContextMeterGate,
  ComposerContextMeterProvider,
} from "../context/composerContextMeterScope";
import type { ProviderUsageLimitsClient } from "@octant/client-runtime/provider-usage-limits-client";
import { PlanUsageProvider } from "../usage/PlanUsageContext";
import { ModelToolVerificationContext } from "./ModelToolVerificationContext";
import { BenchmarkAdviceContext } from "../usage/benchmarks/BenchmarkAdviceContext";

const providerA = decodeProviderInstanceId("80000000-0000-4000-8000-0000000000a1");
const providerB = decodeProviderInstanceId("80000000-0000-4000-8000-0000000000a2");
const modelOne = decodeProviderModelId("model-one");
const modelTwo = decodeProviderModelId("model-two");
const modelThree = decodeProviderModelId("model-three");

describe("ComposerModelPicker", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("refreshes Project-only models on opening the picker and sends the actual model id", async () => {
    const user = userEvent.setup();
    const projectId = decodeProjectId("80000000-0000-4000-8000-0000000000d1");
    const id = decodeProviderModelId("lab/solver");
    const readModels = vi.fn(async () => [
      {
        ...model(id, "Solver · Project"),
        source: "manual" as const,
        verification: "unverified" as const,
      },
    ]);
    const onSelect = vi.fn();
    const allGroups = groups();
    render(
      <ThreadNativeSetupProvider
        services={{
          instances: allGroups.map((g) => g.instance),
          read: async () => "inherit",
          change: async () => "inherit",
          readModels,
        }}
      >
        <ComposerModelPicker
          groups={allGroups}
          onSelect={onSelect}
          draftScope={{ mode: "code", projectId }}
        />
      </ThreadNativeSetupProvider>,
    );
    expect(readModels).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await user.click(await screen.findByRole("option", { name: /Solver/ }));
    expect(readModels).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "draft-mentions", projectId, modelsFor: providerA }),
    );
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ providerInstanceId: providerA, modelId: id }),
    );
    expect(readLastModelChoice()).toBeUndefined();
  });

  it("shows a better ranked model only for the matching Project and kind and dismisses per Project", async () => {
    const user = userEvent.setup();
    const first = decodeProjectId("80000000-0000-4000-8000-0000000000d1");
    const second = decodeProjectId("80000000-0000-4000-8000-0000000000d2");
    const model = {
      providerInstanceId: providerA,
      passRate: 1,
      runAt: "2026-01-01T12:00:00.000Z",
      stale: true,
    };
    const ranked = decodeBenchmarkAdviceResponse({
      suites: [
        {
          suiteId: "80000000-0000-4000-8000-0000000000aa",
          name: "Code review",
          models: [
            { ...model, modelId: modelTwo, costPerPass: 0.01, effort: "high" },
            { ...model, modelId: modelOne, costPerPass: 0.03 },
          ],
        },
      ],
    });
    const advice = vi.fn(
      async (
        request: Parameters<
          NonNullable<React.ContextType<typeof BenchmarkAdviceContext>>["client"]["advice"]
        >[0],
      ) => ("kind" in request && request.kind === "code" ? ranked : { suites: [] }),
    );
    const modelTwoWithEffort = groups().map((group) => ({
      ...group,
      sections: group.sections.map((section) => ({
        ...section,
        models: section.models.map((entry) =>
          String(entry.model.id) === String(modelTwo)
            ? {
                ...entry,
                model: {
                  ...entry.model,
                  options: [
                    {
                      id: "effort",
                      displayName: "Effort",
                      kind: "selection" as const,
                      values: ["low", "high"] as const,
                    },
                  ],
                },
              }
            : entry,
        ),
      })),
    }));
    const context = { client: { listSuites: vi.fn(), advice }, projects: [] };
    const onSelect = vi.fn();
    const tree = (projectId: typeof first, kind: "work" | "code", modelId = modelOne) => (
      <BenchmarkAdviceContext.Provider value={context}>
        <ComposerModelPicker
          ariaLabel="Thread model"
          groups={modelTwoWithEffort}
          selectedProviderInstanceId={providerA}
          selectedModelId={modelId}
          onSelect={onSelect}
          benchmarkScope={{ projectId, kind }}
        />
      </BenchmarkAdviceContext.Provider>
    );
    const view = render(tree(first, "work"));
    await user.click(screen.getByRole("button", { name: "Thread model" }));
    await waitFor(() => expect(advice).toHaveBeenCalledWith({ projectId: first, kind: "work" }));
    expect(screen.queryByRole("button", { name: "Use model" })).not.toBeInTheDocument();
    view.rerender(tree(first, "code"));
    expect(await screen.findByText(/Code review.*2026-01-01.*Stale/)).toBeVisible();
    expect(onSelect).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Use model" }));
    expect(onSelect).toHaveBeenCalledWith({
      providerInstanceId: providerA,
      modelId: modelTwo,
      modelOptionValues: { effort: "high" },
    });
    view.rerender(tree(first, "code", modelTwo));
    expect(screen.queryByRole("button", { name: "Use model" })).not.toBeInTheDocument();
    view.rerender(tree(first, "code"));
    await user.click(screen.getByRole("button", { name: "Dismiss for this Project" }));
    expect(screen.queryByRole("button", { name: "Use model" })).not.toBeInTheDocument();
    view.rerender(tree(second, "code"));
    expect(await screen.findByRole("button", { name: "Use model" })).toBeVisible();
    view.rerender(tree(first, "code"));
    expect(screen.queryByRole("button", { name: "Use model" })).not.toBeInTheDocument();
  });

  it("uses the model's declared reasoning option id and clears unsupported or default benchmark effort", async () => {
    const user = userEvent.setup();
    const projectId = decodeProjectId("80000000-0000-4000-8000-0000000000d3");
    const baseModel = {
      providerInstanceId: providerA,
      passRate: 1,
      runAt: "2026-01-01T12:00:00.000Z",
      stale: false,
    };
    const pickerGroupsWithModelTwoOptions = (options: ProviderModel["options"]) =>
      groups().map((group) => ({
        ...group,
        sections: group.sections.map((section) => ({
          ...section,
          models: section.models.map((entry) =>
            String(entry.model.id) === String(modelTwo)
              ? { ...entry, model: { ...entry.model, options } }
              : entry,
          ),
        })),
      }));

    const reasoningGroups = pickerGroupsWithModelTwoOptions([
      {
        id: "reasoning",
        displayName: "Reasoning",
        kind: "selection",
        values: ["low", "high"],
      },
    ]);

    const cases = [
      {
        effort: "high" as const,
        expected: { reasoning: "high" },
      },
      {
        effort: "max" as const,
        expected: {},
      },
      {
        effort: undefined,
        expected: {},
      },
    ];

    for (const scenario of cases) {
      const advice = vi.fn(async () =>
        decodeBenchmarkAdviceResponse({
          suites: [
            {
              suiteId: "80000000-0000-4000-8000-0000000000ab",
              name: "Reasoning suite",
              models: [
                {
                  ...baseModel,
                  modelId: modelTwo,
                  costPerPass: 0.01,
                  ...(scenario.effort === undefined ? {} : { effort: scenario.effort }),
                },
                { ...baseModel, modelId: modelOne, costPerPass: 0.03 },
              ],
            },
          ],
        }),
      );
      const onSelect = vi.fn();
      const view = render(
        <BenchmarkAdviceContext.Provider
          value={{ client: { listSuites: vi.fn(), advice }, projects: [] }}
        >
          <ComposerModelPicker
            ariaLabel="Thread model"
            groups={reasoningGroups}
            selectedProviderInstanceId={providerA}
            selectedModelId={modelOne}
            onSelect={onSelect}
            benchmarkScope={{ projectId, kind: "chat" }}
          />
        </BenchmarkAdviceContext.Provider>,
      );
      await user.click(screen.getByRole("button", { name: "Thread model" }));
      const useModel = await screen.findByRole("button", { name: "Use model" });
      if (scenario.effort === "high") {
        expect(screen.getByText(/Effort: high\./)).toBeVisible();
      } else {
        expect(screen.queryByText(/Effort:/)).not.toBeInTheDocument();
      }
      await user.click(useModel);
      expect(onSelect).toHaveBeenCalledWith({
        providerInstanceId: providerA,
        modelId: modelTwo,
        modelOptionValues: scenario.expected,
      });
      view.unmount();
    }
  });

  it("preserves supported non-reasoning options such as Fast while clearing prior reasoning on benchmark switch", async () => {
    const user = userEvent.setup();
    const projectId = decodeProjectId("80000000-0000-4000-8000-0000000000d4");
    const sharedOptions: ProviderModel["options"] = [
      {
        id: "reasoning",
        displayName: "Reasoning",
        kind: "selection",
        values: ["low", "high"],
      },
      {
        id: "service_tier",
        displayName: "Service tier",
        kind: "selection",
        values: ["standard", "fast"],
      },
    ];
    const groupsWithFast = groups().map((group) => ({
      ...group,
      sections: group.sections.map((section) => ({
        ...section,
        models: section.models.map((entry) =>
          String(entry.model.id) === String(modelOne)
            ? {
                ...entry,
                model: {
                  ...entry.model,
                  options: [
                    ...sharedOptions,
                    {
                      id: "only_model_one",
                      displayName: "Extra",
                      kind: "selection" as const,
                      values: ["a", "b"] as const,
                    },
                  ],
                },
              }
            : String(entry.model.id) === String(modelTwo)
              ? { ...entry, model: { ...entry.model, options: sharedOptions } }
              : entry,
        ),
      })),
    }));
    const advice = vi.fn(async () =>
      decodeBenchmarkAdviceResponse({
        suites: [
          {
            suiteId: "80000000-0000-4000-8000-0000000000ac",
            name: "Fast chat suite",
            models: [
              {
                providerInstanceId: providerA,
                modelId: modelTwo,
                passRate: 1,
                costPerPass: 0.01,
                runAt: "2026-01-01T12:00:00.000Z",
                stale: false,
              },
              {
                providerInstanceId: providerA,
                modelId: modelOne,
                passRate: 1,
                costPerPass: 0.03,
                runAt: "2026-01-01T12:00:00.000Z",
                stale: false,
              },
            ],
          },
        ],
      }),
    );

    // Chat passes current selections via `modelOptions` rather than `modelOptionValues`.
    const chatSelect = vi.fn();
    const chatView = render(
      <BenchmarkAdviceContext.Provider
        value={{ client: { listSuites: vi.fn(), advice }, projects: [] }}
      >
        <ComposerModelPicker
          ariaLabel="Chat thread model"
          groups={groupsWithFast}
          selectedProviderInstanceId={providerA}
          selectedModelId={modelOne}
          modelOptions={[
            { id: "reasoning", displayName: "Reasoning", values: ["low", "high"], value: "high" },
            {
              id: "service_tier",
              displayName: "Service tier",
              values: ["standard", "fast"],
              value: "fast",
            },
            { id: "only_model_one", displayName: "Extra", values: ["a", "b"], value: "a" },
          ]}
          onSelect={chatSelect}
          benchmarkScope={{ projectId, kind: "chat" }}
        />
      </BenchmarkAdviceContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: "Chat thread model" }));
    await user.click(await screen.findByRole("button", { name: "Use model" }));
    expect(chatSelect).toHaveBeenCalledWith({
      providerInstanceId: providerA,
      modelId: modelTwo,
      modelOptionValues: { service_tier: "fast" },
    });
    chatView.unmount();

    // Work and Code pass current selections via `modelOptionValues`.
    const codeSelect = vi.fn();
    render(
      <BenchmarkAdviceContext.Provider
        value={{ client: { listSuites: vi.fn(), advice }, projects: [] }}
      >
        <ComposerModelPicker
          ariaLabel="Code thread model"
          groups={groupsWithFast}
          selectedProviderInstanceId={providerA}
          selectedModelId={modelOne}
          modelOptionValues={{ reasoning: "high", service_tier: "fast", only_model_one: "a" }}
          onSelect={codeSelect}
          benchmarkScope={{ projectId, kind: "code" }}
        />
      </BenchmarkAdviceContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: "Code thread model" }));
    await user.click(await screen.findByRole("button", { name: "Use model" }));
    expect(codeSelect).toHaveBeenCalledWith({
      providerInstanceId: providerA,
      modelId: modelTwo,
      modelOptionValues: { service_tier: "fast" },
    });
  });

  it("marks only a picker whose model cannot change as locked, so its name keeps its ink", () => {
    const view = render(
      <ComposerModelPicker
        ariaLabel="Locked model"
        groups={groups()}
        locked
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );
    const locked = screen.getByRole("button", { name: "Locked model" });
    expect(locked).toBeDisabled();
    expect(locked).toHaveClass("composer-model-picker__trigger--locked");
    view.unmount();

    const busy = render(
      <ComposerModelPicker
        ariaLabel="Busy model"
        disabled
        groups={groups()}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );
    expect(screen.getByRole("button", { name: "Busy model" })).not.toHaveClass(
      "composer-model-picker__trigger--locked",
    );
    busy.unmount();

    render(<ComposerModelPicker ariaLabel="No provider" groups={[]} onSelect={vi.fn()} />);
    const none = screen.getByRole("button", { name: "No provider" });
    expect(none).toBeDisabled();
    expect(none).not.toHaveClass("composer-model-picker__trigger--locked");
  });

  it("opens the requested task's existing picker without selecting or granting anything", async () => {
    const onSelect = vi.fn();
    requestThreadControl("browser-owner", "provider");
    const other = render(
      <ComposerModelPicker threadId="other-task" groups={groups()} onSelect={onSelect} />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    other.unmount();
    render(<ComposerModelPicker threadId="browser-owner" groups={groups()} onSelect={onSelect} />);
    expect(await screen.findByRole("dialog", { name: "Choose provider and model" })).toBeVisible();
    expect(onSelect).not.toHaveBeenCalled();
  });
  it("restores reasoning on a new draft only for the exact model's supported levels", () => {
    const selection = { providerInstanceId: providerA, modelId: modelOne };
    const source = groups().map((group) => ({
      ...group,
      sections: group.sections.map((section) => ({
        ...section,
        models: section.models.map((entry) => ({
          ...entry,
          model: {
            ...entry.model,
            options: [
              {
                kind: "selection" as const,
                id: "effort",
                displayName: "Effort",
                values: ["low", "high"] as const,
              },
            ],
          },
        })),
      })),
    }));
    rememberModelChoice(selection, { id: "effort", value: "high" });
    const first = renderHook(() => useDraftModelOptions(source, providerA, modelOne));
    expect(first.result.current.modelOptionValues).toEqual({ effort: "high" });
    first.unmount();
    const next = renderHook(() => useDraftModelOptions(source, providerA, modelOne));
    expect(next.result.current.modelOptionValues).toEqual({ effort: "high" });
    expect(
      readRememberedModelOptions(source, { providerInstanceId: providerB, modelId: modelOne }),
    ).toEqual({});
    expect(readRememberedModelOptions(groups(), selection)).toEqual({});
    rememberModelChoice(selection, { id: "effort", value: "unsupported" });
    expect(readRememberedModelOptions(source, selection)).toEqual({});
    rememberModelChoice(selection, { id: "effort", value: undefined });
    expect(readRememberedModelOptions(source, selection)).toEqual({});
    next.unmount();
  });

  it("lists accounts with room first and marks the one that reached its limit", async () => {
    render(
      <PlanUsageProvider client={usageClient()}>
        <ComposerModelPicker
          groups={groups()}
          onSelect={vi.fn()}
          selectedProviderInstanceId={providerA}
        />
      </PlanUsageProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Provider and model" }));
    const rail = await screen.findByRole("listbox", { name: "Providers" });
    await waitFor(() =>
      expect(
        within(rail)
          .getAllByRole("option", { name: /Local OpenCode|Remote Claude/ })
          .map((item) => item.getAttribute("aria-label")),
      ).toEqual(["Remote Claude", "Local OpenCode: Usage limit reached"]),
    );
    // An account at its limit keeps its place, dimmed, and is never hidden.
    expect(
      within(rail).getByRole("option", { name: "Local OpenCode: Usage limit reached" }),
    ).toHaveAttribute("data-unavailable", "true");
  });

  it("says both when a degraded account has also reached its usage limit, and reads the host's reason with the item", async () => {
    render(
      <PlanUsageProvider client={usageClient()}>
        <ComposerModelPicker
          groups={groups().map((group) =>
            group.instance.id === providerA
              ? {
                  ...group,
                  readiness: "degraded" as const,
                  readinessReason: "Sign-in expires soon.",
                }
              : group,
          )}
          onSelect={vi.fn()}
          selectedProviderInstanceId={providerA}
        />
      </PlanUsageProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Provider and model" }));
    const rail = await screen.findByRole("listbox", { name: "Providers" });
    // Named "Degraded" alone, the limit showed nowhere on the rail.
    const item = await within(rail).findByRole("option", {
      name: "Local OpenCode: Degraded, usage limit reached",
    });
    expect(item).toHaveAttribute("data-unavailable", "true");
    // A tooltip opens for a pointer only; the sentence is the item's description too.
    expect(item).toHaveAccessibleDescription(
      /^5h · limit reached · resets in 3h \d+m\. Sign-in expires soon\.$/,
    );
  });

  it("rings each account's logo with what it has left and says it in words", async () => {
    render(
      <PlanUsageProvider client={usageClient()}>
        <ComposerModelPicker
          groups={groups()}
          onSelect={vi.fn()}
          selectedProviderInstanceId={providerA}
        />
      </PlanUsageProvider>,
    );
    await userEvent.click(screen.getByRole("button", { name: "Provider and model" }));
    const rail = await screen.findByRole("listbox", { name: "Providers" });
    const roomy = await within(rail).findByRole("option", { name: "Remote Claude" });
    // Which account still has room is told before a model is chosen from it,
    // not only once one is close to its limit.
    await waitFor(() =>
      expect(roomy.querySelector('.rail-usage-ring[data-fit="logo"]')).toHaveAttribute(
        "data-level",
        "ok",
      ),
    );
    expect(roomy).toHaveAccessibleDescription("5h · 80% left.");
    const spent = within(rail).getByRole("option", {
      name: "Local OpenCode: Usage limit reached",
    });
    expect(spent.querySelector('.rail-usage-ring[data-fit="logo"]')).toHaveAttribute(
      "data-level",
      "spent",
    );
    expect(spent).toHaveAccessibleDescription(/^5h · limit reached · resets in 3h \d+m\.$/);
  });

  it("selects advertised lead and sidekick pairings and remembers speed beside effort", async () => {
    const configured = fusionGroups();
    const onSelect = vi.fn();
    const onModelOptionChange = vi.fn();
    const user = userEvent.setup();
    const view = render(
      <ComposerModelPicker
        groups={configured}
        selectedProviderInstanceId={providerA}
        selectedModelId={decodeProviderModelId("pair-a")}
        onSelect={onSelect}
        onModelOptionChange={onModelOptionChange}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await user.click(screen.getByRole("button", { name: "Lead: Frontier A" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Frontier B" }));
    expect(onSelect).toHaveBeenLastCalledWith({ providerInstanceId: providerA, modelId: "pair-b" });
    await user.click(screen.getByRole("button", { name: "Sidekick: SWE Medium" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Luna High" }));
    expect(onSelect).toHaveBeenLastCalledWith({ providerInstanceId: providerA, modelId: "pair-c" });
    await user.click(screen.getByRole("switch", { name: "Fast mode" }));
    expect(onModelOptionChange).toHaveBeenLastCalledWith("speed", "fast");
    expect(
      readRememberedModelOptions(configured, {
        providerInstanceId: providerA,
        modelId: decodeProviderModelId("pair-a"),
      }),
    ).toEqual({ speed: "fast" });
    view.rerender(
      <ComposerModelPicker
        groups={configured}
        selectedProviderInstanceId={providerA}
        selectedModelId={decodeProviderModelId("pair-a")}
        modelOptionValues={{ speed: "fast", thought_level: "high" }}
        onSelect={onSelect}
        onModelOptionChange={onModelOptionChange}
      />,
    );
    await user.click(screen.getByRole("button", { name: /^Lead: / }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Frontier B" }));
    expect(onSelect).toHaveBeenLastCalledWith({
      providerInstanceId: providerA,
      modelId: "pair-b",
      modelOptionValues: { thought_level: "high", speed: "fast" },
    });
    expect(
      readRememberedModelOptions(configured, {
        providerInstanceId: providerA,
        modelId: decodeProviderModelId("pair-b"),
      }),
    ).toEqual({ thought_level: "high", speed: "fast" });
    await user.click(screen.getByRole("switch", { name: "Fast mode" }));
    expect(onModelOptionChange).toHaveBeenLastCalledWith("speed", "standard");
  });

  it("does not remember an option set on the provider and model a link chose for its draft", async () => {
    const configured = fusionGroups();
    const onModelOptionChange = vi.fn();
    const user = userEvent.setup();
    const selection = { providerInstanceId: providerA, modelId: decodeProviderModelId("pair-a") };
    holdBackLinkedModel({ code: selection });
    onTestFinished(() => holdBackLinkedModel({}));
    render(
      <ComposerModelPicker
        groups={configured}
        selectedProviderInstanceId={providerA}
        selectedModelId={decodeProviderModelId("pair-a")}
        onSelect={vi.fn()}
        onModelOptionChange={onModelOptionChange}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await user.click(screen.getByRole("switch", { name: "Fast mode" }));
    expect(onModelOptionChange).toHaveBeenLastCalledWith("speed", "fast");
    expect(readRememberedModelOptions(configured, selection)).toEqual({});
    expect(readLastModelChoice()).toBeUndefined();
  });

  it.each(["confirmed", "refused"] as const)(
    "waits for a pairing change to be %s before accepting another setting",
    async (outcome) => {
      const configured = fusionGroups();
      let confirm = () => {};
      let refuse = () => {};
      const pending = new Promise<void>((resolve, reject) => {
        confirm = resolve;
        refuse = () => reject(new Error("Provider refused the change"));
      });
      const onSelect = vi.fn(() => pending);
      const onModelOptionChange = vi.fn();
      const picker = (modelId: string) => (
        <ComposerModelPicker
          groups={configured}
          selectedProviderInstanceId={providerA}
          selectedModelId={decodeProviderModelId(modelId)}
          onSelect={onSelect}
          onModelOptionChange={onModelOptionChange}
        />
      );
      const user = userEvent.setup();
      const view = render(picker("pair-a"));
      await user.click(screen.getByRole("button", { name: "Provider and model" }));
      await user.click(screen.getByRole("button", { name: /^Lead: / }));
      await user.click(await screen.findByRole("menuitemradio", { name: "Frontier B" }));
      expect(screen.getByRole("button", { name: /^Lead: / })).toBeDisabled();
      expect(screen.getByRole("button", { name: /^Sidekick: / })).toBeDisabled();
      expect(screen.getByRole("switch", { name: "Fast mode" })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
      for (const button of within(screen.getByRole("group", { name: "Thinking" })).getAllByRole(
        "button",
      )) {
        expect(button).toBeDisabled();
      }
      expect(onModelOptionChange).not.toHaveBeenCalled();
      await user.click(screen.getByRole("button", { name: /^Sidekick: / }));
      expect(onSelect).toHaveBeenCalledTimes(1);
      await act(async () => {
        if (outcome === "confirmed") {
          view.rerender(picker("pair-b"));
          confirm();
        } else refuse();
      });
      expect(screen.getByRole("button", { name: /^Sidekick: / })).toBeEnabled();
      await user.click(screen.getByRole("button", { name: /^Sidekick: / }));
      await user.click(await screen.findByRole("menuitemradio", { name: "Luna High" }));
      expect(onSelect).toHaveBeenLastCalledWith({
        providerInstanceId: providerA,
        modelId: outcome === "confirmed" ? "pair-d" : "pair-c",
      });
    },
  );

  it("recovers from malformed preferences without blocking model selection", () => {
    localStorage.setItem("octant.models.last-choice.v1", "{broken");
    expect(readLastModelChoice()).toBeUndefined();
    rememberModelChoice({ providerInstanceId: providerA, modelId: modelOne });
    expect(readLastModelChoice()).toEqual({ providerInstanceId: providerA, modelId: modelOne });
  });

  it("changes provider catalogs only on an explicit click", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ComposerModelPicker
        groups={groups()}
        onSelect={onSelect}
        selectedProviderInstanceId={decodeProviderInstanceId(
          "80000000-0000-4000-8000-0000000000a3",
        )}
        selectedModelId={decodeProviderModelId("current-model")}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Provider and model" });
    expect(trigger).toHaveTextContent("Current Model");
    await user.click(trigger);
    await user.hover(screen.getByRole("option", { name: "Remote Claude" }));
    expect(screen.queryByRole("option", { name: "Model Three" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "Remote Claude" }));
    expect(screen.getByRole("option", { name: "Model Three" })).toBeVisible();
    expect(trigger).toHaveTextContent("Current Model");
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("does not borrow reasoning options from another provider with the same model id", async () => {
    const source = groups().map((group) => ({
      ...group,
      sections: group.sections.map((section) => ({
        ...section,
        models: section.models.map((entry) => ({
          ...entry,
          model: {
            ...entry.model,
            options: [
              {
                id: "effort",
                displayName: "Effort",
                kind: "selection" as const,
                values: ["low", "high"] as const,
              },
            ],
          },
        })),
      })),
    }));
    render(
      <ComposerModelPicker
        groups={source}
        onSelect={vi.fn()}
        onModelOptionChange={vi.fn()}
        selectedProviderInstanceId={decodeProviderInstanceId(
          "80000000-0000-4000-8000-0000000000a3",
        )}
        selectedModelId={modelOne}
      />,
    );
    await userEvent.click(screen.getByRole("button", { name: "Provider and model" }));
    expect(screen.queryByRole("group", { name: "Effort" })).not.toBeInTheDocument();
  });

  it("names a hidden bound model without offering it as a new selection", async () => {
    const source = groups();
    const first = source[0];
    const current = first?.sections[0]?.models[0];
    if (first === undefined || current === undefined) throw new Error("Expected model fixture");
    const hidden = [{ ...first, sections: [], hiddenCurrent: current }, ...source.slice(1)];
    render(
      <ComposerModelPicker
        groups={hidden}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Provider and model" });
    expect(trigger).toHaveTextContent("Model One");
    await userEvent.click(trigger);
    expect(screen.queryByRole("option", { name: "Model One" })).not.toBeInTheDocument();
  });

  it("names a hidden bound model when no selectable models remain", () => {
    const source = groups();
    const first = source[0];
    const current = first?.sections[0]?.models[0];
    if (first === undefined || current === undefined) throw new Error("Expected model fixture");
    render(
      <ComposerModelPicker
        groups={[{ ...first, sections: [], hiddenCurrent: current }]}
        onOpenSettings={vi.fn()}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );

    expect(screen.queryByRole("button", { name: "Set up a provider" })).not.toBeInTheDocument();
    expect(screen.queryByText("No provider ready")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Provider and model" })).toHaveTextContent(
      "Model One",
    );
  });

  it("names an unavailable bound model when no selectable models remain", () => {
    const source = groups();
    const first = source[0];
    const current = first?.sections[0]?.models[0];
    if (first === undefined || current === undefined) throw new Error("Expected model fixture");
    render(
      <ComposerModelPicker
        groups={[
          {
            ...first,
            readiness: "unavailable",
            sections: [],
            unavailableCurrent: current,
          },
        ]}
        onOpenSettings={vi.fn()}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );

    expect(screen.queryByRole("button", { name: "Set up a provider" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Provider and model" })).toHaveTextContent(
      "Model One",
    );
  });

  it("opens from the limit notice under a compaction, so the person can move the thread", async () => {
    const user = userEvent.setup();
    const receipt = decodeContextCompactionReceipt({
      compactionId: "60000000-0000-4000-8000-000000000009",
      subject: {
        aggregateType: "chat-thread",
        aggregateId: "61000000-0000-4000-8000-000000000001",
      },
      executor: { kind: "runtime", driverKind: "codex", providerInstanceId: providerA },
      trigger: "requested",
      cause: { kind: "limit-near", window: "five_hour", usedPercent: 91, thresholdPercent: 90 },
      tokensBefore: { kind: "known", tokens: 52_000, accuracy: "provider-reported" },
      tokensAfter: { kind: "known", tokens: 10_800, accuracy: "provider-reported" },
      tokensFreed: { kind: "measured", tokens: 41_200, accuracy: "provider-reported" },
      summary: { visibility: "runtime-only" },
      usage: { kind: "unreported" },
      completedAt: "2026-11-07T10:00:00.000Z",
    });
    render(
      <ComposerContextMeterProvider
        status="ready"
        subjectKey="chat-thread:61000000-0000-4000-8000-000000000001"
      >
        <ComposerModelPicker
          ariaLabel="Overview model"
          groups={groups()}
          onSelect={vi.fn()}
          selectedModelId={modelOne}
          selectedProviderInstanceId={providerA}
        />
        <ComposerContextMeterGate enabled>
          <CompactionDivider receipt={receipt} />
          <ComposerModelPicker
            groups={groups()}
            onSelect={vi.fn()}
            selectedModelId={modelOne}
            selectedProviderInstanceId={providerA}
          />
        </ComposerContextMeterGate>
      </ComposerContextMeterProvider>,
    );

    expect(screen.getByRole("separator")).toHaveTextContent(
      "Compacted automatically · 5-hour limit 91% · 41.2K freed · summary by Codex",
    );
    expect(
      screen.getByText(
        "Codex is at 91% of its 5-hour limit. This thread is compacted and ready to move.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("dialog", { name: "Choose provider and model" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Switch model" }));
    // Only the thread's own composer opens; a picker outside it stays shut.
    expect(
      await screen.findAllByRole("dialog", { name: "Choose provider and model" }),
    ).toHaveLength(1);
  });

  it("opens a nested provider → model menu from the compact trigger", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ComposerModelPicker
        groups={groups()}
        onSelect={onSelect}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );

    expect(screen.getByRole("button", { name: "Provider and model" })).toHaveTextContent(
      "Model One",
    );
    expect(
      screen.queryByRole("dialog", { name: "Choose provider and model" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const menu = await screen.findByRole("dialog", { name: "Choose provider and model" });
    expect(within(menu).getByRole("option", { name: "Local OpenCode" })).toBeVisible();
    expect(within(menu).getByRole("option", { name: "Remote Claude" })).toBeVisible();
    expect(within(menu).getByRole("option", { name: "Model One" })).toBeVisible();
    expect(within(menu).getByRole("option", { name: "Model Two" })).toBeVisible();
    expect(within(menu).queryByRole("option", { name: "Model Three" })).not.toBeInTheDocument();

    await user.click(within(menu).getByRole("option", { name: "Remote Claude" }));
    expect(within(menu).getByRole("option", { name: "Model Three" })).toBeVisible();
    expect(within(menu).queryByRole("option", { name: "Model One" })).not.toBeInTheDocument();

    await user.click(within(menu).getByRole("option", { name: "Model Three" }));
    expect(onSelect).toHaveBeenCalledWith({
      providerInstanceId: providerB,
      modelId: modelThree,
    });
    // Choosing a model leaves the menu open for the reasoning level beneath.
    expect(screen.getByRole("dialog", { name: "Choose provider and model" })).toBeVisible();
  });

  it("keeps the active provider when discovery refreshes the groups", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const { rerender } = render(<ComposerModelPicker groups={groups()} onSelect={onSelect} />);

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const menu = await screen.findByRole("dialog", { name: "Choose provider and model" });
    await user.click(within(menu).getByRole("option", { name: "Remote Claude" }));
    expect(within(menu).getByRole("option", { name: "Model Three" })).toBeVisible();

    // Discovery emits a fresh array as provider state changes. The user's
    // active rail choice must survive that refresh instead of snapping back
    // to the selected model's provider.
    rerender(<ComposerModelPicker groups={groups({ degraded: true })} onSelect={onSelect} />);
    expect(within(menu).getByRole("option", { name: "Model Three" })).toBeVisible();
    expect(within(menu).queryByRole("option", { name: "Model One" })).not.toBeInTheDocument();
  });

  it("Mod+Shift+Down moves the open picker to the next provider and clears the search", async () => {
    const user = userEvent.setup();
    const scrollIntoView = vi.fn();
    const original = Object.getOwnPropertyDescriptor(Element.prototype, "scrollIntoView");
    Object.defineProperty(Element.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });
    onTestFinished(() => {
      if (original === undefined) Reflect.deleteProperty(Element.prototype, "scrollIntoView");
      else Object.defineProperty(Element.prototype, "scrollIntoView", original);
    });
    render(<ComposerModelPicker groups={groups()} onSelect={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const menu = await screen.findByRole("dialog", { name: "Choose provider and model" });
    const rail = within(menu).getByRole("listbox", { name: "Providers" });
    const search = within(menu).getByRole("searchbox", { name: "Search models" });
    await user.type(search, "two");
    expect(search).toHaveValue("two");

    await user.keyboard("{Meta>}{Shift>}{ArrowDown}{/Shift}{/Meta}");
    expect(search).toHaveValue("");
    expect(within(rail).getByRole("option", { name: "Remote Claude" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(within(menu).getByRole("option", { name: "Model Three" })).toBeVisible();
    // The rail scrolls inside the picker, and the chord moves no focus, so the
    // provider it lands on is brought into view.
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(
      within(rail).getByRole("option", { name: "Remote Claude" }),
    );

    // The last provider wraps to the first, never stopping at Favorites or Recent.
    await user.keyboard("{Meta>}{Shift>}{ArrowDown}{/Shift}{/Meta}");
    expect(within(rail).getByRole("option", { name: "Local OpenCode" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await user.keyboard("{Meta>}{Shift>}{ArrowUp}{/Shift}{/Meta}");
    expect(within(rail).getByRole("option", { name: "Remote Claude" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  describe("opened from the keyboard", () => {
    const levels = [
      { id: "effort", displayName: "Effort", values: ["low", "medium", "high"], value: "medium" },
    ];

    /** The picker inside a composer's surface, which mounts the window chords. */
    function ComposerWithPicker(props: Partial<ComponentProps<typeof ComposerModelPicker>>) {
      const root = useRef<HTMLDivElement>(null);
      const registry = useComposerControlRegistry(root);
      return (
        <div ref={root}>
          <ComposerControlProvider value={registry}>
            <textarea aria-label="Prompt" />
            <ComposerModelPicker
              groups={groups()}
              modelOptions={levels}
              onModelOptionChange={vi.fn()}
              onSelect={vi.fn()}
              selectedModelId={modelOne}
              selectedProviderInstanceId={providerA}
              {...props}
            />
          </ComposerControlProvider>
        </div>
      );
    }
    const chord = (target: Element, key: string, init: KeyboardEventInit): boolean =>
      !fireEvent.keyDown(target, { key, ...init });

    it("the effort chord opens the picker on the reasoning level", async () => {
      render(<ComposerWithPicker />);
      const prompt = screen.getByLabelText("Prompt");
      prompt.focus();
      expect(screen.queryByRole("dialog", { name: "Choose provider and model" })).toBeNull();

      expect(chord(prompt, "E", { metaKey: true, shiftKey: true })).toBe(true);
      const menu = await screen.findByRole("dialog", { name: "Choose provider and model" });
      const settings = within(menu).getByRole("group", { name: "Model settings" });
      const effort = within(settings).getByRole("group", { name: "Effort" });
      await waitFor(() =>
        expect(within(effort).getByRole("button", { name: "Medium" })).toHaveFocus(),
      );
    });

    it("the model chord opens the picker without moving focus to the reasoning level", async () => {
      render(<ComposerWithPicker />);
      const prompt = screen.getByLabelText("Prompt");
      prompt.focus();

      expect(chord(prompt, "M", { metaKey: true, shiftKey: true })).toBe(true);
      const menu = await screen.findByRole("dialog", { name: "Choose provider and model" });
      const settings = within(menu).getByRole("group", { name: "Model settings" });
      const effort = within(settings).getByRole("group", { name: "Effort" });
      // The effort chord's focus move runs once the dialog has opened; by the
      // time the dialog holds focus, the model chord has had its chance to move it.
      await waitFor(() => expect(menu.contains(document.activeElement)).toBe(true));
      expect(within(effort).getByRole("button", { name: "Medium" })).not.toHaveFocus();
    });

    it("a chord for the model picker of a disabled composer opens nothing", () => {
      render(<ComposerWithPicker disabled />);
      const prompt = screen.getByLabelText("Prompt");
      prompt.focus();
      expect(chord(prompt, "M", { metaKey: true, shiftKey: true })).toBe(false);
      expect(chord(prompt, "E", { metaKey: true, shiftKey: true })).toBe(false);
      expect(screen.queryByRole("dialog", { name: "Choose provider and model" })).toBeNull();
    });

    it("a recorded effort-up chord raises the target composer's reasoning level one step and stops at the top", () => {
      localStorage.setItem(
        KEYBINDINGS_STORAGE_KEY,
        JSON.stringify({
          "composer-effort-up": "Mod+Alt+ArrowUp",
          "composer-effort-down": "Mod+Alt+ArrowDown",
        }),
      );
      const onModelOptionChange = vi.fn();
      const tree = (value: string) => (
        <ComposerWithPicker
          modelOptions={[{ ...levels[0]!, value }]}
          onModelOptionChange={onModelOptionChange}
        />
      );
      const view = render(tree("medium"));
      const prompt = screen.getByLabelText("Prompt");
      prompt.focus();
      const up = { metaKey: true, altKey: true };

      expect(chord(prompt, "ArrowUp", up)).toBe(true);
      expect(onModelOptionChange).toHaveBeenCalledExactlyOnceWith("effort", "high");

      // The top level has no step above it: the key keeps its own meaning.
      view.rerender(tree("high"));
      expect(chord(prompt, "ArrowUp", up)).toBe(false);
      expect(onModelOptionChange).toHaveBeenCalledTimes(1);

      expect(chord(prompt, "ArrowDown", up)).toBe(true);
      expect(onModelOptionChange).toHaveBeenLastCalledWith("effort", "medium");
    });

    it("an effort-up chord left unrecorded changes nothing", () => {
      const onModelOptionChange = vi.fn();
      render(<ComposerWithPicker onModelOptionChange={onModelOptionChange} />);
      const prompt = screen.getByLabelText("Prompt");
      prompt.focus();
      expect(chord(prompt, "ArrowUp", { metaKey: true, altKey: true })).toBe(false);
      expect(onModelOptionChange).not.toHaveBeenCalled();
    });
  });

  it("names every provider on the rail by its account and removes repeated provider text from their model rows", async () => {
    const user = userEvent.setup();
    render(<ComposerModelPicker groups={groups()} onSelect={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const rail = await screen.findByRole("listbox", { name: "Providers" });
    // The rail runs down the frame's leading edge, so the arrows walk it up and down.
    expect(rail).not.toHaveAttribute("aria-orientation", "horizontal");
    const items = within(rail).getAllByRole("option");
    expect(items.map((item) => item.getAttribute("aria-label"))).toEqual([
      "Favorites",
      "Recent",
      "Local OpenCode",
      "Remote Claude",
    ]);
    // Each item is its mark alone; the name is its accessible name and tooltip.
    for (const item of items) expect(item.textContent).toBe("");
    expect(screen.getByRole("option", { name: "Model One" })).not.toHaveTextContent(
      "Local OpenCode",
    );
    expect(items[0]?.querySelector("svg")).not.toBeNull();
    expect(within(rail).getByRole("option", { name: "Local OpenCode" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      within(rail)
        .getByRole("option", { name: "Local OpenCode" })
        .querySelector("[data-driver-kind]"),
    ).toHaveAttribute("data-driver-kind", "opencode");
    expect(
      within(rail)
        .getByRole("option", { name: "Remote Claude" })
        .querySelector("[data-driver-kind]"),
    ).toHaveAttribute("data-driver-kind", "claude");
  });

  it("stars models into a persisted cross-provider Favorites list without selecting them", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const { unmount } = render(<ComposerModelPicker groups={groups()} onSelect={onSelect} />);

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const menu = await screen.findByRole("dialog", { name: "Choose provider and model" });
    const modelTwoRow = within(menu).getByRole("option", { name: "Model Two" }).parentElement!;
    const star = within(modelTwoRow).getByRole("button", {
      name: "Add Model Two (Local OpenCode) to favorites",
    });
    expect(star).toHaveAttribute("aria-pressed", "false");
    await user.click(star);
    expect(onSelect).not.toHaveBeenCalled();
    expect(menu).toBeInTheDocument();
    expect(
      within(modelTwoRow).getByRole("button", {
        name: "Remove Model Two (Local OpenCode) from favorites",
      }),
    ).toHaveAttribute("aria-pressed", "true");

    await user.click(within(menu).getByRole("option", { name: "Remote Claude" }));
    const modelThreeRow = within(menu).getByRole("option", { name: "Model Three" }).parentElement!;
    await user.click(
      within(modelThreeRow).getByRole("button", {
        name: "Add Model Three (Remote Claude) to favorites",
      }),
    );

    await user.click(within(menu).getByRole("option", { name: "Favorites" }));
    const favoriteNames = within(within(menu).getByRole("listbox", { name: "Models" }))
      .getAllByRole("option")
      .map((option) => option.getAttribute("aria-label"));
    expect(favoriteNames).toEqual(["Model Two", "Model Three"]);
    expect(within(menu).queryByRole("option", { name: "Model One" })).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("octant.models.favorites.v1") ?? "[]")).toEqual([
      `${String(providerA)}:${String(modelTwo)}`,
      `${String(providerB)}:${String(modelThree)}`,
    ]);

    unmount();
    render(<ComposerModelPicker groups={groups()} onSelect={onSelect} />);
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await user.click(await screen.findByRole("option", { name: "Favorites" }));
    expect(screen.getByRole("option", { name: "Model Three" })).toBeVisible();
    const modelTwoAgain = screen.getByRole("option", { name: "Model Two" }).parentElement!;
    await user.click(
      within(modelTwoAgain).getByRole("button", {
        name: "Remove Model Two (Local OpenCode) from favorites",
      }),
    );
    expect(screen.queryByRole("option", { name: "Model Two" })).not.toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("marks a Claude account rail with its accent color", async () => {
    const user = userEvent.setup();
    const instances = [
      instance("opencode", providerA, "Local agent"),
      decodeProviderInstance({
        ...instance("claude", providerB, "Work Claude"),
        configuration: {
          kind: "claude-agent-sdk",
          binaryPath: "/opt/homebrew/bin/claude",
          authentication: "subscription",
          accent: "teal",
        },
      }),
    ];
    const observedByInstance = new Map([
      [
        providerA,
        observation(providerA, [model(modelOne, "Model One"), model(modelTwo, "Model Two")]),
      ],
      [providerB, observation(providerB, [model(modelThree, "Model Three")])],
    ]);
    render(
      <ComposerModelPicker
        groups={buildModelPickerGroups({
          instances,
          observedByInstance,
          mode: "chat",
        })}
        onSelect={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const rail = await screen.findByRole("option", { name: "Work Claude" });
    expect(rail.querySelector("[data-accent='teal']")).not.toBeNull();
    expect(
      screen.getByRole("option", { name: "Local agent" }).querySelector("[data-accent]"),
    ).toBeNull();
  });

  it.each([
    ["checking", "Checking", true],
    ["unauthenticated", "Not signed in", true],
    ["unavailable", "Unavailable", true],
    ["incompatible", "Incompatible", true],
    ["degraded", "Degraded", false],
  ] as const)(
    "names a %s provider's state in words on the rail, never by a dot alone",
    async (readiness, words, dimmed) => {
      const user = userEvent.setup();
      // A provider that is not ready stays in the menu when a draft or thread
      // is bound to it, or while retained groups are shown.
      const source = groups().map((group) =>
        group.instance.id === providerB ? { ...group, readiness } : group,
      );
      render(<ComposerModelPicker groups={source} onSelect={vi.fn()} />);

      await user.click(screen.getByRole("button", { name: "Provider and model" }));
      const rail = await screen.findByRole("listbox", { name: "Providers" });
      const item = within(rail).getByRole("option", { name: `Remote Claude: ${words}` });
      // Still listed, never shown as ready; dimmed only while it cannot be used.
      if (dimmed) expect(item).toHaveAttribute("data-unavailable", "true");
      else expect(item).not.toHaveAttribute("data-unavailable");
      expect(within(rail).getByRole("option", { name: "Local OpenCode" })).toBeVisible();
      expect(rail.querySelector("[class*='status']")).toBeNull();
    },
  );

  it("names a model, not the provider, while no model has been chosen yet", () => {
    render(<ComposerModelPicker groups={groups()} onSelect={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Provider and model" })).toHaveTextContent(
      "Model One",
    );
    expect(screen.getByRole("button", { name: "Provider and model" })).not.toHaveTextContent(
      "Local OpenCode",
    );
  });

  it("offers Set up a provider when retained groups list no models", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    const unready = groups().map((group) => ({
      ...group,
      sections: [],
      readiness: "unavailable" as const,
    }));
    render(
      <ComposerModelPicker groups={unready} onOpenSettings={onOpenSettings} onSelect={vi.fn()} />,
    );

    const setup = screen.getByRole("button", { name: "Set up a provider" });
    expect(setup).toBeEnabled();
    await user.click(setup);
    expect(onOpenSettings).toHaveBeenCalledOnce();
  });

  it("does not offer Set up a provider when a ready instance lists no models", () => {
    const readyHidden = groups().map((group) => ({ ...group, sections: [] }));
    render(
      <ComposerModelPicker groups={readyHidden} onOpenSettings={vi.fn()} onSelect={vi.fn()} />,
    );

    expect(screen.queryByRole("button", { name: "Set up a provider" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Provider and model" })).toBeDisabled();
  });

  it("offers Set up a provider when no providers are ready", async () => {
    const user = userEvent.setup();
    const onOpenSettings = vi.fn();
    render(<ComposerModelPicker groups={[]} onOpenSettings={onOpenSettings} onSelect={vi.fn()} />);

    const setup = screen.getByRole("button", { name: "Set up a provider" });
    expect(setup).toBeEnabled();
    await user.click(setup);
    expect(onOpenSettings).toHaveBeenCalled();
    expect(screen.queryByText("No provider ready")).not.toBeInTheDocument();
  });

  it("fills Set up a provider in a composer and draws it quietly where a page holds several", () => {
    const { rerender } = render(
      <ComposerModelPicker groups={[]} onOpenSettings={vi.fn()} onSelect={vi.fn()} />,
    );
    const setup = () => screen.getByRole("button", { name: "Set up a provider" });
    expect(setup()).toHaveAttribute("data-variant", "default");

    rerender(
      <ComposerModelPicker
        groups={[]}
        onOpenSettings={vi.fn()}
        onSelect={vi.fn()}
        setupVariant="secondary"
      />,
    );
    expect(setup()).toHaveAttribute("data-variant", "secondary");
    expect(setup()).toHaveTextContent("Set up a provider");
  });

  it("keeps Set up a provider locked while the composer is busy", () => {
    render(
      <ComposerModelPicker disabled groups={[]} onOpenSettings={vi.fn()} onSelect={vi.fn()} />,
    );

    expect(screen.getByRole("button", { name: "Set up a provider" })).toBeDisabled();
  });

  it("keeps Set up a provider locked while a model selection is still pending", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn(() => new Promise<void>(() => {}));
    const view = render(
      <ComposerModelPicker groups={groups()} onOpenSettings={vi.fn()} onSelect={onSelect} />,
    );

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await user.click(await screen.findByRole("option", { name: "Model Two" }));
    expect(onSelect).toHaveBeenCalledOnce();

    view.rerender(<ComposerModelPicker groups={[]} onOpenSettings={vi.fn()} onSelect={onSelect} />);

    expect(screen.getByRole("button", { name: "Set up a provider" })).toBeDisabled();
  });

  it("does not offer Set up a provider when ready providers were filtered out", () => {
    render(
      <ComposerModelPicker
        groups={[]}
        onOpenSettings={vi.fn()}
        onSelect={vi.fn()}
        providersReady
      />,
    );

    expect(screen.queryByRole("button", { name: "Set up a provider" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Provider and model" })).toBeDisabled();
  });

  it("keeps the provider control visible but disabled when configuration cannot be opened", () => {
    render(<ComposerModelPicker groups={[]} onSelect={vi.fn()} />);

    expect(screen.getByRole("button", { name: "Provider and model" })).toBeDisabled();
  });

  const geminiBase = "https://generativelanguage.googleapis.com/v1beta/";
  it.each([
    { baseUrl: geminiBase, protocol: "auto", selectable: false },
    { baseUrl: geminiBase + "openai/", protocol: "responses", selectable: false },
    { baseUrl: geminiBase + "openai", protocol: "auto", selectable: true },
    { baseUrl: geminiBase + "openai/", protocol: "chat-completions", selectable: true },
    { baseUrl: "https://gateway.example/v1/", protocol: "responses", selectable: true },
  ])(
    "shows whether Tools off can use a Gemini model with $protocol at $baseUrl",
    async ({ baseUrl, protocol, selectable }) => {
      const user = userEvent.setup();
      const onSelect = vi.fn();
      const account = decodeProviderInstance({
        ...endpointInstance("openai-compatible", providerA, "Gemini"),
        configuration: {
          kind: "openai-compatible-http",
          baseUrl,
          authentication: "bearer",
          protocol,
          manualModelIds: [],
        },
      });
      const gemini = model(decodeProviderModelId("gemini-2.5-flash"), "Gemini Flash");
      const chat = buildModelPickerGroups({
        instances: [account],
        observedByInstance: new Map([[providerA, observation(providerA, [gemini])]]),
        mode: "chat",
      });
      render(<ComposerModelPicker groups={toolsOffGroups(chat)} onSelect={onSelect} />);
      await user.click(screen.getByRole("button", { name: "Provider and model" }));
      const option = await screen.findByRole("option", { name: gemini.displayName });
      if (selectable) {
        await user.click(option);
        expect(onSelect).toHaveBeenCalledWith({
          providerInstanceId: providerA,
          modelId: gemini.id,
        });
      } else {
        expect(option).toBeDisabled();
        expect(option.title).toMatch(/Gemini.*OpenAI-compatible.*Chat Completions/);
      }
    },
  );

  it("shows a compact Chat only badge instead of repeating tool-call warnings", async () => {
    const user = userEvent.setup();
    const longReason =
      "Tool calling has not been verified for this model. Run a capability check before using it for tool work.";
    const codeGroups = buildModelPickerGroups({
      instances: [instance("opencode", providerA, "Local OpenCode")],
      observedByInstance: new Map([
        [
          providerA,
          observation(providerA, [
            {
              id: modelOne,
              displayName: "Model One",
              source: "discovered",
              verification: "unverified",
              reasoning: "unavailable",
              inputModalities: ["text"],
              options: [],
            } as unknown as ProviderModel,
          ]),
        ],
      ]),
      mode: "code",
    });
    expect(codeGroups[0]?.sections.some((section) => section.id === "chat-and-analysis-only")).toBe(
      true,
    );

    render(<ComposerModelPicker groups={codeGroups} onSelect={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    expect(await screen.findByText("Chat only")).toBeVisible();
    expect(screen.queryByText(longReason)).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Model One" })).toHaveAttribute("title", longReason);
  });

  it("splits one provider's models by the catalog each came from, and filters to one", async () => {
    const user = userEvent.setup();
    render(<ComposerModelPicker groups={routerGroups()} onSelect={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const menu = await screen.findByRole("dialog", { name: "Choose provider and model" });
    expect(
      within(menu)
        .getAllByRole("group")
        .map((group) => group.getAttribute("aria-label")),
    ).toEqual(["Catalogs", "Alibaba", "Anthropic"]);
    expect(
      within(within(menu).getByRole("group", { name: "Alibaba" }))
        .getAllByRole("option")
        .map((option) => option.getAttribute("aria-label")),
    ).toEqual(["Qwen3 14B"]);

    await user.click(within(menu).getByRole("button", { name: "Anthropic", pressed: false }));
    expect(within(menu).queryByRole("option", { name: "Qwen3 14B" })).not.toBeInTheDocument();
    expect(within(menu).getByRole("option", { name: "Claude Sonnet" })).toBeVisible();
    expect(within(menu).queryByRole("group", { name: "Anthropic" })).not.toBeInTheDocument();

    await user.click(within(menu).getByRole("button", { name: "All", pressed: false }));
    expect(within(menu).getByRole("option", { name: "Qwen3 14B" })).toBeVisible();
  });

  it("finds models by the catalog that serves them even when the model name never says it", async () => {
    const user = userEvent.setup();
    render(<ComposerModelPicker groups={routerGroups()} onSelect={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const menu = await screen.findByRole("dialog", { name: "Choose provider and model" });
    await user.type(within(menu).getByRole("searchbox", { name: "Search models" }), "alibaba");

    expect(
      within(within(menu).getByRole("listbox", { name: "Models" }))
        .getAllByRole("option")
        .map((option) => option.getAttribute("aria-label")),
    ).toEqual(["Qwen3 14B"]);
    expect(within(menu).getByRole("option", { name: "Qwen3 14B" })).toHaveTextContent(
      "Local OpenCode · Alibaba",
    );
    expect(within(menu).queryByRole("button", { name: "All" })).not.toBeInTheDocument();
  });

  it("clears a search from its grey control or from the no-match line", async () => {
    const user = userEvent.setup();
    render(<ComposerModelPicker groups={routerGroups()} onSelect={vi.fn()} />);

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const menu = await screen.findByRole("dialog", { name: "Choose provider and model" });
    const search = within(menu).getByRole("searchbox", { name: "Search models" });
    expect(within(menu).queryByRole("button", { name: "Clear search" })).not.toBeInTheDocument();

    await user.type(search, "zzq");
    expect(within(menu).getByText(/^No models match\./)).toHaveTextContent(
      "No models match. Clear search",
    );
    const clears = within(menu).getAllByRole("button", { name: "Clear search" });
    expect(clears).toHaveLength(2);

    await user.click(clears[1]!);
    expect(search).toHaveValue("");
    expect(search).toHaveFocus();
    expect(within(menu).queryByRole("button", { name: "Clear search" })).not.toBeInTheDocument();

    await user.type(search, "qwen");
    await user.click(within(menu).getByRole("button", { name: "Clear search" }));
    expect(search).toHaveValue("");
  });

  it("names the chosen reasoning level on its row and chooses another from the row's menu", async () => {
    const user = userEvent.setup();
    const onModelOptionChange = vi.fn();
    render(
      <ComposerModelPicker
        groups={groups()}
        modelOptions={[
          {
            id: "effort",
            displayName: "Effort",
            values: ["low", "medium", "high"],
            value: "medium",
          },
        ]}
        onModelOptionChange={onModelOptionChange}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );

    expect(screen.getByRole("button", { name: "Provider and model" }).textContent).toBe(
      "Model One",
    );
    expect(screen.getByRole("button", { name: "Reasoning: Medium" })).toHaveTextContent("Medium");
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const effort = await screen.findByRole("group", { name: "Effort" });
    const levels = within(effort).getAllByRole("button");
    expect(levels.map((level) => level.textContent)).toEqual(["Default", "Low", "Medium", "High"]);
    expect(within(effort).getByRole("button", { name: "Medium" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const high = within(effort).getByRole("button", { name: "High" });
    await user.click(high);
    expect(onModelOptionChange).toHaveBeenLastCalledWith("effort", "high");
    expect(readLastModelChoice()).toEqual({ providerInstanceId: providerA, modelId: modelOne });
    // The chosen level shows at once, before the saved value comes back.
    expect(high).toHaveAttribute("aria-pressed", "true");

    // Default sends no level: the provider runs at its own default.
    const defaultButton = within(effort).getByRole("button", { name: "Default" });
    await user.click(defaultButton);
    expect(onModelOptionChange).toHaveBeenLastCalledWith("effort", undefined);
    expect(defaultButton).toHaveAttribute("aria-pressed", "true");
  });

  it("names the level on a button of its own after the model, and has none for a model without levels", () => {
    const view = render(
      <ComposerModelPicker
        groups={groups()}
        modelOptions={[{ id: "effort", displayName: "Effort", values: ["low", "high"] }]}
        onModelOptionChange={vi.fn()}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );
    const model = screen.getByRole("button", { name: "Provider and model" });
    expect(model.textContent).toBe("Model One");
    // The menu's word for no level asked for, said the same on the button.
    const level = screen.getByRole("button", { name: "Reasoning: Default" });
    expect(model.compareDocumentPosition(level) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    view.unmount();

    render(
      <ComposerModelPicker
        groups={groups()}
        onModelOptionChange={vi.fn()}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );
    expect(screen.getByRole("button", { name: "Provider and model" }).textContent).toBe(
      "Model One",
    );
    expect(screen.queryByRole("button", { name: /^Reasoning/ })).not.toBeInTheDocument();
  });

  it("opens the model menu from the level's button with the keyboard on the level, and gives the keyboard back to it", async () => {
    const user = userEvent.setup();
    render(
      <ComposerModelPicker
        groups={groups()}
        modelOptions={[
          {
            id: "effort",
            displayName: "Effort",
            values: ["low", "medium", "high"],
            value: "medium",
          },
        ]}
        onModelOptionChange={vi.fn()}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );
    const level = screen.getByRole("button", { name: "Reasoning: Medium" });
    await user.click(level);
    const levels = await screen.findByRole("group", { name: "Effort" });
    await waitFor(() =>
      expect(within(levels).getByRole("button", { name: "Medium" })).toHaveFocus(),
    );
    expect(level).toHaveAttribute("aria-expanded", "true");

    await user.keyboard("{Escape}");
    await waitFor(() => expect(level).toHaveFocus());
    expect(level).toHaveAttribute("aria-expanded", "false");
  });

  it("names a level it cannot set after the model, with no button for it", () => {
    render(
      <ComposerModelPicker
        groups={groups()}
        modelOptions={[
          { id: "effort", displayName: "Effort", values: ["low", "high"], value: "high" },
        ]}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );
    expect(screen.getByRole("button", { name: "Provider and model" }).textContent).toBe(
      "Model One · High",
    );
    expect(screen.queryByRole("button", { name: /^Reasoning/ })).not.toBeInTheDocument();
  });

  it("spells out a provider's extra-high level instead of capitalising its id", async () => {
    const user = userEvent.setup();
    render(
      <ComposerModelPicker
        groups={groups()}
        modelOptions={[
          { id: "effort", displayName: "Effort", values: ["high", "xhigh"], value: "xhigh" },
        ]}
        onModelOptionChange={vi.fn()}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const effort = await screen.findByRole("group", { name: "Effort" });
    expect(within(effort).getByRole("button", { name: "Extra high" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("keeps every level available in one menu when the buttons would wrap", async () => {
    const user = userEvent.setup();
    const choose = vi.fn();
    const width = vi
      .spyOn(HTMLElement.prototype, "scrollWidth", "get")
      .mockImplementation(function (this: HTMLElement) {
        return this.classList.contains("composer-model-picker__effort-segments") ? 375 : 0;
      });
    try {
      render(
        <ComposerModelPicker
          groups={groups()}
          modelOptions={[
            {
              id: "effort",
              displayName: "Reasoning",
              values: ["low", "medium", "high", "xhigh", "max", "ultra"],
              value: "high",
            },
          ]}
          onModelOptionChange={choose}
          onSelect={vi.fn()}
          selectedModelId={modelOne}
          selectedProviderInstanceId={providerA}
        />,
      );
      await user.click(screen.getByRole("button", { name: "Provider and model" }));
      // The strip's own level button stands beside the menu's: this is the menu's.
      const trigger = await within(await screen.findByRole("dialog")).findByRole("button", {
        name: "Reasoning: High",
      });
      expect(screen.queryByRole("group", { name: "Reasoning" })).toBeNull();
      await user.click(trigger);
      expect(await screen.findAllByRole("menuitemradio")).toHaveLength(7);
      await user.click(screen.getByRole("menuitemradio", { name: "Extra high" }));
      expect(choose).toHaveBeenCalledWith("effort", "xhigh");
      expect(trigger).toHaveAccessibleName("Reasoning: Extra high");
    } finally {
      width.mockRestore();
    }
  });

  it("reads the chosen level from the thread's stored effort", async () => {
    const user = userEvent.setup();
    const renderView = (effortValue: string) =>
      render(
        <ComposerModelPicker
          groups={groups()}
          modelOptions={[
            {
              id: "effort",
              displayName: "Effort",
              values: ["low", "medium", "high"],
              value: effortValue,
            },
          ]}
          onModelOptionChange={vi.fn()}
          onSelect={vi.fn()}
          selectedModelId={modelOne}
          selectedProviderInstanceId={providerA}
        />,
      );

    const { unmount } = renderView("high");
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    expect(
      within(screen.getByRole("group", { name: "Effort" })).getByRole("button", { name: "High" }),
    ).toHaveAttribute("aria-pressed", "true");
    unmount();
    renderView("medium");
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    expect(
      within(screen.getByRole("group", { name: "Effort" })).getByRole("button", { name: "Medium" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("keeps explicitly chosen models in Recent across picker remounts", async () => {
    const user = userEvent.setup();
    const props = {
      groups: groups(),
      onSelect: vi.fn(),
      selectedProviderInstanceId: providerA,
      selectedModelId: modelOne,
    };
    const view = render(<ComposerModelPicker {...props} />);
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await user.click(screen.getByRole("option", { name: "Recent" }));
    expect(screen.getByRole("status")).toHaveTextContent("Models you choose appear here.");
    await user.click(screen.getByRole("option", { name: "Local OpenCode" }));
    await user.click(screen.getByRole("option", { name: "Model Two" }));
    view.unmount();
    render(<ComposerModelPicker {...props} />);
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await user.click(screen.getByRole("option", { name: "Recent" }));
    const models = within(screen.getByRole("listbox", { name: "Models" }));
    expect(models.getByRole("option", { name: "Model Two" })).toHaveTextContent("Local OpenCode");
    expect(models.getByRole("option", { name: "Model Two" })).toHaveAccessibleDescription(
      "Local OpenCode",
    );
    expect(models.queryByRole("option", { name: "Model One" })).toBeNull();
  });

  it("lets a keyboard user move from search through models and select without sending", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ComposerModelPicker
        groups={groups()}
        onSelect={onSelect}
        selectedProviderInstanceId={providerA}
        selectedModelId={modelOne}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await user.click(screen.getByRole("searchbox", { name: "Search models" }));
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: "Model One" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: "Model Two" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith({ providerInstanceId: providerA, modelId: modelTwo });
    expect(screen.getByRole("searchbox", { name: "Search models" })).toBeVisible();
  });

  it("shows no reasoning control and no sentence in its place for a model with no levels", async () => {
    const user = userEvent.setup();
    render(
      <ComposerModelPicker
        groups={groups()}
        modelOptions={[{ id: "service-tier", displayName: "Service tier", values: ["fast"] }]}
        onModelOptionChange={vi.fn()}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const settings = await screen.findByRole("group", { name: "Model settings" });
    expect(within(settings).getByRole("switch", { name: "Fast mode" })).toBeVisible();
    expect(within(settings).queryByRole("button")).toBeNull();
    expect(screen.queryByText(/no reasoning levels/i)).toBeNull();
  });

  it("toggles Fast mode from an inline switch in the footer and reflects the change at once", async () => {
    const user = userEvent.setup();
    const onModelOptionChange = vi.fn();
    render(
      <ComposerModelPicker
        groups={groups()}
        modelOptions={[{ id: "service-tier", displayName: "Service tier", values: ["fast"] }]}
        onModelOptionChange={onModelOptionChange}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const tier = await screen.findByRole("group", { name: "Service tier" });
    const toggle = within(tier).getByRole("switch", { name: "Fast mode" });
    expect(toggle).toHaveAttribute("aria-checked", "false");
    await user.click(toggle);
    expect(onModelOptionChange).toHaveBeenLastCalledWith("service-tier", "fast");
    expect(toggle).toHaveAttribute("aria-checked", "true");
    await user.click(toggle);
    expect(onModelOptionChange).toHaveBeenLastCalledWith("service-tier", undefined);
    expect(toggle).toHaveAttribute("aria-checked", "false");
  });

  it("offers a tier that is not a faster one as a named choice, not as the Fast mode switch", async () => {
    const user = userEvent.setup();
    const onModelOptionChange = vi.fn();
    render(
      <ComposerModelPicker
        groups={groups()}
        modelOptions={[{ id: "service-tier", displayName: "Service tier", values: ["flex"] }]}
        onModelOptionChange={onModelOptionChange}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    // A switch here read "Flex" as if it were the faster tier.
    expect(screen.queryByRole("switch")).toBeNull();
    await user.click(await screen.findByRole("button", { name: "Service tier: Standard" }));
    await user.click(await screen.findByRole("menuitemradio", { name: "Flex" }));
    expect(onModelOptionChange).toHaveBeenLastCalledWith("service-tier", "flex");
  });

  it("leaves the settings footer out for a model with no settings", async () => {
    const user = userEvent.setup();
    render(
      <ComposerModelPicker
        groups={groups()}
        onModelOptionChange={vi.fn()}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await screen.findByRole("listbox", { name: "Models" });
    expect(screen.queryByRole("group", { name: "Model settings" })).toBeNull();
    expect(screen.queryByText(/no faster tier/i)).toBeNull();
  });
});

describe("ComposerModelPicker shortcuts and long lists", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("shows the first rows, numbers them, and reveals the rest behind Show more", async () => {
    const user = userEvent.setup();
    render(
      <ComposerModelPicker
        groups={longGroups(12)}
        onSelect={vi.fn()}
        selectedModelId={decodeProviderModelId("long-1")}
        selectedProviderInstanceId={providerA}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const list = await screen.findByRole("listbox", { name: "Models" });
    expect(within(list).getAllByRole("option")).toHaveLength(5);
    const hints = Array.from(list.querySelectorAll("kbd")).map((hint) => hint.textContent);
    expect(hints).toEqual(["⌘1", "⌘2", "⌘3", "⌘4", "⌘5"]);

    await user.click(within(list).getByRole("button", { name: "Show 7 more models" }));
    expect(within(list).getAllByRole("option")).toHaveLength(12);
    // Only nine rows carry a digit.
    expect(list.querySelectorAll("kbd")).toHaveLength(9);
    expect(
      within(list).queryByRole("button", { name: /Show .* more models?/ }),
    ).not.toBeInTheDocument();
    await waitFor(() =>
      expect(within(list).getByRole("option", { name: "Model 6" })).toHaveFocus(),
    );
  });

  it("chooses the numbered row with command and a digit only while the picker is open", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <ComposerModelPicker
        groups={longGroups(12)}
        onSelect={onSelect}
        selectedModelId={decodeProviderModelId("long-1")}
        selectedProviderInstanceId={providerA}
      />,
    );
    await user.keyboard("{Meta>}2{/Meta}");
    expect(onSelect).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await screen.findByRole("listbox", { name: "Models" });
    await user.keyboard("{Meta>}3{/Meta}");
    expect(onSelect).toHaveBeenCalledExactlyOnceWith({
      providerInstanceId: providerA,
      modelId: decodeProviderModelId("long-3"),
    });
  });

  it("marks the chosen model with a check before its digit hint and no fill", async () => {
    const user = userEvent.setup();
    render(
      <ComposerModelPicker
        groups={longGroups(12)}
        onSelect={vi.fn()}
        selectedModelId={decodeProviderModelId("long-2")}
        selectedProviderInstanceId={providerA}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const list = await screen.findByRole("listbox", { name: "Models" });
    const chosen = within(list).getByRole("option", { name: "Model 2" });
    expect(chosen.querySelector(".composer-model-picker__model-check")).not.toBeNull();
    expect(chosen.querySelector("kbd")?.previousElementSibling).toBe(
      chosen.querySelector(".composer-model-picker__model-check"),
    );
    expect(list.querySelectorAll(".composer-model-picker__model-check")).toHaveLength(1);
    expect(chosen.parentElement).toHaveAttribute("data-chosen", "true");
    // A fill means only that the pointer or keyboard is on a row; no rule
    // paints the chosen row at rest.
    const sheets = ["../styles.css", "./composer-model-picker.css"].map((path) =>
      readFileSync(new URL(path, import.meta.url), "utf8"),
    );
    for (const css of sheets) {
      expect(css).not.toMatch(/\[data-chosen[^{]*\{[^}]*background/);
      expect(css).not.toMatch(/__row--selected/);
    }
  });

  it("keeps the chosen model visible on opening and when the selection changes", async () => {
    // The list shows five rows. The chosen model is the last of twelve.
    const rowHeight = 32;
    const listHeight = rowHeight * 5;
    const box = (top: number, height: number) =>
      DOMRect.fromRect({ x: 0, y: top, width: 300, height });
    const measure = vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        const list = this.closest<HTMLElement>('[role="listbox"][aria-label="Models"]');
        if (list === this) return box(0, listHeight);
        if (list === null || !this.classList.contains("composer-model-picker__row"))
          return box(0, 0);
        const rows = Array.from(list.querySelectorAll(".composer-model-picker__row"));
        return box(rows.indexOf(this) * rowHeight - list.scrollTop, rowHeight);
      });
    try {
      const user = userEvent.setup();
      const picker = (id: string) => (
        <ComposerModelPicker
          groups={longGroups(12)}
          onSelect={vi.fn()}
          selectedModelId={decodeProviderModelId(id)}
          selectedProviderInstanceId={providerA}
        />
      );
      const { rerender } = render(picker("long-12"));
      await user.click(screen.getByRole("button", { name: "Provider and model" }));
      const list = await screen.findByRole("listbox", { name: "Models" });
      const expectVisible = (name: string) =>
        waitFor(() => {
          const row = within(list).getByRole("option", { name }).parentElement;
          if (row === null) throw new Error("The chosen model has no row.");
          const rowBox = row.getBoundingClientRect();
          const listBox = list.getBoundingClientRect();
          expect(rowBox.top).toBeGreaterThanOrEqual(listBox.top);
          expect(rowBox.bottom).toBeLessThanOrEqual(listBox.bottom);
        });
      await expectVisible("Model 12");
      rerender(picker("long-1"));
      await expectVisible("Model 1");
    } finally {
      measure.mockRestore();
    }
  });

  it("fits the longest short provider list and keeps that space while searching across providers", async () => {
    const user = userEvent.setup();
    render(<ComposerModelPicker groups={groups()} onSelect={vi.fn()} menuSide="bottom" />);
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const menu = await screen.findByRole("dialog", { name: "Choose provider and model" });
    expect(menu).toHaveClass("composer-model-picker__menu--rows-2");
    await user.type(within(menu).getByRole("searchbox"), "three");
    expect(within(menu).getByRole("option", { name: "Model Three" })).toBeVisible();
    expect(menu).toHaveClass("composer-model-picker__menu--rows-2");
  });

  it("keeps a stable catalog frame and scrolls the rail and the list inside it", () => {
    // The path is a variable, as where the chosen row's test reads the
    // sheets: written inside `new URL`, reading the file threw in this suite.
    const sheets = ["../styles.css", "./composer-model-picker.css"];
    const css = sheets
      .map((sheet) => readFileSync(new URL(sheet, import.meta.url), "utf8"))
      .join("\n");
    const rule = (selector: string) => {
      const at = css.indexOf(`\n${selector} {`);
      return at === -1 ? "" : css.slice(at, css.indexOf("}", at));
    };
    // The standard frame yields to the window.
    const frame = rule(".composer-model-picker__menu");
    expect(frame).toContain(
      "\n  height: min(352px, calc(100dvh - 24px), var(--available-height, 352px));",
    );
    expect(frame).not.toMatch(/min-height|max-height/);
    expect(rule(".composer-model-picker__rail")).toContain("overflow-y: auto;");
    expect(rule(".composer-model-picker__models")).toContain("overflow: auto;");
  });

  it("writes the search's and a helper's model search's placeholder in the shared hint ink", () => {
    // Paths as variables, as above: written inside `new URL` the read threw.
    const sheets = ["./composer-model-picker.css", "../composer/subagent-model.css"];
    for (const sheet of sheets) {
      const css = readFileSync(new URL(sheet, import.meta.url), "utf8");
      const placeholder = css.slice(css.indexOf("::placeholder {"));
      expect(placeholder.slice(0, placeholder.indexOf("}"))).toContain(
        "color: var(--oct-field-hint, var(--octant-text-muted));",
      );
    }
  });

  it("closes a setting's menu on Escape and leaves the picker open", async () => {
    const user = userEvent.setup();
    render(
      <ComposerModelPicker
        groups={groups()}
        modelOptions={[
          {
            id: "verbosity",
            displayName: "Verbosity",
            values: ["low", "medium", "high"],
            value: "medium",
          },
        ]}
        onModelOptionChange={vi.fn()}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    await user.click(await screen.findByRole("button", { name: "Verbosity: Medium" }));
    expect(await screen.findAllByRole("menuitemradio")).not.toHaveLength(0);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menuitemradio")).not.toBeInTheDocument());
    expect(screen.getByRole("listbox", { name: "Models" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Verbosity: Medium" })).toBeVisible();
  });

  it("places a borderless search header at the top of the model picker", async () => {
    const user = userEvent.setup();
    render(
      <ComposerModelPicker
        groups={longGroups(12)}
        onSelect={vi.fn()}
        selectedModelId={decodeProviderModelId("long-1")}
        selectedProviderInstanceId={providerA}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const search = await screen.findByRole("searchbox", { name: "Search models" });
    const label = search.closest("label");
    expect(label).toHaveClass("composer-model-picker__search");
    expect(label).not.toHaveClass("octant-popover-search");
  });

  it("lists Default and all six reasoning levels inline in the effort control", async () => {
    const user = userEvent.setup();
    render(
      <ComposerModelPicker
        groups={groups()}
        modelOptions={[
          {
            id: "effort",
            displayName: "Effort",
            values: ["low", "medium", "high", "xhigh", "max", "ultra"],
            value: "high",
          },
        ]}
        onModelOptionChange={vi.fn()}
        onSelect={vi.fn()}
        selectedModelId={modelOne}
        selectedProviderInstanceId={providerA}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const effort = await screen.findByRole("group", { name: "Effort" });
    expect(
      within(effort)
        .getAllByRole("button")
        .map((level) => level.textContent),
    ).toEqual(["Default", "Low", "Medium", "High", "Extra high", "Max", "Ultra"]);
    expect(within(effort).getByRole("button", { name: "High" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("sends a typed letter to the search field from anywhere in the picker", async () => {
    const user = userEvent.setup();
    render(
      <ComposerModelPicker
        groups={longGroups(12)}
        onSelect={vi.fn()}
        selectedModelId={decodeProviderModelId("long-1")}
        selectedProviderInstanceId={providerA}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const list = await screen.findByRole("listbox", { name: "Models" });
    within(list).getAllByRole("option")[1]?.focus();
    await user.keyboard("l1");
    const search = screen.getByRole("searchbox", { name: "Search models" });
    expect(search).toHaveFocus();
    expect(search).toHaveValue("l1");
    // A search lists every match without a fold.
    expect(
      within(list).queryByRole("button", { name: /Show .* more models?/ }),
    ).not.toBeInTheDocument();
  });

  it("walks the rows with the arrows and returns to the search field from the first", async () => {
    const user = userEvent.setup();
    render(
      <ComposerModelPicker
        groups={longGroups(12)}
        onSelect={vi.fn()}
        selectedModelId={decodeProviderModelId("long-1")}
        selectedProviderInstanceId={providerA}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const search = await screen.findByRole("searchbox", { name: "Search models" });
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("option", { name: "Model 1" })).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(search).toHaveFocus();
  });

  it("keeps the same rows beneath the list on every tab and after Show more", async () => {
    const user = userEvent.setup();
    render(
      <ComposerModelPicker
        groups={longGroups(12)}
        modelOptions={[
          { id: "effort", displayName: "Effort", values: ["low", "high"] },
          { id: "service-tier", displayName: "Service tier", values: ["fast"] },
        ]}
        onModelOptionChange={vi.fn()}
        onSelect={vi.fn()}
        selectedModelId={decodeProviderModelId("long-1")}
        selectedProviderInstanceId={providerA}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const menu = await screen.findByRole("dialog", { name: "Choose provider and model" });
    const settings = () => within(menu).getByRole("group", { name: "Model settings" });
    const before = settings();
    for (const tab of ["Favorites", "Recent", "Local OpenCode"]) {
      await user.click(within(menu).getByRole("option", { name: tab }));
      expect(settings()).toBe(before);
      expect(within(before).getByRole("group", { name: "Effort" })).toBeVisible();
      expect(within(before).getByRole("group", { name: "Service tier" })).toBeVisible();
    }
    await user.click(within(menu).getByRole("button", { name: "Show 7 more models" }));
    expect(settings()).toBe(before);
  });
});

function longGroups(count: number) {
  const instances = [instance("opencode", providerA, "Local OpenCode")];
  const models = Array.from({ length: count }, (_, index) =>
    model(decodeProviderModelId(`long-${index + 1}`), `Model ${index + 1}`),
  );
  return buildModelPickerGroups({
    instances,
    observedByInstance: new Map([[providerA, observation(providerA, models)]]),
    mode: "chat",
  });
}

/** A host that last saw the first account out of its five-hour window and the second with room. */
function usageClient(): ProviderUsageLimitsClient {
  const observedAt = new Date().toISOString();
  const resetsAt = new Date(Date.now() + 3 * 60 * 60_000 + 30_000).toISOString();
  const entry = (id: typeof providerA, status: "allowed" | "exhausted", utilization: number) => ({
    providerInstanceId: id,
    status: "available",
    source: "provider-runtime",
    observedAt,
    limits: {
      providerInstanceId: id,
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
        {
          window: "five_hour",
          status,
          utilization,
          observedAt,
          ...(status === "exhausted" ? { resetsAt } : {}),
        },
      ],
    },
  });
  const snapshot = {
    version: 1,
    refreshedAt: observedAt,
    entries: [entry(providerA, "exhausted", 1), entry(providerB, "allowed", 0.2)],
  };
  return { list: vi.fn(async () => snapshot) } as unknown as ProviderUsageLimitsClient;
}

function groups(options?: { readonly degraded?: boolean }) {
  const instances = [
    instance("opencode", providerA, "Local OpenCode"),
    instance("claude", providerB, "Remote Claude"),
  ];
  const observedByInstance = new Map<
    ReturnType<typeof decodeProviderInstanceId>,
    ProviderObservedState
  >([
    [
      providerA,
      observation(providerA, [model(modelOne, "Model One"), model(modelTwo, "Model Two")], {
        readiness: options?.degraded === true ? "degraded" : "ready",
      }),
    ],
    [providerB, observation(providerB, [model(modelThree, "Model Three")])],
  ]);
  return buildModelPickerGroups({
    instances,
    observedByInstance,
    mode: "chat",
  });
}

function instance(
  driverKind: "opencode" | "claude",
  id: ReturnType<typeof decodeProviderInstanceId>,
  displayName: string,
): ProviderInstance {
  return decodeProviderInstance({
    id,
    displayName,
    driverKind,
    configuration:
      driverKind === "opencode"
        ? { kind: "opencode-cli", binaryPath: "/opt/homebrew/bin/opencode" }
        : {
            kind: "claude-agent-sdk",
            binaryPath: "/opt/homebrew/bin/claude",
            authentication: "subscription",
          },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as never,
    createdAt: "2026-07-14T10:00:00.000Z" as never,
    updatedAt: "2026-07-14T10:00:00.000Z" as never,
  });
}

function model(id: ReturnType<typeof decodeProviderModelId>, displayName: string): ProviderModel {
  return {
    id,
    displayName,
    source: "discovered",
    verification: "verified",
    reasoning: "unavailable",
    inputModalities: ["text"],
    options: [],
  };
}

function observation(
  instanceId: ReturnType<typeof decodeProviderInstanceId>,
  models: ReadonlyArray<ProviderModel>,
  patch: Partial<ProviderObservedState> = {},
): ProviderObservedState {
  return {
    instanceId,
    readiness: "ready",
    processState: "running",
    models,
    capabilities: {
      streaming: "supported",
      resume: "unavailable",
      interruption: "supported",
      approvals: "supported",
      userQuestions: "supported",
      reasoning: "unavailable",
      usage: "supported",
      toolActivity: "supported",
      fileChanges: "unavailable",
      diffs: "unavailable",
      taskProgress: "supported",
      nativeChildAgents: "unavailable",
      harnessAutoReview: "unsupported",
      nativeAttachments: "unavailable",
      nativeWebResearch: "unavailable",
      appManagedTools: "supported",
      citations: "unavailable",
    },
    observedAt: "2026-07-14T10:00:00.000Z" as never,
    lastSuccessfulProbeAt: "2026-07-14T10:00:00.000Z" as never,
    ...patch,
  } as ProviderObservedState;
}

function routerGroups() {
  return buildModelPickerGroups({
    instances: [instance("opencode", providerA, "Local OpenCode")],
    observedByInstance: new Map([
      [
        providerA,
        observation(providerA, [
          model(decodeProviderModelId("anthropic/claude-sonnet-4"), "Claude Sonnet"),
          model(decodeProviderModelId("alibaba/qwen3-14b"), "Qwen3 14B"),
          model(decodeProviderModelId("anthropic/claude-haiku-4"), "Claude Haiku"),
        ]),
      ],
    ]),
    mode: "chat",
  });
}

describe("ComposerModelPicker with the native harness", () => {
  it("sizes a short list of endpoint models to its rows and their note", async () => {
    const user = userEvent.setup();
    const endpoint = decodeProviderInstanceId("80000000-0000-4000-8000-0000000000b3");
    const railGroups = buildModelPickerGroups({
      instances: [endpointInstance("openai-compatible", endpoint, "My OpenAI key")],
      observedByInstance: new Map<
        ReturnType<typeof decodeProviderInstanceId>,
        ProviderObservedState
      >([
        [
          endpoint,
          observation(endpoint, [
            model(decodeProviderModelId("large"), "Large"),
            model(decodeProviderModelId("small"), "Small"),
            model(decodeProviderModelId("code"), "Code"),
          ]),
        ],
      ]),
      mode: "chat",
    });
    render(<ComposerModelPicker groups={railGroups} onSelect={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const menu = await screen.findByRole("dialog", { name: "Choose provider and model" });
    expect(menu).toHaveClass(
      "composer-model-picker__menu--short",
      "composer-model-picker__menu--rows-3",
      "composer-model-picker__menu--short-with-note",
    );
  });

  it("shows every harness endpoint under one Octant entry and still selects the real endpoint", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const endpointA = decodeProviderInstanceId("80000000-0000-4000-8000-0000000000b1");
    const endpointB = decodeProviderInstanceId("80000000-0000-4000-8000-0000000000b2");
    const railGroups = buildModelPickerGroups({
      instances: [
        instance("opencode", providerA, "Local OpenCode"),
        endpointInstance("openai-compatible", endpointA, "My OpenAI key"),
        endpointInstance("anthropic-compatible", endpointB, "My Anthropic key"),
      ],
      observedByInstance: new Map<
        ReturnType<typeof decodeProviderInstanceId>,
        ProviderObservedState
      >([
        [providerA, observation(providerA, [model(modelOne, "Model One")])],
        [endpointA, observation(endpointA, [model(decodeProviderModelId("gpt-x"), "GPT X")])],
        [endpointB, observation(endpointB, [model(decodeProviderModelId("claude-y"), "Claude Y")])],
      ]),
      mode: "chat",
    });
    render(<ComposerModelPicker groups={railGroups} onSelect={onSelect} />);
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    const rail = await screen.findByRole("listbox", { name: "Providers" });
    expect(
      within(rail)
        .getAllByRole("option")
        .map((item) => item.getAttribute("aria-label")),
    ).toEqual(["Favorites", "Recent", "Local OpenCode", "Octant"]);
    await user.click(within(rail).getByRole("option", { name: "Octant" }));
    const menu = screen.getByRole("dialog", { name: "Choose provider and model" });
    expect(within(menu).getByRole("option", { name: "GPT X" })).toBeVisible();
    expect(within(menu).getByRole("group", { name: "My OpenAI key" })).toBeVisible();
    expect(within(menu).getByRole("group", { name: "My Anthropic key" })).toBeVisible();
    await user.click(within(menu).getByRole("option", { name: "Claude Y" }));
    expect(onSelect).toHaveBeenCalledWith({
      providerInstanceId: endpointB,
      modelId: decodeProviderModelId("claude-y"),
    });
  });
});

describe("ComposerModelPicker tool verification", () => {
  const endpoint = decodeProviderInstanceId("80000000-0000-4000-8000-0000000000b3");
  const gpt = decodeProviderModelId("gpt-x");
  const toolsOff = {
    capabilities: { ...observation(endpoint, []).capabilities, appManagedTools: "unsupported" },
  } as Partial<ProviderObservedState>;

  function codeGroupsFor(verified: ReadonlyArray<typeof gpt> = []) {
    return buildModelPickerGroups({
      instances: [endpointInstance("openai-compatible", endpoint, "My OpenAI key")],
      observedByInstance: new Map([
        [
          endpoint,
          observation(endpoint, [model(gpt, "GPT X")], {
            ...toolsOff,
            ...(verified.length === 0 ? {} : { verifiedToolModelIds: verified }),
          }),
        ],
      ]),
      mode: "code",
    });
  }

  it("lets a person verify tools on a Chat-only endpoint model straight from the picker", async () => {
    const user = userEvent.setup();
    const verify = vi.fn(async () => "supported" as const);
    render(
      <ModelToolVerificationContext.Provider value={verify}>
        <ComposerModelPicker groups={codeGroupsFor()} onSelect={vi.fn()} />
      </ModelToolVerificationContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    expect(await screen.findByText("Chat only")).toBeVisible();

    await user.click(
      screen.getByRole("button", { name: "Verify tools for GPT X (My OpenAI key)" }),
    );

    expect(verify).toHaveBeenCalledWith(endpoint, gpt);
    expect(await screen.findByText("Tools verified.")).toBeVisible();
  });

  it("offers a verified endpoint model as tool-capable with nothing left to verify", async () => {
    const user = userEvent.setup();
    render(
      <ModelToolVerificationContext.Provider value={vi.fn()}>
        <ComposerModelPicker groups={codeGroupsFor([gpt])} onSelect={vi.fn()} />
      </ModelToolVerificationContext.Provider>,
    );
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    expect(screen.getByRole("option", { name: "GPT X" })).toBeEnabled();
    expect(screen.queryByText("Chat only")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Verify tools/ })).not.toBeInTheDocument();
  });

  it("leaves the action out where no provider authority can run it", async () => {
    const user = userEvent.setup();
    render(<ComposerModelPicker groups={codeGroupsFor()} onSelect={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Provider and model" }));
    expect(await screen.findByText("Chat only")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Verify tools/ })).not.toBeInTheDocument();
  });
});

function endpointInstance(
  driverKind: "openai-compatible" | "anthropic-compatible",
  id: ReturnType<typeof decodeProviderInstanceId>,
  displayName: string,
): ProviderInstance {
  return {
    id,
    displayName,
    driverKind,
    configuration:
      driverKind === "openai-compatible"
        ? {
            kind: "openai-compatible-http",
            baseUrl: "https://gateway.example/v1/",
            authentication: "none",
            protocol: "responses",
            manualModelIds: [],
          }
        : {
            kind: "anthropic-compatible-http",
            baseUrl: "https://anthropic.example/v1/",
            authentication: "none",
            protocol: "messages",
            manualModelIds: [],
          },
    enabled: true,
    environmentPolicy: "inherit-host",
    version: 1 as never,
    createdAt: "2026-07-14T10:00:00.000Z" as never,
    updatedAt: "2026-07-14T10:00:00.000Z" as never,
  } as ProviderInstance;
}

function fusionGroups() {
  const source = groups();
  const first = source[0];
  const entry = first?.sections[0]?.models[0];
  if (first === undefined || entry === undefined) throw new Error("Expected picker fixture");
  const pairings = [
    { id: "pair-a", lead: "Frontier A", sidekick: "SWE Medium" },
    { id: "pair-b", lead: "Frontier B", sidekick: "SWE Medium" },
    { id: "pair-c", lead: "Frontier A", sidekick: "Luna High" },
    { id: "pair-d", lead: "Frontier B", sidekick: "Luna High" },
  ].map((pair) => ({
    ...entry,
    model: {
      ...entry.model,
      id: decodeProviderModelId(pair.id),
      displayName: `Fusion (${pair.lead} + ${pair.sidekick})`,
      configuration: {
        family: "Fusion",
        choices: [
          { id: "lead", displayName: "Lead", value: pair.lead },
          { id: "sidekick", displayName: "Sidekick", value: pair.sidekick },
        ] as const,
      },
      options: [
        {
          id: "thought_level",
          displayName: "Thinking",
          kind: "selection" as const,
          values: ["low", "high"] as const,
        },
        {
          id: "speed",
          displayName: "Speed",
          kind: "selection" as const,
          values: ["standard", "fast"] as const,
        },
      ],
    },
  }));
  return [
    { ...first, sections: first.sections.map((section) => ({ ...section, models: pairings })) },
  ];
}
