import type { OctantMode } from "@octant/contracts/modes";

/** Settings and notices name the conversations a stored preference applies to. */
export const THREAD_TYPE_LABELS: Readonly<Record<OctantMode, string>> = {
  chat: "Text conversations",
  work: "Older folder threads",
  code: "General threads",
};

export const THREAD_LABEL: Readonly<Record<OctantMode, string>> = {
  chat: "Text conversation",
  work: "Older folder thread",
  code: "General thread",
};

export const THREAD_TYPE_OPTIONS = (["chat", "work", "code"] as const).map((id) => ({
  id,
  label: THREAD_TYPE_LABELS[id],
}));

export const THREAD_TYPE_FILTER_OPTIONS = [{ id: "", label: "All types" }, ...THREAD_TYPE_OPTIONS];
