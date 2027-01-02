import type { OctantHarnessSettings, ShellSettings } from "@octant/contracts/shell";
import { useState } from "react";
import type { ProviderController } from "../../providers/useProviderController";
import { octantHarnessControl, type OctantHarnessControl } from "./harnessPage";

/**
 * Octant Harness's switch and limits on this computer. The window saves its
 * settings one change at a time and shows only the one that is going out, so
 * those behind it are kept here: a number stays as the person left it, and the
 * next change starts from all of them rather than undo one.
 */
export function useLocalHarnessControl(input: {
  readonly settings: Pick<ShellSettings, "octantHarness">;
  /** Answers whether the host took the patch; no answer reads as taken. */
  readonly save: (patch: Partial<ShellSettings>) => Promise<boolean> | boolean | void;
  readonly providers: Pick<ProviderController, "refresh"> | undefined;
  /** Why the host refused the last change outright; undefined when it may be made again. */
  readonly readRefusal: (() => string | undefined) | undefined;
}): OctantHarnessControl {
  const [asked, setAsked] = useState<ReadonlyArray<Partial<OctantHarnessSettings>>>([]);
  const [refusal, setRefusal] = useState<string>();
  const { octantHarness } = input.settings;
  const control = octantHarnessControl({
    settings:
      octantHarness === undefined
        ? {}
        : {
            octantHarness: asked.reduce<OctantHarnessSettings>(
              (settings, change) => ({ ...settings, ...change }),
              octantHarness,
            ),
          },
    save: input.save,
    providers: input.providers,
    busy: asked.length > 0,
    refusal: refusal === undefined ? undefined : { message: refusal },
  });
  return {
    ...control,
    onChange: async (change) => {
      setAsked((changes) => [...changes, change]);
      setRefusal(undefined);
      const taken = await control.onChange(change);
      setAsked((changes) => changes.filter((other) => other !== change));
      setRefusal(
        taken
          ? undefined
          : `This change was not saved. ${input.readRefusal?.() ?? "Make it again to save it."}`,
      );
      return taken;
    },
  };
}
