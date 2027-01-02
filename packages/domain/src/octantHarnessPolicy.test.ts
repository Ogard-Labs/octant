import { describe, expect, it } from "vitest";
import {
  OCTANT_HARNESS_OFF_FIXED_MODEL_MESSAGE,
  OCTANT_HARNESS_OFF_MESSAGE,
  OCTANT_HARNESS_OFF_POOL_MESSAGE,
  defaultOctantHarnessSettings,
  isOctantHarnessOffRefusal,
  octantHarnessOffMessage,
  octantHarnessOffPoolMessage,
  octantHarnessSettings,
  octantHarnessStandInMessage,
  octantHarnessWithholds,
  providerRunsThreads,
  reportedProviderRunsThreads,
} from "./octantHarnessPolicy";

const on = { enabled: true };
const off = { enabled: false };

describe("Octant Harness policy", () => {
  it("reads a host that names no choice as one where the harness always ran, with every limit at its default", () => {
    const older = octantHarnessSettings({});

    expect(older).toEqual(defaultOctantHarnessSettings(true));
    expect(octantHarnessSettings(undefined)).toEqual(older);
    expect(older).toMatchObject({ modelSilenceSeconds: 120, requestTries: 5 });
  });

  it("keeps the choice and the limits a host names", () => {
    const chosen = { ...defaultOctantHarnessSettings(false), commandSeconds: 300 };

    expect(octantHarnessSettings({ octantHarness: chosen })).toEqual(chosen);
  });

  it("keeps an endpoint from running threads while the harness is off, and no other provider", () => {
    const endpoint = { driverKind: "openai-compatible", enabled: true } as const;
    const codex = { driverKind: "codex", enabled: true } as const;

    expect(providerRunsThreads(endpoint, on)).toBe(true);
    expect(providerRunsThreads(endpoint, off)).toBe(false);
    expect(octantHarnessWithholds(endpoint, off)).toBe(true);
    expect(providerRunsThreads(codex, off)).toBe(true);
    expect(octantHarnessWithholds(codex, off)).toBe(false);
  });

  it("names the page with the switch, and the computer whose switch it is when that is another one", () => {
    expect(octantHarnessOffMessage()).toBe(OCTANT_HARNESS_OFF_MESSAGE);
    expect(OCTANT_HARNESS_OFF_MESSAGE).toBe(
      "Octant Harness is off. Turn it on in Settings › Octant Harness, or choose another model.",
    );
    expect(octantHarnessOffMessage("Studio")).toBe(
      "Octant Harness is off on Studio. Turn it on there in Settings › Octant Harness, or choose another model.",
    );
  });

  it("names the way on that works in a conversation that uses multiple models", () => {
    expect(OCTANT_HARNESS_OFF_POOL_MESSAGE).toBe(
      "Octant Harness is off. Turn it on in Settings › Octant Harness, or turn off Use multiple models.",
    );
    expect(octantHarnessOffPoolMessage("Studio")).toBe(
      "Octant Harness is off on Studio. Turn it on there in Settings › Octant Harness, or turn off Use multiple models.",
    );
  });

  it("recognises both refusals of a message, and no other reason", () => {
    expect(isOctantHarnessOffRefusal(OCTANT_HARNESS_OFF_MESSAGE)).toBe(true);
    expect(isOctantHarnessOffRefusal(OCTANT_HARNESS_OFF_POOL_MESSAGE)).toBe(true);
    expect(isOctantHarnessOffRefusal("The selected provider is not ready.")).toBe(false);
  });

  it("offers no other model to a conversation whose model is fixed", () => {
    expect(OCTANT_HARNESS_OFF_FIXED_MODEL_MESSAGE).toBe(
      "Octant Harness is off. Turn it on in Settings › Octant Harness to continue here.",
    );
  });

  it("names the model that answers meanwhile, and the account the message goes to", () => {
    const standIn = { model: "GPT-5.5", account: "Codex" };
    expect(octantHarnessStandInMessage(standIn)).toBe(
      "Octant Harness is off. GPT-5.5 from Codex answers here.",
    );
    expect(octantHarnessStandInMessage(standIn, "Studio")).toBe(
      "Octant Harness is off on Studio. GPT-5.5 from Codex answers here.",
    );
  });

  it("leaves an account that is itself off alone, whatever the harness's switch says", () => {
    const endpoint = { driverKind: "ollama", enabled: false } as const;

    expect(providerRunsThreads(endpoint, on)).toBe(false);
    expect(octantHarnessWithholds(endpoint, on)).toBe(false);
  });

  it("lets a client read the host's answer from the runtime it reported", () => {
    expect(reportedProviderRunsThreads({ enabled: true }, {})).toBe(true);
    expect(reportedProviderRunsThreads({ enabled: true }, undefined)).toBe(true);
    expect(
      reportedProviderRunsThreads({ enabled: true }, { threadsOff: "octant-harness-off" }),
    ).toBe(false);
    expect(reportedProviderRunsThreads({ enabled: false }, {})).toBe(false);
  });
});
