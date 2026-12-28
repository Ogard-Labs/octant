import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";

// A saved draft identifies its composer. Keep the keys used by older windows
// so a project overview, welcome pane and new thread never share a draft.
export const TEXT_WELCOME_KEY = `${THREAD_ROUTE.text}-welcome` as const;
export const TEXT_COMPOSER_SCOPE = `${THREAD_ROUTE.text}-composer` as const;

export function welcomeDraftScope(paneId: string): string {
  return `${TEXT_WELCOME_KEY}:${paneId}`;
}

export function overviewDraftScope(route: ThreadRoute, projectId: string | undefined): string {
  return `${route}-overview:${projectId}`;
}
