import type { ProviderInstance } from "@octant/contracts";
import type { OctantHarnessSettings, ShellSettings } from "@octant/contracts/shell";
import { octantHarnessSettings } from "@octant/domain/octant-harness-policy";
import { isNativeHarnessDriverKind } from "@octant/domain/provider-policy";
import type { ProviderController } from "../../providers/useProviderController";

/** Octant Harness's switch and limits on one computer, and how they are changed there. */
export interface OctantHarnessControl {
  /** Undefined from a host older than the switch, where the harness always runs. */
  readonly settings: OctantHarnessSettings | undefined;
  readonly busy: boolean;
  readonly onChange: (settings: OctantHarnessSettings) => void;
}

/**
 * The switch and limits as one computer's settings hold them. What its
 * endpoints may run follows the switch, so the providers are read again once
 * the host has taken a change of it.
 */
export function octantHarnessControl(input: {
  readonly settings: Pick<ShellSettings, "octantHarness">;
  readonly busy?: boolean;
  /** Answers whether the host took the patch; no answer reads as taken. */
  readonly save: (patch: Partial<ShellSettings>) => Promise<boolean> | boolean | void;
  readonly providers: Pick<ProviderController, "refresh"> | undefined;
}): OctantHarnessControl {
  const { octantHarness } = input.settings;
  return {
    settings: octantHarness,
    busy: input.busy === true,
    onChange: (next) => {
      const taken = input.save({ octantHarness: next });
      if (next.enabled === octantHarness?.enabled) return;
      void Promise.resolve(taken).then((accepted) => {
        if (accepted !== false) void input.providers?.refresh();
      });
    },
  };
}

/**
 * Whether Settings lists Octant Harness's page: while the harness is on, and
 * while the computer keeps an endpoint, which Voice, images and thread titles
 * go on using with the harness off.
 */
export function harnessPageListed(
  settings: Pick<ShellSettings, "octantHarness">,
  instances: ReadonlyArray<Pick<ProviderInstance, "driverKind">>,
): boolean {
  return (
    octantHarnessSettings(settings).enabled ||
    instances.some((instance) => isNativeHarnessDriverKind(instance.driverKind))
  );
}
