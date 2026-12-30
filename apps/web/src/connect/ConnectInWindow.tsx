import { connectLibraryRoomWords } from "@octant/client-runtime/connect-library-words";
import { connectAskedAgo } from "@octant/client-runtime/connect-words";
import type { ConnectHostStatus } from "@octant/contracts/octant-connect";
import { useContext, useEffect, useState } from "react";
import { scheduleVisibleInterval } from "../polling/documentVisibility";
import type { HostFederationStack } from "../host/useHostFederationLifecycle";
import type { HubAdministrationBridge, OctantHostBridge } from "../shell/hostBridge";
import type { ExternalUrlHost } from "../shell/openExternalUrl";
import { WindowNoticeContext, type WindowNotice } from "../shell/windowNotice";
import { OctantToast } from "../ui/base/OctantToast";
import { useConnectAcceptDialog } from "./ConnectAcceptDialog";
import { connectComputersInWindow } from "./connectComputersInWindow";
import { ConnectDataNotices } from "./ConnectTermsAndData";
import { ConnectSharedInWindow } from "./ConnectSharedPrompts";
import { connectConfirmWords, connectReplacedWords } from "./connectWindowWords";
import { useConnectAnswers } from "./useConnectAnswers";
import {
  CONNECT_REFRESH_MS,
  connectHostOf,
  useConnectHost,
  type ConnectHost,
} from "./useConnectHost";
import { useConnectLibrary } from "./useConnectLibrary";

/** Signed out, only a sign-in from the command line changes anything. */
const SIGNED_OUT_REFRESH_MS = 60_000;
/** A computer accepted elsewhere, or one that came back online, is added this soon. */
const COMPUTERS_REFRESH_MS = 60_000;

/**
 * Octant Connect in a desktop window, whatever page is open: it asks whether a
 * new phone or computer is the person's own, keeps their computers in the
 * window, and says when little room is left for their artifacts, when there are
 * new terms and when the account was asked to be deleted. Rules:
 * docs/design/octant-connect.md, "Accept once",
 * docs/design/connect-allowances.md, "When a number is reached", and
 * docs/design/connect-terms-and-data.md.
 */
export default function ConnectInWindow(props: {
  readonly hub: HubAdministrationBridge;
  readonly stack: HostFederationStack | undefined;
  readonly addComputerThroughConnect: OctantHostBridge["addComputerThroughConnect"];
  /** Opens a service's terms in the person's browser. */
  readonly externalUrlHost?: ExternalUrlHost | undefined;
  /** Opens Settings › Computers & devices where this computer waits to be accepted. */
  readonly onOpenSettings: () => void;
  /** Opens what takes up the room there, under Sync. */
  readonly onOpenRoom: () => void;
}) {
  const { addComputerThroughConnect, hub, stack } = props;
  const store = connectHostOf(hub);
  const signedOut = store.current().status?.signedIn === undefined;
  const connect = useConnectHost(hub, signedOut ? SIGNED_OUT_REFRESH_MS : CONNECT_REFRESH_MS);
  const { status } = connect;
  // Kept here, so a question put away stays away once the page has been open.
  const [putAway, setPutAway] = useState<ReadonlySet<string>>(new Set());
  const putOneAway = (key: string) => setPutAway((all) => new Set(all).add(key));
  const [listPutAway, setListPutAway] = useState<string>();
  // It may happen again once this computer is on a list, and then it is asked anew.
  const replaced = status?.standing.kind === "replaced";
  useEffect(() => {
    if (!replaced) setListPutAway(undefined);
  }, [replaced]);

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

  return (
    <>
      {connect.pageOpen ? null : (
        <>
          <ConnectQuestions
            connect={connect}
            listPutAway={listPutAway}
            onOpenSettings={props.onOpenSettings}
            onPutAway={putOneAway}
            onPutListAway={setListPutAway}
            putAway={putAway}
          />
          <ConnectDataNotices
            connect={connect}
            externalUrlHost={props.externalUrlHost}
            onPutAway={putOneAway}
            putAway={putAway}
          />
        </>
      )}
      {signedOut ? null : (
        <>
          <ConnectRoomNotice hub={hub} onOpen={props.onOpenRoom} />
          <ConnectSharedInWindow hub={hub} />
        </>
      )}
    </>
  );
}

/**
 * Said once when little room is left on Octant Connect, and once when none is.
 * This computer remembers that it was said, so no other window says it again.
 */
