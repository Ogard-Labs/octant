import { describe, expect, it } from "vitest";
import {
  OCTANT_HARNESS_OFF_FIXED_MODEL_MESSAGE,
  OCTANT_HARNESS_OFF_MESSAGE,
  OCTANT_HARNESS_OFF_POOL_MESSAGE,
  defaultOctantHarnessSettings,
  isOctantHarnessOffRefusal,
  octantHarnessPageListed,
  octantHarnessSettings,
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

  it("recognises both refusals of a message, and no other reason", () => {
    expect(isOctantHarnessOffRefusal(OCTANT_HARNESS_OFF_MESSAGE)).toBe(true);
    expect(isOctantHarnessOffRefusal(OCTANT_HARNESS_OFF_POOL_MESSAGE)).toBe(true);
    expect(isOctantHarnessOffRefusal("The selected provider is not ready.")).toBe(false);
  });

  it("names the page with the switch, and the other way on where a conversation has one", () => {
    expect(OCTANT_HARNESS_OFF_MESSAGE).toBe(
      "Octant Harness is off. Turn it on in Settings › Octant Harness, or choose another model.",
    );
    expect(OCTANT_HARNESS_OFF_POOL_MESSAGE).toBe(
      "Octant Harness is off. Turn it on in Settings › Octant Harness, or turn off Use multiple models.",
    );
    expect(OCTANT_HARNESS_OFF_FIXED_MODEL_MESSAGE).toBe(
      "Octant Harness is off. Turn it on in Settings › Octant Harness to continue here.",
    );
  });

  it("lists its page in Settings while the harness is on, and while the computer keeps an endpoint", () => {
    const harness = (enabled: boolean) => ({
      octantHarness: defaultOctantHarnessSettings(enabled),
    });
    const endpoint = { driverKind: "ollama" } as const;
    const codex = { driverKind: "codex" } as const;

    expect(octantHarnessPageListed(harness(true), [])).toBe(true);
    expect(octantHarnessPageListed(harness(false), [codex, endpoint])).toBe(true);
    expect(octantHarnessPageListed(harness(false), [codex])).toBe(false);
    // A computer older than the switch, where the harness always runs.
    expect(octantHarnessPageListed({}, [])).toBe(true);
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
