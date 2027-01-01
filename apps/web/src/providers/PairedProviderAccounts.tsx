import type {
  ProviderInstance,
  ProviderInstanceId,
  ProviderObservedState,
} from "@octant/contracts/providers";
import type { ReactNode } from "react";
import { HostProviderAccountsContext } from "./hostProviderAccounts";
import { OctantHarnessOffContext, useOctantHarnessOffReading } from "./octantHarnessOff";

/**
 * The provider accounts of the paired computer a surface shows, for everything
 * in it: what each is called, and which of them Octant Harness keeps back
 * there. Neither is ever read from this window's own computer.
 */
export function PairedProviderAccounts(props: {
  readonly instances: ReadonlyArray<ProviderInstance>;
  readonly observedByInstance: ReadonlyMap<
    ProviderInstanceId,
    Pick<ProviderObservedState, "threadsOff">
  >;
  /** That computer's name, for a message about a switch only it has. */
  readonly computer?: string | undefined;
  readonly children: ReactNode;
}) {
  const harnessOff = useOctantHarnessOffReading(props.observedByInstance, props.computer);
  return (
    <HostProviderAccountsContext value={props.instances}>
      <OctantHarnessOffContext value={harnessOff}>{props.children}</OctantHarnessOffContext>
    </HostProviderAccountsContext>
  );
}