function ConnectRoomNotice(props: {
  readonly hub: HubAdministrationBridge;
  readonly onOpen: () => void;
}) {
  const library = useConnectLibrary(props.hub, { for: "notice" });
  const space = library?.status?.space;
  const level = space?.level;
  // It goes at once when it is put away, whether or not this computer has answered.
  const [isPutAway, setIsPutAway] = useState(false);
  useEffect(() => setIsPutAway(false), [level]);
  if (library === undefined || space === undefined || level === undefined) return null;
  const said = connectLibraryRoomWords(space);
  if (said === undefined || space.isSaid === true || isPutAway) return null;
  const putItAway = () => {
    setIsPutAway(true);
    void library.run({ kind: "room-said", level });
  };
  return (
    <OctantToast
      action={{
        label: "What takes room",
        onSelect: () => {
          putItAway();
          props.onOpen();
        },
      }}
      detail={said.detail}
      key={level}
      lasting
      onDismiss={putItAway}
      title={said.title}
      tone="warning"
    />
  );
}

/** One question for each request, until it is answered or put away in this window. */
function ConnectQuestions(props: {
  readonly connect: ConnectHost;
  readonly putAway: ReadonlySet<string>;
  readonly onPutAway: (key: string) => void;
  /** The question about another list that was put away, for as long as that one stands. */
  readonly listPutAway: string | undefined;
  readonly onPutListAway: (key: string) => void;
  readonly onOpenSettings: () => void;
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
  const { asking, standing } = status;
  const now = Date.now();
  const startedOver = standing.kind === "replaced" && standing.at !== undefined;
  const answerReplaced = (mine: boolean) =>
    answer("Couldn't do that", async () => {
      const { refused, status: after } = await connect.run({ kind: "answer-replaced", mine });
      if (refused !== undefined) return refused;
      const left = mine ? otherListIsMine(after?.standing, startedOver) : OTHER_LIST_IS_NOT;
      if (left === undefined) return undefined;
      const action = { label: "Open Octant Connect", onSelect: props.onOpenSettings };
      say?.(mine ? { ...left, action } : left);
      return undefined;
    });
  /** One with no time is about an earlier list, and there is one such question at a time. */
  const replacedKey = (standing.kind === "replaced" ? standing.at : undefined) ?? "earlier-list";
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
                onSelect: answer(`The new ${request.name} is still signed in`, () =>
                  decline(request),
                ),
              },
            ]}
            detail={`It asked ${connectAskedAgo(request.askedAt, now)}. Accept it only if you have it with you.`}
            key={request.joinId}
            lasting
            onDismiss={hide(request.joinId)}
            title={`Accept a new ${request.name}?`}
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
      {standing.kind !== "replaced" ||
      standing.kept ||
      standing.ownEnded === true ||
      props.listPutAway === replacedKey ? null : (
        <OctantToast
          {...connectReplacedWords(standing.at, now)}
          action={[
            { label: "Yes, it was me", inPlace: true, onSelect: answerReplaced(true) },
            { label: "No", inPlace: true, onSelect: answerReplaced(false) },
          ]}
          key={replacedKey}
          lasting
          onDismiss={() => props.onPutListAway(replacedKey)}
          tone="warning"
        />
      )}
      {accept.dialog}
    </>
  );
}

/**
 * What is left once the person said that the other list is theirs, or nothing
 * when this computer is on it already. It says where the code is and not the
 * code, since a notice stays as it was while a code comes and changes.
 */
function otherListIsMine(
  standing: ConnectHostStatus["standing"] | undefined,
  startedOver: boolean,
): WindowNotice | undefined {
  if (standing?.kind === "stopped") {
    return {
      title: "The code kept changing",
      detail: "Octant stopped showing codes. Try again in Settings › Computers & devices.",
    };
  }
  if (standing?.kind !== "waiting") return undefined;
  if (standing.nobody === true) {
    return {
      title: "No computer is on your list",
      detail:
        standing.ownList === true
          ? "This computer still has your earlier list. Put it back, or start a new one, in Settings › Computers & devices."
          : "Start a new list with this one in Settings › Computers & devices.",
    };
  }
  const code =
    standing.code === undefined
      ? "This computer's code will be in Settings › Computers & devices once another of your computers answers."
      : "This computer's code is in Settings › Computers & devices.";
  const where = startedOver
    ? "Type it on the computer that started over."
    : "Type it on the computer that put the list back.";
  return { title: "Waiting to be accepted", detail: `${code} ${where}` };
}
const OTHER_LIST_IS_NOT: WindowNotice = {
  title: "Nothing changed on this computer",
  detail:
    "Someone else can sign in as you. Check who can open your mail, then put your list back in Settings › Computers & devices.",
  tone: "warning",
};
