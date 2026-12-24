import type { CloudDocumentContext } from "@octant/contracts/cloud-documents";
import { useEffect, useState } from "react";
import type { CloudDocumentSession } from "./cloudDocuments";

interface Scope {
  readonly context: CloudDocumentContext | undefined;
  readonly scopeKey: string;
  readonly baseUrl: string;
  readonly windowCapability: string;
}

/** Each memoized pane binding owns one subscription, including while its replacement loads. */
export function useCloudDocuments(binding: Scope) {
  const [loaded, setLoaded] = useState<{
    readonly binding: Scope;
    readonly session: CloudDocumentSession;
  }>();
  useEffect(() => {
    setLoaded(undefined);
    const { context } = binding;
    if (!context) return;
    const controller = new AbortController();
    void import("./cloudDocuments")
      .then(({ watchCloudDocuments }) => {
        if (controller.signal.aborted) return;
        const stop = watchCloudDocuments({ ...binding, context }, (session) => {
          setLoaded({ binding, session });
        });
        controller.signal.addEventListener("abort", stop, { once: true });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLoaded(undefined);
      });
    return () => controller.abort();
  }, [binding]);

  return loaded?.binding === binding ? loaded.session : { documents: undefined, setup: undefined };
}
