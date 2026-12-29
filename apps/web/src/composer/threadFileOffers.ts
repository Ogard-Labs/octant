import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { offerFilesToThread, threadImageOfferKey, threadImageOffers } from "./threadImageOffers";

/**
 * The file offers a sidebar row drop and the folderless composer use, loaded on
 * their own (a dynamic import of `threadImageOffers` itself would make the
 * first load carry a module-namespace helper for it).
 */
export function offerRowFiles(
  mode: ThreadRoute,
  threadId: string,
  files: ReadonlyArray<File>,
  say: (sentence: string) => void,
): Promise<void> {
  return offerFilesToThread(mode, threadId, files, say);
}

/**
 * Hands this text thread's offered files to its composer while it is open.
 * `take` resolves with whether Chat accepted the file or refused it with a
 * reason, so a drop of several files can name every refusal.
 */
export function takeFolderlessFiles(
  threadId: string,
  take: (
    file: File,
  ) => Promise<
    { readonly status: "accepted" } | { readonly status: "refused"; readonly reason: string }
  >,
): () => void {
  return threadImageOffers.subscribe(threadImageOfferKey(THREAD_ROUTE.text, threadId), (file) =>
    take(file),
  );
}
