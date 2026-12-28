import type { CheckoutThreadClient } from "@octant/client-runtime";
import type {
  CodeProjectPullRequestDetailView,
  CodeProjectPullRequestForgeTarget,
} from "@octant/contracts";
import { newTestSkips, type NewTestSkip } from "@octant/domain";
import { useRef, useState } from "react";
import { diffLineDisplay, useDiffDisplay } from "./diffDisplayMask";
import { projectPullRequestKey } from "./projectPullRequestKey";

type Display = ReturnType<typeof useDiffDisplay>;

export interface MergeConfirmationSkips {
  readonly skips: readonly NewTestSkip[];
  readonly truncated: boolean;
  readonly display: Display;
  readonly key: string;
  readonly headSha: string;
}

/** Keep only the findings, never the layer's patch or the rest of its detail. */
export function mergeConfirmationSkips(
  view: CodeProjectPullRequestDetailView,
  target: CodeProjectPullRequestForgeTarget,
  display: Display,
  expectedHead?: string,
): MergeConfirmationSkips | undefined {
  const { detail } = view;
  if (
    detail.state !== "observed" ||
    !detail.diff ||
    view.freshness.status !== "fresh" ||
    detail.freshness !== "fresh" ||
    detail.ambiguous ||
    detail.staleSections.includes("diff") ||
    detail.number !== target.number ||
    projectPullRequestKey(view.query) !== projectPullRequestKey(target) ||
    !detail.headSha ||
    (expectedHead !== undefined && detail.headSha !== expectedHead)
  )
    return undefined;
  const skips = newTestSkips(
    detail.diff,
    display.enabled ? (files) => diffLineDisplay(files, display) : undefined,
  );
  if (skips.length === 0) return undefined;
  return {
    skips,
    truncated: detail.diffTruncated,
    display,
    key: projectPullRequestKey(target),
    headSha: detail.headSha,
  };
}

/** A handoff can open immediately, even if the host has no cached detail. */
export function useMergeConfirmationSkips(
  target: CodeProjectPullRequestForgeTarget,
  expectedHead?: string,
) {
  const display = useDiffDisplay();
  const [evidence, setEvidence] = useState<MergeConfirmationSkips>();
  const request = useRef(0);

  function clear() {
    request.current++;
    setEvidence(undefined);
  }

  function inspect(view: CodeProjectPullRequestDetailView) {
    setEvidence(mergeConfirmationSkips(view, target, display, expectedHead));
  }

  async function readCached(
    client: Partial<Pick<CheckoutThreadClient, "queryProjectPullRequestDetail">>,
  ) {
    const current = ++request.current;
    try {
      const view = await client.queryProjectPullRequestDetail?.(target);
      if (view && request.current === current) inspect(view);
    } catch {
      // The notice is optional. Only the existing confirmation may refresh the head.
    }
  }

  return {
    clear,
    inspect,
    readCached,
    evidence:
      evidence?.display === display &&
      evidence.key === projectPullRequestKey(target) &&
      (expectedHead === undefined || evidence.headSha === expectedHead)
        ? evidence
        : undefined,
  };
}
