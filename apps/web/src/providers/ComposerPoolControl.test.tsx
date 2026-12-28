import type { MultiModelPool } from "@octant/contracts/multi-model-pool";
import type { ProviderInstanceId, ProviderModelId } from "@octant/contracts/providers";
import type { HostId } from "@octant/contracts/shell";
import type { ComposerPoolModel } from "@octant/domain/composer-pool-policy";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ComposerPoolControl } from "./ComposerPoolControl";

const hostId = "local" as HostId;
const openAiInstanceId = "80000000-0000-4000-8000-000000000010" as ProviderInstanceId;
const anthropicInstanceId = "80000000-0000-4000-8000-000000000020" as ProviderInstanceId;

function candidate(modelId: string, providerInstanceId = openAiInstanceId) {
  return {
    hostId,
    providerInstanceId,
    modelId: modelId as ProviderModelId,
  };
}

function readyModel(overrides: Partial<Extract<ComposerPoolModel, { kind: "ready" }>> = {}) {
  return {
    kind: "ready",
    candidates: [
      {
        candidate: candidate("gpt-5.2"),
        providerName: "OpenAI gateway",
        modelName: "GPT 5.2",
        selectable: true,
        requiresMixedVendor: false,
        isCurrent: true,
      },
      {
        candidate: candidate("gpt-5.2-mini"),
        providerName: "OpenAI gateway",
        modelName: "GPT 5.2 Mini",
        selectable: true,
        requiresMixedVendor: false,
        isCurrent: false,
      },
    ],
    mixedVendorRequired: false,
    ...overrides,
  } satisfies ComposerPoolModel;
}

