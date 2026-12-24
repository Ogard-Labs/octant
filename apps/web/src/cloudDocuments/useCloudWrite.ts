import type { CloudDocumentReconciliation } from "@octant/contracts/cloud-documents";
import { useEffect, useRef, useState } from "react";

/** Claim the click synchronously, never run a write from an effect or retry a lost reply. */
export function useCloudWrite() {
  const active = useRef<AbortController | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  useEffect(() => () => active.current?.abort(), []);
  async function run<Result extends CloudDocumentReconciliation>(
    send: (signal: AbortSignal) => Promise<Result>,
    complete: (result: Result | { readonly outcome: "unconfirmed" }) => void,
  ) {
    if (active.current) return;
    const request = new AbortController();
    active.current = request;
    setBusy(true);
    let result: Result | { readonly outcome: "unconfirmed" };
    try {
      result = await send(request.signal);
    } catch {
      result = { outcome: "unconfirmed" };
    }
    if (request.signal.aborted) return;
    active.current = undefined;
    setBusy(false);
    complete(result);
  }
  return { run, busy };
}
