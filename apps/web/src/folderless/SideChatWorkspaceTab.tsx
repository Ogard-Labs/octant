import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createThreadMentionClient, type ThreadMentionClient } from "@octant/client-runtime";
import type { PairedCredentialRequestsPort } from "@octant/client-runtime/paired-credential-requests-client";
import type { FolderlessThreadClient } from "@octant/client-runtime/folderless-thread-client";
import type { ThreadId } from "@octant/contracts/thread-id";
import {
  decodeMentionableThreadId,
  decodeThreadMentionRequestId,
  type SideChatSidecar,
} from "@octant/contracts";
import type { WorkspaceTab } from "@octant/contracts/shell";
import { buildModelPickerGroups } from "@octant/domain";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { composerThreadDrafts } from "../composer/composerThreadDraftStore";
import type { ProviderController } from "../providers/useProviderController";
import { OctantEmpty } from "../ui/base/OctantEmpty";
import { ToolUnavailable } from "../shell/ToolUnavailable";
import { RefreshCw } from "../ui/icons";
import { createLocalCredentialRequestsPort } from "../credentials/CredentialRequests";
import { SideChatPanel } from "./SideChatPanel";
import {
  useFolderlessThreadController,
  type FolderlessThreadReadCursorStore,
} from "./useFolderlessThreadController";
import { useSayInThread } from "../shell/threadNotices";

const FolderlessWorkspace = lazy(() =>
  import("./FolderlessWorkspace").then((module) => ({ default: module.FolderlessWorkspace })),
);

/**
 * The provider facts a sidecar's Chat surface reads. Narrowed on purpose: the
 * Side Chat tab presents provider and model honestly but has no business with
 * the rest of the provider controller's mutations.
 */
export type SideChatProviderView = Pick<
  ProviderController,
  "defaults" | "instances" | "observedByInstance" | "snapshot"
>;

export interface SideChatWorkspaceTabProps {
  readonly tab: Extract<WorkspaceTab, { kind: "side-chat" }>;
  readonly folderlessThreadClient: FolderlessThreadClient;
  readonly folderlessThreadReadCursorStore: FolderlessThreadReadCursorStore;
  readonly providerController?: SideChatProviderView;
  /** Injected mention client; otherwise built from the loopback server URL. */
  readonly threadMentionClient?: ThreadMentionClient;
  /** Called with the host's sidecar so the shell can persist the tab identity. */
  readonly onSidecarOpened?: (sidecar: SideChatSidecar) => void;
  readonly serverUrl?: string;
  readonly windowCapability?: string;
}

/** Questions any thread can answer, for a person who has none ready. */
const SIDE_CHAT_EXAMPLES = [
  "What has this thread done so far?",
  "What is left to do?",
  "What should I check first?",
] as const;

/**
 * The Side Chat workspace tab.
 *
 * The tab carries the source thread it asks about; the host owns which sidecar
 * that resolves to. This component only turns the tab's persisted identity into
 * the panel's contract and renders the sidecar as the ordinary Chat surface —
 * it never decides that a sidecar exists, and it never hands the sidecar any
 * authority over the source thread.
 */
