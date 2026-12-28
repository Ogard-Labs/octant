import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  CheckoutThreadNavigation,
  decodeHostAnswer,
  FolderThreadBootstrap,
} from "@octant/contracts";
import { Schema } from "effect";
import type { MobileInboxMode, MobileRemoteTransport } from "./mobileInboxClient";
import { THREAD_RESPONSE_MESSAGES } from "@octant/contracts/thread-responses";

const decodeFolder = decodeHostAnswer(FolderThreadBootstrap);
const decodeCheckout = decodeHostAnswer(CheckoutThreadNavigation);
const decodeArchived = decodeHostAnswer(
  Schema.Struct({ archived: Schema.Array(Schema.Struct({ type: Schema.String })) }),
);
// Only these exact host replies prove a draft can be removed.
const GONE_THREAD_REPLIES: ReadonlySet<unknown> = new Set([
  THREAD_RESPONSE_MESSAGES.missing,
  THREAD_RESPONSE_MESSAGES.deleting,
]);

export interface MobileThreadRef {
  readonly mode: MobileInboxMode;
  readonly threadId: string;
}

/**
 * Which of these threads the computer says were deleted or purged, each as
 * `${mode}:${threadId}`. A thread whose answer cannot be read is not gone.
 */
export async function readMobileGoneThreads(
  transport: MobileRemoteTransport,
  asked: ReadonlyArray<MobileThreadRef>,
): Promise<ReadonlySet<string>> {
  const gone = new Set<string>();
  const get = (path: string, query?: string) =>
    transport.authenticatedFetch({ method: "GET", path, ...(query ? { query } : {}) });
  // The folderless route has no archive list. Ask for one turn from each thread.
  const folderless = asked
    .filter((thread) => thread.mode === THREAD_ROUTE.text)
    .map(async ({ threadId }) => {
      const path = `/api/chat/threads/${encodeURIComponent(threadId)}/window`;
      const response = await get(path, "?limit=1");
      if (response.status !== 400) return;
      const body = (await response.json()) as { readonly message?: unknown };
      if (GONE_THREAD_REPLIES.has(body.message)) gone.add(`chat:${threadId}`);
    });
  const listed = ([THREAD_ROUTE.folder, THREAD_ROUTE.checkout] as const).map(async (mode) => {
    const wanted = asked.filter((thread) => thread.mode === mode);
    if (wanted.length === 0) return;
    let response = await get(
      mode === THREAD_ROUTE.folder ? "/api/work/threads/bootstrap" : "/api/code/navigation",
    );
    // A host that predates the navigation read answers 404.
    if (mode === THREAD_ROUTE.checkout && response.status === 404)
      response = await get("/api/code/bootstrap");
    if (!response.ok) return;
    const body: unknown = await response.json();
    const { threads } = mode === THREAD_ROUTE.folder ? decodeFolder(body) : decodeCheckout(body);
    const lifecycles = new Map(threads.map((thread) => [String(thread.id), thread.lifecycle]));
    let hidden: boolean | undefined;
    for (const { threadId } of wanted) {
      const lifecycle = lifecycles.get(threadId);
      if (lifecycle === undefined) {
        // These lists also leave out an archived Project's threads, which still exist.
        hidden ??= decodeArchived(
          await (await get("/api/projects/bootstrap")).json(),
        ).archived.some((project) => project.type === mode);
        if (hidden) continue;
      } else if (lifecycle !== "deleting" && lifecycle !== "deleted") continue;
      gone.add(`${mode}:${threadId}`);
    }
  });
  await Promise.allSettled([...folderless, ...listed]);
  return gone;
}
