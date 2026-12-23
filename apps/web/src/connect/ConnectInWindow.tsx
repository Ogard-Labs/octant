import { useContext, useEffect, useState } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import type { HostFederationStack } from "../host/useHostFederationLifecycle";
import type { HubAdministrationBridge, OctantHostBridge } from "../shell/hostBridge";
import { WindowNoticeContext, type WindowNotice } from "../shell/windowNotice";
import { OctantToast } from "../ui/base/OctantToast";
import { connectComputersInWindow } from "./connectComputersInWindow";
import {
  CONNECT_REFRESH_MS,
  connectHostOf,
  useConnectHost,
  type ConnectHost,
} from "./useConnectHost";

/** Signed out, only a sign-in from the command line changes anything. */
const SIGNED_OUT_REFRESH_MS = 60_000;
/** A computer accepted elsewhere, or one that came back online, is added this soon. */
const COMPUTERS_REFRESH_MS = 60_000;

/**
 * Octant Connect in a desktop window, whatever page is open: it asks whether a
 * new phone or computer is the person's own, and keeps their computers in the
 * window. Rules: docs/design/octant-connect.md, "Accept once".
 */
export default function ConnectInWindow(props: {
  readonly hub: HubAdministrationBridge;
  readonly stack: HostFederationStack | undefined;
  readonly addComputerThroughConnect: OctantHostBridge["addComputerThroughConnect"];
}) {
  const { addComputerThroughConnect, hub, stack } = props;
  const store = connectHostOf(hub);
  const signedOut = store.current().status?.signedIn === undefined;
  const connect = useConnectHost(hub, signedOut ? SIGNED_OUT_REFRESH_MS : CONNECT_REFRESH_MS);
  const { status } = connect;

  // Whatever may have changed which computers are the person's reads them at once.
  const changed =
    status === undefined
      ? undefined
      : JSON.stringify([
          status.signedIn?.entryId,
          status.signedIn?.contact,
          status.standing.kind,
          status.asking.map(({ joinId }) => joinId),
        ]);
  useEffect(() => {
    if (changed === undefined || stack === undefined || addComputerThroughConnect === undefined) {
      return;
    }
    const computers = connectComputersInWindow({
      connect: store,
      stack,
      bridge: { addComputerThroughConnect },
    });
    const sync = () => void computers.sync().catch(() => undefined);
    sync();
    return signedOut ? undefined : scheduleVisibleInterval(sync, COMPUTERS_REFRESH_MS);
  }, [addComputerThroughConnect, changed, signedOut, stack, store]);

  return connect.pageOpen ? null : <ConnectQuestions connect={connect} />;
}

/** One question for each request, until it is answered or put away in this window. */
function ConnectQuestions({ connect }: { readonly connect: ConnectHost }) {
  const [putAway, setPutAway] = useState<ReadonlySet<string>>(new Set());
  const say = useContext(WindowNoticeContext);
  const { status } = connect;
  if (status === undefined) return null;
  const hide = (key: string) => () => setPutAway((all) => new Set(all).add(key));
  const answer =
    (command: Parameters<ConnectHost["run"]>[0], done: WindowNotice | undefined, failed: string) =>
    () => {
      if (connect.busy) return;
      void connect.run(command).then(({ refused }) => {
        if (refused !== undefined) say?.({ title: failed, detail: refused, tone: "danger" });
        else if (done !== undefined) say?.(done);
      });
    };
  const { asking, standing } = status;
  return (
    <>
      {asking.map(({ code, joinId, name }) =>
        putAway.has(joinId) ? null : (
          <OctantToast
            action={[
              {
                label: "Accept",
                inPlace: true,
                onSelect: answer(
                  { kind: "accept", joinId, code },
                  {
                    title: `${name} accepted`,
                    detail: "It can now use all your computers.",
                    tone: "success",
                  },
                  `${name} was not accepted`,
                ),
              },
              {
                label: "Not mine",
                inPlace: true,
                onSelect: answer(
                  { kind: "decline", joinId },
                  {
                    title: `${name} signed out`,
                    detail:
                      "If you never signed it in, someone else did. Check who can open your mail.",
                    tone: "warning",
                  },
                  `${name} is still signed in`,
                ),
              },
            ]}
            detail={`Accept it only if its own screen shows ${code}. It can then use all your computers.`}
            key={joinId}
            lasting
            onDismiss={hide(joinId)}
            title={`Accept ${name}?`}
          />
        ),
      )}
      {standing.kind !== "confirm" || putAway.has(standing.code) ? null : (
        <OctantToast
          action={[
            {
              label: "Same code",
              inPlace: true,
              onSelect: answer(
                { kind: "confirm", code: standing.code, matches: true },
                {
                  title: "This computer is accepted",
                  detail: "Your computers now connect to each other by themselves.",
                  tone: "success",
                },
                "This computer was not accepted",
              ),
            },
            {
              label: "Not the same",
              inPlace: true,
              onSelect: answer(
                { kind: "confirm", code: standing.code, matches: false },
                {
                  title: "This computer is signed out",
                  detail: "Something came between your two computers. Sign in again to try again.",
                  tone: "warning",
                },
                "This computer is still signed in",
              ),
            },
          ]}
          detail="One of your computers accepted this one. Say whether it showed this code."
          key={standing.code}
          lasting
          onDismiss={hide(standing.code)}
          title={`Did it show ${standing.code}?`}
        />
      )}
    </>
  );
}
