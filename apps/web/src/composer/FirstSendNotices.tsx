import { useEffect, useRef, useState } from "react";
import { OctantToast } from "../ui/base/OctantToast";
import { OctantConfirmDialog } from "../ui/base/OctantConfirmDialog";
import { composerThreadDrafts } from "./composerThreadDraftStore";
import { subscribeSavedComposerDrafts } from "./composerStashStore";
import {
  checkFirstSend,
  type FirstSendClients,
  type FirstSendOutcome,
  type FirstSendReceipt,
} from "./firstSend";
import { discardFirstSend, pendingFirstSends, restoreFirstSend } from "./firstSendStore";

interface Props {
  readonly clients: FirstSendClients;
  readonly offline: boolean;
  readonly open: (receipt: FirstSendReceipt, title: string) => Promise<boolean | void>;
}

export function FirstSendNotices(props: Props) {
  const [pending, setPending] = useState<ReadonlyArray<FirstSendReceipt>>([]);
  useEffect(() => {
    let generation = 0;
    const refresh = () => {
      const requested = ++generation;
      void pendingFirstSends()
        .then((receipts) => {
          if (requested === generation) setPending(receipts);
        })
        .catch(() => undefined);
    };
    refresh();
    const unsubscribe = subscribeSavedComposerDrafts(refresh);
    window.addEventListener("focus", refresh);
    return () => {
      generation++;
      unsubscribe();
      window.removeEventListener("focus", refresh);
    };
  }, [props.offline]);
  return (
    <>
      {pending.map((receipt) => (
        <FirstSendNotice {...props} key={receipt.revision} receipt={receipt} />
      ))}
    </>
  );
}

function FirstSendNotice({
  receipt,
  clients,
  open,
  offline,
}: Props & { readonly receipt: FirstSendReceipt }) {
  const [outcome, setOutcome] = useState<FirstSendOutcome>();
  const [discard, setDiscard] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [error, setError] = useState<string>();
  const [check, setCheck] = useState(0);
  const busy = useRef(false);
  const latest = useRef(clients);
  latest.current = clients;
  useEffect(() => {
    let live = true;
    setError(undefined);
    setDismissed(false);
    setOutcome(undefined);
    if (offline) setOutcome({ kind: "unknown" });
    else
      void checkFirstSend(receipt, latest.current).then((value) => {
        if (live) setOutcome(value);
      });
    return () => {
      live = false;
    };
  }, [check, offline, receipt.revision, receipt.phase]);

  if (!outcome || dismissed) return null;
  const { mode, threadId } = receipt;

  const resolve = async (remove = false) => {
    if (busy.current) return;
    busy.current = true;
    try {
      if (remove) {
        await discardFirstSend(receipt);
        return;
      }
      const confirmed = await checkFirstSend(receipt, latest.current);
      setOutcome(confirmed);
      if (confirmed.kind !== outcome.kind || confirmed.kind === "unknown") return;
      if (confirmed.kind === "unstarted" || confirmed.kind === "saved-only") {
        await restoreFirstSend(receipt, undefined, () => true);
        return;
      }
      if ((await open(receipt, confirmed.title)) === false) {
        setError("The original thread couldn’t be opened. Check the connection and try again.");
        return;
      }
      if (confirmed.kind === "accepted") await discardFirstSend(receipt);
      else if (
        !(await restoreFirstSend(
          receipt,
          confirmed.location,
          () => composerThreadDrafts.read(mode, threadId) === undefined,
        ))
      ) {
        setError("Your current draft is safe. Save it first, then restore this message.");
      }
    } catch {
      setError("Recovery couldn’t finish. Check local storage and try again.");
    } finally {
      busy.current = false;
    }
  };
  const accepted = outcome.kind === "accepted";
  const unknown = outcome.kind === "unknown";
  return (
    <>
      <OctantToast
        lasting
        title={
          accepted
            ? "First message sent"
            : unknown
              ? "First message may not be sent"
              : "First message not sent"
        }
        detail={
          error ??
          (unknown
            ? "Delivery is uncertain. Check the original computer before sending again."
            : accepted
              ? `Your first message reached “${outcome.title}”.`
              : outcome.kind === "unstarted"
                ? "The message wasn’t sent. Restore it to Saved drafts."
                : outcome.kind === "saved-only"
                  ? `“${outcome.title}” uses a different account. The message wasn’t sent. Restore it to Saved drafts.`
                  : `The first message wasn’t sent. Restore it in “${outcome.title}”.`)
        }
        tone={accepted ? "success" : "warning"}
        action={[
          {
            label: unknown ? "Check again" : accepted ? "Open thread" : "Restore draft",
            inPlace: unknown,
            onSelect: () => (unknown ? setCheck((n) => n + 1) : void resolve()),
          },
          ...(accepted
            ? []
            : [{ label: "Discard", onSelect: () => setDiscard(true), inPlace: true }]),
        ]}
        onDismiss={() => {
          if (accepted) void resolve(true);
          else setDismissed(true);
        }}
      />
      {discard ? (
        <OctantConfirmDialog
          title="Discard this draft?"
          confirmLabel="Discard"
          destructive
          onCancel={() => setDiscard(false)}
          onConfirm={() => {
            setDiscard(false);
            void resolve(true);
          }}
        >
          This removes the private draft and recovery details from this device. It cannot cancel a
          message Octant already received.
        </OctantConfirmDialog>
      ) : null}
    </>
  );
}
