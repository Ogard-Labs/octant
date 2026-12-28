import type { OctantMode } from "@octant/contracts/modes";

export const NEW_THREAD_TITLE = "New thread";

/** Describe the source of quoted context without implying access to its files. */
export const THREAD_BINDING_LABEL: Readonly<Record<OctantMode, string>> = {
  chat: "no folder",
  work: "folder",
  code: "checkout",
};

/** Name the scope only when a stored preference or permission applies to a subset of threads. */
export const THREAD_SCOPE_LABELS: Readonly<Record<OctantMode, string>> = {
  chat: "Text conversations",
  work: "Folder threads",
  code: "General threads",
};

export const THREAD_SCOPE_LABEL: Readonly<Record<OctantMode, string>> = {
  chat: "Text conversation",
  work: "Folder thread",
  code: "General thread",
};
