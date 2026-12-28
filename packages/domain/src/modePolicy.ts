import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute, ProductSurfaceSettings } from "@octant/contracts/thread-route";

export function enabledModes(settings: ProductSurfaceSettings): ReadonlyArray<ThreadRoute> {
  const modes: Array<ThreadRoute> = [];
  if (settings.textThreadsEnabled) modes.push(THREAD_ROUTE.text);
  if (settings.folderThreadsEnabled) modes.push(THREAD_ROUTE.folder);
  modes.push(THREAD_ROUTE.checkout);
  return modes;
}

export function resolveAvailableMode(
  requested: ThreadRoute,
  settings: ProductSurfaceSettings,
): ThreadRoute {
  return enabledModes(settings).includes(requested) ? requested : THREAD_ROUTE.checkout;
}
