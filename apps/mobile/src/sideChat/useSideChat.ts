import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo } from "react-native";
import {
  openMobileSideChat,
  prepareMobileSideChatReply,
  type MobileInboxRow,
  type MobileRemoteTransport,
  type MobileTurnTargets,
} from "@octant/client-runtime";
import { composerTextReplaced } from "@octant/client-runtime/typed-composer-text";
import { draftIsKept } from "../inbox/keptDrafts";
import { OpenBesideContext, openBesideFor } from "../inbox/openBeside";
import type { ThreadDrafts } from "../inbox/threadDrafts";
import { formatScreenshotSafeLabel } from "../security/screenshotSafeLabel";
import { hapticFailure, hapticSuccess } from "../ui/haptics";
import type { MessageActionItem } from "../ui/MessageActions";
import { SIDE_CHAT_COPY } from "./sideChatCopy";
import { sideChatRow } from "./sideChatRow";
import { tShared } from "../language/translate";

/**
 * The threads whose Side Chat was opened while the app ran, by computer. The
 * computer says which conversation a thread's Side Chat is only by opening it,
 * so one made elsewhere reads "Side Chat" until then.
 */
const openedHere = new Set<string>();
const openedKey = (row: Pick<MobileInboxRow, "hostId" | "threadId">) =>
  `${row.hostId}:${row.threadId}`;

export interface SideChatEntry {
  readonly label: string;
  readonly opening: boolean;
  readonly open: () => void;
}

/**
 * A thread's Side Chat, opened beside it where the stage has room for two and
 * over it otherwise. Absent where this phone may not open one, and in a Side
 * Chat itself.
 */
export function useSideChatEntry(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly row: MobileInboxRow | undefined;
  readonly enabled: boolean;
  readonly hostLabel: string | undefined;
  readonly onOpen: (row: MobileInboxRow) => void;
  readonly setError: (message: string | undefined) => void;
}): SideChatEntry | undefined {
  const { transport, row, enabled, hostLabel } = input;
  const beside = useContext(OpenBesideContext);
  const [opening, setOpening] = useState(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  if (!enabled || transport === undefined || row === undefined || row.sideChat !== undefined)
    return undefined;
  const open = async () => {
    if (opening) return;
    setOpening(true);
    input.setError(undefined);
    AccessibilityInfo.announceForAccessibility(SIDE_CHAT_COPY.opening);
    const answer = await openMobileSideChat(transport, row.threadId);
    // The person has moved on, so nothing opens over where they are now.
    if (!live.current) return;
    setOpening(false);
    if (answer.status !== "opened") {
      hapticFailure();
      const reason =
        answer.status === "unsupported"
          ? SIDE_CHAT_COPY.needsUpdate(
              formatScreenshotSafeLabel(hostLabel ?? SIDE_CHAT_COPY.thisComputer),
            )
          : SIDE_CHAT_COPY.notOpened;
      input.setError(reason);
      AccessibilityInfo.announceForAccessibility(tShared(reason));
      return;
    }
    openedHere.add(openedKey(row));
    const next = sideChatRow(row, answer.sidecar);
    (openBesideFor(beside, next) ?? (() => input.onOpen(next)))();
  };
  return {
    label: opening
      ? SIDE_CHAT_COPY.opening
      : openedHere.has(openedKey(row))
        ? SIDE_CHAT_COPY.reopen
        : SIDE_CHAT_COPY.open,
    opening,
    open: () => void open(),
  };
}

const NO_ACTIONS: ReadonlyArray<MessageActionItem> = [];

/**
 * "Use in source draft" on a Side Chat's finished replies: the computer
 * prepares the reply, and its words go after what the source thread's draft on
 * this phone already holds. Nothing is sent, queued or run.
 */
export function useSideChatReturn(input: {
  readonly transport: MobileRemoteTransport | undefined;
  readonly row: MobileInboxRow | undefined;
  readonly hostKeyFingerprint: string | undefined;
  readonly enabled: boolean;
  readonly drafts: ThreadDrafts;
}): {
  readonly notice: string | undefined;
  readonly actionsFor: (targets: MobileTurnTargets | undefined) => ReadonlyArray<MessageActionItem>;
} {
  const { transport, row, hostKeyFingerprint, drafts } = input;
  const source = row?.sideChat;
  const enabled = input.enabled && transport !== undefined && source !== undefined;
  const [notice, setNotice] = useState<string>();
  const preparing = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const add = async (reply: NonNullable<MobileTurnTargets["reply"]>) => {
    if (transport === undefined || row === undefined || source === undefined || preparing.current)
      return;
    preparing.current = true;
    setNotice(undefined);
    const say = (message: string, added: boolean) => {
      if (added) hapticSuccess();
      else hapticFailure();
      setNotice(message);
      AccessibilityInfo.announceForAccessibility(tShared(message));
    };
    const answer = await prepareMobileSideChatReply(transport, {
      sidecarThreadId: row.threadId,
      sourceThreadId: source.threadId,
      ...reply,
    });
    preparing.current = false;
    // The person closed the Side Chat, and a draft does not change behind them.
    if (!live.current) return;
    if (answer.status !== "prepared" || answer.prepared.reference.sourceMode !== source.mode) {
      say(SIDE_CHAT_COPY.notAdded, false);
      return;
    }
    const { text, reference } = answer.prepared;
    const key = `${hostKeyFingerprint ?? ""}:${row.hostId}:${source.mode}:${source.threadId}`;
    const outcome = drafts.addSideChatReply(key, text, reference);
    if (outcome !== "added") {
      say(outcome === "full" ? SIDE_CHAT_COPY.full : SIDE_CHAT_COPY.alreadyThere, false);
      return;
    }
    const written = drafts.read(key);
    // The words are not the person's typing, which a send must not claim.
    composerTextReplaced(`thread:${row.hostId}:${source.threadId}`, written);
    const kept = draftIsKept({
      thread: key,
      text: written,
      sideChatReturns: drafts.readSideChatReturns(key),
    });
    say(kept ? SIDE_CHAT_COPY.added : SIDE_CHAT_COPY.addedNotKept, true);
  };
  const addRef = useRef(add);
  addRef.current = add;
  const actionsFor = useCallback(
    (targets: MobileTurnTargets | undefined): ReadonlyArray<MessageActionItem> => {
      const reply = targets?.reply;
      if (!enabled || reply === undefined) return NO_ACTIONS;
      return [
        {
          id: "use-in-source-draft",
          label: SIDE_CHAT_COPY.useInDraft,
          icon: "return-up-back-outline",
          onPress: () => void addRef.current(reply),
        },
      ];
    },
    [enabled],
  );
  return useMemo(() => ({ notice, actionsFor }), [actionsFor, notice]);
}
