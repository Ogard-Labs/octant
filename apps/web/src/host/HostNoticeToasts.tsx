import {
  createAccessActivityClient,
  type AccessActivityPort,
} from "@octant/client-runtime/access-activity-client";
import type { DesktopContinuation } from "@octant/contracts/continue-on-desktop";
import { useMemo } from "react";
import { DesktopContinuationNotice } from "./DesktopContinuationNotice";
import { OctantToast } from "../ui/base/OctantToast";
import { describeNotice, useChangeNotices } from "./changeNoticeState";
import type { RestartNoticeThread } from "./hostRestartNotice";
import { useHostMemoryNotice, type HostMemoryStatusSource } from "./useHostMemoryNotice";
import { useHostRestartNotice, type HostRestartStatusSource } from "./useHostRestartNotice";

const TRANSIENT_NOTICE_MS = 10_000;

type HostNoticeStatus = Awaited<ReturnType<HostMemoryStatusSource["status"]>> &
  Awaited<ReturnType<HostRestartStatusSource["status"]>>;

interface HostNoticeStatusSource {
  status(): Promise<HostNoticeStatus>;
}

/** Host notices mount together after the shell's first render. */
export function HostNoticeToasts(props: {
  readonly port: AccessActivityPort;
  readonly host: HostNoticeStatusSource;
  readonly changeRevision: number;
  readonly onReview: () => void;
  readonly restartThreads: ReadonlyArray<RestartNoticeThread>;
  readonly onOpenThread: (thread: RestartNoticeThread) => void;
  readonly onOpenHost: () => void;
  readonly onContinueFromPhone?: ((location: DesktopContinuation) => void) | undefined;
}) {
  const client = useMemo(() => createAccessActivityClient(props.port), [props.port]);
  const { notices, act } = useChangeNotices(client, props.changeRevision);
  // Both notice hooks poll `host.status()` on the same 60 s cadence; share one
  // in-flight promise so the host is asked once per tick instead of twice.
  const sharedHost = useMemo<HostNoticeStatusSource>(() => {
    let inflight: Promise<HostNoticeStatus> | undefined;
    return {
      status: () => {
        if (inflight !== undefined) return inflight;
        const pending = props.host.status();
        inflight = pending;
        const clear = () => {
          if (inflight === pending) inflight = undefined;
        };
        void pending.then(clear, clear);
        return pending;
      },
    };
  }, [props.host]);
  const [restart, dismissRestart] = useHostRestartNotice(sharedHost, props.restartThreads);
  const [memory, dismissMemory] = useHostMemoryNotice(sharedHost);
  const newest = notices[0];
  const restartThread = restart?.open;
  return (
    <>
      {props.onContinueFromPhone === undefined ? null : (
        <DesktopContinuationNotice
          port={props.port}
          revision={props.changeRevision}
          onOpen={props.onContinueFromPhone}
        />
      )}
      {newest === undefined ? null : (
        <OctantToast
          action={{ label: "Review", onSelect: props.onReview }}
          detail={
            newest.kind === "provider-key-replaced"
              ? "Revoke who did it in Settings › Remote access. A replaced key has no Undo."
              : "Undo it or revoke who did it in Settings › Remote access."
          }
          key={newest.noticeId}
          onDismiss={() => void act("dismiss", newest.noticeId)}
          title={describeNotice(newest)}
          tone="warning"
        />
      )}
      {restart === undefined ? null : (
        <OctantToast
          {...(restartThread === undefined
            ? {}
            : {
                action: {
                  label: `Open ${restartThread.title}`,
                  onSelect: () => props.onOpenThread(restartThread),
                },
              })}
          detail={restart.detail}
          onDismiss={dismissRestart}
          title={restart.title}
          tone={restart.needsYou ? "warning" : "neutral"}
        />
      )}
      {memory === undefined ? null : (
        <OctantToast
          action={{ label: "View this computer", onSelect: props.onOpenHost }}
          detail={memory.detail}
          // A later notice must start its own dismissal timer.
          key={memory.id}
          {...(memory.transient ? { leavesAfterMs: TRANSIENT_NOTICE_MS } : {})}
          onDismiss={dismissMemory}
          title={memory.title}
        />
      )}
    </>
  );
}
