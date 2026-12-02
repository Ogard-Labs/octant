import {
  createPairedProviderUsageLimits,
  type PairedProviderLimits,
} from "@octant/client-runtime/paired-provider-usage-limits";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHostFederationStack } from "../host/useHostFederationLifecycle";

const NO_PAIRED_LIMITS: ReadonlyArray<PairedProviderLimits> = [];

export function usePairedProviderLimits(enabled: boolean) {
  const stack = useHostFederationStack();
  const read = useMemo(
    () => (enabled && stack !== undefined ? createPairedProviderUsageLimits(stack) : undefined),
    [enabled, stack],
  );
  const [reading, setReading] = useState<{
    readonly read: NonNullable<typeof read>;
    readonly hosts: ReadonlyArray<PairedProviderLimits>;
  }>();
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    if (read === undefined) return;
    const request = ++sequence.current;
    const hosts = await read().catch(() => []);
    if (request === sequence.current) setReading({ read, hosts });
  }, [read]);

  useEffect(() => {
    if (read === undefined || stack === undefined) return;
    const unsubscribe = stack.transports.subscribe(() => void refresh());
    void refresh();
    return () => {
      unsubscribe();
      sequence.current += 1;
    };
  }, [read, refresh, stack]);

  return {
    hosts: reading?.read === read ? (reading?.hosts ?? NO_PAIRED_LIMITS) : NO_PAIRED_LIMITS,
    refresh,
  };
}
