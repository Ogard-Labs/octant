import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";
import { unavailable } from "./moduleState";
import { DockDocumentTool } from "../shell/DockDocumentTool";
import { decodeCodeThreadId } from "@octant/contracts";

type Props = Pick<
  ThreadUtilityDockContentProps,
  "codeClient" | "onOpenFile" | "serverUrl" | "subject" | "windowCapability" | "writtenDocumentPath"
>;

export default function DocumentModule(props: Props) {
  if (props.subject.mode !== "code" || props.codeClient === undefined) {
    return unavailable("Document", "Document preview is unavailable for this thread.");
  }
  if (props.writtenDocumentPath === undefined) {
    return unavailable("Document", "This thread has not written a document yet.");
  }
  return (
    <DockDocumentTool
      key={JSON.stringify([
        props.subject.threadId,
        props.subject.checkoutId,
        props.writtenDocumentPath,
      ])}
      {...(props.subject.checkoutId === undefined ? {} : { checkoutId: props.subject.checkoutId })}
      client={props.codeClient}
      onOpenFile={props.onOpenFile}
      path={props.writtenDocumentPath}
      {...(props.serverUrl === undefined ? {} : { serverUrl: props.serverUrl })}
      threadId={decodeCodeThreadId(props.subject.threadId)}
      {...(props.windowCapability === undefined
        ? {}
        : { windowCapability: props.windowCapability })}
    />
  );
}
