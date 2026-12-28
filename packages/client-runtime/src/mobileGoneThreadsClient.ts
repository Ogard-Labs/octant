import { CodeNavigation, decodeHostAnswer, FolderThreadBootstrap } from "@octant/contracts";
import { Schema } from "effect";
import type { MobileInboxMode, MobileRemoteTransport } from "./mobileInboxClient";
import { FOLDERLESS_THREAD_DELETING, FOLDERLESS_THREAD_MISSING } from "./threadFailureWords";

const decodeWork = decodeHostAnswer(FolderThreadBootstrap);
const decodeCode = decodeHostAnswer(CodeNavigation);
const decodeArchived = decodeHostAnswer(
  Schema.Struct({ archived: Schema.Array(Schema.Struct({ type: Schema.String })) }),
);
// The host answers a deleted or missing Chat thread with these words and no
// code of its own (`assertReadableThreadWithoutFolder` in the server's chatService).
// Other words leave the draft in place, so new wording only keeps drafts longer.
const CHAT_GONE: ReadonlySet<unknown> = new Set([
  FOLDERLESS_THREAD_MISSING,
  FOLDERLESS_THREAD_DELETING,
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
  // No Chat list holds archived Chats, so each is asked for by itself, one turn of it.
  const chats = asked
    .filter((thread) => thread.mode === "chat")
    .map(async ({ threadId }) => {
      const path = `/api/chat/threads/${encodeURIComponent(threadId)}/window`;
      const response = await get(path, "?limit=1");
      if (response.status !== 400) return;
      const body = (await response.json()) as { readonly message?: unknown };
      if (CHAT_GONE.has(body.message)) gone.add(`chat:${threadId}`);
    });
  const listed = (["work", "code"] as const).map(async (mode) => {
    const wanted = asked.filter((thread) => thread.mode === mode);
    if (wanted.length === 0) return;
    let response = await get(
      mode === "work" ? "/api/work/threads/bootstrap" : "/api/code/navigation",
    );
    // A host that predates the navigation read answers 404.
    if (mode === "code" && response.status === 404) response = await get("/api/code/bootstrap");
    if (!response.ok) return;
    const body: unknown = await response.json();
    const { threads } = mode === "work" ? decodeWork(body) : decodeCode(body);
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
  await Promise.allSettled([...chats, ...listed]);
  return gone;
}
