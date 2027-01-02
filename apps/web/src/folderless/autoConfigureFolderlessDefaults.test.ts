import { THREAD_COMMAND } from "@octant/contracts/thread-protocol";
import { describe, expect, it } from "vitest";
import { decodeFolderlessThreadBootstrap } from "@octant/contracts/folderless-threads";
import {
  autoConfigureFolderlessDefaults,
  folderlessDefaultModelCommand,
  removeTextInstructionsCommand,
} from "./autoConfigureFolderlessDefaults";

const now = "2026-08-06T00:00:00.000Z";

describe("autoConfigureFolderlessDefaults", () => {
  it("selects the first eligible detected provider model for an unconfigured profile", () => {
    const bootstrap = decodeFolderlessThreadBootstrap({
      settings: {
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm.",
        version: 0,
        updatedAt: now,
      },
      threads: [],
    });

    expect(
      autoConfigureFolderlessDefaults(bootstrap.settings, [
        {
          instance: {
            id: "10000000-0000-4000-8000-000000000001",
            displayName: "Codex",
          },
          readiness: "ready",
          sections: [
            {
              label: "Models",
              models: [
                {
                  model: { id: "gpt-5.6-luna", displayName: "GPT-5.6 Luna" },
                },
              ],
            },
          ],
        } as never,
      ]),
    ).toEqual({
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: 0,
      defaultProviderInstanceId: "10000000-0000-4000-8000-000000000001",
      defaultModelId: "gpt-5.6-luna",
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: "Be calm.",
    });
  });

  it("does not replace an explicit default or select an ineligible group", () => {
    const configured = decodeFolderlessThreadBootstrap({
      settings: {
        defaultProviderInstanceId: "10000000-0000-4000-8000-000000000002",
        defaultModelId: "model-a",
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm.",
        version: 2,
        updatedAt: now,
      },
      threads: [],
    }).settings;
    expect(autoConfigureFolderlessDefaults(configured, [])).toBeUndefined();
  });

  it("does not auto-select a hidden model when no visible model remains", () => {
    const settings = decodeFolderlessThreadBootstrap({
      settings: {
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        defaultPersonalityInstructions: "Be calm.",
        version: 0,
        updatedAt: now,
      },
      threads: [],
    }).settings;

    expect(
      autoConfigureFolderlessDefaults(settings, [
        {
          instance: { id: "10000000-0000-4000-8000-000000000001", displayName: "Gateway" },
          readiness: "ready",
          sections: [],
        } as never,
      ]),
    ).toBeUndefined();
  });

  it("carries an existing fallback through a default-model replace so a model choice cannot clear it", () => {
    const fallback = {
      providerInstanceId: "10000000-0000-4000-8000-000000000003",
      modelId: "model-b",
    };
    const settings = decodeFolderlessThreadBootstrap({
      settings: {
        defaultProviderInstanceId: "10000000-0000-4000-8000-000000000002",
        defaultModelId: "model-a",
        defaultResearchEnabled: false,
        defaultResearchRouting: "automatic",
        searxngBaseUrl: "https://search.example.test",
        defaultPersonalityInstructions: "Be calm.",
        providerFallback: fallback,
        version: 2,
        updatedAt: now,
      },
      threads: [],
    }).settings;

    expect(
      folderlessDefaultModelCommand(settings, {
        providerInstanceId: "10000000-0000-4000-8000-000000000001" as never,
        modelId: "gpt-5.6-luna" as never,
      }),
    ).toEqual({
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: 2,
      defaultProviderInstanceId: "10000000-0000-4000-8000-000000000001",
      defaultModelId: "gpt-5.6-luna",
      defaultResearchEnabled: false,
      defaultResearchRouting: "automatic",
      defaultPersonalityInstructions: "Be calm.",
      searxngBaseUrl: "https://search.example.test",
      providerFallback: fallback,
    });
  });

  it("removes only the instructions once saved for text threads", () => {
    const { settings } = decodeFolderlessThreadBootstrap({
      settings: {
        defaultResearchEnabled: true,
        defaultResearchRouting: "searxng",
        defaultPersonalityInstructions: "Keep answers short.",
        version: 2,
        updatedAt: now,
      },
      threads: [],
    });

    expect(removeTextInstructionsCommand(settings)).toEqual({
      kind: THREAD_COMMAND.text.updateSettings,
      expectedVersion: 2,
      defaultResearchEnabled: true,
      defaultResearchRouting: "searxng",
      defaultPersonalityInstructions: "Be calm, direct, and useful.",
    });
  });
});