export function SideChatWorkspaceTab(props: SideChatWorkspaceTabProps) {
  const { serverUrl, threadMentionClient, windowCapability } = props;
  const mentionClient = useMemo(() => {
    if (threadMentionClient !== undefined) return threadMentionClient;
    if (serverUrl === undefined || windowCapability === undefined) return undefined;
    try {
      return createThreadMentionClient({
        baseUrl: serverUrl,
        fetch: globalThis.fetch,
        windowCapability,
      });
    } catch {
      return undefined;
    }
  }, [serverUrl, threadMentionClient, windowCapability]);
  const credentialRequestsPort = useMemo(
    () => createLocalCredentialRequestsPort(serverUrl, windowCapability),
    [serverUrl, windowCapability],
  );
  const tab = props.tab;
  const onSidecarOpened = props.onSidecarOpened;
  return (
    <SideChatPanel
      {...(mentionClient === undefined ? {} : { client: mentionClient })}
      {...(onSidecarOpened === undefined || tab.sidecarThreadId !== undefined
        ? {}
        : { onSidecarOpened })}
      sourceThreadId={tab.sourceThreadId}
      renderSidecar={(sidecarThreadId, sidecar, reach) =>
        // A restored tab names the sidecar it was showing. When the host answers
        // with a different one, the recorded sidecar is gone and this lane's
        // conversation with it; say so rather than presenting a fresh, empty
        // thread as the restored one.
        tab.sidecarThreadId !== undefined &&
        String(tab.sidecarThreadId) !== String(sidecarThreadId) ? (
          <ToolUnavailable
            reason="Close this tab and open Side Chat again from the thread."
            failed
            title="This conversation no longer exists"
          />
        ) : (
          <SideChatSidecarSurface
            key={String(sidecarThreadId)}
            folderlessThreadClient={props.folderlessThreadClient}
            folderlessThreadReadCursorStore={props.folderlessThreadReadCursorStore}
            {...(mentionClient === undefined ? {} : { threadMentionClient: mentionClient })}
            {...(credentialRequestsPort === undefined
              ? {}
              : { credentialRequests: credentialRequestsPort })}
            {...(props.providerController === undefined
              ? {}
              : { providerController: props.providerController })}
            reach={reach}
            sidecarThreadId={sidecarThreadId}
            sidecar={sidecar}
          />
        )
      }
    />
  );
}

/**
 * The sidecar rendered as ordinary Chat.
 *
 * It reads the sidecar thread directly rather than picking it out of a Chat
 * listing, which is what keeps the host's hidden-sidecar rule intact: the
 * sidecar stays out of Recents, Unfiled, and Project nesting while still being
 * openable here. Deliberately no extension client, canvas client, or Side Chat
 * callback: a Side Chat turn is an ordinary folderless turn and must not be able to
 * approve a tool, act on the source thread, or spawn a second sidecar.
 */
