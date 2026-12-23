import { connectAskedAgo } from "@octant/client-runtime/connect-words";
import { useContext, useEffect, useState } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import type { HostFederationStack } from "../host/useHostFederationLifecycle";
import type { HubAdministrationBridge, OctantHostBridge } from "../shell/hostBridge";
import { WindowNoticeContext, type WindowNotice } from "../shell/windowNotice";
import { OctantToast } from "../ui/base/OctantToast";
import { useConnectAcceptDialog } from "./ConnectAcceptDialog";
import { connectComputersInWindow } from "./connectComputersInWindow";
import { connectConfirmWords, connectReplacedWords } from "./connectWindowWords";
import { useConnectAnswers } from "./useConnectAnswers";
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
  // Kept here, so a question put away stays away once the page has been open.
  const [putAway, setPutAway] = useState<ReadonlySet<string>>(new Set());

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

  return connect.pageOpen ? null : (
    <ConnectQuestions
      connect={connect}
      onPutAway={(key) => setPutAway((all) => new Set(all).add(key))}
      putAway={putAway}
    />
  );
}

/** One question for each request, until it is answered or put away in this window. */
function ConnectQuestions(props: {
  readonly connect: ConnectHost;
  readonly putAway: ReadonlySet<string>;
  readonly onPutAway: (key: string) => void;
}) {
  const { connect, putAway } = props;
  const say = useContext(WindowNoticeContext);
  const { confirm, decline } = useConnectAnswers(connect);
  const accept = useConnectAcceptDialog(connect, {
    onLater: ({ joinId }) => props.onPutAway(joinId),
  });
  const { status } = connect;
  if (status === undefined) return null;
  const hide = (key: string) => () => props.onPutAway(key);
  /** A notice has no room of its own for why it was not done, so that is another notice. */
  const answer = (failed: string, act: () => Promise<string | undefined>) => () => {
    if (connect.busy) return;
    void act().then((refused) => {
      if (refused !== undefined) say?.({ title: failed, detail: refused, tone: "danger" });
    });
  };
  const answerReplaced = (mine: boolean) =>
    answer("Couldn't do that", async () => {
      const { refused } = await connect.run({ kind: "answer-replaced", mine });
      if (refused === undefined) say?.(mine ? OTHER_LIST_IS_MINE : OTHER_LIST_IS_NOT);
      return refused;
    });
  const { asking, standing } = status;
  const now = Date.now();
  return (
    <>
      {asking.map((request) =>
        putAway.has(request.joinId) || accept.request?.joinId === request.joinId ? null : (
          <OctantToast
            action={[
              {
                label: "Enter its code…",
                inPlace: true,
                onSelect: () => accept.open(request),
              },
              {
                label: "Not mine",
                inPlace: true,
                onSelect: answer(`${request.name} is still signed in`, () => decline(request)),
              },
            ]}
            detail={`It asked ${connectAskedAgo(request.askedAt, now)}. Accept it only if you have it with you.`}
            key={request.joinId}
            lasting
            onDismiss={hide(request.joinId)}
            title={`Accept ${request.name}?`}
          />
        ),
      )}
      {standing.kind !== "confirm" || putAway.has(standing.code) ? null : (
        <OctantToast
          {...connectConfirmWords(standing.code)}
          action={[
            {
              label: "Yes",
              inPlace: true,
              onSelect: answer("This computer was not accepted", () =>
                confirm(standing.code, true),
              ),
            },
            {
              label: "No, sign out",
              inPlace: true,
              onSelect: answer("This computer is still signed in", () =>
                confirm(standing.code, false),
              ),
            },
          ]}
          key={standing.code}
          lasting
          onDismiss={hide(standing.code)}
        />
      )}
      {standing.kind !== "replaced" || standing.kept || putAway.has(standing.at) ? null : (
        <OctantToast
          {...connectReplacedWords(standing.at, now)}
          action={[
            { label: "Yes, it was me", inPlace: true, onSelect: answerReplaced(true) },
            { label: "No", inPlace: true, onSelect: answerReplaced(false) },
          ]}
          key={standing.at}
          lasting
          onDismiss={hide(standing.at)}
          tone="warning"
        />
      )}
      {accept.dialog}
    </>
  );
}

const OTHER_LIST_IS_MINE: WindowNotice = {
  title: "Waiting to be accepted",
  detail: "Type this computer's code on the computer that started over.",
};
const OTHER_LIST_IS_NOT: WindowNotice = {
  title: "Nothing changed on this computer",
  detail:
    "Someone else can sign in as you. Check who can open your mail, then put your list back in Settings › Octant Connect.",
  tone: "warning",
};
