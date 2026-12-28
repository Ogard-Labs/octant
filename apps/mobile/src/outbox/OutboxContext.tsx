import { THREAD_ROUTE } from "@octant/contracts/thread-protocol";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  holdMobileThreadAttachment,
  openMobileWaitingThread,
  queueMobileMessage,
} from "@octant/client-runtime";
import { MOBILE_COPY } from "../copy";
import { createExpoSecureStringStorage } from "../hosts/expoSecureStorage";
import { useMobileThreads } from "../inbox/MobileThreadsContext";
import { useMobileSession } from "../session/MobileSessionContext";
import {
  waitingFileBytes,
  waitingFor,
  type Pairing,
  type WaitingMessage,
  type WaitingFile,
} from "./outbox";
import { sealedFile } from "./sealedFile";
import { phoneFiles } from "./phoneFiles";
import { SealedFiles } from "./sealedFiles";
import { fileShelf } from "./fileShelf";
import { createMemoryShelf, createMockWaiting } from "../dev/mobileMockWaitingFiles";
import {
  OutboxStore,
  type FileToWait,
  type OutboxFilePorts,
  type OutboxPorts,
  type OutboxProgress,
  type ReplacementFile,
  type TakenBack,
} from "./outboxStore";
import { createSealedText } from "./sealedText";

type OutboxPlace = "inbox" | "activity";

export interface OutboxApi {
  readonly messages: ReadonlyArray<WaitingMessage>;
  readonly openAt: OutboxPlace | undefined;
  readonly showAt: (place: OutboxPlace | undefined) => void;
  readonly waitingFor: (
    thread: Pick<WaitingMessage, "hostId" | "mode" | "threadId">,
  ) => ReadonlyArray<WaitingMessage>;
  /** The last change could not be kept on the phone. */
  readonly unsaved: boolean;
  /** Keeps a message for its computer; the reason where it cannot. */
  readonly keep: (message: Omit<WaitingMessage, "pairing">) => string | undefined;
  /** The same with files, or for a thread to be made; the files are sealed first. */
  readonly keepWithFiles: (
    message: Omit<WaitingMessage, "pairing">,
    files: ReadonlyArray<FileToWait>,
  ) => Promise<string | undefined>;
  /** Takes a message off the list to be changed; undefined once it may have left. */
  readonly takeBack: (message: WaitingMessage) => Promise<TakenBack | undefined>;
  readonly repairFile: (
    message: WaitingMessage,
    file: WaitingFile,
    replacement: ReplacementFile | undefined,
  ) => Promise<string | undefined>;
  /** Opens a new thread that waits where it was written, to be changed. */
  readonly editStart: (message: WaitingMessage) => void;
  /** The New thread page, which takes such a thread back. */
  readonly onEditStart: (edit: (message: WaitingMessage) => void) => () => void;
  /** The message on its way now, and how far it is. */
  readonly progress?: OutboxProgress | undefined;
  readonly remove: (id: string) => void;
  readonly deleting: ReadonlySet<string> | undefined;
  readonly discard: (message: WaitingMessage) => void;
  readonly undoDiscard: (id: string) => void;
  readonly tryAgain: (message: WaitingMessage) => void;
}

const Context = createContext<OutboxApi | undefined>(undefined);

/** The outbox where there is one; a page drawn without it lets nothing wait. */
export function useOutboxIfAny(): OutboxApi | undefined {
  return useContext(Context);
}

export function useOutbox(): OutboxApi {
  const value = useContext(Context);
  if (value === undefined) throw new Error("Messages wait inside OutboxProvider.");
  return value;
}

/**
 * A waiting message goes through the thread's queue, as it would have at once,
 * but never into a turn that runs by then: the person wrote it without seeing
 * that turn.
 */
