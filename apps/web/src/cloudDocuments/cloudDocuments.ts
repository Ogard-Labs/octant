import {
  createCloudDocumentClient,
  createCloudDocumentSetupClient,
  type CloudDocumentClient,
  type CloudDocumentSetupClient,
} from "@octant/client-runtime/cloud-documents";
import type { CloudDocumentContext, CloudDocumentRoots } from "@octant/contracts/cloud-documents";
import { documentIsVisible } from "../polling/documentVisibility";

export type CloudRoot = CloudDocumentRoots["roots"][number];
export type CloudDestination = CloudDocumentRoots["destinations"][number];

/** A pane's live grants. Change scopeKey when the binding or grants change. */
export interface CloudDocuments extends CloudDocumentRoots {
  readonly client: CloudDocumentClient;
  readonly scopeKey: string;
}

export interface CloudDocumentSession {
  readonly setup: CloudDocumentSetupClient;
  readonly documents: CloudDocuments | undefined;
}

/** Check local grants only. Provider access starts on a person's choice. */
export function watchCloudDocuments(
  scope: {
    readonly baseUrl: string;
    readonly windowCapability: string;
    readonly context: CloudDocumentContext;
    readonly scopeKey: string;
  },
  publish: (session: CloudDocumentSession) => void,
): () => void {
  const { scopeKey, ...binding } = scope;
  const options = { ...binding, fetch: globalThis.fetch };
  let active = true;
  let generation = 0;
  let current: CloudDocuments | undefined;
  let pending: AbortController | undefined;
  // Windows share no binding or account details. Each rechecks its own grants.
  const channel =
    typeof BroadcastChannel === "function"
      ? new BroadcastChannel("octant-cloud-documents")
      : undefined;
  const client = createCloudDocumentClient({
    ...options,
    onAccessLost: () => {
      if (!active) return;
      channel?.postMessage(null);
      recheck();
    },
  });
  const setup = createCloudDocumentSetupClient({
    ...options,
    onChange: () => {
      if (!active) return;
      channel?.postMessage(null);
      generation += 1;
      present(undefined);
      recheck();
    },
  });

  function present(documents: CloudDocuments | undefined) {
    current = documents;
    publish({ setup, documents });
  }

  function recheck() {
    pending?.abort();
    pending = new AbortController();
    const { signal } = pending;
    void client
      .roots(signal)
      .then(({ roots, destinations }) => {
        if (signal.aborted) return;
        if (!roots.length) return present(undefined);
        if (
          current &&
          JSON.stringify(current.roots) === JSON.stringify(roots) &&
          JSON.stringify(current.destinations) === JSON.stringify(destinations)
        )
          return;
        present({ client, roots, destinations, scopeKey: JSON.stringify([scopeKey, generation]) });
      })
      .catch(() => {
        if (!signal.aborted) present(undefined);
      });
  }

  const onVisible = () => {
    if (documentIsVisible()) recheck();
  };
  channel?.addEventListener("message", recheck);
  window.addEventListener("focus", onVisible);
  document.addEventListener("visibilitychange", onVisible);
  present(undefined);
  recheck();
  return () => {
    active = false;
    pending?.abort();
    channel?.close();
    window.removeEventListener("focus", onVisible);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
