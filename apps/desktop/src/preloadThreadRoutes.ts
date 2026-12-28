import type { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { FolderBoundRoute, ThreadRoute } from "@octant/contracts/thread-route";

// The sandboxed preload cannot load workspace packages at runtime.
// Check its small wire vocabulary against the host at compile time.
const routes: typeof THREAD_ROUTE = { text: "chat", folder: "work", checkout: "code" };

export function isPreloadFolderRoute(value: unknown): value is FolderBoundRoute {
  return value === routes.folder || value === routes.checkout;
}

export function isPreloadThreadRoute(value: unknown): value is ThreadRoute {
  return value === routes.text || isPreloadFolderRoute(value);
}
