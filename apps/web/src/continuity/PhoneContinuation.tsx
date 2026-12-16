import type { AccessActivityPort } from "@octant/client-runtime/access-activity-client";
import { createDesktopContinuationClient } from "@octant/client-runtime/continue-on-desktop";
import type { OctantMode } from "@octant/contracts/modes";
import { createContext, useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import "../styles/conversation-inputs.css";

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
  const { port } = props;
  const [location, setLocation] = useState<PhoneLocation>();
  const client = useMemo(
    () =>
      port?.windowCapability
        ? createDesktopContinuationClient({ ...port, windowCapability: port.windowCapability })
        : undefined,
    [port],
  );
  useEffect(() => setLocation(undefined), [client]);
  return (
    <PhoneContinuationContext value={client ? setLocation : undefined}>
      {props.children}
      {location && client && (
        <ChoosePhone location={location} client={client} onClose={() => setLocation(undefined)} />
      )}
    </PhoneContinuationContext>
  );
}

function ChoosePhone({
  location,
  client,
  onClose,
}: {
  readonly location: PhoneLocation;
  readonly client: ReturnType<typeof createDesktopContinuationClient>;
  readonly onClose: () => void;
}) {
  const title = useId();
  const [phones, setPhones] = useState<Awaited<ReturnType<typeof client.phones>>>();
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<string>();
  useEffect(() => {
    let active = true;
    void client.phones().then((list) => {
      if (!active) return;
      if (list === undefined)
        setNotice("Couldn’t read paired phones. Check this computer’s connection.");
      else if (!list.length)
        setNotice(
          "No phones found. Open Octant on a phone paired with this computer, check that it has Full access and try again.",
        );
      else setPhones(list);
    });
    return () => {
      active = false;
    };
  }, [client]);
  async function offer(deviceId: string, name: string) {
    setSending(true);
    const sent = await client.offer(deviceId, location);
    setNotice(
      sent
        ? "Open Octant on " + name + " within a minute and choose Open."
        : "Couldn’t offer this location. Check that the phone still has Full access and the location is current.",
    );
  }
  return (
    <OctantDialog
      open
      label="Continue on phone"
      labelledBy={title}
      onClose={onClose}
      className="continuation-dialog"
    >
      <h2 className="octant-dialog__title" id={title}>
        Continue on phone
      </h2>
      {notice ? (
        <p role="status">{notice}</p>
      ) : (
        <>
          <p>
            Choose a phone to open{" "}
            {location.diff
              ? "the diff for " + location.diff.path
              : location.turnId
                ? "this message"
                : "this thread"}
            . Your draft stays here.
          </p>
          {phones ? (
            <div className="continuation-dialog__input-choice">
              {phones.map(({ deviceId, name }) => (
                <OctantButton
                  key={deviceId}
                  disabled={sending}
                  variant="secondary"
                  onClick={() => void offer(deviceId, name)}
                >
                  {name}
                  {phones.some((other) => other.deviceId !== deviceId && other.name === name)
                    ? " · " + deviceId.slice(0, 8)
                    : ""}
                </OctantButton>
              ))}
            </div>
          ) : (
            <p role="status">Looking for phones…</p>
          )}
        </>
      )}
      <div className="octant-dialog__actions">
        <OctantButton variant="outline" onClick={onClose}>
          Close
        </OctantButton>
      </div>
    </OctantDialog>
  );
}