describe("ComposerPoolControl", () => {
  it("turns a pool off from its switch and asks for the models when turned on", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn(async () => true);
    const activePool: MultiModelPool = {
      candidates: [candidate("gpt-5.2"), candidate("gpt-5.2-mini")],
      mixedVendorEnabled: true,
      fallbackAllowed: true,
      higherCostFallbackAllowed: false,
    } as MultiModelPool;
    const { rerender } = render(
      <ComposerPoolControl model={readyModel()} onApply={onApply} pool={activePool} />,
    );

    expect(screen.getByText("2 models share the turns")).toBeVisible();
    await user.click(screen.getByRole("switch", { name: "Multiple models" }));
    expect(onApply).toHaveBeenCalledWith(undefined);

    rerender(<ComposerPoolControl model={readyModel()} onApply={onApply} />);
    await user.click(screen.getByRole("switch", { name: "Multiple models" }));
    expect(await screen.findByRole("button", { name: "Apply pool" })).toBeVisible();
    expect(onApply).toHaveBeenCalledTimes(1);
  });

  it("shows the switch on while the editor it opened asks for the models, and off again on cancel", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn(async () => true);
    render(<ComposerPoolControl model={readyModel()} onApply={onApply} />);
    const toggle = screen.getByRole("switch", { name: "Multiple models" });
    expect(toggle).not.toBeChecked();

    await user.click(toggle);
    const editor = await screen.findByRole("dialog", { name: "Use multiple models" });
    expect(editor).toBeVisible();
    // What the person just chose, from the moment the editor opens.
    expect(screen.getByRole("switch", { name: "Multiple models" })).toBeChecked();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Use multiple models" })).toBeNull();
    expect(screen.getByRole("switch", { name: "Multiple models" })).not.toBeChecked();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("shows an honest loading state before eligible models arrive", () => {
    render(<ComposerPoolControl model={{ kind: "loading" }} onApply={vi.fn()} />);
    const trigger = screen.getByRole("button", { name: "Use multiple models" });
    expect(trigger).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(/loading eligible models/i);
  });

  it("shows the unavailable reason when Settings define no pool", () => {
    render(
      <ComposerPoolControl
        model={{
          kind: "unavailable",
          reason:
            "No agent-eligible models to pick from. Choose them in Settings › Providers & Models.",
        }}
        onApply={vi.fn()}
      />,
    );
    const trigger = screen.getByRole("button", { name: "Use multiple models" });
    expect(trigger).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(/no agent-eligible models/i);
    expect(screen.getByRole("status")).toHaveClass("composer-pool-control__visually-hidden");
  });

  it("enables a pool of two eligible models via keyboard and applies the narrowed pool", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn(async () => true);
    render(<ComposerPoolControl model={readyModel()} onApply={onApply} />);

    const trigger = screen.getByRole("button", { name: "Use multiple models" });
    expect(trigger).toHaveAttribute("aria-pressed", "false");
    trigger.focus();
    await user.keyboard("{Enter}");

    // Current route is pre-selected; the sibling is toggled by keyboard.
    const sibling = await screen.findByRole("checkbox", { name: "OpenAI gateway — GPT 5.2 Mini" });
    expect(screen.getByRole("checkbox", { name: "OpenAI gateway — GPT 5.2" })).toBeChecked();
    expect(sibling).not.toBeChecked();
    sibling.focus();
    await user.keyboard(" ");
    await user.click(screen.getByRole("button", { name: "Apply pool" }));

    expect(onApply).toHaveBeenCalledWith({
      candidates: [candidate("gpt-5.2"), candidate("gpt-5.2-mini")],
      mixedVendorEnabled: true,
      fallbackAllowed: true,
      higherCostFallbackAllowed: false,
    } satisfies MultiModelPool);
  });

  it("requires at least two selected models before a pool can be applied", async () => {
    const user = userEvent.setup();
    render(<ComposerPoolControl model={readyModel()} onApply={vi.fn(async () => true)} />);
    await user.click(screen.getByRole("button", { name: "Use multiple models" }));
    const apply = await screen.findByRole("button", { name: "Apply pool" });
    expect(apply).toBeDisabled();
    expect(apply).toHaveAccessibleDescription(/at least two/i);
  });

  it("filters the pool editor through the search box", async () => {
    const user = userEvent.setup();
    render(<ComposerPoolControl model={readyModel()} onApply={vi.fn(async () => true)} />);
    await user.click(screen.getByRole("button", { name: "Use multiple models" }));
    await user.type(await screen.findByRole("searchbox", { name: "Search models" }), "mini");
    expect(screen.queryByRole("checkbox", { name: "OpenAI gateway — GPT 5.2" })).toBeNull();
    expect(screen.getByRole("checkbox", { name: "OpenAI gateway — GPT 5.2 Mini" })).toBeVisible();
  });

  it("keeps ineligible models visible but not selectable, with the policy reason", async () => {
    const user = userEvent.setup();
    const model = readyModel({
      candidates: [
        ...readyModel().candidates,
        {
          candidate: candidate("model-gone"),
          providerName: "OpenAI gateway",
          modelName: "model-gone",
          selectable: false,
          unavailableReason: "Model is no longer listed by the provider.",
          requiresMixedVendor: false,
          isCurrent: false,
        },
      ],
    });
    render(<ComposerPoolControl model={model} onApply={vi.fn(async () => true)} />);
    await user.click(screen.getByRole("button", { name: "Use multiple models" }));
    const gone = await screen.findByRole("checkbox", { name: "OpenAI gateway — Model Gone" });
    expect(gone).toBeDisabled();
    expect(screen.getByText("Model is no longer listed by the provider.")).toBeVisible();
  });

  it("keeps cross-vendor models behind the separate explicit mixed-vendor opt-in", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn(async () => true);
    const model = readyModel({
      candidates: [
        ...readyModel().candidates,
        {
          candidate: candidate("claude-x", anthropicInstanceId),
          providerName: "Anthropic gateway",
          modelName: "Claude X",
          selectable: true,
          requiresMixedVendor: true,
          isCurrent: false,
        },
      ],
      mixedVendorRequired: true,
    });
    render(<ComposerPoolControl model={model} onApply={onApply} />);
    await user.click(screen.getByRole("button", { name: "Use multiple models" }));

    const crossVendor = await screen.findByRole("checkbox", {
      name: "Anthropic gateway — Claude X",
    });
    expect(crossVendor).toBeDisabled();
    const optIn = screen.getByRole("checkbox", { name: "Allow mixed-vendor routing" });
    expect(optIn).not.toBeChecked();
    expect(
      screen.getByText(/models from other vendors can receive this thread's context/i),
    ).toBeVisible();

    await user.click(optIn);
    expect(crossVendor).toBeEnabled();
    await user.click(crossVendor);
    await user.click(screen.getByRole("checkbox", { name: "OpenAI gateway — GPT 5.2 Mini" }));
    await user.click(screen.getByRole("button", { name: "Apply pool" }));
    expect(onApply).toHaveBeenCalledWith({
      candidates: [
        candidate("gpt-5.2"),
        candidate("gpt-5.2-mini"),
        candidate("claude-x", anthropicInstanceId),
      ],
      mixedVendorEnabled: true,
      fallbackAllowed: true,
      higherCostFallbackAllowed: false,
    } satisfies MultiModelPool);
  });

  it("deselects cross-vendor models when the mixed-vendor opt-in is withdrawn", async () => {
    const user = userEvent.setup();
    const model = readyModel({
      candidates: [
        ...readyModel().candidates,
        {
          candidate: candidate("claude-x", anthropicInstanceId),
          providerName: "Anthropic gateway",
          modelName: "Claude X",
          selectable: true,
          requiresMixedVendor: true,
          isCurrent: false,
        },
      ],
      mixedVendorRequired: true,
    });
    render(<ComposerPoolControl model={model} onApply={vi.fn(async () => true)} />);
    await user.click(screen.getByRole("button", { name: "Use multiple models" }));
    const optIn = await screen.findByRole("checkbox", { name: "Allow mixed-vendor routing" });
    await user.click(optIn);
    const crossVendor = screen.getByRole("checkbox", { name: "Anthropic gateway — Claude X" });
    await user.click(crossVendor);
    expect(crossVendor).toBeChecked();
    await user.click(optIn);
    expect(
      screen.getByRole("checkbox", { name: "Anthropic gateway — Claude X" }),
    ).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Anthropic gateway — Claude X" })).toBeDisabled();
  });

  it("shows the active pool and restores the unchanged single-model flow", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn(async () => true);
    const activePool: MultiModelPool = {
      candidates: [candidate("gpt-5.2"), candidate("gpt-5.2-mini")],
      mixedVendorEnabled: true,
      fallbackAllowed: true,
      higherCostFallbackAllowed: false,
    } as MultiModelPool;
    render(<ComposerPoolControl model={readyModel()} onApply={onApply} pool={activePool} />);

    const trigger = screen.getByRole("button", { name: "Use multiple models" });
    expect(trigger).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("status")).toHaveTextContent(/pool of 2 models/i);

    await user.click(trigger);
    await user.click(await screen.findByRole("button", { name: "Use single model" }));
    expect(onApply).toHaveBeenCalledWith(undefined);
  });

  it("keeps the editor open with an actionable error when applying fails, then recovers", async () => {
    const user = userEvent.setup();
    const onApply = vi
      .fn<(pool: MultiModelPool | undefined) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    render(<ComposerPoolControl model={readyModel()} onApply={onApply} />);
    await user.click(screen.getByRole("button", { name: "Use multiple models" }));
    await user.click(
      await screen.findByRole("checkbox", { name: "OpenAI gateway — GPT 5.2 Mini" }),
    );
    await user.click(screen.getByRole("button", { name: "Apply pool" }));

    expect(screen.getByRole("alert")).toHaveTextContent(/could not be applied/i);
    expect(screen.getByRole("button", { name: "Apply pool" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Apply pool" }));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(onApply).toHaveBeenCalledTimes(2);
  });

  it("closes the editor with Escape without applying anything", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn(async () => true);
    render(<ComposerPoolControl model={readyModel()} onApply={onApply} />);
    await user.click(screen.getByRole("button", { name: "Use multiple models" }));
    expect(await screen.findByRole("searchbox", { name: "Search models" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("searchbox", { name: "Search models" })).toBeNull();
    expect(onApply).not.toHaveBeenCalled();
  });

  it("defaults higher-cost fallback off and persists the user's opt-in across reopens", async () => {
    const user = userEvent.setup();
    const onApply = vi.fn(async () => true);
    const { rerender } = render(<ComposerPoolControl model={readyModel()} onApply={onApply} />);

    await user.click(screen.getByRole("button", { name: "Use multiple models" }));
    const higherCost = await screen.findByRole("checkbox", {
      name: "Allow higher-cost fallback",
    });
    expect(higherCost).not.toBeChecked();
    expect(higherCost).toHaveAccessibleDescription(/pricier or unpriced models/i);

    await user.click(screen.getByRole("checkbox", { name: "OpenAI gateway — GPT 5.2 Mini" }));
    await user.click(higherCost);
    expect(higherCost).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Apply pool" }));

    const persistedPool = {
      candidates: [candidate("gpt-5.2"), candidate("gpt-5.2-mini")],
      mixedVendorEnabled: true,
      fallbackAllowed: true,
      higherCostFallbackAllowed: true,
    } satisfies MultiModelPool;
    expect(onApply).toHaveBeenCalledWith(persistedPool);

    rerender(<ComposerPoolControl model={readyModel()} onApply={onApply} pool={persistedPool} />);
    await user.click(screen.getByRole("button", { name: "Use multiple models" }));
    const reopenedToggle = await screen.findByRole("checkbox", {
      name: "Allow higher-cost fallback",
    });
    expect(reopenedToggle).toBeChecked();

    // Toggling off and dismissing with Escape discards the unsaved draft.
    await user.click(reopenedToggle);
    expect(reopenedToggle).not.toBeChecked();
    await user.keyboard("{Escape}");

    await user.click(screen.getByRole("button", { name: "Use multiple models" }));
    const resetToggle = await screen.findByRole("checkbox", {
      name: "Allow higher-cost fallback",
    });
    expect(resetToggle).toBeChecked();

    await user.click(resetToggle);
    await user.click(screen.getByRole("button", { name: "Apply pool" }));
    expect(onApply).toHaveBeenLastCalledWith({
      ...persistedPool,
      higherCostFallbackAllowed: false,
    } satisfies MultiModelPool);
  });
});
