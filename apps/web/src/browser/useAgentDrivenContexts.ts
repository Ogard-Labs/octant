import { useEffect, useState } from "react";
import type { OctantHostBridge } from "../shell/hostBridge";

const NONE: ReadonlySet<string> = new Set();

/**
 * The desktop's pages an agent is using now, by context. The host reports a
 * page's holder whether or not its pane is on screen, so the page row can mark
 * the agent's page while the person looks at another one.
 */
export function useAgentDrivenContexts(
  bridge: Pick<OctantHostBridge, "subscribeBrowserSurfaceState"> | undefined,
): ReadonlySet<string> {
  const [driven, setDriven] = useState(NONE);
  useEffect(() => {
    if (bridge?.subscribeBrowserSurfaceState === undefined) return;
    const stop = bridge.subscribeBrowserSurfaceState((state) => {
      setDriven((current) => {
        const uses = state.control === "agent";
        if (current.has(state.contextId) === uses) return current;
        const next = new Set(current);
        if (uses) next.add(state.contextId);
        else next.delete(state.contextId);
        return next;
      });
    });
    return () => {
      stop();
      setDriven(NONE);
    };
  }, [bridge]);
  return driven;
}
