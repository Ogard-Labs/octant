import { createDesktopContinuationClient } from "@octant/client-runtime/continue-on-desktop";
import type { AccessActivityPort } from "@octant/client-runtime/access-activity-client";
import type {
  DesktopContinuation,
  DesktopContinuationOffer,
} from "@octant/contracts/continue-on-desktop";
import { useEffect, useMemo, useRef, useState } from "react";
import { composerThreadDrafts } from "../composer/composerThreadDraftStore";
import { OctantToast } from "../ui/base/OctantToast";

// A phone never sends a design; the label is here so every destination has one.
const labels = {
  thread: "Open thread",
  turn: "Open message",
  diff: "Open diff",
  design: "Open design",
};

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
  const [keptDraft, setKeptDraft] = useState(false);
  const [failed, setFailed] = useState(false);
  const active = useRef(client);
  useEffect(() => {
    active.current = client;
    setOffer(undefined);
    setFailed(false);
    setKeptDraft(false);
    return () => {
      active.current = undefined;
    };
  }, [client]);
  useEffect(() => {
    if (!client || props.revision === 0) return;
    void client.take().then((next) => {
      if (active.current === client && next !== undefined) {
        setFailed(false);
        setKeptDraft(false);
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
  if (keptDraft)
    return (
      <OctantToast
        title="Your existing draft was kept"
        detail="The other draft stays on your phone."
        tone="warning"
        onDismiss={() => setKeptDraft(false)}
      />
    );
  if (offer === undefined || client === undefined) return null;
  const open = async (acceptDraft = false) => {
    setOffer(undefined);
    const result = await client.open(offer.requestId, acceptDraft);
    if (active.current !== client) return;
    if (result === undefined) setFailed(true);
    else {
      const { draftText, ...location } = result;
      if (acceptDraft && draftText) {
        const { mode, threadId } = result.target;
        composerThreadDrafts.reloadFromStorage();
        if (composerThreadDrafts.read(mode, threadId)) setKeptDraft(true);
        else
          composerThreadDrafts.write(mode, threadId, {
            text: draftText,
            caretIndex: draftText.length,
            stagedDropped: false,
          });
      }
      props.onOpen(location);
    }
  };
  return (
    <OctantToast
      key={offer.requestId}
      title="Continue from phone"
      detail={offer.title}
      action={[
        { label: labels[offer.destination], onSelect: () => void open() },
        ...(offer.hasDraft ? [{ label: "Open with draft", onSelect: () => void open(true) }] : []),
      ]}
      onDismiss={() => {
        setOffer(undefined);
        void client.dismiss(offer.requestId);
      }}
      leavesAfterMs={60000}
      lasting
    />
  );
}
