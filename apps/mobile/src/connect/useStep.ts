import { useCallback, useState } from "react";
import { connectRefusalWords } from "@octant/client-runtime/connect-words";
import type { ConnectHostRefusalKind } from "@octant/contracts/octant-connect";
import { tShared } from "../language/translate";

/** One request at a time, and why the last one did not do what was asked. */
export function useStep() {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const run = useCallback(async (step: () => Promise<string | undefined>): Promise<void> => {
    setBusy(true);
    try {
      setProblem(await step());
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, problem, run, setProblem };
}

export const refusalWords = (kind: ConnectHostRefusalKind | undefined): string | undefined =>
  kind === undefined ? undefined : tShared(connectRefusalWords(kind));
