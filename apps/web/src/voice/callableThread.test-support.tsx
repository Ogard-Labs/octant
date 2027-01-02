import type { ThreadRoute } from "@octant/contracts/thread-route";
import type { ReactNode } from "react";
import { SpeechCapabilityProvider } from "./SpeechCapabilityContext";
import { useVoiceCall, type VoiceCallThreadBridge } from "./VoiceCallContext";

/**
 * A window in which a voice call can reach the thread a test draws, and what a
 * call finds there: whether the thread takes a spoken message, and its answer.
 */
export function callableThread(mode: ThreadRoute, threadId: string) {
  let found: VoiceCallThreadBridge | undefined;
  function Listener() {
    found = useVoiceCall()?.getTargetBridge(mode, threadId);
    return null;
  }
  return {
    Window: (props: { readonly children?: ReactNode }) => (
      <SpeechCapabilityProvider client={undefined} instances={[]} settings={{}}>
        {props.children}
        <Listener />
      </SpeechCapabilityProvider>
    ),
    target: (): VoiceCallThreadBridge => {
      if (found === undefined) throw new Error("No call can reach this thread.");
      return found;
    },
  };
}
