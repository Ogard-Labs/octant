import { createDesktopContinuationClient } from "@octant/client-runtime/continue-on-desktop";
import type { AccessActivityPort } from "@octant/client-runtime/access-activity-client";
import type {
  DesktopContinuation,
  DesktopContinuationOffer,
} from "@octant/contracts/continue-on-desktop";
import { useEffect, useMemo, useState } from "react";
import { OctantToast } from "../ui/base/OctantToast";

const labels = { thread: "Open thread", turn: "Open message", diff: "Open diff" };

/** Only the window's own click navigates. Receiving a location never moves focus. */
export function DesktopContinuationNotice(props: {
  readonly port: AccessActivityPort;
  readonly revision: number;
  readonly onOpen: (location: DesktopContinuation) => void;
}) {
  const client = useMemo(
    () =>
      props.port.windowCapability
        ? createDesktopContinuationClient({
            ...props.port,
            windowCapability: props.port.windowCapability,
          })
        : undefined,
    [props.port],
  );
  const [offer, setOffer] = useState<DesktopContinuationOffer>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!client || props.revision === 0) return;
    void client.take().then((next) => {
      if (next !== undefined) {
        setFailed(false);
        setOffer(next);
      }
    });
  }, [client, props.revision]);
  if (failed)
    return (
      <OctantToast
        title="Couldn't continue here"
        detail="This location is no longer available. Try again from your phone."
        tone="warning"
        onDismiss={() => setFailed(false)}
      />
    );
  if (offer === undefined || client === undefined) return null;
  const open = async () => {
    setOffer(undefined);
    const result = await client.open(offer.requestId);
    if (result === undefined) setFailed(true);
    else props.onOpen(result);
  };
  return (
    <OctantToast
      key={offer.requestId}
      title="Continue from phone"
      detail={offer.title}
      action={{ label: labels[offer.destination], onSelect: () => void open() }}
      onDismiss={() => setOffer(undefined)}
      leavesAfterMs={60000}
      lasting
    />
  );
}