function SideChatSidecarSurface(props: {
  readonly folderlessThreadClient: FolderlessThreadClient;
  readonly folderlessThreadReadCursorStore: FolderlessThreadReadCursorStore;
  readonly providerController?: SideChatProviderView;
  readonly sidecarThreadId: ThreadId;
  readonly sidecar: SideChatSidecar;
  /** What this conversation can read of the thread it is about, in one sentence. */
  readonly reach: string;
  readonly threadMentionClient?: ThreadMentionClient;
  readonly credentialRequests?: PairedCredentialRequestsPort;
}) {
  const controller = useFolderlessThreadController({
    // The App-level controller already refreshes navigation from the Machine
    // change feed; a second timer here only repeated its reads once a second.
    navigationRefreshMs: 0,
    activeThreadId: props.sidecarThreadId,
    client: props.folderlessThreadClient,
    readCursorStore: props.folderlessThreadReadCursorStore,
  });
  const [returnPending, setReturnPending] = useState(false);
  const sayInThread = useSayInThread();
  const sayReturn = (tone: "neutral" | "warning", text: string) =>
    sayInThread?.(String(props.sidecarThreadId), { tone, text });
  const live = useRef(true);
  const pending = useRef(false);
  const activeReturn = useRef<AbortController | undefined>(undefined);
  const identity = `${props.sidecarThreadId}:${props.sidecar.sourceThreadId}`;
  const identityRef = useRef(identity);
  identityRef.current = identity;
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      activeReturn.current?.abort();
    };
  }, []);
  const providerController = props.providerController;
  const returnClient = props.threadMentionClient;
  const providerGroups = useMemo(
    () =>
      providerController === undefined
        ? []
        : buildModelPickerGroups({
            instances: providerController.instances,
            observedByInstance: providerController.observedByInstance,
            providerOrder: providerController.defaults?.providerOrder ?? [],
            hiddenModels: providerController.defaults?.hiddenModels ?? [],
            mode: THREAD_ROUTE.text,
          }),
    [providerController],
  );
  if (controller.status === "disconnected" && controller.activeView === undefined) {
    return (
      <ToolUnavailable
        action={{ label: "Try again", onClick: controller.retry, glyph: RefreshCw }}
        reason={controller.errorMessage ?? "This computer did not answer."}
        failed
        title="This conversation can't be read"
      />
    );
  }
  return (
    <Suspense fallback={<OctantEmpty state="loading" title="Loading Side Chat" />}>
      <FolderlessWorkspace
        controller={controller}
        emptyConversation={{
          title: "Ask about this thread",
          detail: props.reach,
          examples: SIDE_CHAT_EXAMPLES,
        }}
        firstMessagePlaceholder="Ask something on the side…"
        replyPlaceholder="Ask in Side Chat…"
        sideChat
        sideChatReturnPending={returnPending}
        {...(props.credentialRequests === undefined
          ? {}
          : { pairedCredentialRequests: props.credentialRequests })}
        {...(returnClient === undefined
          ? {}
          : {
              onReturnSideChatReply: async (turnId, attemptId) => {
                if (pending.current) return;
                pending.current = true;
                setReturnPending(true);
                const abort = new AbortController();
                activeReturn.current = abort;
                // Match the existing bounded folder-read budget. A transport may
                // ignore abort, so race the entire prepare read, including decoding.
                let removeAbort = () => {};
                const stopped = new Promise<never>((_resolve, reject) => {
                  const refuse = () => reject(new Error("Side Chat preparation was interrupted."));
                  abort.signal.addEventListener("abort", refuse, { once: true });
                  removeAbort = () => abort.signal.removeEventListener("abort", refuse);
                });
                const deadline = setTimeout(() => abort.abort(), 20_000);
                try {
                  const result = await Promise.race([
                    returnClient.execute(
                      {
                        kind: "prepare-side-chat-return",
                        requestId: decodeThreadMentionRequestId(globalThis.crypto.randomUUID()),
                        sidecarThreadId: decodeMentionableThreadId(
                          String(props.sidecar.sidecarThreadId),
                        ),
                        expectedSourceThreadId: props.sidecar.sourceThreadId,
                        turnId,
                        attemptId,
                      },
                      abort.signal,
                    ),
                    stopped,
                  ]);
                  if (!live.current || identityRef.current !== identity || abort.signal.aborted)
                    return;
                  if (
                    result.kind !== "side-chat-draft-prepared" ||
                    String(result.reference.sourceThreadId) !==
                      String(props.sidecar.sourceThreadId) ||
                    String(result.reference.sidecarThreadId) !== String(props.sidecarThreadId)
                  )
                    throw new Error("unavailable");
                  const saved = composerThreadDrafts.appendSideChatReturn(result);
                  if (saved.status === "refused") sayReturn("warning", saved.message);
                  else if (saved.status === "unpersisted")
                    sayReturn(
                      "warning",
                      "Added to the draft in this window, but not saved. Nothing was sent.",
                    );
                  else
                    sayReturn(
                      "neutral",
                      "Added to the saved draft. Your text is kept. Nothing was sent or queued.",
                    );
                } catch {
                  if (live.current)
                    sayReturn(
                      "warning",
                      "Could not add this reply to the draft. Reopen the thread and Side Chat, then try again. Nothing was sent.",
                    );
                } finally {
                  clearTimeout(deadline);
                  removeAbort();
                  if (activeReturn.current === abort) activeReturn.current = undefined;
                  pending.current = false;
                  if (live.current) setReturnPending(false);
                }
              },
            })}
        providerGroups={providerGroups}
        {...(providerController?.snapshot === undefined
          ? {}
          : { providerSnapshot: providerController.snapshot })}
        {...(props.threadMentionClient === undefined
          ? {}
          : { threadMentionClient: props.threadMentionClient })}
      />
    </Suspense>
  );
}
