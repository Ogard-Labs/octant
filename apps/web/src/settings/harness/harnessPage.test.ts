import { defaultOctantHarnessSettings } from "@octant/domain/octant-harness-policy";
import { describe, expect, it, vi } from "vitest";
import { octantHarnessControl } from "./harnessPage";

describe("Octant Harness's switch and limits on one computer", () => {
  function control(answer: boolean | void = undefined) {
    const save = vi.fn(async () => answer as boolean);
    const refresh = vi.fn(async () => undefined);
    const settings = defaultOctantHarnessSettings(false);
    return {
      settings,
      save,
      refresh,
      control: octantHarnessControl({
        settings: { octantHarness: settings },
        save,
        providers: { refresh } as never,
      }),
    };
  }

  it("saves the whole setting, and reads the providers again once the switch is taken", async () => {
    const { settings, save, refresh, control: harness } = control(true);
    const taken = harness.onChange({ enabled: true });
    expect(save).toHaveBeenCalledExactlyOnceWith({ octantHarness: { ...settings, enabled: true } });
    expect(refresh).not.toHaveBeenCalled();
    await expect(taken).resolves.toBe(true);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("reads them again where the save says nothing about its outcome", async () => {
    const { refresh, control: harness } = control();
    await expect(harness.onChange({ enabled: true })).resolves.toBe(true);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it("leaves the providers alone for a limit, and for a switch the computer refused", async () => {
    const limit = control(true);
    await expect(limit.control.onChange({ requestTries: 2 })).resolves.toBe(true);
    expect(limit.save).toHaveBeenCalledExactlyOnceWith({
      octantHarness: { ...limit.settings, requestTries: 2 },
    });
    const refused = control(false);
    await expect(refused.control.onChange({ enabled: true })).resolves.toBe(false);
    expect(limit.refresh).not.toHaveBeenCalled();
    expect(refused.refresh).not.toHaveBeenCalled();
  });
});
