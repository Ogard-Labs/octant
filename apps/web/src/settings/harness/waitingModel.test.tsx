import { decodeProviderModelId } from "@octant/contracts";
import type { ProviderRegistrySnapshot } from "@octant/contracts/providers";
import { render, screen, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";
import { CheckoutSettingsView } from "../../checkout/CheckoutSettingsView";
import { FolderSettingsView } from "../../folder/FolderSettingsView";
import { FolderlessSettingsView } from "../../folderless/FolderlessSettingsView";
import { NavigatorAssistantSettingsView } from "../NavigatorAssistantSettingsView";
import { GATEWAY, GATEWAY_SEEN } from "./harness.test-support";

const NOW = "2026-12-30T09:00:00.000Z" as never;
const choice = {
  providerInstanceId: GATEWAY.id,
  modelId: decodeProviderModelId("big-model"),
};

/** A computer whose one provider is an endpoint, with Octant Harness on or off. */
const computer = (harness: "on" | "off"): ProviderRegistrySnapshot => ({
  defaults: { permissionPersistence: "current-session", version: 1 as never },
  instances: [GATEWAY],
  observedStates: [
    harness === "on" ? GATEWAY_SEEN : { ...GATEWAY_SEEN, threadsOff: "octant-harness-off" },
  ],
});

const chat = (providerSnapshot: ProviderRegistrySnapshot) => (
  <FolderlessSettingsView
    onUpdate={vi.fn(async () => true)}
    providerSnapshot={providerSnapshot}
    settings={{
      defaultProviderInstanceId: choice.providerInstanceId,
      defaultModelId: choice.modelId,
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: "Be calm.",
      providerFallback: choice,
      version: 1 as never,
      updatedAt: NOW,
    }}
  />
);

const ROWS: ReadonlyArray<{
  readonly row: string;
  readonly button: string;
  readonly view: (providerSnapshot: ProviderRegistrySnapshot) => ReactElement;
}> = [
  {
    row: "Default model setting",
    button: "Navigator default model",
    view: (providerSnapshot) => (
      <NavigatorAssistantSettingsView
        onSettingsChange={vi.fn()}
        providerSnapshot={providerSnapshot}
        settings={{ defaultProvider: choice }}
      />
    ),
  },
  {
    row: "Default provider and model setting",
    button: "Default provider and model for text conversations",
    view: chat,
  },
  {
    row: "Fallback model setting",
    button: "Fallback provider and model for text conversations",
    view: chat,
  },
  {
    row: "Default model setting",
    button: "Default provider and model for folder threads",
    view: (providerSnapshot) => (
      <FolderSettingsView
        controller={{
          status: "ready",
          settings: {
            defaultAccess: "ask-first",
            defaultProviderInstanceId: choice.providerInstanceId,
            defaultModelId: choice.modelId,
            version: 1 as never,
            updatedAt: NOW,
          },
          message: undefined,
          busy: false,
          update: vi.fn(async () => true),
        }}
        providerSnapshot={providerSnapshot}
      />
    ),
  },
  {
    row: "Default model setting",
    button: "Default provider and model for general threads",
    view: (providerSnapshot) => (
      <CheckoutSettingsView
        onUpdate={vi.fn(async () => true)}
        part="threads"
        providerSnapshot={providerSnapshot}
        settings={
          {
            defaultExecutionPolicy: "approval-gated",
            defaultPermissionPersistence: "current-session",
            defaultModel: choice,
            worktrees: { cleanup: {} },
            version: 1,
            updatedAt: NOW,
          } as never
        }
      />
    ),
  },
];

describe("a default model that waits for Octant Harness", () => {
  it.each(ROWS)("keeps its name and says so under $button", ({ row, button, view }) => {
    const { rerender } = render(view(computer("off")));
    const setting = () => screen.getByRole("group", { name: row });
    const chosen = () => within(setting()).getByRole("button", { name: button });
    expect(setting()).toHaveTextContent("Octant Harness is off, so this model waits.");
    expect(chosen()).toHaveAccessibleDescription("Gateway, Big model");

    rerender(view(computer("on")));
    expect(setting()).not.toHaveTextContent("Octant Harness is off");
    expect(chosen()).toHaveAccessibleDescription("Gateway, Big model");
  });
});
