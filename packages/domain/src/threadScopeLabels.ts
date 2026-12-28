import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";

export const NEW_THREAD_TITLE = "New thread";

/** Describe the source of quoted context without implying access to its files. */
export const THREAD_BINDING_LABEL: Readonly<Record<ThreadRoute, string>> = {
  [THREAD_ROUTE.text]: "no folder",
  [THREAD_ROUTE.folder]: "folder",
  [THREAD_ROUTE.checkout]: "checkout",
};

/** Name the scope only when a stored preference or permission applies to a subset of threads. */
export const THREAD_SCOPE_LABELS: Readonly<Record<ThreadRoute, string>> = {
  [THREAD_ROUTE.text]: "Text conversations",
  [THREAD_ROUTE.folder]: "Folder threads",
  [THREAD_ROUTE.checkout]: "General threads",
};

export const THREAD_SCOPE_LABEL: Readonly<Record<ThreadRoute, string>> = {
  [THREAD_ROUTE.text]: "Text conversation",
  [THREAD_ROUTE.folder]: "Folder thread",
  [THREAD_ROUTE.checkout]: "General thread",
};
