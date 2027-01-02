import type { ProviderInstance } from "@octant/contracts";
import type { OctantHarnessSettings, ShellSettings } from "@octant/contracts/shell";
import { octantHarnessSettings } from "@octant/domain/octant-harness-policy";
import { isNativeHarnessDriverKind } from "@octant/domain/provider-policy";
import type { ProviderController } from "../../providers/useProviderController";

/** Octant Harness's switch and limits on one computer, and how they are changed there. */
export interface OctantHarnessControl {
  /**
   * With the changes on their way. Undefined from a host older than the switch,
   * where the harness always runs, and while the computer's settings aren't
   * known; its endpoints then say whether the harness is off.
   */
  readonly settings: OctantHarnessSettings | undefined;
  /** The computer's settings are being read for the first time. */
  readonly opening: boolean;
  /** A change is on its way. */
  readonly busy: boolean;
  /** Why the computer does not hold what was asked for, where the row that asked has to say it. */
  readonly refusal?:
    | {
        readonly message: string;
        /** Absent where the settings are read again by themselves. */
        readonly reload?: () => void;
      }
    | undefined;
  /** Changes part of the setting. Answers whether the computer took it. */
  readonly onChange: (change: Partial<OctantHarnessSettings>) => Promise<boolean>;
}

/**
 * The switch and limits as one computer's settings hold them. What its
 * endpoints may run follows the switch, so the providers are read again once
 * the host has taken a change of it.
 */
export function octantHarnessControl(
  input: {
    readonly settings: Pick<ShellSettings, "octantHarness">;
    /** Answers whether the host took the patch; no answer reads as taken. */
    readonly save: (patch: Partial<ShellSettings>) => Promise<boolean> | boolean | void;
    readonly providers: Pick<ProviderController, "refresh"> | undefined;
  } & Partial<Pick<OctantHarnessControl, "opening" | "busy" | "refusal">>,
): OctantHarnessControl {
  const { octantHarness } = input.settings;
  return {
    settings: octantHarness,
    opening: input.opening === true,
    busy: input.busy === true,
    refusal: input.refusal,
    onChange: async (change) => {
      if (octantHarness === undefined) return false;
      const next = { ...octantHarness, ...change };
      const taken = (await input.save({ octantHarness: next })) !== false;
      if (taken && next.enabled !== octantHarness.enabled) void input.providers?.refresh();
      return taken;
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
