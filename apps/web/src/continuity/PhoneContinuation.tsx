import type { AccessActivityPort } from "@octant/client-runtime/access-activity-client";
import type { OctantMode } from "@octant/contracts/modes";
import { createContext, lazy, Suspense, useEffect, useMemo, useState, type ReactNode } from "react";

const ChoosePhone = lazy(() => import("./ChoosePhone"));

export interface PhoneLocation {
  readonly mode: OctantMode;
  readonly threadId: string;
  readonly turnId?: string;
  readonly diff?: { readonly checkoutId: string; readonly path: string };
}

export const PhoneContinuationContext = createContext<
  ((location: PhoneLocation) => void) | undefined
>(undefined);

export function PhoneContinuationProvider(props: {
  readonly port: AccessActivityPort | undefined;
  readonly children: ReactNode;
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
  return (
    <PhoneContinuationContext value={choose}>
      {props.children}
      {request && request.port === port && (
        <Suspense fallback={null}>
          <ChoosePhone
            location={request.location}
            port={request.port}
            onClose={() => setRequest(undefined)}
          />
        </Suspense>
      )}
    </PhoneContinuationContext>
  );
}
