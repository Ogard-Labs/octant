import { describe, expect, it } from "vitest";
import {
  defaultOctantHarnessSettings,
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
