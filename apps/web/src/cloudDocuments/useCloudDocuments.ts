import type {
  createCloudDocumentClient,
  CloudDocumentSetupClient,
} from "@octant/client-runtime/cloud-documents";
import type { CloudDocumentContext } from "@octant/contracts/cloud-documents";
import { useEffect, useMemo, useState } from "react";
import { documentIsVisible } from "../polling/documentVisibility";
import type { CloudDocuments } from "./cloudDocuments";

interface Scope {
  readonly context: CloudDocumentContext | undefined;
  readonly scopeKey: string;
  readonly baseUrl: string;
  readonly windowCapability: string;
}

/** Only the host's existing grants are read here. Provider access starts on a person's choice. */
export function useCloudDocuments({ context, scopeKey, baseUrl, windowCapability }: Scope) {
  const binding = useMemo(
    () => ({ context, scopeKey, baseUrl, windowCapability }),
    [context, scopeKey, baseUrl, windowCapability],
  );
  const [clients, setClients] = useState<{
    readonly binding: Scope;
    readonly documents: ReturnType<typeof createCloudDocumentClient>;
    readonly setup: CloudDocumentSetupClient;
  }>();
  const [generation, setGeneration] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [loaded, setLoaded] = useState<{
    readonly documents: CloudDocuments;
    readonly generation: number;
  }>();
  useEffect(() => {
    const { context, baseUrl, windowCapability } = binding;
    setClients(undefined);
    if (!context) return;
    let active = true;
    // A different window can retire this selection. Exchange no binding or
    // account details. Each window rechecks its own grants with the host.
    const channel =
      typeof BroadcastChannel === "function"
        ? new BroadcastChannel("octant-cloud-documents")
        : undefined;
    const recheck = () => setRefresh((previous) => previous + 1);
    const onVisible = () => {
      if (documentIsVisible()) recheck();
    };
    channel?.addEventListener("message", recheck);
    window.addEventListener("focus", onVisible);
    document.addEventListener("visibilitychange", onVisible);
    void import("@octant/client-runtime/cloud-documents")
      .then((module) => {
        if (!active) return;
        const options = { baseUrl, windowCapability, fetch: globalThis.fetch, context };
        setClients({
          binding,
          documents: module.createCloudDocumentClient({
            ...options,
            onAccessLost: () => {
              if (!active) return;
              channel?.postMessage(null);
              recheck();
            },
          }),
          setup: module.createCloudDocumentSetupClient({
            ...options,
            onChange: () => {
              if (!active) return;
              channel?.postMessage(null);
              setGeneration((previous) => previous + 1);
            },
          }),
        });
      })
      .catch(() => {
        if (active) setClients(undefined);
      });
    return () => {
      active = false;
      channel?.close();
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [binding]);

  const current = clients?.binding === binding ? clients : undefined;
  useEffect(() => {
    if (!current) {
      setLoaded(undefined);
      return;
    }
    const controller = new AbortController();
    const client = current.documents;
    void client
      .roots(controller.signal)
      .then(({ roots, destinations }) => {
        if (controller.signal.aborted) return;
        if (!roots.length) return setLoaded(undefined);
        setLoaded((previous) => {
          if (
            previous?.generation === generation &&
            previous.documents.client === client &&
            JSON.stringify(previous.documents.roots) === JSON.stringify(roots) &&
            JSON.stringify(previous.documents.destinations) === JSON.stringify(destinations)
          )
            return previous;
          return {
            generation,
            documents: {
              client,
              roots,
              destinations,
              scopeKey: JSON.stringify([scopeKey, generation]),
            },
          };
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded(undefined);
      });
    return () => controller.abort();
  }, [current, generation, refresh, scopeKey]);

  return {
    documents:
      loaded?.generation === generation && loaded.documents.client === current?.documents
        ? loaded.documents
        : undefined,
    setup: current?.setup,
  };
}
