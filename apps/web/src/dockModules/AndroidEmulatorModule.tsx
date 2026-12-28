import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import { decodeThreadId } from "@octant/contracts";
import { AndroidEmulatorPane } from "../android/AndroidEmulatorPane";
import { nativeCodeWorkspaceApprovals } from "../checkout/codeWorkspaceApprovals";
import { loading, unavailable } from "./moduleState";
import type { ThreadUtilityDockContentProps } from "../shell/dockModuleContext";

export type AndroidEmulatorModuleProps = Pick<
  ThreadUtilityDockContentProps,
  "androidToolchainClient" | "checkoutThreadView" | "hostBridge" | "subject" | "windowCapability"
>;

export default function AndroidEmulatorModule(props: AndroidEmulatorModuleProps) {
  if (props.subject.mode !== THREAD_ROUTE.checkout)
    return unavailable("android-emulator", "Open a thread with a checkout.");
  const view = props.checkoutThreadView;
  const threadId = decodeThreadId(props.subject.threadId);
  if (view === undefined || String(view.thread.id) !== String(threadId)) {
    return loading("Android emulator");
  }
  if (props.androidToolchainClient === undefined) {
    return unavailable(
      "android-emulator",
      "This window can't reach the Android tools on this computer.",
    );
  }
  const approvals = nativeCodeWorkspaceApprovals(props.hostBridge, view);
  return (
    <AndroidEmulatorPane
      client={props.androidToolchainClient}
      createUuid={() => globalThis.crypto.randomUUID()}
      {...(props.hostBridge === undefined ? {} : { hostBridge: props.hostBridge })}
      {...(approvals?.android === undefined ? {} : { requestApproval: approvals.android })}
      thread={view.thread}
      checkoutId={view.checkout.id}
    />
  );
}
