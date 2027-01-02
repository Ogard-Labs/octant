import { useCallback, useEffect, useRef, useState } from "react";
import type { ProjectId } from "@octant/contracts";
import {
  WorkResearchClientFailure,
  type WorkResearchBriefView,
  type WorkResearchClient,
} from "@octant/client-runtime/work-research-client";

export type WorkResearchStatus =
  | "idle"
  | "loading"
  | "ready"
  | "unauthorized"
  | "unavailable"
  | "failure";

export interface UseWorkResearchControllerOptions {
  readonly client: WorkResearchClient | undefined;
  readonly enabled: boolean;
  readonly projectId: ProjectId | undefined;
}

export interface WorkResearchController {
  readonly briefs: ReadonlyArray<WorkResearchBriefView>;
  readonly status: WorkResearchStatus;
  readonly reload: () => void;
}

/**
 * Reads the research briefs saved on a folder Project.
 *
 * Briefs are always read from the host; the renderer never derives provenance
 * locally. A superseded load is discarded by generation so a slow response for
 * a previous Project can never repaint another Project's research.
 */
export function useWorkResearchController(
  options: UseWorkResearchControllerOptions,
): WorkResearchController {
  const [briefs, setBriefs] = useState<ReadonlyArray<WorkResearchBriefView>>([]);
  const [status, setStatus] = useState<WorkResearchStatus>("idle");
  const [reloadToken, setReloadToken] = useState(0);
  const generation = useRef(0);

  const reload = useCallback(() => {
    setReloadToken((token) => token + 1);
  }, []);

  useEffect(() => {
    const operation = ++generation.current;
    const { client, enabled, projectId } = options;
    if (!enabled || client === undefined || projectId === undefined) {
      setBriefs([]);
      setStatus("idle");
      return;
    }
    const controller = new AbortController();
    setStatus("loading");
    void client
      .listBriefs(projectId, controller.signal)
      .then((loaded) => {
        if (generation.current !== operation) return;
        setBriefs(loaded);
        setStatus("ready");
      })
      .catch((error: unknown) => {
        if (generation.current !== operation) return;
        setBriefs([]);
        if (error instanceof WorkResearchClientFailure) {
          setStatus(
            error.status === 401 ? "unauthorized" : error.status === 0 ? "unavailable" : "failure",
          );
          return;
        }
        setStatus("failure");
      });
    return () => {
      controller.abort();
    };
  }, [options.client, options.enabled, options.projectId, reloadToken]);

  return { briefs, status, reload };
}

/**
 * Whether the Project has research to show: a saved brief, or a read that
 * failed, which may be hiding one. A Project without any says nothing.
 */
export function hasResearchToShow(
  research: Pick<WorkResearchController, "briefs" | "status">,
): boolean {
  switch (research.status) {
    case "ready":
      return research.briefs.length > 0;
    case "unauthorized":
    case "unavailable":
    case "failure":
      return true;
    case "idle":
    case "loading":
      return false;
  }
}
