import type {
  ContinuationDesign,
  ContinuationMessage,
  ContinuationLine,
  DesktopContinuation,
  WorkspaceCommand,
} from "@octant/contracts/continue-on-desktop";
import type { AccessActivityPort } from "@octant/client-runtime/access-activity-client";
import type { ThreadRoute } from "@octant/contracts/thread-route";
import { createContext, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";

const ChoosePhone = lazy(() => import("./ChoosePhone"));

export interface PhoneLocation {
  readonly mode: ThreadRoute;
  readonly threadId: string;
  readonly turnId?: string;
  readonly message?: ContinuationMessage;
  readonly diff?: {
    readonly checkoutId: string;
    readonly path: string;
    readonly line?: ContinuationLine;
  };
  /** A design on a Canvas this thread made, which the phone opens itself. */
  readonly canvas?: ContinuationDesign;
}

export const ContinuedMessageContext = createContext<ContinuationMessage | undefined>(undefined);

export const PhoneContinuationContext = createContext<
  ((location: PhoneLocation) => void) | undefined
>(undefined);

export function PhoneContinuationProvider(props: {
  readonly port: AccessActivityPort | undefined;
  readonly children: ReactNode;
  readonly message?: ContinuationMessage | undefined;
  readonly active?: Pick<WorkspaceCommand, "mode" | "threadId" | "view"> | undefined;
  readonly onResume?: ((location: DesktopContinuation) => void) | undefined;
}) {
  const port = useMemo(
    () =>
      props.port?.windowCapability
        ? { ...props.port, windowCapability: props.port.windowCapability }
        : undefined,
    [props.port],
  );
  const [request, setRequest] = useState<{
    readonly port: Required<AccessActivityPort>;
    readonly location: PhoneLocation;
  }>();
  const choose = useMemo(
    () => (port ? (location: PhoneLocation) => setRequest({ port, location }) : undefined),
    [port],
  );
  useEffect(() => setRequest(undefined), [port]);
  const { mode, threadId, view } = props.active ?? {};
  useEffect(() => {
    if (!port || !mode || !threadId || !view) return;
    let active = true;
    void import("@octant/client-runtime/continue-on-desktop").then(
      ({ createDesktopContinuationClient }) => {
        if (active)
          void createDesktopContinuationClient(port).workspace({
            kind: "workspace",
            action: "visit",
            mode,
            threadId,
            view,
          });
      },
    );
    return () => {
      active = false;
    };
  }, [port, mode, threadId, view]);
  return (
    <PhoneContinuationContext value={choose}>
      <ContinuedMessageContext value={props.message}>{props.children}</ContinuedMessageContext>
      {request && request.port === port && (
        <Suspense fallback={null}>
          <ChoosePhone
            location={request.location}
            port={request.port}
            onResume={props.onResume}
            view={
              request.location.diff
                ? "review"
                : props.active?.threadId === request.location.threadId &&
                    props.active.mode === request.location.mode
                  ? props.active.view
                  : "conversation"
            }
            onClose={() => setRequest(undefined)}
          />
        </Suspense>
      )}
    </PhoneContinuationContext>
  );
}
