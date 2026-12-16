import { createDesktopContinuationClient } from "@octant/client-runtime/continue-on-desktop";
import type { AccessActivityPort } from "@octant/client-runtime/access-activity-client";
import { useEffect, useId, useMemo, useState } from "react";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantDialog } from "../ui/base/OctantDialog";
import type { PhoneLocation } from "./PhoneContinuation";
import "../styles/conversation-inputs.css";

export default function ChoosePhone({
  location,
  port,
  onClose,
}: {
  readonly location: PhoneLocation;
  readonly port: Required<AccessActivityPort>;
  readonly onClose: () => void;
}) {
  const client = useMemo(() => createDesktopContinuationClient(port), [port]);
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
