import { render } from "@testing-library/react";
import { defaultShellSettings } from "@octant/domain";
import { describe, expect, it, vi } from "vitest";
import { ProviderRuntimeSettings } from "./ComputerPreferences";

describe("ProviderRuntimeSettings", () => {
  it("promises a changed provider switch from the next start, since a provider kept running keeps what it started with", () => {
    const { container } = render(
      <ProviderRuntimeSettings onSettingsChange={vi.fn()} settings={defaultShellSettings()} />,
    );
    for (const setting of ["provider-own-telemetry", "provider-self-update"]) {
      expect(container.querySelector(`[data-setting-id="${setting}"]`)).toHaveTextContent(
        "A change applies the next time a provider starts in a thread.",
      );
    }
  });
});
