import type { OctantMode } from "@octant/contracts/modes";

export const NEW_THREAD_TITLE = "New thread";

/** Name the scope only when a stored preference or permission applies to a subset of threads. */
export const THREAD_TYPE_LABELS: Readonly<Record<OctantMode, string>> = {
  chat: "Text conversations",
  work: "Folder threads",
  code: "General threads",
};

export const THREAD_LABEL: Readonly<Record<OctantMode, string>> = {
  chat: "Text conversation",
  work: "Folder thread",
  code: "General thread",
};
