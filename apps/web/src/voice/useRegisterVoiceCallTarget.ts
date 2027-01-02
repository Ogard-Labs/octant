import { useEffect, useRef } from "react";
import { useVoiceCall, type VoiceCallThreadBridge } from "./VoiceCallContext";

/**
 * Registers an active thread workspace so desktop calls connect to its real
 * submission queue, ended turns, and live approval cards.
 */
export function useRegisterVoiceCallTarget(bridge: VoiceCallThreadBridge | undefined): void {
  const voiceCall = useVoiceCall();
  const register = voiceCall?.registerTargetBridge;
  const latestRef = useRef(bridge);
  latestRef.current = bridge;

  const mode = bridge?.target.mode;
  const threadId = bridge?.target.threadId;
  const canSubmit = bridge?.canSubmit;
  const heldReason = bridge?.heldReason;
  const pendingDecisions = bridge?.pendingDecisions;
  const isCoordinator = bridge?.isCoordinator;
  const thread = bridge?.thread;
  const title = bridge?.target.title;
  const agentLabel = bridge?.target.agentLabel;

  useEffect(() => {
    const initial = latestRef.current;
    if (register === undefined || initial === undefined) return undefined;
    let active = true;
    const boundMode = initial.target.mode;
    const boundThreadId = initial.target.threadId;
    const boundHostLabel = initial.target.hostLabel;
    const stableBridge: VoiceCallThreadBridge = {
      get target() {
        return latestRef.current?.target ?? initial.target;
      },
      get canSubmit() {
        return active && (latestRef.current?.canSubmit ?? false);
      },
      get heldReason() {
        return latestRef.current?.heldReason;
      },
      get isCoordinator() {
        return latestRef.current?.isCoordinator;
      },
      get pendingDecisions() {
        return latestRef.current?.pendingDecisions ?? 0;
      },
      get thread() {
        return latestRef.current?.thread;
      },
      submitUtterance: (utteranceId, text) => {
        const cur = latestRef.current;
        if (
          !active ||
          cur === undefined ||
          cur.target.mode !== boundMode ||
          cur.target.threadId !== boundThreadId ||
          cur.target.hostLabel !== boundHostLabel
        ) {
          return Promise.resolve({
            ok: false,
            message: "Return to the original thread before sending another spoken turn.",
          });
        }
        return cur.submitUtterance(utteranceId, text);
      },
      ...(initial.onReturn === undefined
        ? {}
        : { onReturn: () => latestRef.current?.onReturn?.() }),
      ...(initial.onInspectThread === undefined
        ? {}
        : {
            onInspectThread: (m: string, id: string) => latestRef.current?.onInspectThread?.(m, id),
          }),
    };
    const unregister = register(stableBridge);
    return () => {
      active = false;
      unregister();
    };
  }, [
    register,
    mode,
    threadId,
    canSubmit,
    heldReason,
    pendingDecisions,
    isCoordinator,
    thread,
    title,
    agentLabel,
  ]);
}
