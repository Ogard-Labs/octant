import { THREAD_STREAM_BY_ROUTE, type ThreadRoute } from "@octant/contracts/thread-route";

// The resource binding is part of the key even when two older threads
// shared an id. A new thread, a welcome pane and an overview stay separate.
export const TEXT_WELCOME_KEY = "thread.text:welcome";
export const TEXT_COMPOSER_SCOPE = "thread.text:composer";

export function welcomeDraftScope(paneId: string): string {
  return `${TEXT_WELCOME_KEY}:${paneId}`;
}

export function overviewDraftScope(route: ThreadRoute, projectId: string | undefined): string {
  return `${THREAD_STREAM_BY_ROUTE[route]}:overview:${projectId}`;
}

export function defaultDraftScope(route: ThreadRoute): string {
  return `${THREAD_STREAM_BY_ROUTE[route]}:default`;
}

export function paneDraftScope(route: ThreadRoute, paneId: string): string {
  return `${THREAD_STREAM_BY_ROUTE[route]}:pane:${paneId}`;
}

/** A window keeps one New thread draft per binding while its panes come and go. */
export function newThreadDraftScope(route: ThreadRoute): string {
  return `${THREAD_STREAM_BY_ROUTE[route]}:new-thread`;
}
