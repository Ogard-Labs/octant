import type { AgentRunSettingsClient } from "@octant/client-runtime/agent-run-settings-client";
import { DEFAULT_HOST_RESOURCE_POLICY } from "@octant/contracts";
import { defaultShellSettings } from "@octant/domain/shell-policy";
import type { ComponentProps } from "react";
import { SettingsView } from "../shell/SettingsView";
import { drawn } from "./surfaceScenes";

const noop = () => {};

const LIMITS: AgentRunSettingsClient = {
  current: async () =>
    ({
      creationPosture: "off",
      resourcePolicy: DEFAULT_HOST_RESOURCE_POLICY,
      version: 1,
      updatedAt: "2026-08-17T21:30:00.000Z",
    }) as never,
  update: async () => {
    throw new Error("This scene saves nothing.");
  },
};

function Settings(props: Partial<ComponentProps<typeof SettingsView>>) {
  return (
    <SettingsView
      nativeBoundsAvailable
      onResetLayout={noop}
      onResetNativeBounds={noop}
      onSearchChange={noop}
      onSettingsChange={noop}
      search=""
      settings={defaultShellSettings()}
      sidebarVibrancySupported
      {...props}
    />
  );
}

/** Types one more command than is saved, as a person does before pressing Save. */
async function limitEdited(): Promise<void> {
  const field = '.setgroup:not([data-loading]) [data-setting-id="resource-maxCommands"] input';
  await drawn(field)();
  const input = document.querySelector<HTMLInputElement>(field);
  if (input === null) throw new Error("Expected the commands field.");
  // React hears a value set through the element's own setter, not through its wrapper.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "6");
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

export const HOST_SETTINGS_RENDERERS = [
  {
    id: "settings-computer-limits",
    render: () => (
      <Settings agentRunSettingsClient={LIMITS} initialDeepLink={{ section: "host" }} />
    ),
    settled: limitEdited,
  },
];
