import { THREAD_ROUTES } from "@octant/contracts/thread-protocol";
import { THREAD_SCOPE_LABELS } from "@octant/domain/thread-scope-labels";
export { THREAD_SCOPE_LABEL, THREAD_SCOPE_LABELS } from "@octant/domain/thread-scope-labels";

export const THREAD_SCOPE_OPTIONS = THREAD_ROUTES.map((id) => ({
  id,
  label: THREAD_SCOPE_LABELS[id],
}));

export const THREAD_SCOPE_FILTER_OPTIONS = [
  { id: "", label: "All threads" },
  ...THREAD_SCOPE_OPTIONS,
];
