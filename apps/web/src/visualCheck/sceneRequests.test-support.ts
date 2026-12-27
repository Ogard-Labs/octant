import type { Request } from "playwright-core";

type SceneRequest = Pick<Request, "url">;

/**
 * Four scenes loading about 2,800 modules apiece can cross Playwright's
 * 10,000-request dispatch limit. A slow module can then finish under a new
 * Request object, leaving the first one waiting forever. Count by URL so
 * concurrent loads of the same resource still have to finish separately.
 */
export function sceneRequests() {
  const counts = new Map<string, number>();
  return {
    get pending(): ReadonlyMap<string, number> {
      return counts;
    },
    started(request: SceneRequest) {
      const url = request.url();
      counts.set(url, (counts.get(url) ?? 0) + 1);
    },
    ended(request: SceneRequest) {
      const url = request.url();
      const count = counts.get(url);
      if (count === undefined) return;
      if (count === 1) counts.delete(url);
      else counts.set(url, count - 1);
    },
  };
}
