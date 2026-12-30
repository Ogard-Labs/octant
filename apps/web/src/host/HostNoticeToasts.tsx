import {
  createAccessActivityClient,
  type AccessActivityPort,
} from "@octant/client-runtime/access-activity-client";
import type { DesktopContinuation } from "@octant/contracts/continue-on-desktop";
import { lazy, Suspense, useMemo } from "react";
import { DesktopContinuationNotice } from "./DesktopContinuationNotice";
import { hubAdministrationOf, type OctantHostBridge } from "../shell/hostBridge";
import { LazyPartBoundary } from "../shell/windowNotice";
import { OctantToast } from "../ui/base/OctantToast";
import { useSettingsDisplay } from "../privacy/displayMask";
import { describeGroupEnded, describeNoticeToast, useChangeNotices } from "./changeNoticeState";
import type { RestartNoticeThread } from "./hostRestartNotice";
import { useHostFederationStack } from "./useHostFederationLifecycle";
import { useHostMemoryNotice, type HostMemoryStatusSource } from "./useHostMemoryNotice";
import { useHostRestartNotice, type HostRestartStatusSource } from "./useHostRestartNotice";

const ConnectInWindow = lazy(() => import("../connect/ConnectInWindow"));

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
  readonly onOpenConnect: () => void;
  /** Opens what takes up a person's room on Octant Connect. */
  readonly onOpenConnectRoom: () => void;
  readonly onContinueFromPhone?: ((location: DesktopContinuation) => void) | undefined;
  readonly bridge?: OctantHostBridge | undefined;
}) {
  const client = useMemo(() => createAccessActivityClient(props.port), [props.port]);
  const { notices, act } = useChangeNotices(client, props.changeRevision);
  const display = useSettingsDisplay();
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
  const stack = useHostFederationStack();
  // Only this computer's own window signs it in or accepts others.
  const connectHub =
    props.bridge?.managedInOctant === true ? undefined : hubAdministrationOf(props.bridge);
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
            newest.kind === "group-ended"
              ? describeGroupEnded(newest, display.enabled)
              : newest.kind === "provider-key-replaced"
                ? "Revoke who did it in Settings › Computers & devices. A replaced key has no Undo."
                : "Undo it or revoke who did it in Settings › Computers & devices."
          }
          key={newest.noticeId}
          onDismiss={() => void act("dismiss", newest.noticeId)}
          title={describeNoticeToast(newest, display.enabled)}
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
          waitsForDialog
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
          waitsForDialog
        />
      )}
      {connectHub === undefined ? null : (
        <LazyPartBoundary what="Octant Connect">
          <Suspense fallback={null}>
            <ConnectInWindow
              addComputerThroughConnect={props.bridge?.addComputerThroughConnect}
              externalUrlHost={props.bridge}
              hub={connectHub}
              onOpenRoom={props.onOpenConnectRoom}
              onOpenSettings={props.onOpenConnect}
              stack={stack}
            />
          </Suspense>
        </LazyPartBoundary>
      )}
    </>
  );
}