export const sendWaitingMessage: OutboxPorts["send"] = ({ message, stillWanted, transport }) =>
  queueMobileMessage({
    transport,
    scope: { mode: message.mode, threadId: message.threadId },
    messageId: message.id,
    prompt: message.text,
    ...(message.fileMentionPaths === undefined || message.fileMentionPaths.length === 0
      ? {}
      : { fileMentionPaths: message.fileMentionPaths }),
    timing: "next-turn",
    ...(message.sideChatReturns === undefined ? {} : { sideChatReturns: message.sideChatReturns }),
    ...(message.files === undefined || message.files.length === 0
      ? {}
      : { attachmentIds: message.files.map((file) => file.id) }),
    typedByPerson: message.typedByPerson === true,
    stillWanted,
  });

const PORTS: Pick<OutboxPorts, "now" | "reasons" | "send"> = {
  now: () => new Date(),
  reasons: {
    tooOld: MOBILE_COPY.outboxTooOld,
    otherComputer: MOBILE_COPY.outboxOtherComputer,
    pairedAgain: MOBILE_COPY.outboxPairedAgain,
  },
  send: (input) => sendWaitingMessage(input),
};

/** Files and new threads go to the computer as the open composer sends them. */
export const waitingFilePorts: Omit<OutboxFilePorts, "sealed"> = {
  upload: ({ bytes, file, message, transport }) =>
    holdMobileThreadAttachment(message.mode, {
      transport,
      threadId: message.threadId,
      attachmentId: file.id,
      displayName: file.displayName,
      mediaType: file.mediaType,
      bytes,
    }),
  start: ({ message, transport }) => {
    const { projectName: _projectName, ...start } = message.start ?? {};
    return openMobileWaitingThread({
      transport,
      thread: { ...start, mode: message.mode, threadId: message.threadId },
      prompt: message.text,
    });
  },
};

let liveStore: OutboxStore | undefined;
function createLiveStore(): OutboxStore {
  const sealed = createSealedText({
    crypto: globalThis.crypto,
    file: sealedFile("outbox.v1.sealed"),
    keyName: "octant.outbox.key.v1",
    storage: createExpoSecureStringStorage(),
  });
  return new OutboxStore({
    ...PORTS,
    load: sealed.load,
    keep: sealed.keep,
    files: { ...waitingFilePorts, sealed: phoneFiles.sealed },
  });
}

/** The demo's messages are samples and its own: kept in memory and sent nowhere. */
function createDemoStore(): OutboxStore {
  const sealed = new SealedFiles({
    shelf: createMemoryShelf(fileShelf),
    crypto: globalThis.crypto,
  });
  return new OutboxStore({
    ...PORTS,
    load: async () => JSON.stringify(await createMockWaiting(sealed, new Date())),
    keep: async () => undefined,
    send: async () => ({ status: "unreachable" }),
    files: { ...waitingFilePorts, sealed },
  });
}

/**
 * The messages that wait, on screen. This lives behind the app's lock and closes
 * with it, and only while it is open does the store send.
 */
