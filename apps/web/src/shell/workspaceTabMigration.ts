import { PREVIOUS_THREAD_KEY, THREAD_ROUTE } from "@octant/contracts/thread-protocol";

const previousPreviewThreadKey = "boundCodeThreadId";
const previousCheckoutTabKind = "code-overview";

// Only cached references use this adapter. Never infer a different scope
// from the surrounding pane, or discard a conflicting checkout reference.
export function upgradeSavedTab(value: unknown): unknown {
  if (typeof value !== "object" || value === null || !("kind" in value) || !("mode" in value))
    return value;
  if (
    (value.kind === PREVIOUS_THREAD_KEY.text && value.mode === THREAD_ROUTE.text) ||
    (value.kind === PREVIOUS_THREAD_KEY.folder && value.mode === THREAD_ROUTE.folder) ||
    (value.kind === previousCheckoutTabKind && value.mode === THREAD_ROUTE.checkout)
  )
    return { ...value, kind: "thread" };
  if (
    value.kind === "preview" &&
    previousPreviewThreadKey in value &&
    !("checkoutThreadId" in value)
  ) {
    const { [previousPreviewThreadKey]: checkoutThreadId, ...tab } = value;
    return { ...tab, checkoutThreadId };
  }
  return value;
}
