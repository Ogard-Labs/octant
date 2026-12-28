import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeThreadId } from "@octant/contracts/thread-id";
import type { ThreadRoute } from "@octant/contracts/thread-route";

export function readContinuationLink(
  value: string,
): { readonly mode: ThreadRoute; readonly threadId: string } | undefined {
  try {
    const url = new URL(value);
    const mode = url.searchParams.get("continueMode");
    const threadId = decodeThreadId(url.searchParams.get("continueThread"));
    return mode === THREAD_ROUTE.text ||
      mode === THREAD_ROUTE.folder ||
      mode === THREAD_ROUTE.checkout
      ? { mode, threadId: String(threadId) }
      : undefined;
  } catch {
    return undefined;
  }
}
export function continuationLink(
  origin: string,
  mode: ThreadRoute,
  threadId: string,
): string | undefined {
  try {
    const url = new URL(origin);
    if (
      url.protocol !== "https:" ||
      url.username !== "" ||
      url.password !== "" ||
      url.origin !== origin
    )
      return undefined;
    url.searchParams.set("continueMode", mode);
    url.searchParams.set("continueThread", String(decodeThreadId(threadId)));
    return url.toString();
  } catch {
    return undefined;
  }
}