export function OutboxProvider(props: {
  readonly children: ReactNode;
  readonly store?: OutboxStore;
}) {
  const { environment, hosts, hostsLoaded, hostsError, health, transports } = useMobileSession();
  const { refresh, rows, knownToolsOff } = useMobileThreads();
  // A message can predate the phone learning that this Chat is Tools off.
  // Check again before delivery without restarting the pump on every list read.
  const rowsNow = useRef({ rows, knownToolsOff });
  rowsNow.current = { rows, knownToolsOff };
  const toolsOff = useCallback(
    (message: Pick<WaitingMessage, "hostId" | "mode" | "threadId">) =>
      message.mode === THREAD_ROUTE.text &&
      (rowsNow.current.knownToolsOff(message.hostId, message.threadId) ||
        rowsNow.current.rows.some(
          (row) =>
            row.hostId === message.hostId &&
            row.mode === THREAD_ROUTE.text &&
            row.threadId === message.threadId &&
            row.toolsOff,
        )),
    [],
  );
  const live = environment.kind === "live";
  const [store] = useState(
    () => props.store ?? (live ? (liveStore ??= createLiveStore()) : createDemoStore()),
  );
  const { outbox, progress, unsaved, deleting } = useSyncExternalStore(store.subscribe, store.read);
  useEffect(() => store.attach(), [store]);
  useEffect(() => phoneFiles.noteWaiting(waitingFileBytes(outbox)), [outbox]);
  // Stay in the same sheet when the place moves between one and two columns.
  const [openAt, showAt] = useState<OutboxPlace>();

  const pairings = useMemo(
    () =>
      new Map<string, Pairing>(
        hosts.map(({ hostId, hostKeyFingerprint, keyId }) => [
          hostId,
          { hostKeyFingerprint, keyId },
        ]),
      ),
    [hosts],
  );
  const currentPairings = useRef(pairings);
  currentPairings.current = pairings;
  useEffect(() => {
    store.setTargets(
      !live
        ? []
        : transports.flatMap((transport) => {
            const pairing = pairings.get(transport.hostId);
            const ready =
              health.find((entry) => entry.hostId === transport.hostId)?.kind === "ready";
            return pairing === undefined || !ready
              ? []
              : [{ hostId: transport.hostId, pairing, transport, toolsOff }];
          }),
      () => void refresh(),
    );
  }, [health, live, pairings, refresh, store, toolsOff, transports]);
  useEffect(() => {
    // A list that could not be read is not a list without computers.
    if (hostsLoaded && hostsError === undefined)
      store.keepHosts(new Set(hosts.map((host) => host.hostId)));
  }, [hosts, hostsError, hostsLoaded, outbox, store]);

  const startEditor = useRef<(message: WaitingMessage) => void>(undefined);
  const messages = useMemo(
    () => outbox.messages.filter((message) => pairings.has(message.hostId)),
    [outbox, pairings],
  );
  useEffect(() => {
    if (messages.length === 0) showAt(undefined);
  }, [messages]);
  const value = useMemo<OutboxApi>(
    () => ({
      messages,
      openAt,
      showAt,
      waitingFor: (thread) =>
        waitingFor(outbox, thread).filter(
          (entry) =>
            pairings.get(entry.hostId)?.hostKeyFingerprint === entry.pairing.hostKeyFingerprint,
        ),
      unsaved: unsaved && outbox.messages.length > 0,
      keep: (message) => {
        const pairing = pairings.get(message.hostId);
        if (pairing === undefined) return MOBILE_COPY.outboxNoComputer;
        if (toolsOff(message)) return MOBILE_COPY.toolsOffReadOnly;
        const status = store.keep({ ...message, pairing });
        return status === "added" ? undefined : MOBILE_COPY.outboxRefusal[status];
      },
      keepWithFiles: async (message, files) => {
        const pairing = pairings.get(message.hostId);
        if (pairing === undefined) return MOBILE_COPY.outboxNoComputer;
        if (toolsOff(message)) return MOBILE_COPY.toolsOffReadOnly;
        const result = await store.keepWithFiles({ ...message, pairing }, files);
        return result.status === "added" ? undefined : result.why;
      },
      takeBack: (message) => store.takeBack(message.id),
      repairFile: (message, file, replacement) =>
        store.repairFile(message, file, replacement, () => {
          const pairing = currentPairings.current.get(message.hostId);
          return (
            pairing?.hostKeyFingerprint === message.pairing.hostKeyFingerprint &&
            pairing.keyId === message.pairing.keyId &&
            !toolsOff(message)
          );
        }),
      editStart: (message) => startEditor.current?.(message),
      onEditStart: (edit) => {
        startEditor.current = edit;
        return () => {
          if (startEditor.current === edit) startEditor.current = undefined;
        };
      },
      progress,
      remove: (id) => store.remove(id),
      deleting,
      discard: (message) => store.discard(message),
      undoDiscard: (id) => store.undoDiscard(id),
      tryAgain: (message) => {
        const pairing = pairings.get(message.hostId);
        if (
          pairing?.hostKeyFingerprint !== message.pairing.hostKeyFingerprint ||
          toolsOff(message) ||
          message.refused === undefined ||
          !store.read().outbox.messages.includes(message)
        )
          return;
        store.tryAgain(message.id, pairing);
      },
    }),
    [deleting, messages, openAt, outbox, pairings, progress, store, toolsOff, unsaved],
  );
  return <Context.Provider value={value}>{props.children}</Context.Provider>;
}
