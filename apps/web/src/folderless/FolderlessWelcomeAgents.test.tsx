import {
  decodeProviderInstance,
  decodeProviderInstanceId,
  decodeProviderModelId,
} from "@octant/contracts";
import type { PickerGroup } from "@octant/domain";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AgentsModelSettingsContext,
  draftAgentsModelToSend,
  readDraftAgentsModel,
  setDraftAgentsModel,
  type AgentsModelSettings,
} from "../providers/agentsModelSettings";
import { FolderlessWelcome } from "./FolderlessWelcome";

const providerId = decodeProviderInstanceId("80000000-0000-4000-8000-000000000001");
const modelId = decodeProviderModelId("plain-model");
const switchOn: AgentsModelSettings = {
  perThread: true,
  settings: "thread-model",
  rolesSetUp: false,
  builderSetUp: false,
};

/** One account whose one model has no settings of its own. */
function groups(): ReadonlyArray<PickerGroup> {
  return [
    {
      instance: decodeProviderInstance({
        id: providerId,
        displayName: "Codex",
        driverKind: "codex",
        configuration: { kind: "codex-cli", binaryPath: "/usr/local/bin/codex" },
        enabled: true,
        environmentPolicy: "inherit-host",
        version: 1,
        createdAt: "2026-09-16T00:00:00.000Z",
        updatedAt: "2026-09-16T00:00:00.000Z",
      }),
      runtime: "provider",
      readiness: "ready",
      driverLabel: "Codex",
      endpointHost: undefined,
      executionHost: "This computer",
      sections: [
        {
          id: "all-models",
          label: "Models",
          models: [
            {
              badges: [],
              toolCapable: true,
              model: {
                id: modelId,
                displayName: "Plain model",
                source: "discovered",
                verification: "verified",
                reasoning: "unsupported",
                inputModalities: ["text"],
                options: [],
              },
            },
          ],
        },
      ],
    },
  ] as never;
}

function welcome(settings: AgentsModelSettings | undefined) {
  return (
    <AgentsModelSettingsContext value={settings}>
      <FolderlessWelcome
        onCreateFolderlessThread={vi.fn()}
        providerGroups={groups()}
        selectedModelId={modelId}
        selectedProviderInstanceId={providerId}
      />
    </AgentsModelSettingsContext>
  );
}

const openPicker = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(screen.getByRole("button", { name: "Provider and model" }));
  await screen.findByRole("listbox", { name: "Models" });
};

describe("the Agents row on Chat's start screen", () => {
  afterEach(() => {
    setDraftAgentsModel("thread.text:welcome", undefined);
  });

  it("offers the row before the first message and holds the choice for the thread about to start", async () => {
    const user = userEvent.setup();
    render(welcome(switchOn));
    await openPicker(user);
    const row = screen.getByRole("button", { name: "Agents: Use Settings (the thread's model)" });

    await user.click(row);
    await user.click(await screen.findByRole("menuitemradio", { name: "The thread's model" }));

    expect(readDraftAgentsModel("thread.text:welcome")).toEqual({ kind: "thread-model" });
    expect(await screen.findByRole("button", { name: "Agents: The thread's model" })).toBeVisible();
    // The creation command carries it; another start screen's thread does not.
    expect(draftAgentsModelToSend("thread.text:welcome", switchOn)).toEqual({
      kind: "thread-model",
    });
    expect(draftAgentsModelToSend("chat", switchOn)).toBeUndefined();
  });

  it("shows the choice it holds when the start screen is drawn again", async () => {
    const user = userEvent.setup();
    setDraftAgentsModel("thread.text:welcome", { kind: "thread-model" });
    render(welcome(switchOn));
    await openPicker(user);
    expect(screen.getByRole("button", { name: "Agents: The thread's model" })).toBeVisible();
  });

  it("offers no row, and sends no choice, while the switch is off", async () => {
    const user = userEvent.setup();
    const off = { ...switchOn, perThread: false };
    setDraftAgentsModel("thread.text:welcome", { kind: "thread-model" });
    render(welcome(off));
    await openPicker(user);
    expect(screen.queryByRole("button", { name: /^Agents: / })).toBeNull();
    expect(draftAgentsModelToSend("thread.text:welcome", off)).toBeUndefined();
  });
});
