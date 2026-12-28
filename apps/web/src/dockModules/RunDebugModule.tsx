import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { createCodeDebugClient } from "@octant/client-runtime/code-debug-client";
import { decodeThreadId } from "@octant/contracts/thread-id";
import { useMemo } from "react";
import { RunDebugPanel } from "../debug/RunDebugPanel";
import { unavailable } from "./moduleState";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";

export type RunDebugModuleProps = Pick<
  ThreadUtilityDockContentProps,
  | "onOpenFile"
  | "onOpenSettings"
  | "serverUrl"
  | "subject"
  | "windowCapability"
  | "checkoutThreadClient"
  | "checkoutThreadView"
>;

export default function RunDebugModule(props: RunDebugModuleProps) {
  const { serverUrl, windowCapability } = props;
  // A base URL the client refuses (a remote host over plain HTTP) leaves the
  // tool unavailable rather than broken.
  const client = useMemo(() => {
    if (serverUrl === undefined || windowCapability === undefined) return undefined;
    try {
      return createCodeDebugClient({
        baseUrl: serverUrl,
        fetch: globalThis.fetch,
        windowCapability,
      });
    } catch {
      return undefined;
    }
  }, [serverUrl, windowCapability]);
  const threadId = useMemo(() => {
    try {
      return decodeThreadId(props.subject.threadId);
    } catch {
      return undefined;
    }
  }, [props.subject.threadId]);
  const { checkoutId } = props.subject;
  const view = props.checkoutThreadView;
  const currentProject =
    view !== undefined &&
    String(view.thread.id) === props.subject.threadId &&
    String(view.checkout.id) === String(checkoutId) &&
    String(view.thread.projectId) === String(props.subject.projectId) &&
    view.checkout.availability === "available" &&
    view.checkout.kind !== "remote-root"
      ? view.thread.projectId
      : undefined;
  if (props.subject.mode !== THREAD_ROUTE.checkout || threadId === undefined) {
    return unavailable("debug", "Open a thread with a checkout.");
  }
  if (checkoutId === undefined) {
    return unavailable("debug", "This thread has no checkout to run a program in yet.");
  }
  if (client === undefined) {
    return unavailable("debug", "This window can't reach this computer.");
  }
  return (
    <RunDebugPanel
      checkoutId={checkoutId}
      client={client}
      {...(props.checkoutThreadClient === undefined || currentProject === undefined
        ? {}
        : { fileClient: props.checkoutThreadClient, projectId: currentProject })}
      key={`${serverUrl}:${String(currentProject)}:${String(threadId)}:${String(checkoutId)}`}
      onOpenFile={props.onOpenFile}
      {...(props.onOpenSettings === undefined
        ? {}
        : {
            onOpenAdapterSettings: () =>
              props.onOpenSettings?.({
                section: "editor",
                setting: "code-toolchains-debug-adapters" as never,
              }),
          })}
      threadId={threadId}
    />
  );
}
