import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ProviderRegistrySnapshot } from "@octant/contracts";
import {
  fetchMobileProviderCatalog,
  normalizeMobileModelOptions,
  normalizeMobileProviderDirectory,
  type MobileModelOption,
  type MobileProviderDirectoryEntry,
  type MobileRemoteTransport,
} from "@octant/client-runtime";
import { createRequestGuard } from "../inbox/requestGuard";
import { t } from "../language/translate";

export function usePlacementHostModels(transport: MobileRemoteTransport | undefined): {
  readonly catalog: ProviderRegistrySnapshot | undefined;
  readonly options: ReadonlyArray<MobileModelOption>;
  readonly providerDirectory: ReadonlyArray<MobileProviderDirectoryEntry>;
  readonly loading: boolean;
  readonly loaded: boolean;
  readonly error: string | undefined;
  readonly refresh: () => Promise<void>;
} {
  const [read, setRead] = useState<{
    readonly transport: MobileRemoteTransport | undefined;
    readonly catalog?: ProviderRegistrySnapshot;
    readonly error?: string;
  }>();
  const requests = useRef(createRequestGuard()).current;
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    const request = requests.begin();
    if (transport === undefined) {
      setRead({ transport });
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const catalog = await fetchMobileProviderCatalog(transport);
      if (requests.isCurrent(request)) setRead({ transport, catalog });
    } catch (cause) {
      if (requests.isCurrent(request)) {
        setRead({
          transport,
          error: cause instanceof Error ? cause.message : t("Could not load host models."),
        });
      }
    } finally {
      if (requests.isCurrent(request)) setLoading(false);
    }
  }, [requests, transport]);

  useEffect(() => {
    void refresh();
    return requests.invalidate;
  }, [refresh, requests]);

  // A pairing change must hide the previous computer's models even before the new read starts.
  const current = read?.transport === transport ? read : undefined;
  const catalog = current?.catalog;
  const options = useMemo(
    () => (catalog === undefined ? [] : normalizeMobileModelOptions(catalog)),
    [catalog],
  );
  const providerDirectory = useMemo(
    () => (catalog === undefined ? [] : normalizeMobileProviderDirectory(catalog)),
    [catalog],
  );
  return {
    catalog,
    options,
    providerDirectory,
    loading,
    loaded: current !== undefined,
    error: loading ? undefined : current?.error,
    refresh,
  };
}
