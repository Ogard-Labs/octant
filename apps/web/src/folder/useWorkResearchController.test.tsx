import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { decodeProjectId, type ProjectId } from "@octant/contracts";
import {
  WorkResearchClientFailure,
  type WorkResearchBriefView,
  type WorkResearchClient,
} from "@octant/client-runtime/work-research-client";
import { hasResearchToShow, useWorkResearchController } from "./useWorkResearchController";

const projectId = decodeProjectId("20000000-0000-4000-8000-000000000001");
const otherProjectId = decodeProjectId("20000000-0000-4000-8000-000000000002");

function briefView(briefId: string): WorkResearchBriefView {
  return { briefId } as unknown as WorkResearchBriefView;
}

function client(listBriefs: WorkResearchClient["listBriefs"]): WorkResearchClient {
  return { listBriefs };
}

describe("useWorkResearchController", () => {
  it("reads the Project's saved briefs", async () => {
    const source = client(vi.fn().mockResolvedValue([briefView("brief-1")]));
    const { result } = renderHook(() =>
      useWorkResearchController({ client: source, enabled: true, projectId }),
    );

    await waitFor(() => {
      expect(result.current.status).toBe("ready");
    });
    expect(result.current.briefs).toEqual([briefView("brief-1")]);
    expect(hasResearchToShow(result.current)).toBe(true);
  });

  it("never repaints another Project's briefs with a slow answer", async () => {
    let answerFirst: (briefs: ReadonlyArray<WorkResearchBriefView>) => void = () => {};
    const source = client((requested) =>
      String(requested) === String(projectId)
        ? new Promise((resolve) => {
            answerFirst = resolve;
          })
        : Promise.resolve([briefView("brief-2")]),
    );
    const { result, rerender } = renderHook(
      (props: { readonly projectId: ProjectId }) =>
        useWorkResearchController({ client: source, enabled: true, projectId: props.projectId }),
      { initialProps: { projectId } },
    );
    rerender({ projectId: otherProjectId });
    await waitFor(() => {
      expect(result.current.status).toBe("ready");
    });

    answerFirst([briefView("brief-1")]);
    await Promise.resolve();

    expect(result.current.briefs).toEqual([briefView("brief-2")]);
  });

  it.each([
    [401, "unauthorized"],
    [0, "unavailable"],
    [500, "failure"],
  ])("says a read that failed with %i is %s", async (status, expected) => {
    const source = client(vi.fn().mockRejectedValue(new WorkResearchClientFailure("no", status)));
    const { result } = renderHook(() =>
      useWorkResearchController({ client: source, enabled: true, projectId }),
    );

    await waitFor(() => {
      expect(result.current.status).toBe(expected);
    });
  });
});

describe("hasResearchToShow", () => {
  it("says nothing on a Project without research, and while it is still reading", () => {
    expect(hasResearchToShow({ status: "ready", briefs: [] })).toBe(false);
    expect(hasResearchToShow({ status: "loading", briefs: [] })).toBe(false);
    expect(hasResearchToShow({ status: "idle", briefs: [] })).toBe(false);
  });

  it("shows a read that failed, because it may hide a saved brief", () => {
    expect(hasResearchToShow({ status: "unavailable", briefs: [] })).toBe(true);
    expect(hasResearchToShow({ status: "failure", briefs: [] })).toBe(true);
    expect(hasResearchToShow({ status: "unauthorized", briefs: [] })).toBe(true);
  });
});
