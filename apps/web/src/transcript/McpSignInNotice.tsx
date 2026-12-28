import type { ExtensionClient } from "@octant/client-runtime/extension-client";
import type { ExtensionSelection } from "@octant/contracts/extensions";
import type { ThreadMessageQueueItem } from "@octant/contracts";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { lazy, Suspense } from "react";
import type { ComposerExtensionSelection } from "../composer/composerExtensionSelection";
import type { ComposerNoticeItem } from "../composer/ComposerNotice";

const McpSignInNotices = lazy(() =>
  import("./McpSignInNotices").then(({ McpSignInNotices }) => ({ default: McpSignInNotices })),
);

export interface McpSignInNoticeProps {
  /** Absent for a thread shown read-only. */
  readonly client: ExtensionClient | undefined;
  readonly mode: ThreadRoute;
  readonly threadId: string | undefined;
  /** The composer's selections, which the next message carries. */
  readonly receipts: ReadonlyArray<ComposerExtensionSelection>;
  /** The thread's message queue; a message not yet running is a next turn too. */
  readonly queued: ReadonlyArray<ThreadMessageQueueItem> | undefined;
  /** What a Retry or a scheduled resume would send besides. */
  readonly selections: ReadonlyArray<ExtensionSelection>;
  /** Resolves a composer reference again, for one refused before the sign-in. */
  readonly onResolveReference: (reference: string) => Promise<unknown>;
  readonly turnActive: boolean;
  /** Hands the thread's composer what to say; an empty list once nothing waits. */
  readonly onNotices: (notices: ReadonlyArray<ComposerNoticeItem>) => void;
}

/**
 * The sign-in an MCP server of this thread is waiting for, said by the thread's
 * composer. It draws nothing itself. Only a client that may sign in asks, so
 * every other device loads and says nothing.
 */
export function McpSignInNotice(props: McpSignInNoticeProps) {
  const { client, threadId } = props;
  if (
    threadId === undefined ||
    client?.toolGrantsAvailable !== true ||
    client.mcpServersAwaitingSignIn === undefined
  )
    return null;
  return (
    <Suspense fallback={null}>
      <McpSignInNotices key={threadId} {...props} client={client} threadId={threadId} />
    </Suspense>
  );
}
