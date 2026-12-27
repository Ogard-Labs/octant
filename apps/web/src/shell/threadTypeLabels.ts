import { THREAD_TYPE_LABELS } from "@octant/domain/thread-type-labels";
export { THREAD_LABEL, THREAD_TYPE_LABELS } from "@octant/domain/thread-type-labels";

export const THREAD_TYPE_OPTIONS = (["chat", "work", "code"] as const).map((id) => ({
  id,
  label: THREAD_TYPE_LABELS[id],
}));

export const THREAD_TYPE_FILTER_OPTIONS = [{ id: "", label: "All types" }, ...THREAD_TYPE_OPTIONS];
