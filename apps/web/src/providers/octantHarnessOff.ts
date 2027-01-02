import type { ProviderInstanceId } from "@octant/contracts/providers";
import { octantHarnessOffMessage } from "@octant/domain/octant-harness-policy";
import { createContext, useContext, useMemo } from "react";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";
import type { ProviderController } from "./useProviderController";

/** What the computer a surface shows says of Octant Harness's switch. */
export interface OctantHarnessOffReading {
  /** The accounts that computer runs no thread on now, because the harness is off there. */
  readonly accounts: ReadonlySet<string>;
  /** That computer's name, where it is not the one this window belongs to. */
  readonly computer?: string | undefined;
  /** Asks that computer again, for a thread that waits (`useHarnessReadAgain`). */
  readonly readAgain?: (() => Promise<unknown>) | undefined;
}

/**
 * The switch as the surfaces below are to read it. The window provides its own
 * computer's. A surface that shows another computer provides that computer's,
 * so a thread there is never told about a switch that isn't its own.
 */
export const OctantHarnessOffContext = createContext<OctantHarnessOffReading>({
  accounts: new Set(),
});

/**
 * The reading of the computer whose accounts these are. It changes only when
 * the switch does, and an account that is being checked stays in it.
 */
export function useOctantHarnessOffReading(
  { snapshot, refresh }: Pick<ProviderController, "snapshot" | "refresh">,
  computer?: string,
): OctantHarnessOffReading {
  const waiting = (snapshot?.threadsOffInstanceIds ?? []).join(" ");
  return useMemo(
    () => ({
      accounts: new Set(waiting === "" ? [] : waiting.split(" ")),
      computer,
      readAgain: refresh,
    }),
    [computer, refresh, waiting],
  );
}

/**
 * Why a thread on this account takes no message now, in the words the host
 * refuses it with. Undefined for an account that Octant Harness doesn't keep
 * back.
 */
export function useOctantHarnessOff(
  providerInstanceId: ProviderInstanceId | undefined,
): string | undefined {
  const { accounts, computer } = useContext(OctantHarnessOffContext);
  return providerInstanceId !== undefined && accounts.has(String(providerInstanceId))
    ? octantHarnessOffMessage(computer)
    : undefined;
}

/** Those words over the message box, where they say why Send is held. */
export function octantHarnessOffNotices(
  reason: string | undefined,
): ReadonlyArray<ComposerNoticeItem> {
  return reason === undefined
    ? []
    : [
        {
          key: "octant-harness-off",
          holdsSend: true,
          tone: "warning",
          role: "status",
          text: reason,
        },
      ];
}
